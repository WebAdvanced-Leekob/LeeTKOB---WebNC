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

/** Counters for one 10-second slice of time (the dashboard's time series). */
export interface MetricBucket {
  requests: number;
  errors4xx: number;
  errors5xx: number;
  judged: number;
  sloBreaches: number;
  maxResultLatencyMs: number;
  maxQueueDepth: number;
  maxOldestUnfinishedAgeMs: number;
}

interface ObsStoreState {
  logs: StructuredLogEntry[];
  spans: TraceSpan[];
  httpEvents: HttpMetricEvent[];
  modelEvents: ModelMetricEvent[];
  /** Sandbox + review processing time per submission ("judge time"). */
  judgeDurationsMs: number[];
  /** Submit -> stored verdict, queue wait included: what the SLO is about. */
  resultLatenciesMs?: number[];
  enqueuedAtBySubmission: Record<string, string>;
  alerts: AlertEvent[];
  /** Rule -> id of its alert that is currently firing (stateful rules only). */
  activeAlerts?: Record<string, string>;
  verdictCounts: {
    pass: number;
    violation: number;
    unsure: number;
  };
  /** Request counts since the store was created; never trimmed. */
  httpTotals?: { requests: number; errors4xx: number; errors5xx: number };
  /** Bucket start (epoch ms, as a string) -> counters, last hour only. */
  metricBuckets?: Record<string, MetricBucket>;
}

// Room for the walkthrough's trace to survive a couple of 80-submission runs
// (~6 spans and ~8 log lines each). Request metrics no longer depend on these
// caps: they come from the counters and buckets below.
const MAX_LOGS = 3000;
const MAX_SPANS = 3000;
const MAX_HTTP_EVENTS = 500;
const BUCKET_MS = 10_000;
const BUCKET_RETENTION_MS = 60 * 60 * 1000;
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

function emptyBucket(): MetricBucket {
  return {
    requests: 0,
    errors4xx: 0,
    errors5xx: 0,
    judged: 0,
    sloBreaches: 0,
    maxResultLatencyMs: 0,
    maxQueueDepth: 0,
    maxOldestUnfinishedAgeMs: 0,
  };
}

/** The bucket a moment falls in; drops buckets older than an hour. */
function bucketAt(state: ObsStoreState, timeMs: number): MetricBucket {
  if (!state.metricBuckets) state.metricBuckets = {};
  const buckets = state.metricBuckets;
  const key = String(Math.floor(timeMs / BUCKET_MS) * BUCKET_MS);
  const oldest = timeMs - BUCKET_RETENTION_MS;
  for (const k of Object.keys(buckets)) {
    if (Number(k) < oldest) delete buckets[k];
  }
  return (buckets[key] ??= emptyBucket());
}

function pushCapped<T>(list: T[], value: T, max: number): void {
  list.push(value);
  if (list.length > max) list.splice(0, list.length - max);
}

function createEmptyObsState(): ObsStoreState {
  return {
    logs: [],
    spans: [],
    httpEvents: [],
    modelEvents: [],
    judgeDurationsMs: [],
    resultLatenciesMs: [],
    enqueuedAtBySubmission: {},
    alerts: [],
    activeAlerts: {},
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
  /** HTTP events not written yet: one file write per flush, not per request. */
  private pendingHttp: HttpMetricEvent[] = [];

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

  /**
   * Buffers one request in memory. Writing the whole store file on every
   * request made each request pay a full JSON read/write; the buffer is
   * written by flushMetrics() (API timer, every few seconds) and before a
   * summary is read.
   */
  recordHttpEvent(event: Omit<HttpMetricEvent, 'time'>): void {
    this.pendingHttp.push({ time: new Date().toISOString(), ...event });
    if (this.pendingHttp.length >= 1000) this.flushMetrics();
  }

  /**
   * Writes buffered requests into the counters, the 10-second buckets and
   * the recent-request list, plus an optional queue sample, in one write.
   */
  flushMetrics(queueSample?: {
    depth: number;
    oldestUnfinishedAgeMs: number;
  }): void {
    const events = this.pendingHttp;
    if (events.length === 0 && !queueSample) return;
    this.pendingHttp = [];
    this.updateState((state) => {
      if (!state.httpTotals) {
        state.httpTotals = { requests: 0, errors4xx: 0, errors5xx: 0 };
      }
      for (const e of events) {
        const bucket = bucketAt(state, Date.parse(e.time));
        bucket.requests += 1;
        state.httpTotals.requests += 1;
        if (e.status >= 500) {
          bucket.errors5xx += 1;
          state.httpTotals.errors5xx += 1;
        } else if (e.status >= 400) {
          bucket.errors4xx += 1;
          state.httpTotals.errors4xx += 1;
        }
        state.httpEvents.push(e);
      }
      if (state.httpEvents.length > MAX_HTTP_EVENTS) {
        state.httpEvents.splice(0, state.httpEvents.length - MAX_HTTP_EVENTS);
      }
      if (queueSample) {
        const bucket = bucketAt(state, Date.now());
        bucket.maxQueueDepth = Math.max(
          bucket.maxQueueDepth,
          queueSample.depth
        );
        bucket.maxOldestUnfinishedAgeMs = Math.max(
          bucket.maxOldestUnfinishedAgeMs,
          Math.round(queueSample.oldestUnfinishedAgeMs)
        );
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

  /**
   * Records one finished submission. `latencyMs` runs from the moment the API
   * accepted the submission to the stored verdict (queue wait included), and
   * is what the SLO and its alert measure; `processingMs` is the worker's own
   * judge time (defaults to `latencyMs` for callers that only know one).
   */
  recordJudgeCompleted(
    submissionId: string,
    latencyMs: number,
    verdicts: Array<'pass' | 'violation' | 'unsure'>,
    processingMs: number = latencyMs
  ): void {
    const sloMs = getSloJudgeLatencyMs();
    const firedAlert = this.updateState<AlertEvent | null>((state) => {
      pushCapped(state.judgeDurationsMs, processingMs, MAX_JUDGE_SAMPLES);
      if (!state.resultLatenciesMs) state.resultLatenciesMs = [];
      pushCapped(state.resultLatenciesMs, latencyMs, MAX_JUDGE_SAMPLES);
      for (const v of verdicts) {
        state.verdictCounts[v] = (state.verdictCounts[v] ?? 0) + 1;
      }
      const bucket = bucketAt(state, Date.now());
      bucket.judged += 1;
      bucket.maxResultLatencyMs = Math.max(
        bucket.maxResultLatencyMs,
        Math.round(latencyMs)
      );
      if (latencyMs > sloMs) bucket.sloBreaches += 1;
      if (latencyMs > sloMs) {
        const alert: AlertEvent = {
          id: randomUUID(),
          time: new Date().toISOString(),
          rule: 'slo_judge_latency_breach',
          severity: 'warning',
          status: 'firing',
          message: `Submission ${submissionId} got its judge result ${Math.round(latencyMs)}ms after it was submitted, exceeding SLO target of ${sloMs}ms.`,
          sloTargetMs: sloMs,
          observedValue: Math.round(latencyMs),
          threshold: sloMs,
          relatedId: submissionId,
        };
        pushCapped(state.alerts, alert, MAX_ALERTS);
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

  /**
   * Stateful alert on the oldest unfinished job (queued, or stuck in
   * processing). Fires once when its age passes the SLO target and resolves
   * once it drops back, so a backlog or a dead worker is caught while it is
   * happening, not only when a late job finally completes. Called on a timer
   * by the API process. Returns the alert event it wrote, if any.
   */
  evaluateQueueAge(
    oldestUnfinishedAgeMs: number,
    unfinishedCount: number
  ): AlertEvent | null {
    const rule = 'queue_oldest_job_age_breach';
    const thresholdMs = getSloJudgeLatencyMs();
    const event = this.updateState<AlertEvent | null>((state) => {
      if (!state.activeAlerts) state.activeAlerts = {};
      const active = state.activeAlerts[rule];
      const breached = oldestUnfinishedAgeMs > thresholdMs;
      if (breached === Boolean(active)) {
        return { result: null, changed: false };
      }
      const alert: AlertEvent = {
        id: randomUUID(),
        time: new Date().toISOString(),
        rule,
        severity: 'critical',
        status: breached ? 'firing' : 'resolved',
        message: breached
          ? `Oldest unfinished submission has waited ${Math.round(oldestUnfinishedAgeMs)}ms (${unfinishedCount} unfinished), above the ${thresholdMs}ms SLO target.`
          : `Queue recovered: oldest unfinished submission is ${Math.round(oldestUnfinishedAgeMs)}ms old (${unfinishedCount} unfinished).`,
        sloTargetMs: thresholdMs,
        observedValue: Math.round(oldestUnfinishedAgeMs),
        threshold: thresholdMs,
      };
      if (breached) {
        state.activeAlerts[rule] = alert.id;
      } else {
        alert.relatedId = active;
        delete state.activeAlerts[rule];
      }
      pushCapped(state.alerts, alert, MAX_ALERTS);
      return { result: alert, changed: true };
    });

    if (event) {
      this.log(
        event.status === 'firing' ? 'warn' : 'info',
        'leetkob-alerts',
        event.relatedId ?? event.id,
        event.message,
        {
          rule: event.rule,
          severity: event.severity,
          status: event.status,
          observedValue: event.observedValue,
          threshold: event.threshold,
        }
      );
    }
    return event;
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
    oldestUnfinishedAgeMs?: number;
    costCapUsd: number | null;
    totalSpendUsd: number;
  }) {
    this.flushMetrics();
    const state = this.readState();
    const now = Date.now();
    const buckets = Object.entries(state.metricBuckets ?? {}).map(
      ([start, b]) => ({ start: Number(start), ...b })
    );
    const sumSince = (sinceMs: number) => {
      const acc = { requests: 0, errors4xx: 0, errors5xx: 0 };
      for (const b of buckets) {
        // A bucket counts when it ends after `sinceMs`.
        if (b.start + BUCKET_MS > sinceMs) {
          acc.requests += b.requests;
          acc.errors4xx += b.errors4xx;
          acc.errors5xx += b.errors5xx;
        }
      }
      return acc;
    };
    const lastMinute = sumSince(now - 60_000);
    const last5m = sumSince(now - 5 * 60_000);
    const totals = state.httpTotals ?? {
      requests: state.httpEvents.length,
      errors4xx: state.httpEvents.filter(
        (e) => e.status >= 400 && e.status < 500
      ).length,
      errors5xx: state.httpEvents.filter((e) => e.status >= 500).length,
    };
    const pct = (part: number, whole: number) =>
      whole === 0 ? 0 : Math.round((part / whole) * 10000) / 100;

    // Per-minute series for the last 30 minutes (dashboard chart/table).
    const minuteMs = 60_000;
    const firstMinute = Math.floor(now / minuteMs) * minuteMs - 29 * minuteMs;
    const series = Array.from({ length: 30 }, (_, i) => ({
      minute: new Date(firstMinute + i * minuteMs).toISOString(),
      ...emptyBucket(),
    }));
    for (const b of buckets) {
      const index = Math.floor((b.start - firstMinute) / minuteMs);
      const row = series[index];
      if (!row) continue;
      row.requests += b.requests;
      row.errors4xx += b.errors4xx;
      row.errors5xx += b.errors5xx;
      row.judged += b.judged;
      row.sloBreaches += b.sloBreaches;
      row.maxResultLatencyMs = Math.max(
        row.maxResultLatencyMs,
        b.maxResultLatencyMs
      );
      row.maxQueueDepth = Math.max(row.maxQueueDepth, b.maxQueueDepth);
      row.maxOldestUnfinishedAgeMs = Math.max(
        row.maxOldestUnfinishedAgeMs,
        b.maxOldestUnfinishedAgeMs
      );
    }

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

    // The SLO is measured from submit to stored verdict, queue wait included.
    const sloTargetMs = getSloJudgeLatencyMs();
    const latencies = state.resultLatenciesMs ?? [];
    const withinSloCount = latencies.filter((d) => d <= sloTargetMs).length;
    const sloCompliancePct =
      latencies.length === 0
        ? 100
        : Math.round((withinSloCount / latencies.length) * 10000) / 100;

    const effectiveSpendUsd = Math.max(extra.totalSpendUsd, modelEventsSpend);
    const spendPctOfCap =
      extra.costCapUsd && extra.costCapUsd > 0
        ? Math.round((effectiveSpendUsd / extra.costCapUsd) * 10000) / 100
        : null;

    return {
      http: {
        // Server errors (5xx) are the error rate; 4xx are refused requests
        // (bad token, early appeal…) and are counted apart.
        totalRequests: totals.requests,
        requestsPerMinute: lastMinute.requests,
        errorCount5xx: totals.errors5xx,
        errorCount4xx: totals.errors4xx,
        errorRatePct: pct(totals.errors5xx, totals.requests),
        clientErrorRatePct: pct(totals.errors4xx, totals.requests),
        last5m: {
          requests: last5m.requests,
          errors5xx: last5m.errors5xx,
          errors4xx: last5m.errors4xx,
          errorRatePct: pct(last5m.errors5xx, last5m.requests),
        },
      },
      queue: {
        depth: extra.queueDepth,
        oldestQueuedAgeMs: extra.oldestQueuedAgeMs,
        oldestUnfinishedAgeMs:
          extra.oldestUnfinishedAgeMs ?? extra.oldestQueuedAgeMs,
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
        measuredFrom: 'submission accepted by the API',
        measuredTo: 'judge verdict stored',
        sampleCount: latencies.length,
        observedCompliancePct: sloCompliancePct,
        observedP50Ms: percentile(latencies, 50),
        observedP95Ms: percentile(latencies, 95),
        status:
          latencies.length === 0 || sloCompliancePct >= 95
            ? 'healthy'
            : 'breached',
      },
      alerts: {
        totalFired: state.alerts.filter((a) => a.status === 'firing').length,
        activeRules: Object.keys(state.activeAlerts ?? {}),
        latest: state.alerts[state.alerts.length - 1] ?? null,
      },
      timeseries: series,
    };
  }

  clear(): void {
    this.pendingHttp = [];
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
