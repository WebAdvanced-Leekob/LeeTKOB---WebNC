/**
 * Lightweight Structured Logger, Trace Store, Metrics & SLO Alert Engine
 * CSC13114 - LeeTKOB PA#5 (Criterion 3)
 *
 * Uses file-backed atomic JSON storage (json-file-store.ts) so the API server
 * and standalone Judge Worker share logs, traces, metrics, and alert history.
 */

import { AsyncLocalStorage } from 'node:async_hooks';
import { randomUUID } from 'node:crypto';
import {
  readJsonFile,
  resolveDefaultStorePath,
  updateJsonFile,
  withFileLock,
  writeJsonAtomic,
} from '../store/json-file-store.js';

export type LogLevel = 'info' | 'warn' | 'error';

export interface StructuredLogEntry {
  level: LogLevel;
  time: string;
  service: string;
  id: string;
  message: string;
  meta?: Record<string, string | number | boolean | null>;
}

export interface TraceSpan {
  spanId: string;
  traceId: string;
  parentSpanId: string | null;
  name: string;
  service: string;
  startTime: string;
  endTime: string;
  durationMs: number;
  status: 'ok' | 'error';
  attributes?: Record<string, string | number | boolean | null>;
}

export interface HttpMetricEvent {
  time: string;
  method: string;
  path: string;
  status: number;
  durationMs: number;
}

export interface ModelMetricEvent {
  time: string;
  traceId: string;
  model: string;
  promptTokens: number;
  completionTokens: number;
  costUsd: number;
  latencyMs: number;
  status: 'ok' | 'error' | 'timeout';
}

export interface AlertEvent {
  id: string;
  time: string;
  rule: string;
  severity: 'warning' | 'critical';
  status: 'firing' | 'resolved';
  message: string;
  sloTargetMs?: number;
  observedValue?: number;
  threshold?: number;
  relatedId?: string;
}

interface ObsStoreState {
  logs: StructuredLogEntry[];
  spans: TraceSpan[];
  httpEvents: HttpMetricEvent[];
  modelEvents: ModelMetricEvent[];
  judgeDurationsMs: number[];
  enqueuedAtBySubmission: Record<string, string>;
  alerts: AlertEvent[];
  verdictCounts: {
    pass: number;
    violation: number;
    unsure: number;
  };
}

const MAX_LOGS = 2000;
const MAX_SPANS = 2000;
const MAX_HTTP_EVENTS = 2000;
const MAX_MODEL_EVENTS = 1000;
const MAX_JUDGE_SAMPLES = 500;
const MAX_ALERTS = 200;

const SECRET_PATTERNS: RegExp[] = [
  /AIza[0-9A-Za-z\-_]{20,}/g,
  /AQ\.[0-9A-Za-z\-_.]{12,}/g,
  /sk-[0-9A-Za-z\-_]{16,}/g,
  /Bearer\s+[0-9A-Za-z\-_.]{8,}/gi,
  /(api[_-]?key|token|secret|password)\s*[:=]\s*["']?[^\s"',}]+/gi,
];

const BLOCKED_META_KEYS = new Set([
  'prompt',
  'sanitizedprompt',
  'sourcecode',
  'source_code',
  'rawoutput',
  'rawresponse',
  'apikey',
  'api_key',
  'deploy_api_key',
  'gemini_api_key',
  'authorization',
  'studentname',
  'student_name',
  'studentid',
  'student_id',
  'studentanonymousid',
  'student_anonymous_id',
  'mssv',
  'email',
  'password',
  'token',
]);

const SECRET_ENV_KEYS = [
  'DEPLOY_API_KEY',
  'GEMINI_API_KEY',
  'MODEL_API_KEY',
  'OBS_READONLY_TOKEN',
] as const;

export function redactSecrets(text: string): string {
  let clean = text;
  for (const pattern of SECRET_PATTERNS) {
    clean = clean.replace(pattern, '[REDACTED]');
  }
  for (const envKey of SECRET_ENV_KEYS) {
    const secretVal = process.env[envKey];
    if (secretVal && secretVal.trim().length >= 8) {
      clean = clean.split(secretVal.trim()).join('[REDACTED]');
    }
  }
  return clean;
}

function sanitizeMeta(
  meta?: Record<string, string | number | boolean | null | undefined>
): Record<string, string | number | boolean | null> | undefined {
  if (!meta) return undefined;
  const out: Record<string, string | number | boolean | null> = {};
  for (const [key, value] of Object.entries(meta)) {
    if (value === undefined) continue;
    if (BLOCKED_META_KEYS.has(key.toLowerCase())) continue;
    out[key] = typeof value === 'string' ? redactSecrets(value) : value;
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

function createEmptyObsState(): ObsStoreState {
  return {
    logs: [],
    spans: [],
    httpEvents: [],
    modelEvents: [],
    judgeDurationsMs: [],
    enqueuedAtBySubmission: {},
    alerts: [],
    verdictCounts: {
      pass: 0,
      violation: 0,
      unsure: 0,
    },
  };
}

export function percentile(values: number[], p: number): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const idx = Math.min(
    sorted.length - 1,
    Math.max(0, Math.ceil((p / 100) * sorted.length) - 1)
  );
  return Math.round(sorted[idx]! * 100) / 100;
}

export function getSloJudgeLatencyMs(): number {
  const raw = process.env.SLO_JUDGE_LATENCY_MS;
  if (!raw) return 60000;
  const parsed = Number(raw);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 60000;
}

export class ObservabilityStore {
  private readonly storagePath: string | undefined;
  private memoryState: ObsStoreState = createEmptyObsState();

  constructor(storagePath?: string) {
    this.storagePath =
      storagePath ??
      process.env.OBS_STORE_PATH ??
      resolveDefaultStorePath('obs-store.json');
  }

  private readState(): ObsStoreState {
    if (!this.storagePath) {
      return this.memoryState;
    }
    return withFileLock(this.storagePath, () =>
      readJsonFile(this.storagePath!, createEmptyObsState)
    );
  }

  private updateState<R>(
    updater: (state: ObsStoreState) => { result: R; changed: boolean }
  ): R {
    if (!this.storagePath) {
      return updater(this.memoryState).result;
    }
    return updateJsonFile(this.storagePath, createEmptyObsState, updater);
  }

  log(
    level: LogLevel,
    service: string,
    id: string,
    message: string,
    meta?: Record<string, string | number | boolean | null | undefined>
  ): StructuredLogEntry {
    const entry: StructuredLogEntry = {
      level,
      time: new Date().toISOString(),
      service,
      id,
      message: redactSecrets(message),
      ...(meta ? { meta: sanitizeMeta(meta) } : {}),
    };

    if (process.env.NODE_ENV !== 'test') {
      console.log(JSON.stringify(entry));
    }

    this.updateState((state) => {
      state.logs.push(entry);
      if (state.logs.length > MAX_LOGS) {
        state.logs.splice(0, state.logs.length - MAX_LOGS);
      }
      return { result: undefined, changed: true };
    });

    return entry;
  }

  recordSpan(span: Omit<TraceSpan, 'spanId'> & { spanId?: string }): TraceSpan {
    const fullSpan: TraceSpan = {
      spanId: span.spanId ?? randomUUID().slice(0, 16),
      traceId: span.traceId,
      parentSpanId: span.parentSpanId,
      name: span.name,
      service: span.service,
      startTime: span.startTime,
      endTime: span.endTime,
      durationMs: Math.max(0, Math.round(span.durationMs * 100) / 100),
      status: span.status,
      ...(span.attributes ? { attributes: sanitizeMeta(span.attributes) } : {}),
    };

    this.updateState((state) => {
      state.spans.push(fullSpan);
      if (state.spans.length > MAX_SPANS) {
        state.spans.splice(0, state.spans.length - MAX_SPANS);
      }
      return { result: undefined, changed: true };
    });

    return fullSpan;
  }

  recordHttpEvent(event: Omit<HttpMetricEvent, 'time'>): void {
    const full: HttpMetricEvent = {
      time: new Date().toISOString(),
      ...event,
    };
    this.updateState((state) => {
      state.httpEvents.push(full);
      if (state.httpEvents.length > MAX_HTTP_EVENTS) {
        state.httpEvents.splice(0, state.httpEvents.length - MAX_HTTP_EVENTS);
      }
      return { result: undefined, changed: true };
    });
  }

  markEnqueued(submissionId: string, time = new Date().toISOString()): void {
    this.updateState((state) => {
      state.enqueuedAtBySubmission[submissionId] = time;
      return { result: undefined, changed: true };
    });
  }

  consumeEnqueuedAt(submissionId: string): string | null {
    return this.updateState((state) => {
      const value = state.enqueuedAtBySubmission[submissionId] ?? null;
      if (value !== null) {
        delete state.enqueuedAtBySubmission[submissionId];
        return { result: value, changed: true };
      }
      return { result: null, changed: false };
    });
  }

  recordJudgeCompleted(
    submissionId: string,
    durationMs: number,
    verdicts: Array<'pass' | 'violation' | 'unsure'>
  ): void {
    const sloMs = getSloJudgeLatencyMs();
    const firedAlert = this.updateState<AlertEvent | null>((state) => {
      state.judgeDurationsMs.push(durationMs);
      if (state.judgeDurationsMs.length > MAX_JUDGE_SAMPLES) {
        state.judgeDurationsMs.splice(
          0,
          state.judgeDurationsMs.length - MAX_JUDGE_SAMPLES
        );
      }
      for (const v of verdicts) {
        state.verdictCounts[v] = (state.verdictCounts[v] ?? 0) + 1;
      }
      if (durationMs > sloMs) {
        const alert: AlertEvent = {
          id: randomUUID(),
          time: new Date().toISOString(),
          rule: 'slo_judge_latency_breach',
          severity: 'warning',
          status: 'firing',
          message: `Submission ${submissionId} took ${Math.round(durationMs)}ms to judge, exceeding SLO target of ${sloMs}ms.`,
          sloTargetMs: sloMs,
          observedValue: Math.round(durationMs),
          threshold: sloMs,
          relatedId: submissionId,
        };
        state.alerts.push(alert);
        if (state.alerts.length > MAX_ALERTS) {
          state.alerts.splice(0, state.alerts.length - MAX_ALERTS);
        }
        return { result: alert, changed: true };
      }
      return { result: null, changed: true };
    });

    if (firedAlert) {
      // Write a matching structured warning log so alert history always aligns with logs.
      this.log('warn', 'leetkob-alerts', submissionId, firedAlert.message, {
        rule: firedAlert.rule,
        severity: firedAlert.severity,
        status: firedAlert.status,
        observedValue: firedAlert.observedValue,
        threshold: firedAlert.threshold,
      });
    }
  }

  recordModelCall(event: Omit<ModelMetricEvent, 'time'>): void {
    const full: ModelMetricEvent = {
      time: new Date().toISOString(),
      ...event,
    };
    this.updateState((state) => {
      state.modelEvents.push(full);
      if (state.modelEvents.length > MAX_MODEL_EVENTS) {
        state.modelEvents.splice(
          0,
          state.modelEvents.length - MAX_MODEL_EVENTS
        );
      }
      return { result: undefined, changed: true };
    });
  }

  recordAlert(alert: Omit<AlertEvent, 'id' | 'time'>): AlertEvent {
    const full: AlertEvent = {
      id: randomUUID(),
      time: new Date().toISOString(),
      ...alert,
    };
    this.updateState((state) => {
      state.alerts.push(full);
      if (state.alerts.length > MAX_ALERTS) {
        state.alerts.splice(0, state.alerts.length - MAX_ALERTS);
      }
      return { result: full, changed: true };
    });
    this.log(
      'warn',
      'leetkob-alerts',
      full.relatedId ?? full.id,
      full.message,
      {
        rule: full.rule,
        severity: full.severity,
        status: full.status,
        ...(full.observedValue !== undefined
          ? { observedValue: full.observedValue }
          : {}),
        ...(full.threshold !== undefined ? { threshold: full.threshold } : {}),
      }
    );
    return full;
  }

  getLogs(filters: {
    id?: string;
    level?: LogLevel;
    service?: string;
    limit?: number;
  }): StructuredLogEntry[] {
    const { id, level, service, limit = 100 } = filters;
    const all = this.readState().logs;
    const filtered = all.filter((entry) => {
      if (id && entry.id !== id) return false;
      if (level && entry.level !== level) return false;
      if (service && entry.service !== service) return false;
      return true;
    });
    return filtered.slice(-Math.max(1, Math.min(500, limit))).reverse();
  }

  getTraces(limit = 50): Array<{
    traceId: string;
    spanCount: number;
    startTime: string;
    totalDurationMs: number;
    hasError: boolean;
    services: string[];
  }> {
    const byTrace = new Map<string, TraceSpan[]>();
    for (const span of this.readState().spans) {
      const list = byTrace.get(span.traceId) ?? [];
      list.push(span);
      byTrace.set(span.traceId, list);
    }

    const summaries = Array.from(byTrace.entries()).map(([traceId, spans]) => {
      const sorted = [...spans].sort((a, b) =>
        a.startTime.localeCompare(b.startTime)
      );
      const startMs = Date.parse(sorted[0]!.startTime);
      const endMs = Math.max(...sorted.map((s) => Date.parse(s.endTime)));
      return {
        traceId,
        spanCount: sorted.length,
        startTime: sorted[0]!.startTime,
        totalDurationMs: Math.max(0, endMs - startMs),
        hasError: sorted.some((s) => s.status === 'error'),
        services: Array.from(new Set(sorted.map((s) => s.service))),
      };
    });

    return summaries
      .sort((a, b) => b.startTime.localeCompare(a.startTime))
      .slice(0, Math.max(1, Math.min(200, limit)));
  }

  getTraceById(traceId: string): TraceSpan[] {
    return this.readState()
      .spans.filter((s) => s.traceId === traceId)
      .sort((a, b) => a.startTime.localeCompare(b.startTime));
  }

  getAlerts(): AlertEvent[] {
    return [...this.readState().alerts].reverse();
  }

  getSummary(extra: {
    queueDepth: number;
    oldestQueuedAgeMs: number;
    costCapUsd: number | null;
    totalSpendUsd: number;
  }) {
    const state = this.readState();
    const now = Date.now();
    const oneMinuteAgo = now - 60_000;
    const recentHttp = state.httpEvents.filter(
      (e) => Date.parse(e.time) >= oneMinuteAgo
    );
    const totalHttp = state.httpEvents.length;
    const errorHttp = state.httpEvents.filter((e) => e.status >= 400).length;
    const serverErrorHttp = state.httpEvents.filter(
      (e) => e.status >= 500
    ).length;

    const judgeP50Ms = percentile(state.judgeDurationsMs, 50);
    const judgeP95Ms = percentile(state.judgeDurationsMs, 95);
    const judgeAvgMs =
      state.judgeDurationsMs.length === 0
        ? 0
        : Math.round(
            (state.judgeDurationsMs.reduce((a, b) => a + b, 0) /
              state.judgeDurationsMs.length) *
              100
          ) / 100;

    const modelCount = state.modelEvents.length;
    const modelErrorCount = state.modelEvents.filter(
      (m) => m.status === 'error'
    ).length;
    const modelTimeoutCount = state.modelEvents.filter(
      (m) => m.status === 'timeout'
    ).length;
    const modelAvgLatencyMs =
      modelCount === 0
        ? 0
        : Math.round(
            (state.modelEvents.reduce((a, m) => a + m.latencyMs, 0) /
              modelCount) *
              100
          ) / 100;
    const modelTotalTokens = state.modelEvents.reduce(
      (a, m) => a + m.promptTokens + m.completionTokens,
      0
    );
    const modelEventsSpend = state.modelEvents.reduce(
      (a, m) => a + m.costUsd,
      0
    );

    const totalVerdicts =
      state.verdictCounts.pass +
      state.verdictCounts.violation +
      state.verdictCounts.unsure;
    const unsureShare =
      totalVerdicts === 0
        ? 0
        : Math.round((state.verdictCounts.unsure / totalVerdicts) * 10000) /
          100;

    const sloTargetMs = getSloJudgeLatencyMs();
    const withinSloCount = state.judgeDurationsMs.filter(
      (d) => d <= sloTargetMs
    ).length;
    const sloCompliancePct =
      state.judgeDurationsMs.length === 0
        ? 100
        : Math.round((withinSloCount / state.judgeDurationsMs.length) * 10000) /
          100;

    const effectiveSpendUsd = Math.max(extra.totalSpendUsd, modelEventsSpend);
    const spendPctOfCap =
      extra.costCapUsd && extra.costCapUsd > 0
        ? Math.round((effectiveSpendUsd / extra.costCapUsd) * 10000) / 100
        : null;

    return {
      http: {
        totalRequests: totalHttp,
        requestsPerMinute: recentHttp.length,
        errorCount4xx5xx: errorHttp,
        errorCount5xx: serverErrorHttp,
        errorRatePct:
          totalHttp === 0
            ? 0
            : Math.round((errorHttp / totalHttp) * 10000) / 100,
      },
      queue: {
        depth: extra.queueDepth,
        oldestQueuedAgeMs: extra.oldestQueuedAgeMs,
      },
      judge: {
        completedCount: state.judgeDurationsMs.length,
        avgMs: judgeAvgMs,
        p50Ms: judgeP50Ms,
        p95Ms: judgeP95Ms,
      },
      model: {
        calls: modelCount,
        avgLatencyMs: modelAvgLatencyMs,
        errors: modelErrorCount,
        timeouts: modelTimeoutCount,
        totalTokens: modelTotalTokens,
        spendUsd: Number(effectiveSpendUsd.toFixed(6)),
        costCapUsd: extra.costCapUsd,
        spendPctOfCap,
      },
      verdicts: {
        ...state.verdictCounts,
        total: totalVerdicts,
        unsureSharePct: unsureShare,
      },
      slo: {
        name: 'submission_judge_latency_p95',
        description: `95% of submissions receive a final judge result within ${Math.round(sloTargetMs / 1000)} seconds`,
        targetMs: sloTargetMs,
        targetCompliancePct: 95,
        observedCompliancePct: sloCompliancePct,
        observedP95Ms: judgeP95Ms,
        status:
          state.judgeDurationsMs.length === 0 || sloCompliancePct >= 95
            ? 'healthy'
            : 'breached',
      },
      alerts: {
        totalFired: state.alerts.length,
        latest: state.alerts[state.alerts.length - 1] ?? null,
      },
    };
  }

  clear(): void {
    if (!this.storagePath) {
      this.memoryState = createEmptyObsState();
      return;
    }
    withFileLock(this.storagePath, () => {
      writeJsonAtomic(this.storagePath!, createEmptyObsState());
    });
  }
}

export const defaultObsStore = new ObservabilityStore();

const traceContext = new AsyncLocalStorage<{ traceId: string }>();

export function runWithTraceId<T>(traceId: string, fn: () => T): T {
  return traceContext.run({ traceId }, fn);
}

export function getActiveTraceId(): string | undefined {
  return traceContext.getStore()?.traceId;
}
