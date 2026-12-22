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

// Record HTTP request rate & error metrics (skip /api/v1/obs polling noise).
app.use((req: Request, res: Response, next: NextFunction) => {
  if (req.path.startsWith('/api/v1/obs/')) {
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

// Body-parser failures (malformed JSON, oversized body) must also be RFC 9457 problem details.
app.use((err: unknown, req: Request, res: Response, next: NextFunction) => {
  const { status, type } = (err ?? {}) as { status?: number; type?: string };
  if (res.headersSent || typeof status !== 'number' || status >= 500) {
    next(err);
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

export default app;
