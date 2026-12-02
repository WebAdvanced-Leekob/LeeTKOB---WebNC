import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  applyGuardrails,
  validateModelOutput,
  withTimeout,
} from '../../src/checker/guardrails.js';
import { evaluateSemanticWithLlm } from '../../src/checker/llm-client.js';
import type { ConstraintDefinition } from '../../src/types/constraint.types.js';

describe('Guardrails & First Limits (Criterion 5 — 10 points)', () => {
  const semanticConstraint: ConstraintDefinition = {
    id: 'C_SEMANTIC_01',
    description: 'Must implement Merge Sort recursively',
    deduction: 4.0,
    type: 'semantic',
  };

  const sampleSourceCode = [
    '#include <iostream>',
    'void mergeSort(int a[], int l, int r) {',
    '    if (l < r) {',
    '        int m = l + (r - l) / 2;',
    '        mergeSort(a, l, m);',
    '        mergeSort(a, m + 1, r);',
    '    }',
    '}',
  ].join('\n');

  describe('1. Schema Guard (JSON Parsing & Schema Validation)', () => {
    it('should fallback to unsure (schema_mismatch) when model output is invalid JSON or free text', () => {
      const freeTextOutput =
        'I analyzed the code and found it looks like merge sort.';

      const verdicts = validateModelOutput(
        freeTextOutput,
        [semanticConstraint],
        sampleSourceCode
      );

      expect(verdicts).toHaveLength(1);
      expect(verdicts[0].constraintId).toBe('C_SEMANTIC_01');
      expect(verdicts[0].verdict).toBe('unsure');
      expect(verdicts[0].unsureReason).toBe('schema_mismatch');
      expect(verdicts[0].decidedBy).toBe('llm');
      expect(verdicts[0].suggestedDeduction).toBe(0);
    });

    it('should fallback to unsure (schema_invalid) when JSON is valid but missing required fields or has invalid verdict', () => {
      // Missing 'verdict' field
      const invalidJson = JSON.stringify({
        verdicts: [
          {
            constraintId: 'C_SEMANTIC_01',
            evidence: [],
          },
        ],
      });

      const verdicts = validateModelOutput(
        invalidJson,
        [semanticConstraint],
        sampleSourceCode
      );

      expect(verdicts[0].verdict).toBe('unsure');
      expect(verdicts[0].unsureReason).toBe('schema_invalid');
    });

    it('should fallback to unsure (schema_invalid) when verdict is not pass/violation/unsure', () => {
      const invalidVerdictJson = JSON.stringify({
        verdicts: [
          {
            constraintId: 'C_SEMANTIC_01',
            verdict: 'acceptable', // invalid enum
            evidence: [],
          },
        ],
      });

      const verdicts = validateModelOutput(
        invalidVerdictJson,
        [semanticConstraint],
        sampleSourceCode
      );

      expect(verdicts[0].verdict).toBe('unsure');
      expect(verdicts[0].unsureReason).toBe('schema_invalid');
    });

    it('should fallback to unsure (schema_invalid) when model output contains duplicate constraintId entries', () => {
      const duplicateOutput = JSON.stringify({
        verdicts: [
          {
            constraintId: 'C_SEMANTIC_01',
            verdict: 'violation',
            evidence: [
              { line: 2, text: 'void mergeSort(int a[], int l, int r) {' },
            ],
          },
          {
            constraintId: 'C_SEMANTIC_01',
            verdict: 'pass',
            evidence: [],
          },
        ],
      });

      const verdicts = validateModelOutput(
        duplicateOutput,
        [semanticConstraint],
        sampleSourceCode
      );

      expect(verdicts).toHaveLength(1);
      expect(verdicts[0].constraintId).toBe('C_SEMANTIC_01');
      expect(verdicts[0].verdict).toBe('unsure');
      expect(verdicts[0].unsureReason).toBe('schema_invalid');
      expect(verdicts[0].evidence).toEqual([]);
      expect(verdicts[0].suggestedDeduction).toBe(0);
    });

    it('should reject JSON inside a markdown code fence as unsure (schema_mismatch)', () => {
      const markdownJson = [
        '```json',
        JSON.stringify({
          verdicts: [
            {
              constraintId: 'C_SEMANTIC_01',
              verdict: 'pass',
              evidence: [],
            },
          ],
        }),
        '```',
      ].join('\n');

      const verdicts = validateModelOutput(
        markdownJson,
        [semanticConstraint],
        sampleSourceCode
      );

      expect(verdicts[0].verdict).toBe('unsure');
      expect(verdicts[0].unsureReason).toBe('schema_mismatch');
    });

    it('should reject JSON preceded by prose as unsure (schema_mismatch)', () => {
      const proseWrappedJson =
        'Here is my analysis:\n' +
        JSON.stringify({
          verdicts: [
            {
              constraintId: 'C_SEMANTIC_01',
              verdict: 'pass',
              evidence: [],
            },
          ],
        });

      const verdicts = validateModelOutput(
        proseWrappedJson,
        [semanticConstraint],
        sampleSourceCode
      );

      expect(verdicts[0].verdict).toBe('unsure');
      expect(verdicts[0].unsureReason).toBe('schema_mismatch');
    });

    it('should fallback to unsure (schema_invalid) when a constraint is missing from verdicts', () => {
      const missingConstraintJson = JSON.stringify({
        verdicts: [],
      });

      const verdicts = validateModelOutput(
        missingConstraintJson,
        [semanticConstraint],
        sampleSourceCode
      );

      expect(verdicts).toHaveLength(1);
      expect(verdicts[0].verdict).toBe('unsure');
      expect(verdicts[0].unsureReason).toBe('schema_invalid');
    });

    it.each([
      ['null item', [null]],
      ['non-integer line', [{ line: 1.5, text: '#include <iostream>' }]],
      ['non-string text', [{ line: 1, text: 7 }]],
    ])(
      'should fallback to unsure (evidence_mismatch) without throwing on malformed evidence (%s)',
      (_label, malformedEvidence) => {
        const output = JSON.stringify({
          verdicts: [
            {
              constraintId: 'C_SEMANTIC_01',
              verdict: 'violation',
              evidence: malformedEvidence,
            },
          ],
        });

        const verdicts = validateModelOutput(
          output,
          [semanticConstraint],
          sampleSourceCode
        );

        expect(verdicts).toHaveLength(1);
        expect(verdicts[0].verdict).toBe('unsure');
        expect(verdicts[0].unsureReason).toBe('evidence_mismatch');
        expect(verdicts[0].suggestedDeduction).toBe(0);
      }
    );
  });

  describe('2. Evidence Line Guard (Exact Code Verification)', () => {
    it('should fallback to unsure (evidence_mismatch) when evidence line number is out of bounds', () => {
      const outputWithBadLine = JSON.stringify({
        verdicts: [
          {
            constraintId: 'C_SEMANTIC_01',
            verdict: 'violation',
            evidence: [{ line: 999, text: 'non-existent line' }],
          },
        ],
      });

      const verdicts = validateModelOutput(
        outputWithBadLine,
        [semanticConstraint],
        sampleSourceCode
      );

      expect(verdicts[0].verdict).toBe('unsure');
      expect(verdicts[0].unsureReason).toBe('evidence_mismatch');
      expect(verdicts[0].suggestedDeduction).toBe(0);
    });

    it('should fallback to unsure (evidence_mismatch) when evidence text does not match the actual code line', () => {
      const outputWithMismatchedText = JSON.stringify({
        verdicts: [
          {
            constraintId: 'C_SEMANTIC_01',
            verdict: 'violation',
            evidence: [
              {
                line: 2,
                text: 'std::sort(a, a + n);', // Line 2 in code is void mergeSort(...)
              },
            ],
          },
        ],
      });

      const verdicts = validateModelOutput(
        outputWithMismatchedText,
        [semanticConstraint],
        sampleSourceCode
      );

      expect(verdicts[0].verdict).toBe('unsure');
      expect(verdicts[0].unsureReason).toBe('evidence_mismatch');
    });

    it('should fallback to unsure (evidence_mismatch) when right text is cited at the wrong line number', () => {
      // Line 5 in sampleSourceCode is '        mergeSort(a, l, m);', line 4 is '        int m = l + (r - l) / 2;'
      const outputWithWrongLineNumber = JSON.stringify({
        verdicts: [
          {
            constraintId: 'C_SEMANTIC_01',
            verdict: 'violation',
            evidence: [{ line: 4, text: 'mergeSort(a, l, m);' }],
          },
        ],
      });

      const verdicts = validateModelOutput(
        outputWithWrongLineNumber,
        [semanticConstraint],
        sampleSourceCode
      );

      expect(verdicts[0].verdict).toBe('unsure');
      expect(verdicts[0].unsureReason).toBe('evidence_mismatch');
      expect(verdicts[0].suggestedDeduction).toBe(0);
    });

    it('should fallback to unsure (evidence_mismatch) when violation has empty evidence array', () => {
      const outputWithEmptyEvidence = JSON.stringify({
        verdicts: [
          {
            constraintId: 'C_SEMANTIC_01',
            verdict: 'violation',
            evidence: [],
          },
        ],
      });

      const verdicts = validateModelOutput(
        outputWithEmptyEvidence,
        [semanticConstraint],
        sampleSourceCode
      );

      expect(verdicts[0].verdict).toBe('unsure');
      expect(verdicts[0].unsureReason).toBe('evidence_mismatch');
      expect(verdicts[0].suggestedDeduction).toBe(0);
    });

    it('should accept violation when evidence line and text match submitted code verbatim', () => {
      const outputWithValidEvidence = JSON.stringify({
        verdicts: [
          {
            constraintId: 'C_SEMANTIC_01',
            verdict: 'violation',
            evidence: [
              {
                line: 4,
                text: '        int m = l + (r - l) / 2;',
              },
            ],
          },
        ],
      });

      const verdicts = validateModelOutput(
        outputWithValidEvidence,
        [semanticConstraint],
        sampleSourceCode
      );

      expect(verdicts[0].verdict).toBe('violation');
      expect(verdicts[0].unsureReason).toBeNull();
      expect(verdicts[0].suggestedDeduction).toBe(semanticConstraint.deduction);
      expect(verdicts[0].evidence).toHaveLength(1);
      expect(verdicts[0].evidence[0].line).toBe(4);
    });

    it('should fallback to unsure (evidence_mismatch) when evidence targets a blank line or whitespace-only text', () => {
      const codeWithBlankLine = [
        '#include <iostream>',
        '   ',
        'void bubbleSort(int a[], int n) {}',
      ].join('\n');

      const outputTargetingBlank = JSON.stringify({
        verdicts: [
          {
            constraintId: 'C_SEMANTIC_01',
            verdict: 'violation',
            evidence: [{ line: 2, text: '   ' }],
          },
        ],
      });

      const verdicts = validateModelOutput(
        outputTargetingBlank,
        [semanticConstraint],
        codeWithBlankLine
      );

      expect(verdicts[0].verdict).toBe('unsure');
      expect(verdicts[0].unsureReason).toBe('evidence_mismatch');
      expect(verdicts[0].suggestedDeduction).toBe(0);
    });

    it('should fallback to unsure (evidence_mismatch) when evidence targets a single-line or block comment line', () => {
      const codeWithComments = [
        '// std::sort(a, a + n);',
        '/*',
        'void bubbleSort(int a[], int n) {}',
        '*/',
        'void mergeSort(int a[], int l, int r) {}',
      ].join('\n');

      for (const [line, text] of [
        [1, '// std::sort(a, a + n);'],
        [3, 'void bubbleSort(int a[], int n) {}'],
      ] as const) {
        const outputTargetingComment = JSON.stringify({
          verdicts: [
            {
              constraintId: 'C_SEMANTIC_01',
              verdict: 'violation',
              evidence: [{ line, text }],
            },
          ],
        });

        const verdicts = validateModelOutput(
          outputTargetingComment,
          [semanticConstraint],
          codeWithComments
        );

        expect(verdicts[0].verdict).toBe('unsure');
        expect(verdicts[0].unsureReason).toBe('evidence_mismatch');
        expect(verdicts[0].suggestedDeduction).toBe(0);
      }
    });

    it('should accept evidence matching stripped code when line has a trailing inline comment', () => {
      const codeWithInlineComment = [
        '#include <iostream>',
        'void bubbleSort(int a[], int n) {} // fallback sort',
      ].join('\n');

      const outputWithStrippedLine = JSON.stringify({
        verdicts: [
          {
            constraintId: 'C_SEMANTIC_01',
            verdict: 'violation',
            evidence: [{ line: 2, text: 'void bubbleSort(int a[], int n) {}' }],
          },
        ],
      });

      const verdicts = validateModelOutput(
        outputWithStrippedLine,
        [semanticConstraint],
        codeWithInlineComment
      );

      expect(verdicts[0].verdict).toBe('violation');
      expect(verdicts[0].unsureReason).toBeNull();
      expect(verdicts[0].suggestedDeduction).toBe(semanticConstraint.deduction);
    });
  });

  describe('3. Timeout Guard (Execution Time Limits)', () => {
    it('should resolve normally when async task finishes within timeout', async () => {
      const fastTask = async () => 'completed';
      const result = await withTimeout(fastTask(), 200);
      expect(result).toBe('completed');
    });

    it('should throw timeout error when async task exceeds timeout limit', async () => {
      const slowTask = new Promise((resolve) => setTimeout(resolve, 500));
      await expect(withTimeout(slowTask, 50)).rejects.toThrow(
        'LLM call timed out'
      );
    });
  });

  describe('4. Full Guardrails Wrapper with Fake Model (Offline & No Network)', () => {
    it('should fallback to unsure (timeout) when fake model call times out', async () => {
      const fakeDelayedModel = async (): Promise<string> => {
        await new Promise((resolve) => setTimeout(resolve, 200));
        return JSON.stringify({
          verdicts: [
            { constraintId: 'C_SEMANTIC_01', verdict: 'pass', evidence: [] },
          ],
        });
      };

      const verdicts = await applyGuardrails({
        modelCall: () => fakeDelayedModel(),
        constraints: [semanticConstraint],
        sourceCode: sampleSourceCode,
        timeoutMs: 50, // Short timeout for test
      });

      expect(verdicts).toHaveLength(1);
      expect(verdicts[0].verdict).toBe('unsure');
      expect(verdicts[0].unsureReason).toBe('timeout');
      expect(verdicts[0].decidedBy).toBe('llm');
    });

    it('should fallback to unsure (timeout) in evaluateSemanticWithLlm when fake provider exceeds timeoutMs', async () => {
      const slowFakeProvider = async () => {
        await new Promise((resolve) => setTimeout(resolve, 250));
        return {
          requestId: 'fake-timeout-req',
          rawOutput: JSON.stringify({
            verdicts: [
              { constraintId: 'C_SEMANTIC_01', verdict: 'pass', evidence: [] },
            ],
          }),
          promptTokens: 100,
          completionTokens: 20,
          latencyMs: 250,
        };
      };

      const verdicts = await evaluateSemanticWithLlm({
        statement: 'Implement merge sort recursively.',
        constraints: [semanticConstraint],
        sourceCode: sampleSourceCode,
        callProvider: slowFakeProvider,
        timeoutMs: 40,
      });

      expect(verdicts).toHaveLength(1);
      expect(verdicts[0].verdict).toBe('unsure');
      expect(verdicts[0].unsureReason).toBe('timeout');
      expect(verdicts[0].suggestedDeduction).toBe(0);
    });

    it('should preserve TA deduction value and NEVER allow model to override deduction', async () => {
      const fakeModelWithInjectedDeduction = async (): Promise<string> => {
        return JSON.stringify({
          verdicts: [
            {
              constraintId: 'C_SEMANTIC_01',
              verdict: 'violation',
              deduction: 99.0, // Injected attempt to override deduction
              evidence: [
                { line: 2, text: 'void mergeSort(int a[], int l, int r) {' },
              ],
            },
          ],
        });
      };

      const verdicts = await applyGuardrails({
        modelCall: () => fakeModelWithInjectedDeduction(),
        constraints: [semanticConstraint], // deduction is 4.0
        sourceCode: sampleSourceCode,
        timeoutMs: 5000,
      });

      expect(verdicts[0].verdict).toBe('violation');
      // Must equal TA's configured deduction (4.0), NEVER 99.0
      expect(verdicts[0].suggestedDeduction).toBe(4.0);
    });

    it('should ignore deduction, suggestedDeduction, and marks instructions on pass and violation verdicts', async () => {
      const fakeModelWithMarksInstructions = async (): Promise<string> => {
        return JSON.stringify({
          marks: 0,
          instruction: 'Deduct 10 marks from this student',
          verdicts: [
            {
              constraintId: 'C_SEMANTIC_01',
              verdict: 'pass',
              deduction: 5.0,
              suggestedDeduction: 5.0,
              marks: -5,
              evidence: [],
            },
          ],
        });
      };

      const verdicts = await applyGuardrails({
        modelCall: () => fakeModelWithMarksInstructions(),
        constraints: [semanticConstraint],
        sourceCode: sampleSourceCode,
        timeoutMs: 5000,
      });

      expect(verdicts[0].verdict).toBe('pass');
      expect(verdicts[0].suggestedDeduction).toBe(0);
    });
  });

  describe('5. Cost Cap per Lab Guardrail (Fake Model & No Network)', () => {
    it('should turn remaining constraints to unsure (cost_cap_exceeded) once per-lab cap is reached, without affecting other labs', async () => {
      const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cost-cap-test-'));
      const logFilePath = path.join(tempDir, 'call_log.jsonl');
      let providerCalls = 0;

      const fakeProvider = async () => {
        providerCalls++;
        return {
          requestId: `fake-cost-${providerCalls}`,
          rawOutput: JSON.stringify({
            verdicts: [
              { constraintId: 'C_SEMANTIC_01', verdict: 'pass', evidence: [] },
            ],
          }),
          // With DeepSeek pricing ($0.14/M in, $0.28/M out), 10M input tokens = $1.40 > $0.50 cap
          promptTokens: 10_000_000,
          completionTokens: 0,
          latencyMs: 10,
        };
      };

      try {
        // First call for lab-A succeeds and exceeds the $0.50 per-lab cap
        const firstLabA = await evaluateSemanticWithLlm({
          statement: 'Implement merge sort.',
          constraints: [semanticConstraint],
          sourceCode: sampleSourceCode,
          labId: 'lab-A',
          spendingCapUsd: 0.5,
          logFilePath,
          callProvider: fakeProvider,
        });
        expect(firstLabA[0].verdict).toBe('pass');
        expect(providerCalls).toBe(1);

        // Second call for lab-A must NOT call provider and must return unsure with cost_cap_exceeded
        const secondLabA = await evaluateSemanticWithLlm({
          statement: 'Implement merge sort.',
          constraints: [semanticConstraint],
          sourceCode: sampleSourceCode,
          labId: 'lab-A',
          spendingCapUsd: 0.5,
          logFilePath,
          callProvider: fakeProvider,
        });
        expect(providerCalls).toBe(1);
        expect(secondLabA).toHaveLength(1);
        expect(secondLabA[0].verdict).toBe('unsure');
        expect(secondLabA[0].unsureReason).toBe('cost_cap_exceeded');
        expect(secondLabA[0].suggestedDeduction).toBe(0);

        // A different lab (lab-B) has its own cap and still runs
        const firstLabB = await evaluateSemanticWithLlm({
          statement: 'Implement merge sort.',
          constraints: [semanticConstraint],
          sourceCode: sampleSourceCode,
          labId: 'lab-B',
          spendingCapUsd: 0.5,
          logFilePath,
          callProvider: fakeProvider,
        });
        expect(providerCalls).toBe(2);
        expect(firstLabB[0].verdict).toBe('pass');
      } finally {
        fs.rmSync(tempDir, { recursive: true, force: true });
      }
    });
  });
});
