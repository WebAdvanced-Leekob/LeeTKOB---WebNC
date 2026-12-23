/**
 * Background Judge Worker
 * CSC13114 - LeeTKOB PA#3 (Criterion 2)
 */

import { randomUUID } from 'node:crypto';
import { evaluateSubmissionWithEngine } from '../engine/constraint-adapter.js';
import { defaultObsStore, runWithTraceId } from '../observability/obs-store.js';
import { runSandboxCode } from '../sandbox/runner.js';
import {
  defaultDataStore,
  DataStore,
  type StoredReviewQueueItem,
} from '../store/data-store.js';
import type { ConstraintVerdict } from '../types/constraint.types.js';
import type { SandboxExecutionResult } from '../types/sandbox.types.js';
import { defaultSubmissionQueue, SubmissionQueue } from './submission-queue.js';

/** Deterministic PRNG (Mulberry32) for reproducible fixed-seed sampling tests. */
export function createSeededRng(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export interface JudgeWorkerOptions {
  rng?: () => number;
  seed?: number;
  /** Jobs judged at the same time by this worker (default 1). */
  concurrency?: number;
  /** First wait after a sandbox outage, doubled per failure in a row (default 2 s). */
  sandboxRetryBaseMs?: number;
  /** Longest wait between sandbox retries (default 30 s). */
  sandboxRetryMaxMs?: number;
}

/** startAndDrain() gives up after this many sandbox outages in a row. */
const MAX_DRAIN_OUTAGE_RETRIES = 5;

export class JudgeWorker {
  private isRunning = false;
  private activeJobs = 0;
  private concurrency = 1;
  private readonly rng: () => number;
  private readonly sandboxRetryBaseMs: number;
  private readonly sandboxRetryMaxMs: number;
  private sandboxFailures = 0;
  private sandboxRetryAt = 0;

  constructor(
    private readonly queue: SubmissionQueue = defaultSubmissionQueue,
    private readonly dataStore: DataStore = defaultDataStore,
    options?: JudgeWorkerOptions
  ) {
    if (options?.rng) {
      this.rng = options.rng;
    } else if (options?.seed !== undefined) {
      this.rng = createSeededRng(options.seed);
    } else if (process.env.REVIEW_SAMPLE_SEED !== undefined) {
      const parsed = Number(process.env.REVIEW_SAMPLE_SEED);
      this.rng = Number.isFinite(parsed)
        ? createSeededRng(parsed)
        : () => Math.random();
    } else {
      this.rng = () => Math.random();
    }
    if (options?.concurrency !== undefined) {
      this.setConcurrency(options.concurrency);
    }
    this.sandboxRetryBaseMs = options?.sandboxRetryBaseMs ?? 2000;
    this.sandboxRetryMaxMs = options?.sandboxRetryMaxMs ?? 30000;
  }

  private setConcurrency(concurrency: number): void {
    this.concurrency = Number.isFinite(concurrency)
      ? Math.max(1, Math.floor(concurrency))
      : 1;
  }

  /** Stop picking up new jobs; jobs already running are allowed to finish. */
  stop(): void {
    this.isRunning = false;
  }

  /**
   * Start taking jobs. `concurrency` caps how many processNext() calls may
   * judge at once; dequeue is atomic under the queue file lock, so two calls
   * never receive the same job.
   */
  start(concurrency?: number): void {
    if (concurrency !== undefined) this.setConcurrency(concurrency);
    this.isRunning = true;
  }

  /**
   * Use the same pipeline for manual draining and background polling. Waits
   * out a sandbox outage (up to MAX_DRAIN_OUTAGE_RETRIES times) instead of
   * returning with jobs still queued.
   */
  async startAndDrain(): Promise<void> {
    this.start();
    let outages = 0;
    for (;;) {
      if (await this.processNext()) continue;
      const waitMs = this.sandboxRetryAt - Date.now();
      if (!this.isRunning || waitMs <= 0) return; // queue empty or stopped
      if (++outages > MAX_DRAIN_OUTAGE_RETRIES) return;
      await new Promise((resolve) => setTimeout(resolve, waitMs));
    }
  }

  /**
   * The sandbox failed, not the student's code: give the job back to the
   * queue (front, receipt time kept) and pause new jobs with a growing delay.
   * Nothing is stored, so the student never gets a 0 for an outage; a long
   * outage shows up as the queue-age alert instead.
   */
  private async deferForSandboxOutage(
    submissionId: string,
    enqueuedAt: string | null,
    reason: string
  ): Promise<void> {
    await this.queue.release(submissionId);
    if (enqueuedAt) defaultObsStore.markEnqueued(submissionId, enqueuedAt);
    this.sandboxFailures += 1;
    const delayMs = Math.min(
      this.sandboxRetryBaseMs * 2 ** (this.sandboxFailures - 1),
      this.sandboxRetryMaxMs
    );
    this.sandboxRetryAt = Date.now() + delayMs;
    defaultObsStore.log(
      'error',
      'leetkob-worker',
      submissionId,
      'Sandbox unavailable: submission re-queued, not judged',
      {
        reason,
        retryInMs: delayMs,
        consecutiveFailures: this.sandboxFailures,
      }
    );
  }

  async processNext(): Promise<boolean> {
    if (
      !this.isRunning ||
      this.activeJobs >= this.concurrency ||
      Date.now() < this.sandboxRetryAt
    ) {
      return false;
    }
    this.activeJobs += 1;
    try {
      const job = await this.queue.dequeue();
      if (!job) return false;
      if ((await this.queue.getResults(job.submissionId)).length > 0) {
        return true;
      }
      const stored = this.dataStore.getSubmission(job.submissionId);
      if (stored?.status === 'completed' && stored.result) {
        // A previous run saved the verdicts but stopped before the queue did.
        await this.queue.storeResult(job.submissionId, stored.result);
        return true;
      }

      const jobStart = new Date();
      const enqueuedAt = this.dataStore
        ? defaultObsStore.consumeEnqueuedAt(job.submissionId)
        : null;
      if (enqueuedAt) {
        defaultObsStore.recordSpan({
          traceId: job.submissionId,
          parentSpanId: null,
          name: 'queue.wait',
          service: 'leetkob-queue',
          startTime: enqueuedAt,
          endTime: jobStart.toISOString(),
          durationMs: Math.max(0, jobStart.getTime() - Date.parse(enqueuedAt)),
          status: 'ok',
        });
      }
      defaultObsStore.log(
        'info',
        'leetkob-worker',
        job.submissionId,
        'Worker dequeued submission and started sandbox judge',
        { labId: job.labId }
      );

      // C8: the API no longer copies the lab's tests into every job; the
      // tests are read from the lab when the job is judged.
      const lab = this.dataStore.getLab(job.labId);
      const testCases = job.testCases ?? lab?.testCases ?? [];

      let result: SandboxExecutionResult;
      let failed = false;
      const sandboxStart = new Date();
      try {
        result = await runSandboxCode({
          sourceCode: job.sourceCode,
          limits: job.limits,
          testCases,
        });
      } catch (error) {
        // The runner reports sandbox outages as `infrastructureError` (retried
        // below). An unexpected exception may repeat for this very submission,
        // so it is stored as a failure rather than retried forever.
        const errorMessage =
          error instanceof Error ? error.message : String(error);
        failed = true;
        result = {
          compileSuccess: false,
          compileOutput: errorMessage,
          status: 'RUNTIME_ERROR',
          passedTests: 0,
          totalTests: testCases.length,
          cpuTimeMs: 0,
          memoryKb: 0,
          stdout: '',
          stderr: errorMessage,
        };
      }
      const sandboxEnd = new Date();
      defaultObsStore.recordSpan({
        traceId: job.submissionId,
        parentSpanId: null,
        name: 'sandbox.judge',
        service: 'leetkob-worker',
        startTime: sandboxStart.toISOString(),
        endTime: sandboxEnd.toISOString(),
        durationMs: sandboxEnd.getTime() - sandboxStart.getTime(),
        status: failed || result.infrastructureError ? 'error' : 'ok',
        attributes: {
          sandboxStatus: result.status,
          passedTests: result.passedTests,
          totalTests: result.totalTests,
          compileSuccess: result.compileSuccess,
          ...(result.infrastructureError
            ? { infrastructureError: result.infrastructureError }
            : {}),
        },
      });
      if (result.infrastructureError) {
        await this.deferForSandboxOutage(
          job.submissionId,
          enqueuedAt,
          result.infrastructureError
        );
        return false;
      }
      this.sandboxFailures = 0;

      const items: { item: StoredReviewQueueItem; randomValue?: number }[] = [];
      // FAQ-02: only a student's last submission is reviewed. One the student
      // has already replaced is judged (they see its verdict) but not sent to
      // the hard rules or the model.
      const counted =
        !stored || this.dataStore.isCountedSubmission(job.submissionId);
      if (!counted) {
        defaultObsStore.log(
          'info',
          'leetkob-worker',
          job.submissionId,
          'Constraint check skipped: a later submission of the same student replaced this one',
          { labId: job.labId }
        );
      }
      if (lab && counted && result.status === 'ACCEPTED') {
        let verdicts: ConstraintVerdict[];
        try {
          verdicts = await runWithTraceId(job.submissionId, () =>
            evaluateSubmissionWithEngine({
              statement: lab.statement,
              sourceCode: job.sourceCode,
              constraints: lab.constraints,
              labId: job.labId,
              ...(lab.spendingCapUsd !== undefined
                ? { spendingCapUsd: lab.spendingCapUsd }
                : {}),
            })
          );
        } catch (error) {
          // Never strand a job: the TA decides every constraint instead.
          console.error(
            `[Judge worker] Constraint check failed for ${job.submissionId}; every constraint goes to the TA as unsure:`,
            error
          );
          verdicts = lab.constraints.map((constraint) => ({
            constraintId: constraint.id,
            verdict: 'unsure',
            evidence: [],
            suggestedDeduction: 0,
            unsureReason: 'model_unsure',
            decidedBy: 'llm',
          }));
        }
        for (const verdict of verdicts) {
          const item: StoredReviewQueueItem = {
            id: randomUUID(),
            labId: job.labId,
            submissionId: job.submissionId,
            studentAnonymousId: job.studentAnonymousId,
            constraintId: verdict.constraintId,
            constraintDescription: lab.constraints.find(
              (constraint) => constraint.id === verdict.constraintId
            )!.description,
            verdict: verdict.verdict,
            suggestedDeduction: verdict.suggestedDeduction,
            evidence: verdict.evidence,
            unsureReason: verdict.unsureReason,
            status: 'pending',
            reviewedBy: null,
            reviewedAt: null,
          };
          items.push(
            verdict.verdict === 'pass'
              ? { item, randomValue: this.rng() }
              : { item }
          );
        }
      }

      const storeStart = new Date();
      if (stored) {
        this.dataStore.completeSubmission(
          job.submissionId,
          result,
          items,
          this.rng
        );
      } else {
        // Queue-only clients have no DataStore submission to complete.
        for (const { item, randomValue } of items) {
          if (randomValue !== undefined) {
            this.dataStore.recordPassVerdict(item, randomValue);
          } else {
            this.dataStore.addReviewItem(item);
          }
        }
      }
      await this.queue.storeResult(job.submissionId, result);
      if (failed) await this.queue.markFailed(job.submissionId);
      const storeEnd = new Date();
      defaultObsStore.recordSpan({
        traceId: job.submissionId,
        parentSpanId: null,
        name: 'verdict.store',
        service: 'leetkob-worker',
        startTime: storeStart.toISOString(),
        endTime: storeEnd.toISOString(),
        durationMs: storeEnd.getTime() - storeStart.getTime(),
        status: 'ok',
        attributes: { reviewItemsCount: items.length },
      });
      const totalJudgeMs = storeEnd.getTime() - jobStart.getTime();
      // The SLO counts from the moment the API accepted the submission, so a
      // long queue wait shows up in the SLO and its alert (not only judge time).
      const resultLatencyMs = enqueuedAt
        ? Math.max(totalJudgeMs, storeEnd.getTime() - Date.parse(enqueuedAt))
        : totalJudgeMs;
      defaultObsStore.recordJudgeCompleted(
        job.submissionId,
        resultLatencyMs,
        items.map((x) => x.item.verdict),
        totalJudgeMs
      );
      defaultObsStore.log(
        failed ? 'error' : 'info',
        'leetkob-worker',
        job.submissionId,
        `Submission judging finished with status ${result.status}`,
        {
          sandboxStatus: result.status,
          durationMs: totalJudgeMs,
          reviewItemsCount: items.length,
        }
      );
      return true;
    } finally {
      this.activeJobs -= 1;
    }
  }
}

export const defaultJudgeWorker = new JudgeWorker();
