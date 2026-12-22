import { randomUUID } from 'node:crypto';
import { Router, type Request, type Response } from 'express';
import { badRequest, forbidden, notFound } from '../errors/problem-details.js';
import { authMiddleware } from '../middlewares/auth.middleware.js';
import { defaultDataStore, type StoredLab } from '../store/data-store.js';
import type { AuthUser, Lab } from '../types/review-queue.types.js';

export const labsRouter = Router();

function serializeLabForUser(lab: StoredLab, user: AuthUser) {
  if (user.role === 'student') {
    // FAQ-02 & FAQ-06: students see constraints and deductions, never test inputs/outputs.
    return {
      id: lab.id,
      classId: lab.classId,
      title: lab.title,
      statement: lab.statement,
      constraints: lab.constraints,
      testCount: lab.testCases.length,
      status: lab.status ?? 'draft',
      publishedAt: lab.publishedAt ?? null,
    };
  }
  return {
    ...lab,
    status: lab.status ?? 'draft',
    publishedAt: lab.publishedAt ?? null,
  };
}

labsRouter.get(
  '/api/v1/auth/me',
  authMiddleware,
  (req: Request, res: Response) => {
    res.status(200).json(req.user);
  }
);

labsRouter.get(
  '/api/v1/classes/:classId/labs',
  authMiddleware,
  (req: Request<{ classId: string }>, res: Response) => {
    const { classId } = req.params;
    const user = req.user;
    if (!user) {
      forbidden(res, req.originalUrl, 'Authentication required.');
      return;
    }
    if (user.role !== 'admin' && !user.assignedClassIds.includes(classId)) {
      forbidden(
        res,
        req.originalUrl,
        `User '${user.username}' is not assigned to class '${classId}'.`,
        'forbidden-lab-access#FORBIDDEN_LAB_ACCESS',
        'Unauthorized Class Access'
      );
      return;
    }
    const labs = defaultDataStore
      .getLabsByClassId(classId)
      .map((lab) => serializeLabForUser(lab as StoredLab, user));
    res.status(200).json({ items: labs });
  }
);

labsRouter.get(
  '/api/v1/classes/:classId/labs/:labId',
  authMiddleware,
  (req: Request<{ classId: string; labId: string }>, res: Response) => {
    const { classId, labId } = req.params;
    const user = req.user;
    if (!user) {
      forbidden(res, req.originalUrl, 'Authentication required.');
      return;
    }
    if (user.role !== 'admin' && !user.assignedClassIds.includes(classId)) {
      forbidden(
        res,
        req.originalUrl,
        `User '${user.username}' is not assigned to class '${classId}'.`,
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
    res.status(200).json(serializeLabForUser(lab, user));
  }
);

labsRouter.post(
  '/api/v1/classes/:classId/labs',
  authMiddleware,
  (req: Request<{ classId: string }>, res: Response) => {
    const { classId } = req.params;
    const user = req.user;

    if (!user || (user.role !== 'ta' && user.role !== 'admin')) {
      forbidden(
        res,
        req.originalUrl,
        'Only TAs and administrators can create labs.',
        'student-access-forbidden#FORBIDDEN_ROLE',
        'Forbidden Role'
      );
      return;
    }

    if (user.role === 'ta' && !user.assignedClassIds.includes(classId)) {
      forbidden(
        res,
        req.originalUrl,
        `TA '${user.username}' is not assigned to class '${classId}'.`,
        'forbidden-lab-access#FORBIDDEN_LAB_ACCESS',
        'Unauthorized Class Access'
      );
      return;
    }

    const {
      title,
      statement = '',
      testCases,
      constraints,
      spendingCapUsd,
    } = (req.body ?? {}) as Partial<Lab>;

    if (
      typeof title !== 'string' ||
      title.trim().length === 0 ||
      typeof statement !== 'string' ||
      !Array.isArray(testCases) ||
      !Array.isArray(constraints) ||
      (spendingCapUsd !== undefined &&
        (typeof spendingCapUsd !== 'number' ||
          !Number.isFinite(spendingCapUsd) ||
          spendingCapUsd <= 0))
    ) {
      badRequest(
        res,
        req.originalUrl,
        'Provide a non-empty title, testCases and constraints arrays, a string statement if supplied, and a positive spendingCapUsd if supplied.',
        undefined,
        'invalid-lab-body',
        'Invalid Lab Body'
      );
      return;
    }

    const lab = defaultDataStore.createLab({
      id: randomUUID(),
      classId,
      title,
      statement,
      testCases,
      constraints,
      ...(spendingCapUsd !== undefined ? { spendingCapUsd } : {}),
    });

    res.status(201).json(lab);
  }
);

/**
 * Idempotently enroll a student account in a class (used for load tests & onboarding).
 * Restricted to admins and TAs assigned to the target class.
 */
labsRouter.post(
  '/api/v1/classes/:classId/students',
  authMiddleware,
  (req: Request<{ classId: string }>, res: Response) => {
    const { classId } = req.params;
    const user = req.user;

    if (!user || (user.role !== 'ta' && user.role !== 'admin')) {
      forbidden(
        res,
        req.originalUrl,
        'Only TAs and administrators can enroll students.',
        'student-access-forbidden#FORBIDDEN_ROLE',
        'Forbidden Role'
      );
      return;
    }

    if (user.role === 'ta' && !user.assignedClassIds.includes(classId)) {
      forbidden(
        res,
        req.originalUrl,
        `TA '${user.username}' is not assigned to class '${classId}'.`,
        'forbidden-lab-access#FORBIDDEN_LAB_ACCESS',
        'Unauthorized Class Access'
      );
      return;
    }

    const { token, id, username } = (req.body ?? {}) as {
      token?: unknown;
      id?: unknown;
      username?: unknown;
    };
    if (
      typeof token !== 'string' ||
      token.trim().length === 0 ||
      typeof id !== 'string' ||
      id.trim().length === 0 ||
      typeof username !== 'string' ||
      username.trim().length === 0
    ) {
      badRequest(
        res,
        req.originalUrl,
        'Provide non-empty token, id, and username strings.',
        undefined,
        'invalid-student-body',
        'Invalid Student Body'
      );
      return;
    }

    const student: AuthUser = {
      id: id.trim(),
      username: username.trim(),
      role: 'student',
      assignedClassIds: [classId],
    };
    const created = defaultDataStore.createAccount(token.trim(), student);
    res.status(created ? 201 : 200).json({
      created,
      user: defaultDataStore.getAccountByToken(token.trim()) ?? student,
    });
  }
);
