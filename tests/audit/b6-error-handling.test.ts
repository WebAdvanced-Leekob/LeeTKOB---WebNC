import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import app from '../../src/app.js';
import { defaultSubmissionQueue } from '../../src/queue/submission-queue.js';
import { defaultDataStore } from '../../src/store/data-store.js';
import { createLab, S2, submit, TA } from './helpers.js';

const SECRET = 'EACCES /app/.leetkob-data/data-store.json';

function expectProblem(res: request.Response, status: number, type: string) {
  expect(res.status).toBe(status);
  expect(res.headers['content-type']).toContain('application/problem+json');
  expect(res.body).toEqual({
    type: expect.stringMatching(new RegExp(`/${type}$`)),
    title: expect.any(String),
    status,
    detail: expect.any(String),
    instance: expect.any(String),
  });
}

beforeEach(() => {
  // The 500 handler logs each failure; keep the test output readable.
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('B6: every unknown route answers RFC 9457 404', () => {
  it.each([
    ['get', '/api/v1/nope'],
    ['post', '/api/v1/classes/class-1/nope'],
    ['delete', '/api/v1/submissions'],
    ['get', '/does-not-exist'],
  ] as const)('%s %s', async (method, path) => {
    const res = await request(app)[method](path).set('Authorization', TA);
    expectProblem(res, 404, 'not-found');
    expect(res.body.instance).toBe(path);
  });

  it('still serves the web app and the health check', async () => {
    const page = await request(app).get('/');
    expect(page.status).toBe(200);
    expect(page.headers['content-type']).toContain('text/html');
    expect((await request(app).get('/healthz')).status).toBe(200);
  });

  it('answers a malformed URL with a generic 400, not a JSON-body error', async () => {
    const res = await request(app)
      .get('/api/v1/submissions/%E0%A4%A')
      .set('Authorization', S2);
    expectProblem(res, 400, 'bad-request');
    expect(res.body.detail).not.toMatch(/JSON/);
  });
});

describe('B6: server errors answer 500 problem+json without leaking the cause', () => {
  it('handles an error thrown by a synchronous route', async () => {
    const labId = await createLab();
    vi.spyOn(defaultDataStore, 'getLab').mockImplementation(() => {
      throw new Error(SECRET);
    });
    const res = await request(app)
      .get(`/api/v1/classes/class-1/labs/${labId}`)
      .set('Authorization', TA);
    expectProblem(res, 500, 'internal-server-error');
    expect(JSON.stringify(res.body)).not.toContain('EACCES');
  });

  it('handles a rejected promise in the async status route and keeps serving', async () => {
    const labId = await createLab();
    const submissionId = (await submit(labId, S2)).body.submissionId as string;
    vi.spyOn(defaultSubmissionQueue, 'getStatus').mockRejectedValue(
      new Error(SECRET)
    );
    const res = await request(app)
      .get(`/api/v1/submissions/${submissionId}`)
      .set('Authorization', S2);
    expectProblem(res, 500, 'internal-server-error');
    expect(JSON.stringify(res.body)).not.toContain('EACCES');

    vi.restoreAllMocks();
    const again = await request(app)
      .get(`/api/v1/submissions/${submissionId}`)
      .set('Authorization', S2);
    expect(again.status).toBe(200);
  });

  it('handles a store failure before the enqueue step of a submission', async () => {
    const labId = await createLab();
    vi.spyOn(defaultDataStore, 'createSubmission').mockImplementation(() => {
      throw new Error(SECRET);
    });
    expectProblem(await submit(labId, S2), 500, 'internal-server-error');
  });
});

describe('B6: a failing status stream closes instead of crashing the API', () => {
  it('closes the stream when the first snapshot fails after the headers were sent', async () => {
    const labId = await createLab();
    const submissionId = (await submit(labId, S2)).body.submissionId as string;
    vi.spyOn(defaultSubmissionQueue, 'getStatus').mockRejectedValue(
      new Error(SECRET)
    );
    const res = await request(app)
      .get(`/api/v1/submissions/${submissionId}/stream`)
      .set('Authorization', S2);
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toContain('text/event-stream');
    expect(res.text).not.toContain('EACCES');
  });

  it('closes the stream when a later poll fails', async () => {
    const labId = await createLab();
    const submissionId = (await submit(labId, S2)).body.submissionId as string;
    const real = defaultSubmissionQueue.getStatus.bind(defaultSubmissionQueue);
    vi.spyOn(defaultSubmissionQueue, 'getStatus')
      .mockImplementationOnce(real)
      .mockRejectedValue(new Error(SECRET));
    const res = await request(app)
      .get(`/api/v1/submissions/${submissionId}/stream`)
      .set('Authorization', S2);
    expect(res.text).toContain('"status":"queued"');
    expect(res.text).not.toContain('EACCES');
  });
});

describe('B6: server.ts logs stray rejections instead of stopping', () => {
  const before = process.listeners('unhandledRejection');
  const signalsBefore = {
    SIGINT: process.listeners('SIGINT'),
    SIGTERM: process.listeners('SIGTERM'),
  };

  afterEach(() => {
    vi.doUnmock('../../src/app.js');
    vi.resetModules();
    for (const signal of ['SIGINT', 'SIGTERM'] as const) {
      for (const listener of process.listeners(signal)) {
        if (!signalsBefore[signal].includes(listener)) {
          process.removeListener(signal, listener);
        }
      }
    }
  });

  it('registers a logging handler and removes it on shutdown', async () => {
    vi.resetModules();
    vi.doMock('../../src/app.js', () => ({
      default: {
        listen: vi.fn(() => ({ close: (done: () => void) => done() })),
      },
    }));
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
    await import('../../src/server.js');

    const added = process
      .listeners('unhandledRejection')
      .filter((listener) => !before.includes(listener));
    expect(added).toHaveLength(1);
    expect(() =>
      (added[0] as (reason: unknown) => void)(new Error('stray'))
    ).not.toThrow();
    expect(logged).toHaveBeenCalledWith(
      '[api] Unhandled promise rejection:',
      expect.any(Error)
    );

    const sigterm = process
      .listeners('SIGTERM')
      .find((listener) => !signalsBefore.SIGTERM.includes(listener));
    expect(sigterm).toBeDefined();
    (sigterm as (signal: string) => void)('SIGTERM');
    await vi.waitFor(() =>
      expect(process.listeners('unhandledRejection')).not.toContain(added[0])
    );
  });
});
