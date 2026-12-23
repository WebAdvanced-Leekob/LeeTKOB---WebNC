/**
 * Submission Queue with Idempotent Storage Guarantee
 * CSC13114 - LeeTKOB PA#3 (Criterion 2)
 */

import {
  readJsonFile,
  resolveDefaultStorePath,
  updateJsonFile,
  withFileLock,
  writeJsonAtomic,
} from '../store/json-file-store.js';
import type { SandboxExecutionResult, SubmissionJob } from '../types/index.js';

export type SubmissionQueueStatus =
  'queued' | 'processing' | 'completed' | 'failed';

interface QueueState {
  queue: SubmissionJob[];
  jobs: Record<string, SubmissionJob>;
  statuses: Record<string, SubmissionQueueStatus>;
  results: Record<string, SandboxExecutionResult[]>;
  enqueuedAt?: Record<string, string>;
}

function createEmptyQueueState(): QueueState {
  return {
    queue: [],
    jobs: {},
    statuses: {},
    results: {},
    enqueuedAt: {},
  };
}

export class SubmissionQueue {
  private readonly storagePath: string | undefined;
  private memoryState: QueueState = createEmptyQueueState();

  constructor(storagePath?: string) {
    this.storagePath =
      storagePath ??
      process.env.QUEUE_STORE_PATH ??
      resolveDefaultStorePath('submission-queue.json');
  }

  private readState(): QueueState {
    if (!this.storagePath) {
      return this.memoryState;
    }
    return withFileLock(this.storagePath, () =>
      readJsonFile(this.storagePath!, createEmptyQueueState)
    );
  }

  private updateState<R>(
    updater: (state: QueueState) => { result: R; changed: boolean }
  ): R {
    if (!this.storagePath) {
      return updater(this.memoryState).result;
    }
    return updateJsonFile(this.storagePath, createEmptyQueueState, updater);
  }

  /**
   * Enqueue a submission job for judging with unique primary key check
   */
  async enqueue(job: SubmissionJob): Promise<void> {
    this.updateState((state) => {
      const existingStatus = state.statuses[job.submissionId];

      // If job is already completed or currently queued, do not duplicate
      if (existingStatus === 'completed' || existingStatus === 'queued') {
        return { result: undefined, changed: false };
      }

      const snapshot = structuredClone(job);
      state.jobs[job.submissionId] = snapshot;
      state.statuses[job.submissionId] = 'queued';
      if (!state.enqueuedAt) state.enqueuedAt = {};
      if (!state.enqueuedAt[job.submissionId]) {
        state.enqueuedAt[job.submissionId] = new Date().toISOString();
      }
      state.queue.push(snapshot);
      return { result: undefined, changed: true };
    });
  }

  /**
   * Dequeue the next pending job in FIFO order
   */
  async dequeue(): Promise<SubmissionJob | null> {
    return this.updateState((state) => {
      const job = state.queue.shift();
      if (!job) {
        return { result: null, changed: false };
      }
      state.statuses[job.submissionId] = 'processing';
      return { result: structuredClone(job), changed: true };
    });
  }

  /**
   * Put jobs that a stopped or crashed worker left in 'processing' (with no
   * stored result) back at the front of the queue. Call it when the single
   * worker process starts, before it takes new jobs. storeResult stays
   * idempotent, so a job that ends up running twice keeps one result.
   */
  async requeueStalled(): Promise<number> {
    return this.updateState((state) => {
      const stalled = Object.entries(state.statuses)
        .filter(
          ([id, status]) =>
            status === 'processing' && !state.results[id] && state.jobs[id]
        )
        .map(([id]) => state.jobs[id]);
      if (stalled.length === 0) {
        return { result: 0, changed: false };
      }
      for (const job of stalled) {
        state.statuses[job.submissionId] = 'queued';
      }
      state.queue.unshift(...stalled.map((job) => structuredClone(job)));
      return { result: stalled.length, changed: true };
    });
  }

  /**
   * Put back a job the worker took but could not judge (the sandbox was
   * down): front of the queue, status `queued`, original enqueue time kept so
   * the queue-age alert and the SLO still count the whole wait.
   */
  async release(submissionId: string): Promise<boolean> {
    return this.updateState((state) => {
      const job = state.jobs[submissionId];
      if (
        !job ||
        state.statuses[submissionId] !== 'processing' ||
        state.results[submissionId]
      ) {
        return { result: false, changed: false };
      }
      state.statuses[submissionId] = 'queued';
      state.queue.unshift(structuredClone(job));
      return { result: true, changed: true };
    });
  }

  /**
   * Get submission job details by ID
   */
  async getJob(submissionId: string): Promise<SubmissionJob | null> {
    const state = this.readState();
    return structuredClone(state.jobs[submissionId] ?? null);
  }

  /**
   * Get the current status of a submission
   */
  async getStatus(submissionId: string): Promise<SubmissionQueueStatus | null> {
    const state = this.readState();
    return state.statuses[submissionId] ?? null;
  }

  /**
   * Store execution result with strict idempotency (judged exactly once)
   */
  async storeResult(
    submissionId: string,
    result: SandboxExecutionResult
  ): Promise<void> {
    this.updateState((state) => {
      // Idempotency check: exactly one set of verdicts is stored
      if (state.results[submissionId]) {
        return { result: undefined, changed: false };
      }
      state.results[submissionId] = [structuredClone(result)];
      state.statuses[submissionId] = 'completed';
      return { result: undefined, changed: true };
    });
  }

  /**
   * Mark a submission as failed
   */
  async markFailed(submissionId: string): Promise<void> {
    this.updateState((state) => {
      state.statuses[submissionId] = 'failed';
      return { result: undefined, changed: true };
    });
  }

  /**
   * Get all stored results for a submission
   */
  async getResults(submissionId: string): Promise<SandboxExecutionResult[]> {
    const state = this.readState();
    return structuredClone(state.results[submissionId] ?? []);
  }

  /**
   * Returns current queue depth, the age (in ms) of the oldest queued job, and
   * the age of the oldest unfinished job: queued, or still `processing` with
   * no stored result (a job a dead worker left behind).
   */
  getQueueMetrics(): {
    depth: number;
    oldestQueuedAgeMs: number;
    unfinishedCount: number;
    oldestUnfinishedAgeMs: number;
  } {
    const state = this.readState();
    const now = Date.now();
    const enqueuedMap = state.enqueuedAt ?? {};
    const ageOf = (submissionId: string): number => {
      const ts = enqueuedMap[submissionId];
      return ts ? Math.max(0, now - Date.parse(ts)) : 0;
    };
    let oldestQueuedAgeMs = 0;
    for (const job of state.queue) {
      oldestQueuedAgeMs = Math.max(oldestQueuedAgeMs, ageOf(job.submissionId));
    }
    let unfinishedCount = 0;
    let oldestUnfinishedAgeMs = 0;
    for (const [id, status] of Object.entries(state.statuses)) {
      if (
        (status === 'queued' || status === 'processing') &&
        !state.results[id]
      ) {
        unfinishedCount += 1;
        oldestUnfinishedAgeMs = Math.max(oldestUnfinishedAgeMs, ageOf(id));
      }
    }
    return {
      depth: state.queue.length,
      oldestQueuedAgeMs,
      unfinishedCount,
      oldestUnfinishedAgeMs,
    };
  }

  /**
   * Clear all queue state
   */
  clear(): void {
    if (!this.storagePath) {
      this.memoryState = createEmptyQueueState();
      return;
    }
    withFileLock(this.storagePath, () => {
      writeJsonAtomic(this.storagePath!, createEmptyQueueState());
    });
  }
}

/**
 * Shared default singleton queue instance
 */
export const defaultSubmissionQueue = new SubmissionQueue();
