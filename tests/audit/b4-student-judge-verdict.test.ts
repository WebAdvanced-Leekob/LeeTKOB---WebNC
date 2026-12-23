import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import request from 'supertest';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import app from '../../src/app.js';
import { runSandboxCode } from '../../src/sandbox/runner.js';
import { defaultDataStore } from '../../src/store/data-store.js';
import type { SandboxExecutionResult } from '../../src/types/sandbox.types.js';
import { judgeVerdictOf } from '../../src/utils/student-judge-view.js';
import { ACCEPTED, createLab, S2, submit } from './helpers.js';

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

/** Fakes `docker run` + `docker exec`: exec 0 compiles, exec N runs test N. */
function fakeDocker(tests: { stdout?: string; code: number }[]) {
  let exec = 0;
  mockSpawn.mockImplementation((_cmd: string, args: string[]) => {
    const child = new EventEmitter() as MockChild;
    child.stdin = new PassThrough();
    child.stdout = new PassThrough();
    child.stderr = new PassThrough();
    child.kill = vi.fn();
    const index = args[0] === 'exec' ? exec++ : -1;
    setTimeout(() => {
      const run = index > 0 ? tests[index - 1] : undefined;
      if (run?.stdout) child.stdout.write(run.stdout);
      child.stdout.end();
      child.stderr.end();
      child.emit('close', run ? run.code : 0);
    }, 5);
    return child;
  });
}

const THREE_TESTS = [
  { id: 'a', input: '1\n', expectedOutput: '1' },
  { id: 'b', input: '2\n', expectedOutput: '2' },
  { id: 'c', input: '3\n', expectedOutput: '3' },
];

beforeEach(() => {
  vi.clearAllMocks();
  mockExecSync.mockReturnValue(Buffer.from(''));
});

describe('B4: the runner records a verdict for every test (FAQ-02)', () => {
  it('marks the tests after a time-out as SKIPPED', async () => {
    // Exit code 152 = SIGXCPU, the CPU time limit.
    fakeDocker([{ stdout: '1', code: 0 }, { code: 152 }]);
    const result = await runSandboxCode({
      sourceCode: 'int main(){}',
      testCases: THREE_TESTS,
    });
    expect(result.status).toBe('TIME_LIMIT_EXCEEDED');
    expect(result.testResults?.map((t) => t.status)).toEqual([
      'ACCEPTED',
      'TIME_LIMIT_EXCEEDED',
      'SKIPPED',
    ]);
  });

  it('keeps running after a wrong answer, so each test has its own verdict', async () => {
    fakeDocker([
      { stdout: '9', code: 0 },
      { stdout: '2', code: 0 },
      { stdout: '3', code: 0 },
    ]);
    const result = await runSandboxCode({
      sourceCode: 'int main(){}',
      testCases: THREE_TESTS,
    });
    expect(result.status).toBe('WRONG_ANSWER');
    expect(result.testResults?.map((t) => t.status)).toEqual([
      'WRONG_ANSWER',
      'ACCEPTED',
      'ACCEPTED',
    ]);
  });
});

describe('B4: judge verdict names follow the FAQ', () => {
  it.each([
    [{ compileSuccess: false, status: 'RUNTIME_ERROR' }, 'CE'],
    [{ compileSuccess: true, status: 'ACCEPTED' }, 'AC'],
    [{ compileSuccess: true, status: 'WRONG_ANSWER' }, 'WA'],
    [{ compileSuccess: true, status: 'TIME_LIMIT_EXCEEDED' }, 'TLE'],
    [{ compileSuccess: true, status: 'MEMORY_LIMIT_EXCEEDED' }, 'MLE'],
    [{ compileSuccess: true, status: 'RUNTIME_ERROR' }, 'RE'],
    [{ compileSuccess: true, status: 'OUTPUT_LIMIT_EXCEEDED' }, 'RE'],
    [{ compileSuccess: true, status: 'SECURITY_VIOLATION' }, 'RE'],
  ] as const)('%j → %s', (partial, expected) => {
    expect(judgeVerdictOf({ ...ACCEPTED, ...partial })).toBe(expected);
  });
});

describe('B4: the student sees the judge verdict, never the test data', () => {
  const TLE_RESULT: SandboxExecutionResult = {
    ...ACCEPTED,
    status: 'TIME_LIMIT_EXCEEDED',
    passedTests: 1,
    totalTests: 3,
    stdout: 'PROGRAM-STDOUT',
    stderr: 'PROGRAM-STDERR',
    testResults: [
      { status: 'ACCEPTED', cpuTimeMs: 4 },
      { status: 'TIME_LIMIT_EXCEEDED', cpuTimeMs: 1000 },
      { status: 'SKIPPED', cpuTimeMs: 0 },
    ],
  };
  const EXPECTED_VIEW = {
    compileSuccess: true,
    passedTests: 1,
    totalTests: 3,
    judgeVerdict: 'TLE',
    testResults: [
      { test: 1, judgeVerdict: 'AC' },
      { test: 2, judgeVerdict: 'TLE' },
      { test: 3, judgeVerdict: 'SKIPPED' },
    ],
  };

  async function judgedSubmission(result: SandboxExecutionResult) {
    const labId = await createLab({ testCases: THREE_TESTS });
    const sub = await submit(labId, S2, 'int main(){}');
    const submissionId = sub.body.submissionId as string;
    defaultDataStore.completeSubmission(submissionId, result, []);
    return { labId, submissionId };
  }

  function expectNoTestData(body: unknown) {
    const json = JSON.stringify(body);
    for (const leak of [
      'PROGRAM-STDOUT',
      'PROGRAM-STDERR',
      '"testId"',
      '"input"',
      '"expectedOutput"',
      '"cpuTimeMs"',
      '"verdict":',
    ]) {
      expect(json).not.toContain(leak);
    }
  }

  it('shows the overall and per-test verdicts on the submission status', async () => {
    const { submissionId } = await judgedSubmission(TLE_RESULT);
    const res = await request(app)
      .get(`/api/v1/submissions/${submissionId}`)
      .set('Authorization', S2);
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      submissionId,
      status: 'completed',
      ...EXPECTED_VIEW,
    });
    expectNoTestData(res.body);
  });

  it('shows the same verdicts in the student submission list and the live stream', async () => {
    const { labId, submissionId } = await judgedSubmission(TLE_RESULT);
    const list = await request(app)
      .get(`/api/v1/classes/class-1/labs/${labId}/submissions`)
      .set('Authorization', S2);
    expect(list.status).toBe(200);
    expect(list.body.items).toHaveLength(1);
    expect(list.body.items[0]).toMatchObject(EXPECTED_VIEW);
    expectNoTestData(list.body);

    const stream = await request(app)
      .get(`/api/v1/submissions/${submissionId}/stream`)
      .set('Authorization', S2);
    expect(stream.text).toContain('event: status');
    const data = JSON.parse(
      stream.text
        .split('\n')
        .find((line) => line.startsWith('data: '))!
        .slice(6)
    );
    expect(data).toMatchObject(EXPECTED_VIEW);
    expectNoTestData(data);
  });

  it('reports CE with the compiler message and no per-test list', async () => {
    const { submissionId } = await judgedSubmission({
      ...ACCEPTED,
      compileSuccess: false,
      compileOutput: "solution.cpp:1: error: 'foo' was not declared",
      status: 'RUNTIME_ERROR',
      passedTests: 0,
      totalTests: 3,
    });
    const res = await request(app)
      .get(`/api/v1/submissions/${submissionId}`)
      .set('Authorization', S2);
    expect(res.body).toMatchObject({
      judgeVerdict: 'CE',
      compileSuccess: false,
      compileOutput: expect.stringContaining('was not declared'),
    });
    expect(res.body).not.toHaveProperty('testResults');
  });
});
