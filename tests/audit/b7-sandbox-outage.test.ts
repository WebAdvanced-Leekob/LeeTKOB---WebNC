import { randomUUID } from 'node:crypto';
import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as constraintAdapter from '../../src/engine/constraint-adapter.js';
import { defaultObsStore } from '../../src/observability/obs-store.js';
import { JudgeWorker } from '../../src/queue/judge-worker.js';
import { SubmissionQueue } from '../../src/queue/submission-queue.js';
import * as sandboxRunner from '../../src/sandbox/runner.js';
import { DataStore } from '../../src/store/data-store.js';
import type { SandboxExecutionResult } from '../../src/types/sandbox.types.js';

const { mockExecSync, mockSpawn } = vi.hoisted(() => ({
  mockExecSync: vi.fn(),
  mockSpawn: vi.fn(),
}));
vi.mock('child_process', () => ({ execSync: mockExecSync, spawn: mockSpawn }));

type MockChild = EventEmitter & {
  stdin: PassThrough;
  stdout: PassThrough;
  stderr: PassThrough;
  kill: ReturnType<typeof vi.fn>;
};

interface FakeStep {
  code: number;
  stdout?: string;
  stderr?: string;
}

/** Fakes the docker CLI: `run` starts the container, then each `exec` in order. */
function fakeDocker(run: FakeStep, execs: FakeStep[] = []) {
  let exec = 0;
  mockSpawn.mockImplementation((_cmd: string, args: string[]) => {
    const child = new EventEmitter() as MockChild;
    child.stdin = new PassThrough();
    child.stdout = new PassThrough();
    child.stderr = new PassThrough();
    child.kill = vi.fn();
    const step = args[0] === 'run' ? run : execs[exec++];
    setTimeout(() => {
      if (step?.stdout) child.stdout.write(step.stdout);
      if (step?.stderr) child.stderr.write(step.stderr);
      child.stdout.end();
      child.stderr.end();
      child.emit('close', step ? step.code : 0);
    }, 5);
    return child;
  });
}

const TESTS = [{ id: 't1', input: '', expectedOutput: 'OK' }];
const DAEMON = 'Error response from daemon: container is not running';

beforeEach(() => {
  vi.clearAllMocks();
  mockExecSync.mockReturnValue(Buffer.from(''));
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('B7: the runner tells a sandbox outage apart from a judged result', () => {
  it('flags Docker being unavailable, still failing closed without running code', async () => {
    mockExecSync.mockImplementation(() => {
      throw new Error('Cannot connect to the Docker daemon');
    });
    const result = await sandboxRunner.runSandboxCode({
      sourceCode: 'int main(){}',
      testCases: TESTS,
    });
    expect(result.compileSuccess).toBe(false);
    expect(result.infrastructureError).toContain('Docker daemon');
    expect(mockSpawn).not.toHaveBeenCalled();
  });

  it('flags a container that cannot start (e.g. missing sandbox image)', async () => {
    fakeDocker({ code: 125, stderr: 'Unable to find image leetkob-sandbox' });
    const result = await sandboxRunner.runSandboxCode({
      sourceCode: 'int main(){}',
      testCases: TESTS,
    });
    expect(result.infrastructureError).toMatch(
      /Failed to start sandbox container.*Unable to find image/
    );
  });

  it('flags docker exec failing at the compile step (exit 125)', async () => {
    fakeDocker({ code: 0 }, [{ code: 125, stderr: DAEMON }]);
    const result = await sandboxRunner.runSandboxCode({
      sourceCode: 'int main(){}',
      testCases: TESTS,
    });
    expect(result.infrastructureError).toContain('docker exec failed');
  });

  it('keeps a real compile error a CE even when g++ quotes daemon-like text from the code', async () => {
    fakeDocker({ code: 0 }, [{ code: 1, stderr: `error: ${DAEMON}` }]);
    const result = await sandboxRunner.runSandboxCode({
      sourceCode: `int main(){ "${DAEMON}" }`,
      testCases: TESTS,
    });
    expect(result.compileSuccess).toBe(false);
    expect(result.infrastructureError).toBeUndefined();
  });

  it('never lets the program trigger a retry through its exit code or output', async () => {
    fakeDocker({ code: 0 }, [
      { code: 0 },
      { code: 125, stderr: DAEMON, stdout: DAEMON },
    ]);
    const result = await sandboxRunner.runSandboxCode({
      sourceCode: 'int main(){ return 125; }',
      testCases: TESTS,
    });
    expect(result.status).toBe('RUNTIME_ERROR');
    expect(result.infrastructureError).toBeUndefined();
  });
});

describe('B7: the worker re-queues instead of storing an outage as a mark', () => {
  const accepted: SandboxExecutionResult = {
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
  const outage: SandboxExecutionResult = {
    ...accepted,
    compileSuccess: false,
    status: 'RUNTIME_ERROR',
    passedTests: 0,
    infrastructureError: 'Docker daemon is not available.',
  };

  function setup(options = { sandboxRetryBaseMs: 40, sandboxRetryMaxMs: 100 }) {
    const store = new DataStore();
    const queue = new SubmissionQueue();
    const worker = new JudgeWorker(queue, store, options);
    const lab = store.createLab({
      id: randomUUID(),
      classId: 'class-1',
      title: 'Outage',
      statement: 'Print OK.',
      testCases: TESTS,
      constraints: [
        { id: 'C1', type: 'semantic', description: 'x', deduction: 1 },
      ],
    });
    const job = {
      submissionId: randomUUID(),
      labId: lab.id,
      studentAnonymousId: 'anon-b7',
      sourceCode: 'int main(){}',
      testCases: TESTS,
    };
    store.createSubmission(job);
    const engine = vi
      .spyOn(constraintAdapter, 'evaluateSubmissionWithEngine')
      .mockResolvedValue([]);
    return { store, queue, worker, job, engine };
  }

  it('puts the job back, stores nothing, and judges it once the sandbox is back', async () => {
    const { store, queue, worker, job, engine } = setup();
    const run = vi
      .spyOn(sandboxRunner, 'runSandboxCode')
      .mockResolvedValueOnce(outage)
      .mockResolvedValue(accepted);
    await queue.enqueue(job);
    const receivedAt = new Date(Date.now() - 5000).toISOString();
    defaultObsStore.markEnqueued(job.submissionId, receivedAt);
    worker.start();

    expect(await worker.processNext()).toBe(false);
    expect(await queue.getStatus(job.submissionId)).toBe('queued');
    expect(await queue.getResults(job.submissionId)).toEqual([]);
    expect(store.getSubmission(job.submissionId)?.result).toBeNull();
    expect(engine).not.toHaveBeenCalled();
    expect(queue.getQueueMetrics().unfinishedCount).toBe(1);
    const logs = defaultObsStore.getLogs({ id: job.submissionId });
    expect(logs[0]).toMatchObject({
      level: 'error',
      message: 'Sandbox unavailable: submission re-queued, not judged',
    });

    // During the backoff the worker does not even take the job.
    expect(await worker.processNext()).toBe(false);
    expect(run).toHaveBeenCalledTimes(1);

    await new Promise((resolve) => setTimeout(resolve, 60));
    expect(await worker.processNext()).toBe(true);
    expect(run).toHaveBeenCalledTimes(2);
    expect(await queue.getResults(job.submissionId)).toHaveLength(1);
    expect(store.getSubmission(job.submissionId)?.result?.status).toBe(
      'ACCEPTED'
    );
    // Both attempts measure the wait from the original receipt time (SLO).
    const waits = defaultObsStore
      .getTraceById(job.submissionId)
      .filter((span) => span.name === 'queue.wait');
    expect(waits.map((span) => span.startTime)).toEqual([
      receivedAt,
      receivedAt,
    ]);
  });

  it('doubles the wait for each outage in a row, up to the maximum', async () => {
    const { queue, worker, job } = setup({
      sandboxRetryBaseMs: 10,
      sandboxRetryMaxMs: 25,
    });
    vi.spyOn(sandboxRunner, 'runSandboxCode').mockResolvedValue(outage);
    await queue.enqueue(job);
    worker.start();
    for (let attempt = 0; attempt < 3; attempt += 1) {
      await vi.waitFor(async () => {
        expect(await worker.processNext()).toBe(false);
        expect(
          defaultObsStore.getLogs({ id: job.submissionId, level: 'error' })
        ).toHaveLength(attempt + 1);
      });
    }
    const delays = defaultObsStore
      .getLogs({ id: job.submissionId, level: 'error' })
      .reverse()
      .map((entry) => entry.meta?.retryInMs);
    expect(delays).toEqual([10, 20, 25]);
  });

  it('lets startAndDrain wait out a short outage instead of leaving the job queued', async () => {
    const { store, queue, worker, job } = setup({
      sandboxRetryBaseMs: 20,
      sandboxRetryMaxMs: 20,
    });
    vi.spyOn(sandboxRunner, 'runSandboxCode')
      .mockResolvedValueOnce(outage)
      .mockResolvedValue(accepted);
    await queue.enqueue(job);
    await worker.startAndDrain();
    expect(await queue.getStatus(job.submissionId)).toBe('completed');
    expect(store.getSubmission(job.submissionId)?.result?.status).toBe(
      'ACCEPTED'
    );
  });
});
