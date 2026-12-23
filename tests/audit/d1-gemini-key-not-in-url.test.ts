import { afterEach, describe, expect, it, vi } from 'vitest';
import { callGeminiApi } from '../../src/checker/llm-client.js';

const originalFetch = globalThis.fetch;

afterEach(() => {
  globalThis.fetch = originalFetch;
});

describe('D1: the Gemini key is sent only in a header', () => {
  it('keeps the key out of the request URL and puts it in x-goog-api-key', async () => {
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

    await callGeminiApi('prompt', 'gemini-3.5-flash-lite', 'fake-test-key-123');

    const [url, init] = fetchMock.mock.calls[0];
    expect(String(url)).toBe(
      'https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:generateContent'
    );
    expect(String(url)).not.toContain('fake-test-key-123');
    expect(init.headers['x-goog-api-key']).toBe('fake-test-key-123');
  });
});
