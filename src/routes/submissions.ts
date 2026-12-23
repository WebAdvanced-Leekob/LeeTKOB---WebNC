import { randomUUID } from 'node:crypto';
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
import { defaultSubmissionQueue } from '../queue/submission-queue.js';
import { deadlinePassed, defaultDataStore } from '../store/data-store.js';
import type { SubmissionJob } from '../types/sandbox.types.js';
import { asyncHandler } from '../utils/async-handler.js';
import { studentJudgeView } from '../utils/student-judge-view.js';

export const submissionsRouter = Router();

/** FAQ-05: code over 64 KB is refused and does not count as a submission. */
export const MAX_SOURCE_CODE_BYTES = 64 * 1024;

submissionsRouter.post(
  '/api/v1/classes/:classId/labs/:labId/submissions',
  authMiddleware,
  asyncHandler(
    async (req: Request<{ classId: string; labId: string }>, res: Response) => {
      const { classId, labId } = req.params;
      const user = req.user;
      if (
        !user ||
        user.role !== 'student' ||
        !user.assignedClassIds.includes(classId)
      ) {
        forbidden(
          res,
          req.originalUrl,
          'Only students enrolled in this class can submit code.'
        );
        return;
      }

      const lab = defaultDataStore.getLab(labId);
      if (!lab || lab.classId !== classId) {
        notFound(res, req.originalUrl, 'Lab not found in this class.');
        return;
      }

      // FAQ-12: marks are published once for the whole lab; a later submission
      // would get a mark nobody reviewed, so the lab stops accepting code.
      if (lab.status === 'published') {
        sendProblemDetails(res, {
          type: `${PROBLEM_BASE_URL}/lab-already-published`,
          title: 'Lab Already Published',
          status: 409,
          detail:
            'Marks for this lab are already published; new submissions are closed.',
          instance: req.originalUrl,
        });
        return;
      }

      // FAQ-03: the deadline is compared with the time the server received
      // the submission; one received before it stays valid while it waits.
      const submitStart = new Date();
      if (lab.dueAt && deadlinePassed(lab, submitStart.getTime())) {
        sendProblemDetails(res, {
          type: `${PROBLEM_BASE_URL}/submission-deadline-passed`,
          title: 'Submission Deadline Passed',
          status: 409,
          detail: `The deadline for this lab was ${lab.dueAt}; submissions are closed (FAQ-03).`,
          instance: req.originalUrl,
        });
        return;
      }

      const { sourceCode } = (req.body ?? {}) as { sourceCode?: unknown };
      if (typeof sourceCode !== 'string' || sourceCode.trim().length === 0) {
        badRequest(
          res,
          req.originalUrl,
          'Provide a non-empty sourceCode string.',
          undefined,
          'invalid-submission-body',
          'Invalid Submission Body'
        );
        return;
      }
      const codeBytes = Buffer.byteLength(sourceCode, 'utf8');
      if (codeBytes > MAX_SOURCE_CODE_BYTES) {
        sendProblemDetails(res, {
          type: `${PROBLEM_BASE_URL}/source-code-too-large`,
          title: 'Source Code Too Large',
          status: 413,
          detail: `The code is ${codeBytes} bytes; the limit is ${MAX_SOURCE_CODE_BYTES} bytes (64 KB, FAQ-05). It was not recorded as a submission.`,
          instance: req.originalUrl,
        });
        return;
      }

      // The job carries no copy of the lab's tests; the worker reads them.
      const job: SubmissionJob = {
        submissionId: randomUUID(),
        labId,
        studentAnonymousId: user.id,
        sourceCode,
      };
      defaultDataStore.createSubmission(job, submitStart.toISOString());
      try {
        await defaultSubmissionQueue.enqueue(job);
        const submitEnd = new Date();
        defaultObsStore.markEnqueued(job.submissionId, submitEnd.toISOString());
        defaultObsStore.recordSpan({
          traceId: job.submissionId,
          parentSpanId: null,
          name: 'http.submit',
          service: 'leetkob-api',
          startTime: submitStart.toISOString(),
          endTime: submitEnd.toISOString(),
          durationMs: submitEnd.getTime() - submitStart.getTime(),
          status: 'ok',
          attributes: {
            labId,
            codeLengthBytes: Buffer.byteLength(sourceCode, 'utf8'),
          },
        });
        defaultObsStore.log(
          'info',
          'leetkob-api',
          job.submissionId,
          'Submission accepted and enqueued',
          { labId, codeLengthBytes: Buffer.byteLength(sourceCode, 'utf8') }
        );
        res
          .status(202)
          .json({ submissionId: job.submissionId, status: 'queued' });
      } catch {
        const submitEnd = new Date();
        defaultObsStore.recordSpan({
          traceId: job.submissionId,
          parentSpanId: null,
          name: 'http.submit',
          service: 'leetkob-api',
          startTime: submitStart.toISOString(),
          endTime: submitEnd.toISOString(),
          durationMs: submitEnd.getTime() - submitStart.getTime(),
          status: 'error',
          attributes: { labId, error: 'enqueue_failed' },
        });
        defaultObsStore.log(
          'error',
          'leetkob-api',
          job.submissionId,
          'Failed to enqueue submission',
          { labId }
        );
        sendProblemDetails(res, {
          type: `${PROBLEM_BASE_URL}/submission-queue-error`,
          title: 'Submission Queue Error',
          status: 500,
          detail: 'Unable to enqueue submission.',
          instance: req.originalUrl,
        });
      }
    }
  )
);

/**
 * Product Owners' FAQ-08 (2026-10-25), docs/FAQ.md#faq-08: before TA
 * Publish, hide constraint-review results from BOTH hard rules and the model,
 * including verdicts, evidence and deductions. FAQ-02 (docs/FAQ.md#faq-02)
 * allows judge feedback but hides test inputs/outputs. Keep this status endpoint
 * explicitly allowlisted; never serialize internal review or raw test data.
 */
submissionsRouter.get(
  '/api/v1/submissions/:submissionId',
  authMiddleware,
  asyncHandler(
    async (req: Request<{ submissionId: string }>, res: Response) => {
      const { submissionId } = req.params;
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
        req.user?.role !== 'student' ||
        req.user.id !== submission.studentAnonymousId
      ) {
        forbidden(
          res,
          req.originalUrl,
          'Only the submitting student can access this submission.'
        );
        return;
      }

      const queueStatus = await defaultSubmissionQueue.getStatus(submissionId);
      const status =
        submission.status === 'completed' || submission.status === 'failed'
          ? submission.status
          : (queueStatus ?? submission.status);
      const [queueResult] =
        await defaultSubmissionQueue.getResults(submissionId);
      const result = queueResult ?? submission.result;
      const publishedSummary =
        defaultDataStore.getPublishedMarkSummary(submissionId);

      // Allowlist student-visible fields: judge feedback only (FAQ-02), no review data (FAQ-08).
      res.status(200).json({
        submissionId,
        status,
        ...(result ? studentJudgeView(result) : {}),
        ...(publishedSummary ? publishedSummary : {}),
      });
    }
  )
);

submissionsRouter.get(
  '/api/v1/classes/:classId/labs/:labId/submissions',
  authMiddleware,
  (req: Request<{ classId: string; labId: string }>, res: Response) => {
    const { classId, labId } = req.params;
    const user = req.user;
    const lab = defaultDataStore.getLab(labId);
    if (!lab || lab.classId !== classId) {
      notFound(res, req.originalUrl, 'Lab not found in this class.');
      return;
    }
    if (!user) {
      forbidden(res, req.originalUrl, 'Authentication required.');
      return;
    }
    if (user.role !== 'admin' && !user.assignedClassIds.includes(classId)) {
      forbidden(
        res,
        req.originalUrl,
        'User is not assigned to this class.',
        'forbidden-lab-access#FORBIDDEN_LAB_ACCESS',
        'Unauthorized Class Access'
      );
      return;
    }

    const list =
      user.role === 'student'
        ? defaultDataStore.getSubmissionsByStudent(labId, user.id)
        : defaultDataStore.getSubmissionsByLab(labId);

    // One store read for every row's mark, not one per row (C8).
    const summaries = defaultDataStore.getPublishedMarkSummaries(
      list.map((sub) => sub.submissionId)
    );
    // FAQ-02: the student's last submission is the one that counts.
    const latestByStudent = new Map<string, string>();
    for (const sub of list) {
      latestByStudent.set(sub.studentAnonymousId, sub.submissionId);
    }
    const receivedAt = defaultDataStore.getSubmissionReceivedAtMap(
      list.map((sub) => sub.submissionId)
    );

    const items = list.map((sub) => {
      const publishedSummary = summaries.get(sub.submissionId);
      return {
        submissionId: sub.submissionId,
        labId: sub.labId,
        studentAnonymousId: sub.studentAnonymousId,
        status: sub.status,
        receivedAt: receivedAt.get(sub.submissionId) ?? null,
        ...(sub.result ? studentJudgeView(sub.result) : {}),
        ...(publishedSummary ? publishedSummary : { published: false }),
        counted:
          latestByStudent.get(sub.studentAnonymousId) === sub.submissionId,
      };
    });

    res.status(200).json({ items });
  }
);

/**
 * Real-time submission status stream (Server-Sent Events).
 * Sends allowlisted updates only (FAQ-08) until status reaches completed/failed.
 */
submissionsRouter.get(
  '/api/v1/submissions/:submissionId/stream',
  authMiddleware,
  asyncHandler(
    async (req: Request<{ submissionId: string }>, res: Response) => {
      const { submissionId } = req.params;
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
        req.user?.role !== 'student' ||
        req.user.id !== submission.studentAnonymousId
      ) {
        forbidden(
          res,
          req.originalUrl,
          'Only the submitting student can stream this submission.'
        );
        return;
      }

      res.setHeader('Content-Type', 'text/event-stream');
      res.setHeader('Cache-Control', 'no-cache');
      res.setHeader('Connection', 'keep-alive');
      res.setHeader('X-Accel-Buffering', 'no');
      if (typeof res.flushHeaders === 'function') {
        res.flushHeaders();
      }

      let closed = false;
      let lastSerialized = '';

      const buildSnapshot = async () => {
        const current = defaultDataStore.getSubmission(submissionId);
        const queueStatus =
          await defaultSubmissionQueue.getStatus(submissionId);
        const status =
          current?.status === 'completed' || current?.status === 'failed'
            ? current.status
            : (queueStatus ?? current?.status ?? submission.status);
        const [queueResult] =
          await defaultSubmissionQueue.getResults(submissionId);
        const result = queueResult ?? current?.result ?? null;
        const publishedSummary =
          defaultDataStore.getPublishedMarkSummary(submissionId);
        return {
          submissionId,
          status,
          ...(result ? studentJudgeView(result) : {}),
          ...(publishedSummary ? publishedSummary : {}),
        };
      };

      const sendUpdate = async (): Promise<boolean> => {
        if (closed) return true;
        const snapshot = await buildSnapshot();
        const serialized = JSON.stringify(snapshot);
        if (serialized !== lastSerialized) {
          lastSerialized = serialized;
          res.write(`event: status\ndata: ${serialized}\n\n`);
        }
        if (snapshot.status === 'completed' || snapshot.status === 'failed') {
          res.end();
          closed = true;
          return true;
        }
        return false;
      };

      const isDone = await sendUpdate();
      if (isDone) return;

      const pollInterval = setInterval(() => {
        void sendUpdate().then(
          (done) => {
            if (done) {
              clearInterval(pollInterval);
              clearInterval(heartbeat);
            }
          },
          (error: unknown) => {
            // Headers are already sent: close the stream; the page falls back to polling.
            closed = true;
            clearInterval(pollInterval);
            clearInterval(heartbeat);
            defaultObsStore.log(
              'error',
              'leetkob-api',
              submissionId,
              'Submission status stream failed',
              { error: error instanceof Error ? error.message : String(error) }
            );
            res.end();
          }
        );
      }, 1000);

      const heartbeat = setInterval(() => {
        if (!closed) {
          res.write(': keep-alive\n\n');
        }
      }, 15000);

      req.on('close', () => {
        closed = true;
        clearInterval(pollInterval);
        clearInterval(heartbeat);
      });
    }
  )
);
