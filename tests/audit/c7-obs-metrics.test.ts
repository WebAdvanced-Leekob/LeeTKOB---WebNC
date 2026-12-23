import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import request from 'supertest';
import { afterEach, describe, expect, it } from 'vitest';
import app from '../../src/app.js';
import {
  defaultObsStore,
  ObservabilityStore,
} from '../../src/observability/obs-store.js';

const extra = {
  queueDepth: 0,
  oldestQueuedAgeMs: 0,
  oldestUnfinishedAgeMs: 0,
  costCapUsd: null,
  totalSpendUsd: 0,
};

const tmpDirs: string[] = [];
afterEach(() => {
  for (const dir of tmpDirs.splice(0)) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe('C7: the error rate counts server errors only', () => {
  it('reports 5xx as the error rate and 4xx apart', () => {
    const store = new ObservabilityStore();
    const send = (status: number) =>
      store.recordHttpEvent({
        method: 'GET',
        path: '/x',
        status,
        durationMs: 1,
      });
    [200, 200, 404, 403, 500].forEach(send);
    const { http } = store.getSummary(extra);
    expect(http).toMatchObject({
      totalRequests: 5,
      requestsPerMinute: 5,
      errorCount5xx: 1,
      errorCount4xx: 2,
      errorRatePct: 20,
      clientErrorRatePct: 40,
      last5m: { requests: 5, errors5xx: 1, errors4xx: 2, errorRatePct: 20 },
    });
  });
});

describe('C7: request metrics do not depend on the raw-event cap', () => {
  it('keeps counting past 500 kept events', () => {
    const store = new ObservabilityStore();
    for (let i = 0; i < 2500; i++) {
      store.recordHttpEvent({
        method: 'GET',
        path: '/x',
        status: 200,
        durationMs: 1,
      });
    }
    expect(store.getSummary(extra).http.totalRequests).toBe(2500);
    expect(store.getSummary(extra).http.requestsPerMinute).toBe(2500);
  });

  it('writes requests in batches, not one file write per request', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'obs-c7-'));
    tmpDirs.push(dir);
    const file = path.join(dir, 'obs.json');
    const store = new ObservabilityStore(file);
    for (let i = 0; i < 20; i++) {
      store.recordHttpEvent({
        method: 'GET',
        path: '/x',
        status: 200,
        durationMs: 1,
      });
    }
    expect(fs.existsSync(file)).toBe(false);
    store.flushMetrics();
    expect(
      new ObservabilityStore(file).getSummary(extra).http.totalRequests
    ).toBe(20);
  });
});

describe('C7: the dashboard has a time series', () => {
  it('returns 30 one-minute rows with requests, judged submissions and queue samples', () => {
    const store = new ObservabilityStore();
    store.recordHttpEvent({
      method: 'POST',
      path: '/x',
      status: 202,
      durationMs: 1,
    });
    store.recordJudgeCompleted('sub-1', 70_000, ['pass']);
    store.flushMetrics({ depth: 7, oldestUnfinishedAgeMs: 42_000 });
    const { timeseries } = store.getSummary(extra);
    expect(timeseries).toHaveLength(30);
    // Totals over the series, so a minute boundary between the calls cannot
    // move the numbers to the previous row and fail the test.
    const sum = (k: 'requests' | 'judged' | 'sloBreaches') =>
      timeseries.reduce((a, r) => a + r[k], 0);
    const max = (
      k: 'maxResultLatencyMs' | 'maxQueueDepth' | 'maxOldestUnfinishedAgeMs'
    ) => Math.max(...timeseries.map((r) => r[k]));
    expect([sum('requests'), sum('judged'), sum('sloBreaches')]).toEqual([
      1, 1, 1,
    ]);
    expect([
      max('maxResultLatencyMs'),
      max('maxQueueDepth'),
      max('maxOldestUnfinishedAgeMs'),
    ]).toEqual([70_000, 7, 42_000]);
    expect(
      timeseries.slice(-2).some((r) => r.requests === 1 && r.judged === 1)
    ).toBe(true);
  });
});

describe('C7: health checks are not traffic', () => {
  it('does not meter /healthz or /version', async () => {
    const before = defaultObsStore.getSummary(extra).http.totalRequests;
    await request(app).get('/healthz');
    await request(app).get('/version');
    expect(defaultObsStore.getSummary(extra).http.totalRequests).toBe(before);
    await request(app).get('/api/v1/auth/me');
    expect(defaultObsStore.getSummary(extra).http.totalRequests).toBe(
      before + 1
    );
  });

  it('shows the oldest unfinished job on the dashboard page', () => {
    const js = fs.readFileSync(
      path.resolve(__dirname, '../../public/ops.js'),
      'utf8'
    );
    expect(js).toContain('oldestUnfinishedAgeMs');
    expect(js).toContain('renderSeries');
  });
});
