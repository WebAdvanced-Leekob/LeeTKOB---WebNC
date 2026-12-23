import { spawn } from 'node:child_process';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import app from '../../src/app.js';
import { JudgeWorker } from '../../src/queue/judge-worker.js';
import { defaultSubmissionQueue } from '../../src/queue/submission-queue.js';
import * as sandboxRunner from '../../src/sandbox/runner.js';
import { defaultDataStore } from '../../src/store/data-store.js';
import { ACCEPTED } from './helpers.js';

const script = path.resolve(__dirname, '../../load/load-test.mjs');
const servers: http.Server[] = [];
let workerTimer: NodeJS.Timeout | undefined;
let originalModelOff: string | undefined;

beforeEach(() => {
  originalModelOff = process.env.MODEL_OFF;
  process.env.MODEL_OFF = '1'; // never a real model call in tests
  vi.spyOn(sandboxRunner, 'runSandboxCode').mockResolvedValue(ACCEPTED);
  const worker = new JudgeWorker(defaultSubmissionQueue, defaultDataStore);
  worker.start(4);
  workerTimer = setInterval(() => {
    for (let i = 0; i < 4; i++) void worker.processNext();
  }, 50);
});

afterEach(async () => {
  clearInterval(workerTimer);
  vi.restoreAllMocks();
  if (originalModelOff === undefined) delete process.env.MODEL_OFF;
  else process.env.MODEL_OFF = originalModelOff;
  await Promise.all(
    servers.splice(0).map((s) => new Promise((r) => s.close(() => r(null))))
  );
});

function listen(server: http.Server): Promise<string> {
  servers.push(server);
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address() as AddressInfo;
      resolve(`http://127.0.0.1:${port}`);
    });
  });
}

/**
 * Forwards to the API; the first submission request is sent to the server
 * twice, as a retry whose first attempt was stored would be.
 */
function duplicatingProxy(target: string): http.Server {
  let duplicated = false;
  return http.createServer(async (req, res) => {
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(chunk as Buffer);
    const body = chunks.length ? Buffer.concat(chunks) : undefined;
    const forward = () =>
      fetch(`${target}${req.url}`, {
        method: req.method,
        headers: req.headers as Record<string, string>,
        body,
      });
    if (
      !duplicated &&
      req.method === 'POST' &&
      req.url?.endsWith('/submissions')
    ) {
      duplicated = true;
      await forward();
    }
    const upstream = await forward();
    res.writeHead(upstream.status, {
      'content-type': upstream.headers.get('content-type') ?? 'text/plain',
    });
    res.end(Buffer.from(await upstream.arrayBuffer()));
  });
}

function runLoadScript(baseUrl: string): Promise<{
  code: number | null;
  report: Record<string, unknown>;
}> {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [script], {
      env: {
        ...process.env,
        BASE_URL: baseUrl,
        TA_TOKEN: 'ta-class-1',
        STUDENT_COUNT: '4',
        SEND_WINDOW_MS: '200',
        POLL_INTERVAL_MS: '100',
        TIMEOUT_MS: '20000',
      },
    });
    let out = '';
    child.stdout.on('data', (d) => (out += d));
    child.stderr.on('data', (d) => (out += d));
    child.on('error', reject);
    child.on('close', (code) => {
      const at = out.indexOf('=== LOAD TEST REPORT ===');
      if (at < 0) return reject(new Error(`No report:\n${out}`));
      const json = out.slice(out.indexOf('{', at));
      resolve({ code, report: JSON.parse(json) });
    });
  });
}

describe('C11: the load script counts duplicates from what the server stored', () => {
  it('reports one new submission per student and no duplicate', async () => {
    const base = await listen(http.createServer(app));
    const { code, report } = await runLoadScript(base);
    expect(report).toMatchObject({
      acceptedSubmissions: 4,
      reachedFinalJudgeResult: 4,
      serverNewSubmissions: 4,
      createdTwice: 0,
      studentsWithoutSubmission: 0,
    });
    expect(code).toBe(0);
  }, 30_000);

  it('catches a submission the server stored twice, which the response ids cannot show', async () => {
    const api = await listen(http.createServer(app));
    const base = await listen(duplicatingProxy(api));
    const { code, report } = await runLoadScript(base);
    expect(report).toMatchObject({
      acceptedSubmissions: 4,
      duplicateSubmissionIdsInResponses: 0,
      serverNewSubmissions: 5,
      createdTwice: 1,
    });
    expect(code).toBe(1);
  }, 30_000);
});
