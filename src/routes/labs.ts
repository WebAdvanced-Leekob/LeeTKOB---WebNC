import { randomUUID } from 'node:crypto';
import { Router, type Request, type Response } from 'express';
import { badRequest, forbidden, notFound } from '../errors/problem-details.js';
import { authMiddleware } from '../middlewares/auth.middleware.js';
import { defaultDataStore, type StoredLab } from '../store/data-store.js';
import type { ConstraintDefinition } from '../types/constraint.types.js';
import type { AuthUser, Lab } from '../types/review-queue.types.js';
import type { TestCase } from '../types/sandbox.types.js';

export const labsRouter = Router();

const MAX_TEST_CASES = 100;
const MAX_CONSTRAINTS = 20;
const CONSTRAINT_ID = /^[A-Za-z0-9_-]{1,40}$/;
const CONSTRAINT_TYPES: unknown[] = ['ban-list', 'semantic'];

type LabInput = Omit<Lab, 'id' | 'classId'>;
type InvalidParam = { name: string; reason: string };

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/**
 * C3: a lab must be gradable. At least one test (a lab with no tests gave
 * every compiling submission 10), complete test cases and constraints, and a
 * deduction between 0 and 10. Test ids are optional (the web form sends none)
 * and are numbered t1, t2… when missing.
 */
export function validateLabBody(
  body: unknown
): { lab: LabInput } | { invalidParams: InvalidParam[] } {
  const invalid: InvalidParam[] = [];
  const input = isObject(body) ? body : {};
  const { title, statement = '', testCases, constraints } = input;
  const { spendingCapUsd, dueAt } = input;

  if (typeof title !== 'string' || title.trim().length === 0) {
    invalid.push({ name: 'title', reason: 'must be a non-empty string' });
  }
  if (typeof statement !== 'string') {
    invalid.push({ name: 'statement', reason: 'must be a string' });
  }

  const tests: TestCase[] = [];
  if (!Array.isArray(testCases) || testCases.length === 0) {
    invalid.push({
      name: 'testCases',
      reason: 'must be an array with at least one test case',
    });
  } else if (testCases.length > MAX_TEST_CASES) {
    invalid.push({
      name: 'testCases',
      reason: `must have at most ${MAX_TEST_CASES} test cases`,
    });
  } else {
    const ids = new Set<string>();
    testCases.forEach((tc: unknown, i) => {
      const name = `testCases[${i}]`;
      if (!isObject(tc)) {
        invalid.push({ name, reason: 'must be an object' });
        return;
      }
      if (typeof tc.input !== 'string') {
        invalid.push({ name: `${name}.input`, reason: 'must be a string' });
      }
      if (typeof tc.expectedOutput !== 'string') {
        invalid.push({
          name: `${name}.expectedOutput`,
          reason: 'must be a string',
        });
      }
      if (
        tc.id !== undefined &&
        (typeof tc.id !== 'string' || tc.id.trim().length === 0)
      ) {
        invalid.push({
          name: `${name}.id`,
          reason: 'must be a non-empty string',
        });
      }
      const id =
        typeof tc.id === 'string' && tc.id.trim() ? tc.id : `t${i + 1}`;
      if (ids.has(id)) {
        invalid.push({ name: `${name}.id`, reason: `duplicate id '${id}'` });
      }
      ids.add(id);
      tests.push({
        id,
        input: String(tc.input ?? ''),
        expectedOutput: String(tc.expectedOutput ?? ''),
      });
    });
  }

  const checked: ConstraintDefinition[] = [];
  if (!Array.isArray(constraints)) {
    invalid.push({ name: 'constraints', reason: 'must be an array' });
  } else if (constraints.length > MAX_CONSTRAINTS) {
    invalid.push({
      name: 'constraints',
      reason: `must have at most ${MAX_CONSTRAINTS} constraints`,
    });
  } else {
    const ids = new Set<string>();
    constraints.forEach((c: unknown, i) => {
      const name = `constraints[${i}]`;
      if (!isObject(c)) {
        invalid.push({ name, reason: 'must be an object' });
        return;
      }
      if (typeof c.id !== 'string' || !CONSTRAINT_ID.test(c.id)) {
        invalid.push({
          name: `${name}.id`,
          reason: 'must be 1-40 letters, digits, _ or -',
        });
      } else if (ids.has(c.id)) {
        invalid.push({ name: `${name}.id`, reason: `duplicate id '${c.id}'` });
      } else {
        ids.add(c.id);
      }
      if (typeof c.description !== 'string' || c.description.trim() === '') {
        invalid.push({
          name: `${name}.description`,
          reason: 'must be a non-empty string',
        });
      }
      if (
        typeof c.deduction !== 'number' ||
        !Number.isFinite(c.deduction) ||
        c.deduction < 0 ||
        c.deduction > 10
      ) {
        invalid.push({
          name: `${name}.deduction`,
          reason: 'must be a number from 0 to 10',
        });
      }
      if (!CONSTRAINT_TYPES.includes(c.type)) {
        invalid.push({
          name: `${name}.type`,
          reason: "must be 'ban-list' or 'semantic'",
        });
      }
      checked.push({
        id: c.id as string,
        description: c.description as string,
        deduction: c.deduction as number,
        type: c.type as ConstraintDefinition['type'],
      });
    });
  }

  if (
    spendingCapUsd !== undefined &&
    (typeof spendingCapUsd !== 'number' ||
      !Number.isFinite(spendingCapUsd) ||
      spendingCapUsd <= 0)
  ) {
    invalid.push({
      name: 'spendingCapUsd',
      reason: 'must be a positive number',
    });
  }

  let normalizedDueAt: string | undefined;
  if (dueAt !== undefined && dueAt !== null && dueAt !== '') {
    const due = typeof dueAt === 'string' ? Date.parse(dueAt) : NaN;
    if (!Number.isFinite(due)) {
      invalid.push({ name: 'dueAt', reason: 'must be an ISO-8601 date-time' });
    } else if (due <= Date.now()) {
      invalid.push({ name: 'dueAt', reason: 'must be in the future' });
    } else {
      normalizedDueAt = new Date(due).toISOString();
    }
  }

  if (invalid.length > 0) return { invalidParams: invalid };
  return {
    lab: {
      title: title as string,
      statement: statement as string,
      testCases: tests,
      constraints: checked,
      ...(spendingCapUsd !== undefined
        ? { spendingCapUsd: spendingCapUsd as number }
        : {}),
      ...(normalizedDueAt ? { dueAt: normalizedDueAt } : {}),
    },
  };
}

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
      dueAt: lab.dueAt ?? null,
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

    const checked = validateLabBody(req.body);
    if ('invalidParams' in checked) {
      badRequest(
        res,
        req.originalUrl,
        `Invalid lab: ${checked.invalidParams
          .map((p) => `${p.name} ${p.reason}`)
          .join('; ')}.`,
        checked.invalidParams,
        'invalid-lab-body',
        'Invalid Lab Body'
      );
      return;
    }

    const lab = defaultDataStore.createLab({
      id: randomUUID(),
      classId,
      ...checked.lab,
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
