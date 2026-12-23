import type {
  ExecutionStatus,
  SandboxExecutionResult,
} from '../types/sandbox.types.js';

/** The judge verdicts named in docs/FAQ.md (glossary, FAQ-02, FAQ-04, FAQ-05). */
export type JudgeVerdict = 'AC' | 'WA' | 'TLE' | 'MLE' | 'RE' | 'CE';

const VERDICT_BY_STATUS: Record<ExecutionStatus, JudgeVerdict> = {
  ACCEPTED: 'AC',
  WRONG_ANSWER: 'WA',
  TIME_LIMIT_EXCEEDED: 'TLE',
  MEMORY_LIMIT_EXCEEDED: 'MLE',
  // FAQ-05: output over 1 MB per test is `RE`; a blocked process usually ends as `RE`.
  OUTPUT_LIMIT_EXCEEDED: 'RE',
  SECURITY_VIOLATION: 'RE',
  RUNTIME_ERROR: 'RE',
};

export function judgeVerdictOf(result: SandboxExecutionResult): JudgeVerdict {
  if (!result.compileSuccess) return 'CE';
  return VERDICT_BY_STATUS[result.status] ?? 'RE';
}

export interface StudentTestResult {
  /** Position of the test in the lab (from 1); the test id is not shown. */
  test: number;
  judgeVerdict: JudgeVerdict | 'SKIPPED';
}

/**
 * FAQ-02 + FAQ-08 allowlist of what a student may see of a judge result:
 * the overall verdict and each test's verdict, never test input, expected
 * output, program stdout/stderr, or anything from the constraint review.
 */
export function studentJudgeView(result: SandboxExecutionResult): {
  compileSuccess: boolean;
  compileOutput: string;
  passedTests: number;
  totalTests: number;
  judgeVerdict: JudgeVerdict;
  testResults?: StudentTestResult[];
} {
  return {
    compileSuccess: result.compileSuccess,
    compileOutput: result.compileOutput,
    passedTests: result.passedTests,
    totalTests: result.totalTests,
    judgeVerdict: judgeVerdictOf(result),
    ...(result.compileSuccess && Array.isArray(result.testResults)
      ? {
          testResults: result.testResults.map((test, index) => ({
            test: index + 1,
            judgeVerdict:
              test.status === 'SKIPPED'
                ? 'SKIPPED'
                : (VERDICT_BY_STATUS[test.status] ?? 'RE'),
          })),
        }
      : {}),
  };
}
