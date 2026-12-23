import { randomUUID } from 'node:crypto';
import { STATUS_CODES } from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express, {
  type NextFunction,
  type Request,
  type Response,
} from 'express';
import {
  PROBLEM_BASE_URL,
  sendProblemDetails,
} from './errors/problem-details.js';
import { defaultObsStore } from './observability/obs-store.js';
import { appealsRouter } from './routes/appeals.js';
import { labsRouter } from './routes/labs.js';
import { observabilityRouter } from './routes/observability.js';
import { reviewActionsRouter } from './routes/review-actions.js';
import { reviewQueueRouter } from './routes/review-queue.js';
import { submissionsRouter } from './routes/submissions.js';
import { getBuildVersion } from './utils/version.js';

const app = express();
const currentDir = path.dirname(fileURLToPath(import.meta.url));
const publicDir = path.resolve(currentDir, '..', 'public');

// Labs carry full test data (dev-set sort-merge is ~120 KB), above express' 100 KB default.
app.use(express.json({ limit: '5mb' }));
app.use(express.static(publicDir));

// Record HTTP request rate & error metrics. Skipped: the dashboard's own
// polling (/api/v1/obs) and the container health check (/healthz every few
// seconds), which would otherwise make up most of the "traffic".
const UNMETERED_PATHS = new Set(['/healthz', '/version']);
app.use((req: Request, res: Response, next: NextFunction) => {
  if (req.path.startsWith('/api/v1/obs/') || UNMETERED_PATHS.has(req.path)) {
    next();
    return;
  }
  const startedAt = Date.now();
  res.on('finish', () => {
    defaultObsStore.recordHttpEvent({
      method: req.method,
      path: req.path,
      status: res.statusCode,
      durationMs: Date.now() - startedAt,
    });
  });
  next();
});

app.get('/ops', (_req: Request, res: Response) => {
  res.sendFile(path.join(publicDir, 'ops.html'));
});

app.get('/healthz', (_req: Request, res: Response) => {
  res.status(200).json({ status: 'ok', service: 'leetkob-api' });
});

app.get('/version', (_req: Request, res: Response) => {
  res.status(200).json(getBuildVersion());
});

app.use(reviewQueueRouter);
app.use(labsRouter);
app.use(submissionsRouter);
app.use(reviewActionsRouter);
app.use(appealsRouter);
app.use(observabilityRouter);

// No router matched: answer RFC 9457 instead of Express' HTML "Cannot GET" page.
app.use((req: Request, res: Response) => {
  sendProblemDetails(res, {
    type: `${PROBLEM_BASE_URL}/not-found`,
    title: 'Not Found',
    status: 404,
    detail: `No resource matches ${req.method} ${req.path}.`,
    instance: req.originalUrl,
  });
});

// Client errors raised by middleware must also be RFC 9457 problem details:
// body-parser failures (malformed JSON, oversized body) carry a `type`;
// others (e.g. a malformed URL in express.static) get a generic problem.
app.use((err: unknown, req: Request, res: Response, next: NextFunction) => {
  const { status, type } = (err ?? {}) as { status?: number; type?: string };
  if (
    res.headersSent ||
    typeof status !== 'number' ||
    status < 400 ||
    status >= 500
  ) {
    next(err);
    return;
  }
  if (typeof type !== 'string') {
    sendProblemDetails(res, {
      type: `${PROBLEM_BASE_URL}/bad-request`,
      title: STATUS_CODES[status] ?? 'Bad Request',
      status,
      detail: 'The request could not be processed.',
      instance: req.originalUrl,
    });
    return;
  }
  const tooLarge = type === 'entity.too.large';
  sendProblemDetails(res, {
    type: `${PROBLEM_BASE_URL}/${tooLarge ? 'payload-too-large' : 'invalid-request-body'}`,
    title: tooLarge ? 'Payload Too Large' : 'Invalid Request Body',
    status,
    detail: tooLarge
      ? 'The request body exceeds the 5 MB limit.'
      : 'The request body could not be parsed as valid JSON.',
    instance: req.originalUrl,
  });
});

// Last resort for thrown errors and rejected async handlers: log the cause,
// answer a generic 500 problem (never the message or stack), keep serving.
// Express needs all four parameters to treat this as an error handler.
// eslint-disable-next-line @typescript-eslint/no-unused-vars
app.use((err: unknown, req: Request, res: Response, _next: NextFunction) => {
  const message = err instanceof Error ? err.message : String(err);
  console.error(`[api] ${req.method} ${req.originalUrl} failed:`, err);
  try {
    defaultObsStore.log(
      'error',
      'leetkob-api',
      `http-${randomUUID()}`,
      'Unhandled error while serving a request',
      { method: req.method, path: req.path, error: message }
    );
  } catch {
    // The obs store itself may be the failing part; the console line above stays.
  }
  if (res.headersSent) {
    // A stream (SSE) had started: close it; the client falls back to polling.
    res.end();
    return;
  }
  sendProblemDetails(res, {
    type: `${PROBLEM_BASE_URL}/internal-server-error`,
    title: 'Internal Server Error',
    status: 500,
    detail: 'The server could not complete this request. Try again later.',
    instance: req.originalUrl,
  });
});

export default app;
