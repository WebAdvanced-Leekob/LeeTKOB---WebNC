import request from 'supertest';
import { describe, expect, it } from 'vitest';
import app from '../src/app.js';
import {
  defaultObsStore,
  redactSecrets,
} from '../src/observability/obs-store.js';

describe('PA#5 Phase 3 — Observability (Logs, Metrics, Traces, SLO & Alerts)', () => {
  it('enforces read-only access and blocks students from /api/v1/obs/*', async () => {
    const missing = await request(app).get('/api/v1/obs/summary');
    expect(missing.status).toBe(401);
    expect(missing.headers['content-type']).toContain(
      'application/problem+json'
    );

    const student = await request(app)
      .get('/api/v1/obs/summary')
      .set('Authorization', 'Bearer student-token');
    expect(student.status).toBe(403);
    expect(student.headers['content-type']).toContain(
      'application/problem+json'
    );

    const reader = await request(app)
      .get('/api/v1/obs/summary')
      .set('Authorization', 'Bearer ops-readonly-token');
    expect(reader.status).toBe(200);
    expect(reader.body.slo.name).toBe('submission_judge_latency_p95');
    expect(reader.body.model).toHaveProperty('spendUsd');
    expect(reader.body.queue).toHaveProperty('oldestQueuedAgeMs');
  });

  it('redacts API keys (including AQ. and env secrets) and strips prompt/student metadata from structured logs', () => {
    const previousKey = process.env.DEPLOY_API_KEY;
    process.env.DEPLOY_API_KEY = 'dp_live_custom_secret_value_998877';
    try {
      const sample = redactSecrets(
        'Calling API with AIzaSyDUMMYKEY123456789012345, AQ.AbCdEfGhIjKlMnOpQrStUv, dp_live_custom_secret_value_998877 and Bearer secret-token-123'
      );
      expect(sample).not.toContain('AIzaSyDUMMYKEY');
      expect(sample).not.toContain('AQ.AbCdEfGhIjKlMnOpQrStUv');
      expect(sample).not.toContain('dp_live_custom_secret_value_998877');
      expect(sample).not.toContain('secret-token-123');
    } finally {
      if (previousKey === undefined) delete process.env.DEPLOY_API_KEY;
      else process.env.DEPLOY_API_KEY = previousKey;
    }

    const entry = defaultObsStore.log(
      'info',
      'leetkob-llm',
      'sub-redact-test',
      'Model call finished',
      {
        model: 'deepseek-ai/deepseek-v4.1-flash-1017',
        sanitizedPrompt: 'Student Nguyen Van A MSSV 23120001 code',
        apiKey: 'sk-should-be-stripped-1234567890',
        studentAnonymousId: 'std-100',
        promptTokens: 120,
      }
    );
    expect(entry.meta?.sanitizedPrompt).toBeUndefined();
    expect(entry.meta?.apiKey).toBeUndefined();
    expect(entry.meta?.studentAnonymousId).toBeUndefined();
    expect(entry.meta?.promptTokens).toBe(120);
  });

  it('writes a matching warning log when a real judge completion breaches the SLO', () => {
    const subId = `slo-breach-${Date.now()}`;
    defaultObsStore.recordJudgeCompleted(subId, 75000, ['pass']);
    const alerts = defaultObsStore
      .getAlerts()
      .filter((a) => a.relatedId === subId);
    expect(alerts).toHaveLength(1);
    expect(alerts[0]!.rule).toBe('slo_judge_latency_breach');

    const logs = defaultObsStore.getLogs({ id: subId, level: 'warn' });
    expect(logs).toHaveLength(1);
    expect(logs[0]!.service).toBe('leetkob-alerts');
    expect(logs[0]!.meta?.rule).toBe('slo_judge_latency_breach');
  });

  it('supports querying structured logs and distributed trace spans by one id', async () => {
    const traceId = `trace-${Date.now()}`;
    const t0 = Date.now();
    defaultObsStore.log('info', 'leetkob-api', traceId, 'Submission accepted');
    defaultObsStore.recordSpan({
      traceId,
      parentSpanId: null,
      name: 'http.submit',
      service: 'leetkob-api',
      startTime: new Date(t0).toISOString(),
      endTime: new Date(t0 + 25).toISOString(),
      durationMs: 25,
      status: 'ok',
    });
    defaultObsStore.recordSpan({
      traceId,
      parentSpanId: null,
      name: 'model.call',
      service: 'leetkob-worker',
      startTime: new Date(t0 + 100).toISOString(),
      endTime: new Date(t0 + 450).toISOString(),
      durationMs: 350,
      status: 'ok',
      attributes: {
        model: 'deepseek-ai/deepseek-v4.1-flash-1017',
        promptTokens: 200,
        completionTokens: 50,
        costUsd: 0.000042,
      },
    });

    const logsRes = await request(app)
      .get(`/api/v1/obs/logs?id=${traceId}`)
      .set('Authorization', 'Bearer ops-readonly-token');
    expect(logsRes.status).toBe(200);
    expect(logsRes.body.items.length).toBeGreaterThanOrEqual(1);
    expect(logsRes.body.items[0].id).toBe(traceId);

    const traceRes = await request(app)
      .get(`/api/v1/obs/traces/${traceId}`)
      .set('Authorization', 'Bearer ops-readonly-token');
    expect(traceRes.status).toBe(200);
    expect(traceRes.body.spans).toHaveLength(2);
    expect(traceRes.body.spans[1].name).toBe('model.call');
    expect(traceRes.body.spans[1].attributes.model).toBe(
      'deepseek-ai/deepseek-v4.1-flash-1017'
    );
  });

  it('refuses test alert fire for read-only token and fires matching log for TA', async () => {
    const denied = await request(app)
      .post('/api/v1/obs/alerts/test-fire')
      .set('Authorization', 'Bearer ops-readonly-token')
      .send({ rule: 'slo_judge_latency_breach', observedValue: 75000 });
    expect(denied.status).toBe(403);

    const fired = await request(app)
      .post('/api/v1/obs/alerts/test-fire')
      .set('Authorization', 'Bearer ta-class-1')
      .send({ rule: 'slo_judge_latency_breach', observedValue: 75000 });
    expect(fired.status).toBe(201);
    expect(fired.body.status).toBe('firing');

    const alertsRes = await request(app)
      .get('/api/v1/obs/alerts')
      .set('Authorization', 'Bearer ops-readonly-token');
    expect(alertsRes.status).toBe(200);
    expect(
      alertsRes.body.items.some((a: { id: string }) => a.id === fired.body.id)
    ).toBe(true);

    const logsRes = await request(app)
      .get(`/api/v1/obs/logs?id=${fired.body.relatedId}`)
      .set('Authorization', 'Bearer ops-readonly-token');
    expect(logsRes.status).toBe(200);
    expect(logsRes.body.items.length).toBeGreaterThanOrEqual(1);
  });

  it('serves the /ops dashboard HTML page', async () => {
    const res = await request(app).get('/ops');
    expect(res.status).toBe(200);
    expect(res.text).toContain('LeeTKOB Ops');
  });
});
