import { describe, expect, it } from 'vitest';
import { MAX_SOURCE_CODE_BYTES } from '../../src/routes/submissions.js';
import {
  DEFAULT_SANDBOX_LIMITS,
  isDockerAvailable,
  resolveSandboxLimits,
  runSandboxCode,
  STORED_OUTPUT_LIMIT_CHARS,
} from '../../src/sandbox/runner.js';
import { defaultDataStore } from '../../src/store/data-store.js';
import { expectProblem } from './c-helpers.js';
import { createLab, S1, submit } from './helpers.js';

describe('C2: FAQ-05 default limits', () => {
  it('uses CPU 1 s, wall 3 s, 256 MB, 16 processes and 1 MB of output', () => {
    expect(DEFAULT_SANDBOX_LIMITS).toEqual({
      cpuTimeLimitMs: 1000,
      wallClockLimitMs: 3000,
      memoryLimitMb: 256,
      outputLimitKb: 1024,
      pidsLimit: 16,
    });
  });

  it('derives the wall time from the CPU limit (3x) unless it is given', () => {
    expect(
      resolveSandboxLimits({ cpuTimeLimitMs: 2000 }).wallClockLimitMs
    ).toBe(6000);
    expect(
      resolveSandboxLimits({ cpuTimeLimitMs: 2000, wallClockLimitMs: 2500 })
        .wallClockLimitMs
    ).toBe(2500);
  });
});

describe('C2: code over 64 KB is refused at submit (FAQ-05)', () => {
  it('accepts exactly 64 KB and refuses one byte more without recording it', async () => {
    const labId = await createLab();
    const ok = await submit(labId, S1, 'x'.repeat(MAX_SOURCE_CODE_BYTES));
    expect(ok.status).toBe(202);

    const before = defaultDataStore.getSubmissionsByLab(labId).length;
    const tooBig = await submit(
      labId,
      S1,
      'x'.repeat(MAX_SOURCE_CODE_BYTES + 1)
    );
    expectProblem(tooBig, 413, 'source-code-too-large');
    expect(defaultDataStore.getSubmissionsByLab(labId)).toHaveLength(before);
  });

  it('counts bytes, not characters', async () => {
    const labId = await createLab();
    // 'ă' is 2 bytes in UTF-8: 32 769 characters = 65 538 bytes.
    const res = await submit(labId, S1, 'ă'.repeat(32_769));
    expectProblem(res, 413, 'source-code-too-large');
  });
});

describe.skipIf(!isDockerAvailable())(
  'C2: defaults enforced in the sandbox',
  () => {
    const oneTest = [{ id: 't1', input: '', expectedOutput: 'ok' }];

    it('gives TLE after 1 s of CPU with the default limits', async () => {
      const result = await runSandboxCode({
        sourceCode: 'int main(){volatile unsigned long x=0;for(;;)x++;}',
        testCases: oneTest,
      });
      expect(result.compileSuccess).toBe(true);
      expect(result.status).toBe('TIME_LIMIT_EXCEEDED');
    });

    it('allows 900 KB of output but stops at 1 MB, and stores at most 64 K characters', async () => {
      const program = (n: number) =>
        `#include <cstdio>\nint main(){for(int i=0;i<${n};i++)putchar('x');}`;
      const under = await runSandboxCode({
        sourceCode: program(900_000),
        testCases: oneTest,
      });
      expect(under.status).toBe('WRONG_ANSWER');
      expect(under.stdout.length).toBeLessThanOrEqual(
        STORED_OUTPUT_LIMIT_CHARS + 40
      );

      const over = await runSandboxCode({
        sourceCode: program(2_000_000),
        testCases: oneTest,
      });
      expect(over.status).toBe('OUTPUT_LIMIT_EXCEEDED');
    });
  }
);
