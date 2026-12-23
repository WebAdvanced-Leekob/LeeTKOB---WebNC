import { Router, type Request, type Response } from 'express';
import {
  badRequest,
  forbidden,
  notFound,
  PROBLEM_BASE_URL,
  sendProblemDetails,
} from '../errors/problem-details.js';
import { authMiddleware } from '../middlewares/auth.middleware.js';
import { defaultDataStore } from '../store/data-store.js';

export const appealsRouter = Router();

const APPEAL_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;

/**
 * Student submits an appeal for a single confirmed deduction after publish.
 * Enforces FAQ-13 (only after publish, within 7 days, >= 1 sentence reason)
 * and FAQ-14 (at most one student appeal per deduction).
 */
appealsRouter.post(
  '/api/v1/submissions/:submissionId/appeals',
  authMiddleware,
  (req: Request<{ submissionId: string }>, res: Response) => {
    const { submissionId } = req.params;
    const user = req.user;

    const submission = defaultDataStore.getSubmission(submissionId);
    if (!submission) {
      notFound(
        res,
        req.originalUrl,
        'Submission not found.',
        'submission-not-found',
        'Submission Not Found'
      );
      return;
    }

    if (
      !user ||
      user.role !== 'student' ||
      user.id !== submission.studentAnonymousId
    ) {
      forbidden(
        res,
        req.originalUrl,
        'Only the submitting student can appeal this submission.',
        'forbidden-submission-access',
        'Forbidden Submission Access'
      );
      return;
    }

    const lab = defaultDataStore.getLab(submission.labId);
    if (!lab) {
      notFound(res, req.originalUrl, 'Lab not found.');
      return;
    }

    if (lab.status !== 'published') {
      sendProblemDetails(res, {
        type: `${PROBLEM_BASE_URL}/lab-not-published`,
        title: 'Lab Not Published',
        status: 409,
        detail:
          'Appeals can only be submitted after the lab marks are published.',
        instance: req.originalUrl,
      });
      return;
    }

    if (lab.publishedAt) {
      const publishedMs = Date.parse(lab.publishedAt);
      if (
        Number.isFinite(publishedMs) &&
        Date.now() - publishedMs > APPEAL_WINDOW_MS
      ) {
        sendProblemDetails(res, {
          type: `${PROBLEM_BASE_URL}/appeal-window-expired`,
          title: 'Appeal Window Expired',
          status: 400,
          detail: 'The 7-day appeal window for this lab has closed.',
          instance: req.originalUrl,
        });
        return;
      }
    }

    // FAQ-02: only the last submission is marked, so only it can be appealed.
    if (!defaultDataStore.isCountedSubmission(submissionId)) {
      sendProblemDetails(res, {
        type: `${PROBLEM_BASE_URL}/submission-not-counted`,
        title: 'Submission Not Counted',
        status: 409,
        detail:
          'A later submission replaced this one; only your last submission is marked and can be appealed (FAQ-02).',
        instance: req.originalUrl,
      });
      return;
    }

    const { reviewItemId, reason } = (req.body ?? {}) as {
      reviewItemId?: unknown;
      reason?: unknown;
    };

    if (
      typeof reviewItemId !== 'string' ||
      reviewItemId.trim().length === 0 ||
      typeof reason !== 'string' ||
      reason.trim().length === 0
    ) {
      badRequest(
        res,
        req.originalUrl,
        'Provide a non-empty reviewItemId and reason explaining why you did not violate the constraint.',
        undefined,
        'invalid-appeal-body',
        'Invalid Appeal Body'
      );
      return;
    }

    const reviewItem = defaultDataStore.getReviewItem(reviewItemId);
    if (
      !reviewItem ||
      reviewItem.labId !== lab.id ||
      reviewItem.submissionId !== submissionId ||
      reviewItem.status !== 'reviewed' ||
      reviewItem.verdict !== 'violation'
    ) {
      notFound(
        res,
        req.originalUrl,
        'Confirmed deduction not found for this submission.',
        'deduction-not-found',
        'Deduction Not Found'
      );
      return;
    }

    const existing = defaultDataStore
      .getAppealsBySubmission(submissionId)
      .find((a) => a.reviewItemId === reviewItemId);
    if (existing) {
      sendProblemDetails(res, {
        type: `${PROBLEM_BASE_URL}/appeal-already-exists`,
        title: 'Appeal Already Exists',
        status: 409,
        detail:
          'Each deduction can only be appealed once by the student (FAQ-14).',
        instance: req.originalUrl,
      });
      return;
    }

    const appeal = defaultDataStore.createAppeal({
      labId: lab.id,
      submissionId,
      studentAnonymousId: user.id,
      reviewItemId,
      constraintId: reviewItem.constraintId,
      studentReason: reason.trim(),
    });

    res.status(201).json(appeal);
  }
);

appealsRouter.get(
  '/api/v1/classes/:classId/labs/:labId/appeals',
  authMiddleware,
  (req: Request<{ classId: string; labId: string }>, res: Response) => {
    const { classId, labId } = req.params;
    const user = req.user;
    if (!user || (user.role !== 'ta' && user.role !== 'admin')) {
      forbidden(
        res,
        req.originalUrl,
        'Only TAs and administrators can list lab appeals.',
        'student-access-forbidden#FORBIDDEN_ROLE',
        'Forbidden Role'
      );
      return;
    }
    if (user.role === 'ta' && !user.assignedClassIds.includes(classId)) {
      forbidden(
        res,
        req.originalUrl,
        'TA is not assigned to this class.',
        'forbidden-lab-access#FORBIDDEN_LAB_ACCESS',
        'Unauthorized Class Access'
      );
      return;
    }
    const lab = defaultDataStore.getLab(labId);
    if (!lab || lab.classId !== classId) {
      notFound(res, req.originalUrl, 'Lab not found in this class.');
      return;
    }

    res.status(200).json({ items: defaultDataStore.getAppealsByLab(labId) });
  }
);

appealsRouter.post(
  '/api/v1/classes/:classId/labs/:labId/appeals/:appealId/decision',
  authMiddleware,
  (
    req: Request<{ classId: string; labId: string; appealId: string }>,
    res: Response
  ) => {
    const { classId, labId, appealId } = req.params;
    const user = req.user;
    if (!user || (user.role !== 'ta' && user.role !== 'admin')) {
      forbidden(
        res,
        req.originalUrl,
        'Only TAs and administrators can decide appeals.',
        'student-access-forbidden#FORBIDDEN_ROLE',
        'Forbidden Role'
      );
      return;
    }
    if (user.role === 'ta' && !user.assignedClassIds.includes(classId)) {
      forbidden(
        res,
        req.originalUrl,
        'TA is not assigned to this class.',
        'forbidden-lab-access#FORBIDDEN_LAB_ACCESS',
        'Unauthorized Class Access'
      );
      return;
    }
    const lab = defaultDataStore.getLab(labId);
    if (!lab || lab.classId !== classId) {
      notFound(res, req.originalUrl, 'Lab not found in this class.');
      return;
    }

    const appeal = defaultDataStore.getAppeal(appealId);
    if (!appeal || appeal.labId !== labId) {
      notFound(
        res,
        req.originalUrl,
        'Appeal not found in this lab.',
        'appeal-not-found',
        'Appeal Not Found'
      );
      return;
    }

    if (appeal.status !== 'pending') {
      sendProblemDetails(res, {
        type: `${PROBLEM_BASE_URL}/appeal-already-decided`,
        title: 'Appeal Already Decided',
        status: 409,
        detail: 'This appeal has already been decided.',
        instance: req.originalUrl,
      });
      return;
    }

    const { decision, reason } = (req.body ?? {}) as {
      decision?: unknown;
      reason?: unknown;
    };
    if (
      (decision !== 'accept' && decision !== 'reject') ||
      typeof reason !== 'string' ||
      reason.trim().length === 0
    ) {
      badRequest(
        res,
        req.originalUrl,
        'Provide decision accept or reject along with a non-empty reason (FAQ-13).',
        undefined,
        'invalid-appeal-decision',
        'Invalid Appeal Decision'
      );
      return;
    }

    const result = defaultDataStore.decideAppeal(
      appealId,
      user.id,
      decision,
      reason.trim()
    );
    res.status(200).json(result);
  }
);

/**
 * Post-publish TA mark/deduction adjustment per FAQ-12 and FAQ-14.
 * Allows TAs to correct a mark or remove a deduction even after rejecting a student appeal.
 */
appealsRouter.post(
  '/api/v1/classes/:classId/labs/:labId/submissions/:submissionId/adjust',
  authMiddleware,
  (
    req: Request<{ classId: string; labId: string; submissionId: string }>,
    res: Response
  ) => {
    const { classId, labId, submissionId } = req.params;
    const user = req.user;
    if (!user || (user.role !== 'ta' && user.role !== 'admin')) {
      forbidden(
        res,
        req.originalUrl,
        'Only TAs and administrators can adjust published marks.',
        'student-access-forbidden#FORBIDDEN_ROLE',
        'Forbidden Role'
      );
      return;
    }
    if (user.role === 'ta' && !user.assignedClassIds.includes(classId)) {
      forbidden(
        res,
        req.originalUrl,
        'TA is not assigned to this class.',
        'forbidden-lab-access#FORBIDDEN_LAB_ACCESS',
        'Unauthorized Class Access'
      );
      return;
    }
    const lab = defaultDataStore.getLab(labId);
    if (!lab || lab.classId !== classId) {
      notFound(res, req.originalUrl, 'Lab not found in this class.');
      return;
    }
    if (lab.status !== 'published') {
      sendProblemDetails(res, {
        type: `${PROBLEM_BASE_URL}/lab-not-published`,
        title: 'Lab Not Published',
        status: 409,
        detail: 'Marks can only be adjusted with this endpoint after publish.',
        instance: req.originalUrl,
      });
      return;
    }

    const submission = defaultDataStore.getSubmission(submissionId);
    if (!submission || submission.labId !== labId) {
      notFound(
        res,
        req.originalUrl,
        'Submission not found in this lab.',
        'submission-not-found',
        'Submission Not Found'
      );
      return;
    }

    if (!defaultDataStore.isCountedSubmission(submissionId)) {
      sendProblemDetails(res, {
        type: `${PROBLEM_BASE_URL}/submission-not-counted`,
        title: 'Submission Not Counted',
        status: 409,
        detail:
          "A later submission of the same student replaced this one; adjust the student's last submission (FAQ-02).",
        instance: req.originalUrl,
      });
      return;
    }

    const { reviewItemId, removeDeduction, newScore, reason } = (req.body ??
      {}) as {
      reviewItemId?: unknown;
      removeDeduction?: unknown;
      newScore?: unknown;
      reason?: unknown;
    };

    if (
      typeof reason !== 'string' ||
      reason.trim().length === 0 ||
      (reviewItemId !== undefined && typeof reviewItemId !== 'string') ||
      (removeDeduction !== undefined && typeof removeDeduction !== 'boolean') ||
      (newScore !== undefined &&
        (typeof newScore !== 'number' ||
          !Number.isFinite(newScore) ||
          newScore < 0 ||
          newScore > 10))
    ) {
      badRequest(
        res,
        req.originalUrl,
        'Provide a non-empty reason and valid optional reviewItemId, removeDeduction boolean, or newScore in [0, 10].',
        undefined,
        'invalid-adjustment-body',
        'Invalid Adjustment Body'
      );
      return;
    }

    if (reviewItemId !== undefined) {
      const item = defaultDataStore.getReviewItem(reviewItemId);
      if (!item || item.labId !== labId || item.submissionId !== submissionId) {
        notFound(
          res,
          req.originalUrl,
          'Review item not found for this submission.',
          'review-item-not-found',
          'Review Item Not Found'
        );
        return;
      }
    }

    const result = defaultDataStore.adjustSubmissionAfterPublish(
      labId,
      submissionId,
      user.id,
      {
        ...(reviewItemId !== undefined ? { reviewItemId } : {}),
        ...(removeDeduction !== undefined ? { removeDeduction } : {}),
        ...(newScore !== undefined ? { newScore } : {}),
        reason: reason.trim(),
      }
    );

    res.status(200).json(result);
  }
);
