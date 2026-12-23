/**
 * Guardrails and Fallbacks
 * CSC13114 - LeeTKOB PA#3 (Criterion 5 — 10 points)
 *
 * Implements safety limits for LLM interactions:
 * - Schema Guard: validates JSON output and handles malformed responses (schema_mismatch / schema_invalid)
 * - Evidence Guard: strictly validates that evidence lines match submitted student code verbatim (evidence_mismatch)
 * - Timeout Guard: bounds execution time and safely falls back to unsure (timeout)
 * - Deduction Protection: guarantees model cannot alter the TA's configured deduction
 */

import type {
  ConstraintDefinition,
  ConstraintVerdict,
  EvidenceLine,
  UnsureReason,
  Verdict,
} from '../types/constraint.types.js';
import { stripCommentsPreservingLines } from './prompt-sanitizer.js';

export interface ApplyGuardrailsParams {
  modelCall: () => Promise<string>;
  constraints: ConstraintDefinition[];
  sourceCode: string;
  timeoutMs?: number;
}

/**
 * Wraps an asynchronous operation with an execution time limit.
 * If the promise does not resolve within timeoutMs, rejects with an Error.
 */
export function withTimeout<T>(
  promise: Promise<T>,
  timeoutMs: number
): Promise<T> {
  let timerId: NodeJS.Timeout;

  const timeoutPromise = new Promise<never>((_, reject) => {
    timerId = setTimeout(() => {
      reject(new Error(`LLM call timed out after ${timeoutMs}ms`));
    }, timeoutMs);
  });

  return Promise.race([
    promise.finally(() => {
      clearTimeout(timerId);
    }),
    timeoutPromise,
  ]);
}

/**
 * JSON Schema of the model's answer, the same shape validateModelOutput()
 * checks. Sent to Gemini as structured output so the reply is always
 * syntactically valid JSON: without it, an evidence line such as
 * `cout << "x";` came back with unescaped quotes, the parse failed and every
 * constraint of the submission fell back to `unsure (schema_mismatch)`.
 * Values are still checked here (verdict, constraint ids, evidence vs code).
 */
export const MODEL_OUTPUT_JSON_SCHEMA = {
  type: 'object',
  properties: {
    verdicts: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          constraintId: { type: 'string' },
          verdict: { type: 'string', enum: ['pass', 'violation', 'unsure'] },
          evidence: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                line: { type: 'integer', minimum: 1 },
                text: { type: 'string' },
              },
              required: ['line', 'text'],
            },
          },
        },
        required: ['constraintId', 'verdict', 'evidence'],
      },
    },
  },
  required: ['verdicts'],
} as const;

/**
 * Parses strict raw JSON from model output without stripping code fences or prose.
 * Any markdown code fence or leading/trailing prose must fail JSON.parse and become unsure.
 */
export function parseStrictModelJson(rawOutput: string): unknown {
  return JSON.parse(rawOutput.trim());
}

/**
 * Verifies that all evidence lines match actual non-blank, non-comment code lines
 * in the submitted source code.
 * Every evidence line must:
 * 1. Have a valid 1-based line number within the bounds of the source code.
 * 2. Contain non-empty text and target a non-blank line with real code outside comments.
 * 3. Match the verbatim code line (either original line or comment-stripped code line).
 */
export function verifyEvidenceLines(
  evidence: unknown[],
  sourceLines: string[],
  commentStrippedLines?: string[]
): boolean {
  if (!Array.isArray(evidence) || evidence.length === 0) {
    return false;
  }

  const nonCommentLines =
    commentStrippedLines ??
    stripCommentsPreservingLines(sourceLines.join('\n')).split(/\r?\n/);

  for (const item of evidence) {
    if (typeof item !== 'object' || item === null) {
      return false;
    }

    const { line, text } = item as Record<string, unknown>;
    if (
      typeof line !== 'number' ||
      !Number.isInteger(line) ||
      line < 1 ||
      line > sourceLines.length
    ) {
      return false;
    }

    if (typeof text !== 'string' || text.trim().length === 0) {
      return false;
    }

    const actualLine = sourceLines[line - 1];
    const strippedLine = nonCommentLines[line - 1] ?? '';

    // Reject blank lines and lines that exist exclusively inside stripped comments
    if (actualLine.trim().length === 0 || strippedLine.trim().length === 0) {
      return false;
    }

    const normalizedText = text.trim();
    if (
      actualLine.trim() !== normalizedText &&
      strippedLine.trim() !== normalizedText
    ) {
      return false;
    }
  }

  return true;
}

/**
 * Validates the raw model output string against the expected schema and constraints.
 * Implements schema guard and evidence line verification with safe fallback to 'unsure'.
 */
export function validateModelOutput(
  rawOutput: string,
  constraints: ConstraintDefinition[],
  sourceCode: string
): ConstraintVerdict[] {
  const sourceLines = sourceCode.split(/\r?\n/);
  const commentStrippedLines =
    stripCommentsPreservingLines(sourceCode).split(/\r?\n/);

  let parsed: unknown;
  try {
    parsed = parseStrictModelJson(rawOutput);
  } catch {
    // Schema mismatch: model output could not be parsed as strict JSON (e.g., invalid JSON, code fence, or prose)
    return constraints.map((c) => createUnsureVerdict(c.id, 'schema_mismatch'));
  }

  if (
    typeof parsed !== 'object' ||
    parsed === null ||
    !Array.isArray((parsed as Record<string, unknown>).verdicts)
  ) {
    return constraints.map((c) => createUnsureVerdict(c.id, 'schema_invalid'));
  }

  const modelVerdicts = (parsed as { verdicts: unknown[] }).verdicts;
  const verdictMap = new Map<string, Record<string, unknown>>();
  const duplicateIds = new Set<string>();

  for (const item of modelVerdicts) {
    if (
      typeof item === 'object' &&
      item !== null &&
      typeof (item as Record<string, unknown>).constraintId === 'string'
    ) {
      const constraintId = (item as Record<string, unknown>)
        .constraintId as string;
      if (verdictMap.has(constraintId)) {
        duplicateIds.add(constraintId);
      } else {
        verdictMap.set(constraintId, item as Record<string, unknown>);
      }
    }
  }

  return constraints.map((constraint) => {
    if (duplicateIds.has(constraint.id)) {
      return createUnsureVerdict(constraint.id, 'schema_invalid');
    }

    const rawVerdictObj = verdictMap.get(constraint.id);

    if (!rawVerdictObj || typeof rawVerdictObj.verdict !== 'string') {
      return createUnsureVerdict(constraint.id, 'schema_invalid');
    }

    const rawVerdict = rawVerdictObj.verdict.toLowerCase().trim();
    if (!['pass', 'violation', 'unsure'].includes(rawVerdict)) {
      return createUnsureVerdict(constraint.id, 'schema_invalid');
    }

    const verdict = rawVerdict as Verdict;

    if (verdict === 'violation') {
      const rawEvidence = rawVerdictObj.evidence;
      if (!Array.isArray(rawEvidence)) {
        return createUnsureVerdict(constraint.id, 'evidence_mismatch');
      }

      const isValidEvidence = verifyEvidenceLines(
        rawEvidence as EvidenceLine[],
        sourceLines,
        commentStrippedLines
      );

      if (!isValidEvidence) {
        return createUnsureVerdict(constraint.id, 'evidence_mismatch');
      }

      const normalizedEvidence: EvidenceLine[] = (
        rawEvidence as EvidenceLine[]
      ).map((item) => ({
        line: item.line,
        text: item.text,
      }));

      return {
        constraintId: constraint.id,
        verdict: 'violation',
        evidence: normalizedEvidence,
        suggestedDeduction: resolveTaDeduction(
          'violation',
          constraint.deduction
        ),
        unsureReason: null,
        decidedBy: 'llm',
      };
    }

    if (verdict === 'pass') {
      return {
        constraintId: constraint.id,
        verdict: 'pass',
        evidence: [],
        suggestedDeduction: resolveTaDeduction('pass', constraint.deduction),
        unsureReason: null,
        decidedBy: 'llm',
      };
    }

    // Default: model returned unsure
    return createUnsureVerdict(constraint.id, 'model_unsure');
  });
}

/**
 * Resolves the deduction strictly from the TA-configured value; any marks or
 * deduction fields emitted by the model are never consulted.
 */
export function resolveTaDeduction(
  verdict: Verdict,
  taDeduction: number
): number {
  return verdict === 'violation' ? taDeduction : 0;
}

function createUnsureVerdict(
  constraintId: string,
  reason: UnsureReason
): ConstraintVerdict {
  return {
    constraintId,
    verdict: 'unsure',
    evidence: [],
    suggestedDeduction: 0,
    unsureReason: reason,
    decidedBy: 'llm',
  };
}

/**
 * Executes a model call within timeout and schema guardrails.
 * Automatically falls back to 'unsure' (timeout) if the operation takes too long.
 */
export async function applyGuardrails(
  params: ApplyGuardrailsParams
): Promise<ConstraintVerdict[]> {
  const { modelCall, constraints, sourceCode, timeoutMs = 15000 } = params;

  try {
    const rawOutput = await withTimeout(modelCall(), timeoutMs);
    return validateModelOutput(rawOutput, constraints, sourceCode);
  } catch (error) {
    const isTimeout =
      error instanceof Error && error.message.includes('timed out');
    const reason: UnsureReason = isTimeout ? 'timeout' : 'model_unsure';

    return constraints.map((c) => createUnsureVerdict(c.id, reason));
  }
}
