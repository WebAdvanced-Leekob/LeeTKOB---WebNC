import { randomUUID } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import {
  defaultObsStore,
  ObservabilityStore,
} from '../../src/observability/obs-store.js';
import { JudgeWorker } from '../../src/queue/judge-worker.js';
import { SubmissionQueue } from '../../src/queue/submission-queue.js';
import { runSandboxCode } from '../../src/sandbox/runner.js';
import { DataStore } from '../../src/store/data-store.js';

vi.mock('../../src/sandbox/runner.js', () => ({ runSandboxCode: vi.fn() }));

describe('A5: the SLO counts queue wait, and a queue-age alert fires while it happens', () => {
  it('measures the SLO from submission to verdict, separately from judge time', () => {
    const obs = new ObservabilityStore();
    obs.clear();
    // 3.5 s of judging after 270 s in the queue: the student waited 273.5 s.
    obs.recordJudgeCompleted('sub-slow', 273_500, ['pass'], 3_500);
    const summary = obs.getSummary({
      queueDepth: 0,
      oldestQueuedAgeMs: 0,
      costCapUsd: null,
      totalSpendUsd: 0,
    });
    expect(summary.judge.p95Ms).toBe(3_500);
    expect(summary.slo.observedP95Ms).toBe(273_500);
    expect(summary.slo.status).toBe('breached');
    const alerts = obs.getAlerts().filter((a) => a.relatedId === 'sub-slow');
    expect(alerts).toHaveLength(1);
    expect(alerts[0]!.rule).toBe('slo_judge_latency_breach');
  });

  it('fires the queue-age alert once, resolves it once, and logs both transitions', () => {
    const obs = new ObservabilityStore();
    obs.clear();
    expect(obs.evaluateQueueAge(5_000, 3)).toBeNull();
    const firing = obs.evaluateQueueAge(75_000, 40);
    expect(firing?.status).toBe('firing');
    expect(firing?.rule).toBe('queue_oldest_job_age_breach');
    // Still breached: no duplicate alert.
    expect(obs.evaluateQueueAge(120_000, 20)).toBeNull();
    const resolved = obs.evaluateQueueAge(0, 0);
    expect(resolved?.status).toBe('resolved');
    expect(resolved?.relatedId).toBe(firing?.id);

    const logs = obs.getLogs({ service: 'leetkob-alerts', limit: 10 });
    expect(logs.map((l) => l.meta?.status).sort()).toEqual([
      'firing',
      'resolved',
    ]);
  });

  it('counts a job left in processing as unfinished for the queue-age alert', async () => {
    const queue = new SubmissionQueue();
    const job = {
      submissionId: randomUUID(),
      labId: 'lab',
      studentAnonymousId: 'std',
      sourceCode: 'int main(){}',
      testCases: [],
    };
    await queue.enqueue(job);
    await queue.dequeue(); // now 'processing', no result: what a dead worker leaves
    const metrics = queue.getQueueMetrics();
    expect(metrics.depth).toBe(0);
    expect(metrics.unfinishedCount).toBe(1);
  });

  it('records the queue wait of a real worker run in the SLO latency', async () => {
    vi.mocked(runSandboxCode).mockResolvedValue({
      compileSuccess: true,
      compileOutput: '',
      status: 'WRONG_ANSWER',
      passedTests: 0,
      totalTests: 1,
      cpuTimeMs: 1,
      memoryKb: 1024,
      stdout: '',
      stderr: '',
    });
    const store = new DataStore();
    const queue = new SubmissionQueue();
    const worker = new JudgeWorker(queue, store);
    const lab = store.createLab({
      id: randomUUID(),
      classId: 'class-1',
      title: 'SLO lab',
      statement: 'x',
      testCases: [{ id: 't1', input: '', expectedOutput: 'OK' }],
      constraints: [],
    });
    const job = {
      submissionId: randomUUID(),
      labId: lab.id,
      studentAnonymousId: 'std',
      sourceCode: 'int main(){}',
      testCases: lab.testCases,
    };
    store.createSubmission(job);
    await queue.enqueue(job);
    // The API accepted it 90 s ago.
    defaultObsStore.markEnqueued(
      job.submissionId,
      new Date(Date.now() - 90_000).toISOString()
    );
    worker.start();
    await worker.processNext();
    worker.stop();

    const alert = defaultObsStore
      .getAlerts()
      .find((a) => a.relatedId === job.submissionId);
    expect(alert?.rule).toBe('slo_judge_latency_breach');
    expect(alert?.observedValue).toBeGreaterThanOrEqual(90_000);
  });
});
