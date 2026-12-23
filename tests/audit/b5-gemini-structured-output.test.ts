import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  MODEL_OUTPUT_JSON_SCHEMA,
  validateModelOutput,
} from '../../src/checker/guardrails.js';
import { callGeminiApi } from '../../src/checker/llm-client.js';
import type { ConstraintDefinition } from '../../src/types/constraint.types.js';

const originalFetch = globalThis.fetch;

afterEach(() => {
  globalThis.fetch = originalFetch;
});

const CONSTRAINTS: ConstraintDefinition[] = [
  {
    id: 'C1',
    type: 'semantic',
    description: 'Print with printf only.',
    deduction: 2,
  },
];

// A line with quotes and a backslash: the case that used to break the JSON.
const SOURCE = [
  '#include <iostream>',
  'int main() {',
  '  std::cout << "say \\"hi\\"\\n";',
  '}',
].join('\n');

describe('B5: Gemini is asked for structured output', () => {
  it('sends the guardrail schema through generationConfig.responseFormat', async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      headers: new Headers(),
      json: async () => ({
        candidates: [{ content: { parts: [{ text: '{"verdicts":[]}' }] } }],
        usageMetadata: { promptTokenCount: 10, candidatesTokenCount: 5 },
      }),
    });
    globalThis.fetch = fetchMock;

    await callGeminiApi('prompt', 'gemini-3.5-flash-lite', 'test-key');

    const body = JSON.parse(fetchMock.mock.calls[0][1].body as string);
    expect(body.generationConfig.responseFormat).toEqual({
      text: { mimeType: 'APPLICATION_JSON', schema: MODEL_OUTPUT_JSON_SCHEMA },
    });
    // The deprecated fields must not be sent next to responseFormat.
    expect(body.generationConfig).not.toHaveProperty('responseMimeType');
    expect(body.generationConfig).not.toHaveProperty('responseSchema');
    expect(body.generationConfig).not.toHaveProperty('responseJsonSchema');
  });

  it('describes exactly what validateModelOutput accepts', () => {
    const verdict = MODEL_OUTPUT_JSON_SCHEMA.properties.verdicts.items;
    expect(MODEL_OUTPUT_JSON_SCHEMA.required).toEqual(['verdicts']);
    expect(verdict.required).toEqual(['constraintId', 'verdict', 'evidence']);
    expect(verdict.properties.verdict.enum).toEqual([
      'pass',
      'violation',
      'unsure',
    ]);
    expect(verdict.properties.evidence.items.required).toEqual([
      'line',
      'text',
    ]);
    expect(verdict.properties.evidence.items.properties.line.type).toBe(
      'integer'
    );
  });
});

describe('B5: evidence lines with quotes survive the round trip', () => {
  it('accepts a violation whose evidence quotes a string literal, once the JSON is valid', () => {
    const line = SOURCE.split('\n')[2];
    const raw = JSON.stringify({
      verdicts: [
        {
          constraintId: 'C1',
          verdict: 'violation',
          evidence: [{ line: 3, text: line.trim() }],
        },
      ],
    });
    const [verdict] = validateModelOutput(raw, CONSTRAINTS, SOURCE);
    expect(verdict).toMatchObject({
      verdict: 'violation',
      evidence: [{ line: 3, text: line.trim() }],
      unsureReason: null,
    });
  });

  it('documents the old failure: unescaped quotes made the whole answer unsure', () => {
    const broken =
      '{"verdicts":[{"constraintId":"C1","verdict":"violation","evidence":[{"line":3,"text":"std::cout << "say";"}]}]}';
    const [verdict] = validateModelOutput(broken, CONSTRAINTS, SOURCE);
    expect(verdict).toMatchObject({
      verdict: 'unsure',
      unsureReason: 'schema_mismatch',
    });
  });
});
