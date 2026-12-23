import { Router, type Request, type Response } from 'express';
import {
  badRequest,
  forbidden,
  notFound,
  PROBLEM_BASE_URL,
  sendProblemDetails,
} from '../errors/problem-details.js';
import { authMiddleware } from '../middlewares/auth.middleware.js';
import { defaultObsStore } from '../observability/obs-store.js';
import {
  deadlinePassed,
  defaultDataStore,
  type ReviewDecision,
} from '../store/data-store.js';
import type { Verdict } from '../types/review-queue.types.js';
import { splitSourceLines } from '../utils/source-lines.js';

export const reviewActionsRouter = Router();
const base = '/api/v1/classes/:classId/labs/:labId';
type LabParams = { classId: string; labId: string };

reviewActionsRouter.use(
  base,
  authMiddleware,
  (req: Request<LabParams>, res, next) => {
    const user = req.user;
    if (!user || (user.role !== 'ta' && user.role !== 'admin')) {
      forbidden(
        res,
        req.originalUrl,
        'Only TAs and administrators can review and publish labs.',
        'student-access-forbidden#FORBIDDEN_ROLE',
        'Forbidden Role'
      );
      return;
    }
    if (
      user.role === 'ta' &&
      !user.assignedClassIds.includes(req.params.classId)
    ) {
      forbidden(
        res,
        req.originalUrl,
        'TA is not assigned to this class.',
        'forbidden-lab-access#FORBIDDEN_LAB_ACCESS',
        'Unauthorized Class Access'
      );
      return;
    }
    const lab = defaultDataStore.getLab(req.params.labId);
    if (!lab || lab.classId !== req.params.classId) {
      notFound(res, req.originalUrl, 'Lab not found in this class.');
      return;
    }
    next();
  }
);

const MAX_EVIDENCE_LINES = 50;

type EvidenceCheck =
  | { lines: number[] }
  | {
      problem: {
        type: string;
        title: string;
        detail: string;
        invalidLines?: number[];
      };
    };

function checkEvidenceLines(
  value: unknown,
  submissionId: string
): EvidenceCheck {
  if (
    !Array.isArray(value) ||
    value.length === 0 ||
    value.length > MAX_EVIDENCE_LINES ||
    !value.every((line) => Number.isInteger(line) && (line as number) >= 1)
  ) {
    return {
      problem: {
        type: `${PROBLEM_BASE_URL}/evidence-required`,
        title: 'Evidence Required',
        detail: `Changing a verdict to violation requires evidenceLines: 1 to ${MAX_EVIDENCE_LINES} code line numbers, counted from 1 (FAQ-09).`,
      },
    };
  }
  const lines = [...new Set(value as number[])].sort((a, b) => a - b);
  const submission = defaultDataStore.getSubmission(submissionId);
  // Items whose submission is not stored (seeded fixtures) keep the line numbers only.
  if (!submission) return { lines };
  const source = splitSourceLines(submission.sourceCode);
  const invalidLines = lines.filter(
    (line) => line > source.length || source[line - 1].trim().length === 0
  );
  if (invalidLines.length > 0) {
    return {
      problem: {
        type: `${PROBLEM_BASE_URL}/invalid-evidence-lines`,
        title: 'Invalid Evidence Lines',
        detail: `Line(s) ${invalidLines.join(', ')} are not non-blank lines of this submission, which has ${source.length} line(s).`,
        invalidLines,
      },
    };
  }
  return { lines };
}

/**
 * FAQ-09: the TA sees the whole submitted code, numbered the same way as the
 * evidence lines. Kept off the review-queue contract so that response is unchanged.
 */
reviewActionsRouter.get(
  `${base}/submissions/:submissionId/source`,
  (req: Request<LabParams & { submissionId: string }>, res: Response) => {
    const submission = defaultDataStore.getSubmission(req.params.submissionId);
    if (!submission || submission.labId !== req.params.labId) {
      notFound(
        res,
        req.originalUrl,
        'Submission not found in this lab.',
        'submission-not-found',
        'Submission Not Found'
      );
      return;
    }
    const lines = splitSourceLines(submission.sourceCode);
    res.setHeader('Cache-Control', 'private, no-store');
    res.status(200).json({
      submissionId: submission.submissionId,
      labId: submission.labId,
      studentAnonymousId: submission.studentAnonymousId,
      lineCount: lines.length,
      lines: lines.map((text, index) => ({ line: index + 1, text })),
    });
  }
);

reviewActionsRouter.post(
  `${base}/review-queue/:itemId/decision`,
  (req: Request<LabParams & { itemId: string }>, res: Response) => {
    const item = defaultDataStore.getReviewItem(req.params.itemId);
    if (!item || item.labId !== req.params.labId) {
      notFound(
        res,
        req.originalUrl,
        'Review item not found in this lab.',
        'review-item-not-found',
        'Review Item Not Found'
      );
      return;
    }
    // FAQ-02: an item of a replaced submission is no longer in the queue.
    if (!defaultDataStore.isCountedSubmission(item.submissionId)) {
      sendProblemDetails(res, {
        type: `${PROBLEM_BASE_URL}/submission-not-counted`,
        title: 'Submission Not Counted',
        status: 409,
        detail:
          'A later submission of the same student replaced this one; review that submission instead (FAQ-02).',
        instance: req.originalUrl,
      });
      return;
    }
    // A confirmed `unsure` is not a decision yet, so the TA may still resolve it.
    if (item.status === 'reviewed' && item.verdict !== 'unsure') {
      sendProblemDetails(res, {
        type: `${PROBLEM_BASE_URL}/item-already-reviewed`,
        title: 'Item Already Reviewed',
        status: 409,
        detail: 'This review item has already been reviewed.',
        instance: req.originalUrl,
      });
      return;
    }
    const { decision, newVerdict, reason, evidenceLines } = (req.body ??
      {}) as {
      decision?: unknown;
      newVerdict?: unknown;
      reason?: unknown;
      evidenceLines?: unknown;
    };
    const verdicts: unknown[] = ['violation', 'unsure', 'pass'];
    if (
      (decision !== 'confirm' && decision !== 'override') ||
      (decision === 'override' &&
        (!verdicts.includes(newVerdict) ||
          (reason !== undefined && typeof reason !== 'string')))
    ) {
      badRequest(
        res,
        req.originalUrl,
        'Provide decision confirm or override; override requires a valid newVerdict and a string reason if supplied.',
        undefined,
        'invalid-review-decision',
        'Invalid Review Decision'
      );
      return;
    }
    // FAQ-09/FAQ-10: no evidence, no deduction. Choosing `violation` means
    // pointing to at least one non-blank line of the submitted code.
    let lines: number[] | undefined;
    if (decision === 'override' && newVerdict === 'violation') {
      const checked = checkEvidenceLines(evidenceLines, item.submissionId);
      if ('problem' in checked) {
        sendProblemDetails(res, {
          ...checked.problem,
          status: 400,
          instance: req.originalUrl,
        });
        return;
      }
      lines = checked.lines;
    }
    const action: ReviewDecision =
      decision === 'confirm'
        ? { decision }
        : {
            decision,
            newVerdict: newVerdict as Verdict,
            ...(typeof reason === 'string' ? { reason } : {}),
            ...(lines ? { evidenceLines: lines } : {}),
          };
    const reviewed = defaultDataStore.reviewItem(item.id, req.user!.id, action);
    // FAQ-10: the decision log (who, when, old and new verdict) also goes to
    // the structured log, searchable by the submission id.
    const log = defaultDataStore.getReviewDecisionLog(reviewed.id);
    const last = log[log.length - 1];
    defaultObsStore.log(
      'info',
      'leetkob-api',
      reviewed.submissionId,
      'TA review decision recorded',
      {
        reviewItemId: reviewed.id,
        constraintId: reviewed.constraintId,
        decision: last?.decision ?? null,
        previousVerdict: last?.previousVerdict ?? null,
        newVerdict: last?.newVerdict ?? null,
        decidedBy: last?.decidedBy ?? null,
      }
    );
    res.status(200).json({
      id: reviewed.id,
      submissionId: reviewed.submissionId,
      studentAnonymousId: reviewed.studentAnonymousId,
      constraintId: reviewed.constraintId,
      constraintDescription: reviewed.constraintDescription,
      verdict: reviewed.verdict,
      suggestedDeduction: reviewed.suggestedDeduction,
      evidence: reviewed.evidence,
      unsureReason: reviewed.unsureReason,
      status: reviewed.status,
      reviewedBy: reviewed.reviewedBy,
      reviewedAt: reviewed.reviewedAt,
    });
  }
);

/**
 * FAQ-10: the full decision history of one review item. Kept off the
 * review-queue contract so its response schema is unchanged.
 */
reviewActionsRouter.get(
  `${base}/review-queue/:itemId/history`,
  (req: Request<LabParams & { itemId: string }>, res: Response) => {
    const item = defaultDataStore.getReviewItem(req.params.itemId);
    if (!item || item.labId !== req.params.labId) {
      notFound(
        res,
        req.originalUrl,
        'Review item not found in this lab.',
        'review-item-not-found',
        'Review Item Not Found'
      );
      return;
    }
    res.status(200).json({
      id: item.id,
      submissionId: item.submissionId,
      constraintId: item.constraintId,
      verdict: item.verdict,
      status: item.status,
      decisions: defaultDataStore.getReviewDecisionLog(item.id),
    });
  }
);

reviewActionsRouter.get(
  `${base}/publish-status`,
  (req: Request<LabParams>, res: Response) => {
    res.status(200).json(defaultDataStore.getPublishStatus(req.params.labId));
  }
);

reviewActionsRouter.post(
  `${base}/publish`,
  (req: Request<LabParams>, res: Response) => {
    const lab = defaultDataStore.getLab(req.params.labId);
    // FAQ-12: Publish only after the deadline. Publishing again stays a no-op.
    if (lab && lab.status !== 'published' && !deadlinePassed(lab)) {
      sendProblemDetails(res, {
        type: `${PROBLEM_BASE_URL}/deadline-not-reached`,
        title: 'Deadline Not Reached',
        status: 409,
        detail: `This lab accepts submissions until ${lab.dueAt}; marks can be published after that (FAQ-12).`,
        instance: req.originalUrl,
      });
      return;
    }
    const status = defaultDataStore.getPublishStatus(req.params.labId);
    if (!status.canPublish) {
      sendProblemDetails(res, {
        type: `${PROBLEM_BASE_URL}/unreviewed-items`,
        title: 'Unreviewed Items Remain',
        status: 400,
        detail: 'Review every pending item before publishing this lab.',
        instance: req.originalUrl,
        ...status,
      });
      return;
    }
    res.status(200).json(defaultDataStore.publishLab(req.params.labId));
  }
);
