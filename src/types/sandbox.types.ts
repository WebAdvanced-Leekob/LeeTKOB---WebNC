/**
 * Sandbox & Queue Interface Contracts (Member 1 - Sandbox & Queue)
 * CSC13114 - LeeTKOB PA#3
 */

export interface SandboxLimits {
  cpuTimeLimitMs: number;
  wallClockLimitMs: number;
  memoryLimitMb: number;
  outputLimitKb: number;
  pidsLimit: number;
}

export interface TestCase {
  id: string;
  input: string;
  expectedOutput: string;
}

export interface SubmissionJob {
  submissionId: string;
  labId: string;
  studentAnonymousId: string;
  sourceCode: string;
  testCases: TestCase[];
  limits?: SandboxLimits;
}

export type ExecutionStatus =
  | 'ACCEPTED'
  | 'WRONG_ANSWER'
  | 'TIME_LIMIT_EXCEEDED'
  | 'MEMORY_LIMIT_EXCEEDED'
  | 'OUTPUT_LIMIT_EXCEEDED'
  | 'RUNTIME_ERROR'
  | 'SECURITY_VIOLATION';

/** SKIPPED: not run because an earlier test ended the run (TLE, MLE, RE…). */
export type TestRunStatus = ExecutionStatus | 'SKIPPED';

/** Outcome of one test, in the lab's test order. Never holds input or output. */
export interface TestRunResult {
  status: TestRunStatus;
  cpuTimeMs: number;
}

export interface SandboxExecutionResult {
  compileSuccess: boolean;
  compileOutput: string;
  status: ExecutionStatus;
  passedTests: number;
  totalTests: number;
  cpuTimeMs: number;
  memoryKb: number;
  stdout: string;
  stderr: string;
  /** Per-test outcomes (FAQ-02); absent when no test ran (compile error, no tests). */
  testResults?: TestRunResult[];
  /**
   * Set when the sandbox itself failed and nothing was judged. The worker
   * re-queues the job instead of storing this as the student's result.
   */
  infrastructureError?: string;
}
