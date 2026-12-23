import { randomUUID } from 'node:crypto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { evaluateSubmissionWithEngine } from '../../src/engine/constraint-adapter.js';
import { JudgeWorker } from '../../src/queue/judge-worker.js';
import { SubmissionQueue } from '../../src/queue/submission-queue.js';
import {
  MAX_WORKER_CONCURRENCY,
  resolveWorkerConcurrency,
} from '../../src/queue/worker-concurrency.js';
import { runSandboxCode } from '../../src/sandbox/runner.js';
import { DataStore } from '../../src/store/data-store.js';
import type { SandboxExecutionResult } from '../../src/types/sandbox.types.js';

vi.mock('../../src/sandbox/runner.js', () => ({ runSandboxCode: vi.fn() }));
vi.mock('../../src/engine/constraint-adapter.js', () => ({
  evaluateSubmissionWithEngine: vi.fn(),
}));

const result: SandboxExecutionResult = {
  compileSuccess: true,
  compileOutput: '',
  status: 'ACCEPTED',
  passedTests: 1,
  totalTests: 1,
  cpuTimeMs: 1,
  memoryKb: 1024,
  stdout: 'OK',
  stderr: '',
};

describe('B3: WORKER_CONCURRENCY', () => {
  it.each([
    [undefined, 1],
    ['', 1],
    ['  ', 1],
    ['3', 3],
    [' 4 ', 4],
    ['0', 1],
    ['-2', 1],
    ['2.5', 1],
    ['abc', 1],
    ['50', MAX_WORKER_CONCURRENCY],
  ])('reads %j as %i lane(s)', (raw, expected) => {
    expect(
      resolveWorkerConcurrency(
        raw === undefined ? {} : { WORKER_CONCURRENCY: raw }
      )
    ).toBe(expected);
  });
});

describe('B3: one worker judges several submissions at once', () => {
  afterEach(() => {
    vi.resetAllMocks();
  });

  it('runs up to N sandboxes in parallel, never the same job twice', async () => {
    const store = new DataStore();
    const queue = new SubmissionQueue();
    const worker = new JudgeWorker(queue, store, { concurrency: 3 });
    const lab = store.createLab({
      id: randomUUID(),
      classId: 'class-1',
      title: 'Burst',
      statement: 'Print OK.',
      testCases: [{ id: 'tc1', input: '', expectedOutput: 'OK' }],
      constraints: [],
    });
    const jobs = [1, 2, 3, 4].map((n) => ({
      submissionId: randomUUID(),
      labId: lab.id,
      studentAnonymousId: `anon-${n}`,
      sourceCode: `// job ${n}`,
      testCases: lab.testCases,
    }));
    for (const job of jobs) {
      store.createSubmission(job);
      await queue.enqueue(job);
    }
    vi.mocked(evaluateSubmissionWithEngine).mockResolvedValue([]);
    const finishers: (() => void)[] = [];
    vi.mocked(runSandboxCode).mockImplementation(
      () =>
        new Promise((resolve) => {
          finishers.push(() => resolve(result));
        })
    );

    worker.start();
    const running = [
      worker.processNext(),
      worker.processNext(),
      worker.processNext(),
    ];
    await vi.waitFor(() => expect(runSandboxCode).toHaveBeenCalledTimes(3));
    // All lanes are busy: a fourth call does not start another sandbox.
    expect(await worker.processNext()).toBe(false);
    expect(
      vi
        .mocked(runSandboxCode)
        .mock.calls.map(([input]) => input.sourceCode)
        .sort()
    ).toEqual(['// job 1', '// job 2', '// job 3']);

    for (const finish of finishers.splice(0)) finish();
    expect(await Promise.all(running)).toEqual([true, true, true]);
    for (const job of jobs.slice(0, 3)) {
      expect(await queue.getResults(job.submissionId)).toHaveLength(1);
      expect(store.getSubmission(job.submissionId)?.status).toBe('completed');
    }

    const fourth = worker.processNext();
    await vi.waitFor(() => expect(runSandboxCode).toHaveBeenCalledTimes(4));
    finishers.splice(0)[0]();
    expect(await fourth).toBe(true);
    expect(await queue.getResults(jobs[3].submissionId)).toHaveLength(1);
    expect(await worker.processNext()).toBe(false);
  });
});

describe('B3: worker.ts starts one drain loop per lane', () => {
  const originalListeners = {
    SIGINT: process.listeners('SIGINT'),
    SIGTERM: process.listeners('SIGTERM'),
  };

  afterEach(() => {
    for (const signal of ['SIGINT', 'SIGTERM'] as const) {
      for (const listener of process.listeners(signal)) {
        if (!originalListeners[signal].includes(listener)) {
          process.removeListener(signal, listener);
        }
      }
    }
    delete process.env.WORKER_CONCURRENCY;
    vi.doUnmock('../../src/queue/judge-worker.js');
    vi.doUnmock('../../src/queue/submission-queue.js');
    vi.useRealTimers();
    vi.resetModules();
  });

  it('keeps WORKER_CONCURRENCY loops busy and restarts a lane that found the queue empty', async () => {
    vi.useFakeTimers();
    vi.resetModules();
    const pending: ((more: boolean) => void)[] = [];
    const worker = {
      start: vi.fn(),
      stop: vi.fn(),
      processNext: vi.fn(
        () => new Promise<boolean>((resolve) => pending.push(resolve))
      ),
    };
    vi.doMock('../../src/queue/judge-worker.js', () => ({
      defaultJudgeWorker: worker,
    }));
    vi.doMock('../../src/queue/submission-queue.js', () => ({
      defaultSubmissionQueue: { requeueStalled: vi.fn(async () => 0) },
    }));
    process.env.WORKER_CONCURRENCY = '3';

    await import('../../src/worker.js');
    expect(worker.start).toHaveBeenCalledWith(3);
    await vi.advanceTimersByTimeAsync(1500);
    expect(worker.processNext).toHaveBeenCalledTimes(3);

    pending[0](false);
    await vi.advanceTimersByTimeAsync(500);
    expect(worker.processNext).toHaveBeenCalledTimes(4);

    const handler = process
      .listeners('SIGTERM')
      .find((listener) => !originalListeners.SIGTERM.includes(listener));
    expect(handler).toBeDefined();
    handler!('SIGTERM');
    expect(worker.stop).toHaveBeenCalledOnce();
    for (const resolve of pending) resolve(true);
    await vi.advanceTimersByTimeAsync(1500);
    expect(worker.processNext).toHaveBeenCalledTimes(4);
    expect(vi.getTimerCount()).toBe(0);
  });
});
