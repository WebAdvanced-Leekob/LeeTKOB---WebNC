import {
  Router,
  type NextFunction,
  type Request,
  type Response,
} from 'express';
import {
  DEFAULT_CALL_LOG_PATH,
  getGlobalSpendingCapUsdFromEnv,
  getSpendingCapUsdFromEnv,
  getTotalSpentUsd,
} from '../checker/call-logger.js';
import {
  badRequest,
  forbidden,
  notFound,
  unauthorized,
} from '../errors/problem-details.js';
import {
  defaultObsStore,
  getSloJudgeLatencyMs,
  type LogLevel,
} from '../observability/obs-store.js';
import { defaultSubmissionQueue } from '../queue/submission-queue.js';
import { defaultDataStore } from '../store/data-store.js';

export const observabilityRouter = Router();

function resolveReadOnlyToken(): string | null {
  const configured = process.env.OBS_READONLY_TOKEN?.trim();
  if (configured) return configured;
  return process.env.NODE_ENV === 'production' ? null : 'ops-readonly-token';
}

function isAuthorizedObsReader(
  req: Request,
  res: Response,
  next: NextFunction
): void {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    unauthorized(
      res,
      req.originalUrl,
      'Provide a valid read-only observability token or TA/Admin Bearer token.'
    );
    return;
  }
  const token = authHeader.substring(7).trim();
  const readOnlyToken = resolveReadOnlyToken();
  if (readOnlyToken && token === readOnlyToken) {
    req.user = {
      id: 'obs-readonly',
      username: 'obs_reader',
      role: 'admin',
      assignedClassIds: [],
    };
    next();
    return;
  }
  const account = defaultDataStore.getAccountByToken(token);
  if (!account) {
    unauthorized(
      res,
      req.originalUrl,
      'Provided observability token is invalid.'
    );
    return;
  }
  if (account.role === 'student') {
    forbidden(
      res,
      req.originalUrl,
      'Students cannot access observability dashboards.',
      'student-access-forbidden#FORBIDDEN_ROLE',
      'Forbidden Role'
    );
    return;
  }
  req.user = account;
  next();
}

observabilityRouter.get(
  '/api/v1/obs/summary',
  isAuthorizedObsReader,
  async (_req: Request, res: Response) => {
    const queueMetrics = defaultSubmissionQueue.getQueueMetrics();
    const callLogPath = process.env.CALL_LOG_PATH || DEFAULT_CALL_LOG_PATH;
    const totalSpendUsd = await getTotalSpentUsd(callLogPath);
    // Total spend across all labs is compared with the global cap (per-lab cap as fallback).
    const costCapUsd =
      getGlobalSpendingCapUsdFromEnv() ?? getSpendingCapUsdFromEnv();
    const summary = defaultObsStore.getSummary({
      queueDepth: queueMetrics.depth,
      oldestQueuedAgeMs: queueMetrics.oldestQueuedAgeMs,
      costCapUsd,
      totalSpendUsd,
    });
    res.status(200).json(summary);
  }
);

observabilityRouter.get(
  '/api/v1/obs/logs',
  isAuthorizedObsReader,
  (req: Request, res: Response) => {
    const id =
      typeof req.query.id === 'string' && req.query.id.trim().length > 0
        ? req.query.id.trim()
        : undefined;
    const service =
      typeof req.query.service === 'string' &&
      req.query.service.trim().length > 0
        ? req.query.service.trim()
        : undefined;
    const rawLevel =
      typeof req.query.level === 'string' ? req.query.level.trim() : '';
    const validLevels: LogLevel[] = ['info', 'warn', 'error'];
    const level = validLevels.includes(rawLevel as LogLevel)
      ? (rawLevel as LogLevel)
      : undefined;
    const limit = req.query.limit !== undefined ? Number(req.query.limit) : 100;

    const items = defaultObsStore.getLogs({
      ...(id ? { id } : {}),
      ...(level ? { level } : {}),
      ...(service ? { service } : {}),
      limit: Number.isFinite(limit) ? limit : 100,
    });
    res.status(200).json({ items });
  }
);

observabilityRouter.get(
  '/api/v1/obs/traces',
  isAuthorizedObsReader,
  (req: Request, res: Response) => {
    const limit = req.query.limit !== undefined ? Number(req.query.limit) : 50;
    const items = defaultObsStore.getTraces(
      Number.isFinite(limit) ? limit : 50
    );
    res.status(200).json({ items });
  }
);

observabilityRouter.get(
  '/api/v1/obs/traces/:traceId',
  isAuthorizedObsReader,
  (req: Request<{ traceId: string }>, res: Response) => {
    const spans = defaultObsStore.getTraceById(req.params.traceId);
    if (spans.length === 0) {
      notFound(
        res,
        req.originalUrl,
        `No trace spans found for '${req.params.traceId}'.`,
        'trace-not-found',
        'Trace Not Found'
      );
      return;
    }
    res.status(200).json({ traceId: req.params.traceId, spans });
  }
);

observabilityRouter.get(
  '/api/v1/obs/alerts',
  isAuthorizedObsReader,
  (_req: Request, res: Response) => {
    res.status(200).json({ items: defaultObsStore.getAlerts() });
  }
);

/**
 * Triggers a labelled alert rehearsal event (TA/Admin only; read-only tokens refused).
 * Always writes a matching structured log entry so alert history matches logs.
 */
observabilityRouter.post(
  '/api/v1/obs/alerts/test-fire',
  (req: Request, res: Response) => {
    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      unauthorized(res, req.originalUrl, 'Provide a TA or Admin Bearer token.');
      return;
    }
    const token = authHeader.substring(7).trim();
    const account = defaultDataStore.getAccountByToken(token);
    if (!account || (account.role !== 'ta' && account.role !== 'admin')) {
      forbidden(
        res,
        req.originalUrl,
        'Only TAs and administrators can trigger a test alert.',
        'forbidden-access',
        'Forbidden Access'
      );
      return;
    }

    const { rule = 'slo_judge_latency_breach', observedValue = 75000 } =
      (req.body ?? {}) as { rule?: unknown; observedValue?: unknown };
    if (
      typeof rule !== 'string' ||
      rule.trim().length === 0 ||
      typeof observedValue !== 'number' ||
      !Number.isFinite(observedValue)
    ) {
      badRequest(
        res,
        req.originalUrl,
        'Provide valid rule string and numeric observedValue.',
        undefined,
        'invalid-alert-body',
        'Invalid Alert Body'
      );
      return;
    }

    const sloTargetMs = getSloJudgeLatencyMs();
    const alert = defaultObsStore.recordAlert({
      rule: rule.trim(),
      severity: 'warning',
      status: 'firing',
      message: `[Rehearsal] ${rule.trim()} fired with observed value ${observedValue}ms (threshold ${sloTargetMs}ms).`,
      sloTargetMs,
      observedValue,
      threshold: sloTargetMs,
      relatedId: `rehearsal-${Date.now()}`,
    });

    res.status(201).json(alert);
  }
);
