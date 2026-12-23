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
}

export class JudgeWorker {
  private isRunning = false;
  private activeJobs = 0;
  private concurrency = 1;
  private readonly rng: () => number;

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

  /** Use the same pipeline for manual draining and background polling. */
  async startAndDrain(): Promise<void> {
    this.start();
    while (await this.processNext()) {
      // Continue until stopped or the queue is empty.
    }
  }

  async processNext(): Promise<boolean> {
    if (!this.isRunning || this.activeJobs >= this.concurrency) return false;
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

      let result: SandboxExecutionResult;
      let failed = false;
      const sandboxStart = new Date();
      try {
        result = await runSandboxCode({
          sourceCode: job.sourceCode,
          limits: job.limits,
          testCases: job.testCases,
        });
      } catch (error) {
        const errorMessage =
          error instanceof Error ? error.message : String(error);
        failed = true;
        result = {
          compileSuccess: false,
          compileOutput: errorMessage,
          status: 'RUNTIME_ERROR',
          passedTests: 0,
          totalTests: job.testCases.length,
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
        status: failed ? 'error' : 'ok',
        attributes: {
          sandboxStatus: result.status,
          passedTests: result.passedTests,
          totalTests: result.totalTests,
          compileSuccess: result.compileSuccess,
        },
      });

      const lab = this.dataStore.getLab(job.labId);
      const items: { item: StoredReviewQueueItem; randomValue?: number }[] = [];
      if (lab && result.status === 'ACCEPTED') {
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
        this.dataStore.completeSubmission(job.submissionId, result, items);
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
