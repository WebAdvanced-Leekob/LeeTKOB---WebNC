import { randomUUID } from 'node:crypto';
import type { SubmissionQueueStatus } from '../queue/submission-queue.js';
import type {
  Appeal,
  AuthUser,
  DeductionItem,
  Lab,
  NotCountedMarkSummary,
  PublishedMarkSummary,
  PublishStatus,
  ReviewItemStatus,
  ReviewQueueItem,
  ReviewQueueResponse,
  ScoreAdjustment,
  Verdict,
} from '../types/review-queue.types.js';
import type {
  SandboxExecutionResult,
  SubmissionJob,
} from '../types/sandbox.types.js';
import { splitSourceLines } from '../utils/source-lines.js';
import {
  readJsonFile,
  resolveDefaultStorePath,
  updateJsonFile,
  withFileLock,
} from './json-file-store.js';

export interface StoredSubmission extends SubmissionJob {
  status: SubmissionQueueStatus;
  result: SandboxExecutionResult | null;
}

// Extend the shared contract without changing the existing route's mock data.
export interface StoredReviewQueueItem extends ReviewQueueItem {
  labId: string;
  reviewDecision?: ReviewDecision;
}

/** FAQ-10: who decided, when, the verdict before and the verdict after. */
export interface ReviewDecisionLogEntry {
  decidedBy: string;
  decidedAt: string;
  decision: 'confirm' | 'override';
  previousVerdict: Verdict;
  newVerdict: Verdict;
  reason?: string;
  evidenceLines?: number[];
}

export type ReviewDecision =
  | { decision: 'confirm' }
  | {
      decision: 'override';
      newVerdict: Verdict;
      reason?: string;
      /** Code lines (from 1) the TA points to when choosing `violation` (FAQ-09). */
      evidenceLines?: number[];
    };

export interface StoredLab extends Lab {
  status?: 'published';
  publishedAt?: string;
}

export interface ReviewQueueFilters {
  status?: ReviewItemStatus | 'all';
  verdict?: Verdict | 'all';
  page?: number;
  limit?: number;
}

export interface StoredReviewQueueResponse extends ReviewQueueResponse {
  items: StoredReviewQueueItem[];
}

export interface PassSamplingWindow {
  totalPasses: number;
  currentSampledItemId: string | null;
}

interface DataStoreState {
  accounts: Record<string, AuthUser>;
  labs: Record<string, StoredLab>;
  submissions: Record<string, StoredSubmission>;
  reviewItems: Record<string, StoredReviewQueueItem>;
  passSamplingWindows?: Record<string, PassSamplingWindow>;
  appeals?: Record<string, Appeal>;
  removedDeductionItemIds?: Record<string, boolean>;
  scoreAdjustments?: Record<string, ScoreAdjustment>;
  manualScoreOverrides?: Record<string, number>;
  /** Server time each submission was received (FAQ-03), by submission id. */
  submissionReceivedAt?: Record<string, string>;
  /** Pass verdicts the sampler did not put in the queue (FAQ-10 top-up pool). */
  unsampledPasses?: Record<string, StoredReviewQueueItem>;
  /** Ids of review items that entered the queue as a sampled pass. */
  sampledPassItemIds?: Record<string, true>;
  /** FAQ-10: every TA decision per review item id, oldest first. */
  reviewDecisionLog?: Record<string, ReviewDecisionLogEntry[]>;
}

function createEmptyDataStoreState(): DataStoreState {
  return {
    accounts: {},
    labs: {},
    submissions: {},
    reviewItems: {},
    passSamplingWindows: {},
    appeals: {},
    removedDeductionItemIds: {},
    scoreAdjustments: {},
    manualScoreOverrides: {},
    submissionReceivedAt: {},
    unsampledPasses: {},
    sampledPassItemIds: {},
  };
}

/**
 * FAQ-02: only a student's last submission counts. Returns the submissions of
 * a lab that a later submission of the same student replaced. Receipt order
 * is insertion order (submissions are created one at a time under the store
 * lock, and UUID keys keep that order). Items whose submission is not stored
 * (seeded fixtures, queue-only jobs) are never treated as replaced.
 */
function supersededSubmissionIds(
  state: DataStoreState,
  labId: string
): Set<string> {
  const latest = new Map<string, string>();
  const all: string[] = [];
  for (const submission of Object.values(state.submissions)) {
    if (submission.labId !== labId) continue;
    latest.set(submission.studentAnonymousId, submission.submissionId);
    all.push(submission.submissionId);
  }
  const counted = new Set(latest.values());
  return new Set(all.filter((id) => !counted.has(id)));
}

function isSuperseded(state: DataStoreState, submissionId: string): boolean {
  const submission = state.submissions[submissionId];
  if (!submission) return false;
  return supersededSubmissionIds(state, submission.labId).has(submissionId);
}

/** The TA-configured deduction of a constraint (fallback when the lab no longer lists it). */
function constraintDeduction(
  constraints: Lab['constraints'],
  constraintId: string,
  fallback: number
): number {
  const constraint = constraints.find((c) => c.id === constraintId);
  return typeof constraint?.deduction === 'number'
    ? constraint.deduction
    : fallback;
}

function computeSubmissionMarkFromState(
  state: DataStoreState,
  submission: StoredSubmission
): {
  isAccepted: boolean;
  baseScore: number;
  score: number;
  deductions: DeductionItem[];
} {
  const result = submission.result;
  const isAccepted = Boolean(
    result &&
    result.compileSuccess &&
    result.totalTests > 0 &&
    result.passedTests === result.totalTests
  );
  // Treat zero-test labs (e.g., seeded/mock labs) as accepted if compileSuccess is true.
  const acceptedWithEmptyTests = Boolean(
    result && result.compileSuccess && result.totalTests === 0
  );
  const effectiveAccepted = isAccepted || acceptedWithEmptyTests;
  const baseScore = effectiveAccepted ? 10 : 0;

  const removedMap = state.removedDeductionItemIds ?? {};
  // FAQ-08: expose only confirmed violations as deductions (never unsure, pass, or rejected proposals).
  const violationItems = Object.values(state.reviewItems).filter(
    (item) =>
      item.submissionId === submission.submissionId &&
      item.labId === submission.labId &&
      item.status === 'reviewed' &&
      item.verdict === 'violation'
  );

  // FAQ-11: the deduction always comes from the lab's constraint, never from
  // the item, so a TA override (unsure/pass -> violation) deducts the full amount.
  const constraints = state.labs[submission.labId]?.constraints ?? [];
  const deductions: DeductionItem[] = violationItems.map((item) => ({
    reviewItemId: item.id,
    constraintId: item.constraintId,
    constraintDescription: item.constraintDescription,
    deduction: constraintDeduction(
      constraints,
      item.constraintId,
      item.suggestedDeduction
    ),
    evidence: structuredClone(item.evidence),
    reason:
      item.reviewDecision?.decision === 'override'
        ? (item.reviewDecision.reason ?? null)
        : null,
    removed: Boolean(removedMap[item.id]),
  }));

  // FAQ-11: each constraint is deducted at most once per submission; minimum score is 0.
  const manualOverride = state.manualScoreOverrides?.[submission.submissionId];
  if (manualOverride !== undefined) {
    return {
      isAccepted: effectiveAccepted,
      baseScore,
      score: Math.max(0, Math.min(10, manualOverride)),
      deductions,
    };
  }

  const deductedByConstraint = new Map<string, number>();
  for (const d of deductions) {
    if (!d.removed && !deductedByConstraint.has(d.constraintId)) {
      deductedByConstraint.set(d.constraintId, d.deduction);
    }
  }
  const totalDeduction = Array.from(deductedByConstraint.values()).reduce(
    (sum, val) => sum + val,
    0
  );
  const score = effectiveAccepted
    ? Math.max(0, Number((10 - totalDeduction).toFixed(2)))
    : 0;

  return {
    isAccepted: effectiveAccepted,
    baseScore,
    score,
    deductions,
  };
}

/**
 * Stratified reservoir sampling of pass verdicts: one random item per window of
 * 10 passes enters the review queue; a reviewed sample is never replaced.
 */
function applyPassVerdict(
  state: DataStoreState,
  item: StoredReviewQueueItem,
  randomValue: number
): boolean {
  if (state.reviewItems[item.id]) {
    throw new Error(`Review item '${item.id}' already exists.`);
  }
  if (!state.passSamplingWindows) {
    state.passSamplingWindows = {};
  }
  const window = state.passSamplingWindows[item.labId] ?? {
    totalPasses: 0,
    currentSampledItemId: null,
  };

  if (!state.unsampledPasses) state.unsampledPasses = {};
  if (!state.sampledPassItemIds) state.sampledPassItemIds = {};
  const pool = state.unsampledPasses;
  const samples = state.sampledPassItemIds;
  const takeSample = () => {
    state.reviewItems[item.id] = structuredClone(item);
    samples[item.id] = true;
    window.currentSampledItemId = item.id;
  };

  const indexInWindow = window.totalPasses % 10;
  window.totalPasses += 1;

  let sampled = false;
  if (indexInWindow === 0) {
    takeSample();
    sampled = true;
  } else {
    const probability = 1 / (indexInWindow + 1);
    if (randomValue < probability) {
      const prevId = window.currentSampledItemId;
      const prevItem = prevId ? state.reviewItems[prevId] : undefined;
      if (!prevItem) {
        takeSample();
        sampled = true;
      } else if (prevItem.status === 'pending') {
        // The replaced sample goes back to the pool (FAQ-10 top-up).
        delete state.reviewItems[prevId!];
        delete samples[prevId!];
        pool[prevId!] = prevItem;
        takeSample();
        sampled = true;
      }
    }
  }
  if (!sampled) pool[item.id] = structuredClone(item);

  state.passSamplingWindows[item.labId] = window;
  return sampled;
}

/**
 * FAQ-10: at least ceil(10%) of the pass verdicts of counted submissions are
 * in the queue. The window sampler above guarantees it while every
 * submission counts; when a student resubmits, the samples of the replaced
 * submission stop counting, so random passes of counted submissions are
 * moved from the pool into the queue until the quota is met again.
 */
function topUpPassSamples(
  state: DataStoreState,
  labId: string,
  rng: () => number
): void {
  const superseded = supersededSubmissionIds(state, labId);
  const samples = state.sampledPassItemIds ?? {};
  const pool = state.unsampledPasses ?? {};
  const counts = (i: StoredReviewQueueItem) =>
    i.labId === labId && !superseded.has(i.submissionId);
  const sampledNow = Object.keys(samples).filter((id) => {
    const queued = state.reviewItems[id];
    return queued !== undefined && counts(queued);
  }).length;
  const candidates = Object.values(pool).filter(counts);
  const need = Math.ceil((sampledNow + candidates.length) * 0.1);
  let have = sampledNow;
  while (have < need && candidates.length > 0) {
    const pick = Math.min(
      candidates.length - 1,
      Math.floor(rng() * candidates.length)
    );
    const [chosen] = candidates.splice(pick, 1);
    delete pool[chosen.id];
    if (!state.reviewItems[chosen.id]) {
      state.reviewItems[chosen.id] = structuredClone(chosen);
      if (!state.sampledPassItemIds) state.sampledPassItemIds = {};
      state.sampledPassItemIds[chosen.id] = true;
      have += 1;
    }
  }
}

/** FAQ-03/FAQ-12: true when the lab has no deadline or it has passed. */
export function deadlinePassed(lab: Pick<Lab, 'dueAt'>, now = Date.now()) {
  if (!lab.dueAt) return true;
  const due = Date.parse(lab.dueAt);
  return !Number.isFinite(due) || now >= due;
}

function publishedMarkFromState(
  state: DataStoreState,
  submissionId: string,
  supersededByLab: Map<string, Set<string>>
): PublishedMarkSummary | NotCountedMarkSummary | null {
  const submission = state.submissions[submissionId];
  if (!submission) return null;
  const lab = state.labs[submission.labId];
  if (!lab || lab.status !== 'published') return null;

  let superseded = supersededByLab.get(lab.id);
  if (!superseded) {
    superseded = supersededSubmissionIds(state, lab.id);
    supersededByLab.set(lab.id, superseded);
  }
  // FAQ-02: an earlier submission is not marked; only the last one is.
  if (superseded.has(submissionId)) {
    return {
      published: true,
      publishedAt: lab.publishedAt ?? null,
      counted: false,
    };
  }

  const mark = computeSubmissionMarkFromState(state, submission);
  const appeals = Object.values(state.appeals ?? {}).filter(
    (a) => a.submissionId === submissionId
  );
  const scoreAdjustments = Object.values(state.scoreAdjustments ?? {}).filter(
    (adj) => adj.submissionId === submissionId
  );

  return structuredClone({
    published: true as const,
    publishedAt: lab.publishedAt ?? null,
    counted: true as const,
    score: mark.score,
    baseScore: mark.baseScore,
    isAccepted: mark.isAccepted,
    deductions: mark.deductions,
    appeals,
    scoreAdjustments,
  });
}

/**
 * Persistent / in-memory DataStore.
 * Uses file-backed atomic JSON storage when configured (or outside tests)
 * so independent API and Worker processes share state seamlessly.
 */
export class DataStore {
  private readonly storagePath: string | undefined;
  private memoryState: DataStoreState = createEmptyDataStoreState();

  constructor(storagePath?: string) {
    this.storagePath =
      storagePath ??
      process.env.DATA_STORE_PATH ??
      resolveDefaultStorePath('data-store.json');
  }

  private readState(): DataStoreState {
    if (!this.storagePath) {
      return this.memoryState;
    }
    return withFileLock(this.storagePath, () =>
      readJsonFile(this.storagePath!, createEmptyDataStoreState)
    );
  }

  private updateState<R>(
    updater: (state: DataStoreState) => { result: R; changed: boolean }
  ): R {
    if (!this.storagePath) {
      return updater(this.memoryState).result;
    }
    return updateJsonFile(this.storagePath, createEmptyDataStoreState, updater);
  }

  getAccountCount(): number {
    return Object.keys(this.readState().accounts).length;
  }

  createAccount(token: string, user: AuthUser): boolean {
    return this.updateState((state) => {
      if (state.accounts[token]) {
        return { result: false, changed: false };
      }
      state.accounts[token] = structuredClone(user);
      return { result: true, changed: true };
    });
  }

  getAccountByToken(token: string): AuthUser | null {
    return structuredClone(this.readState().accounts[token] ?? null);
  }

  /** Revokes a bearer token; returns false when it did not exist. */
  removeAccount(token: string): boolean {
    return this.updateState((state) => {
      if (!state.accounts[token]) return { result: false, changed: false };
      delete state.accounts[token];
      return { result: true, changed: true };
    });
  }

  createLab(lab: Lab): Lab {
    return this.updateState((state) => {
      if (state.labs[lab.id]) {
        throw new Error(`Lab '${lab.id}' already exists.`);
      }
      state.labs[lab.id] = structuredClone(lab);
      return { result: structuredClone(lab), changed: true };
    });
  }

  getLab(labId: string): StoredLab | null {
    return structuredClone(this.readState().labs[labId] ?? null);
  }

  getLabsByClassId(classId: string): Lab[] {
    const labs = Object.values(this.readState().labs);
    return structuredClone(labs.filter((lab) => lab.classId === classId));
  }

  /** `receivedAt` is the server's receipt time (FAQ-03), default now. */
  createSubmission(
    job: SubmissionJob,
    receivedAt: string = new Date().toISOString()
  ): string {
    return this.updateState((state) => {
      if (state.submissions[job.submissionId]) {
        throw new Error(`Submission '${job.submissionId}' already exists.`);
      }
      state.submissions[job.submissionId] = {
        ...structuredClone(job),
        status: 'queued',
        result: null,
      };
      if (!state.submissionReceivedAt) state.submissionReceivedAt = {};
      state.submissionReceivedAt[job.submissionId] = receivedAt;
      return { result: job.submissionId, changed: true };
    });
  }

  getSubmissionReceivedAt(submissionId: string): string | null {
    return this.readState().submissionReceivedAt?.[submissionId] ?? null;
  }

  getSubmissionReceivedAtMap(submissionIds: string[]): Map<string, string> {
    const all = this.readState().submissionReceivedAt ?? {};
    const out = new Map<string, string>();
    for (const id of submissionIds) {
      if (all[id]) out.set(id, all[id]);
    }
    return out;
  }

  /**
   * FAQ-02: false when a later submission of the same student replaced this
   * one (it is judged, but not reviewed or marked). Unknown ids count.
   */
  isCountedSubmission(submissionId: string): boolean {
    return !isSuperseded(this.readState(), submissionId);
  }

  getSubmission(submissionId: string): StoredSubmission | null {
    return structuredClone(this.readState().submissions[submissionId] ?? null);
  }

  updateSubmissionResult(
    submissionId: string,
    result: SandboxExecutionResult
  ): void {
    this.updateState((state) => {
      const submission = state.submissions[submissionId];
      if (!submission) {
        throw new Error(`Submission '${submissionId}' not found.`);
      }
      submission.result = structuredClone(result);
      submission.status = 'completed';
      return { result: undefined, changed: true };
    });
  }

  addReviewItem(item: StoredReviewQueueItem): void {
    this.updateState((state) => {
      if (state.reviewItems[item.id]) {
        throw new Error(`Review item '${item.id}' already exists.`);
      }
      state.reviewItems[item.id] = structuredClone(item);
      return { result: undefined, changed: true };
    });
  }

  /**
   * Records a 'pass' verdict using stratified reservoir sampling (1 random item per 10-pass window).
   * Guarantees ceil(totalPasses * 0.1) random pass verdicts enter the review queue without
   * always picking the first ones, and never overwrites an already-reviewed item.
   */
  recordPassVerdict(
    item: StoredReviewQueueItem,
    randomValue: number = Math.random()
  ): boolean {
    return this.updateState((state) => ({
      result: applyPassVerdict(state, item, randomValue),
      changed: true,
    }));
  }

  /**
   * Saves a judged submission's sandbox result and its review items in one
   * atomic write. Returns false and writes nothing when the submission is
   * already completed, so a job that runs twice stores one set of verdicts.
   * Items with a randomValue are pass verdicts and go through pass sampling.
   */
  completeSubmission(
    submissionId: string,
    result: SandboxExecutionResult,
    items: { item: StoredReviewQueueItem; randomValue?: number }[],
    rng: () => number = Math.random
  ): boolean {
    return this.updateState((state) => {
      const submission = state.submissions[submissionId];
      if (!submission) {
        throw new Error(`Submission '${submissionId}' not found.`);
      }
      if (submission.status === 'completed') {
        return { result: false, changed: false };
      }
      for (const { item, randomValue } of items) {
        if (randomValue !== undefined) {
          applyPassVerdict(state, item, randomValue);
        } else if (!state.reviewItems[item.id]) {
          state.reviewItems[item.id] = structuredClone(item);
        }
      }
      submission.result = structuredClone(result);
      submission.status = 'completed';
      topUpPassSamples(state, submission.labId, rng);
      return { result: true, changed: true };
    });
  }

  getPassSamplingStats(labId: string): {
    totalPasses: number;
    sampledPasses: number;
  } {
    const state = this.readState();
    const totalPasses = state.passSamplingWindows?.[labId]?.totalPasses ?? 0;
    const sampledPasses = Object.values(state.reviewItems).filter(
      (item) => item.labId === labId && item.verdict === 'pass'
    ).length;
    return { totalPasses, sampledPasses };
  }

  getReviewItem(itemId: string): StoredReviewQueueItem | null {
    return structuredClone(this.readState().reviewItems[itemId] ?? null);
  }

  /** FAQ-10: who changed this item's verdict, when, from what to what. */
  getReviewDecisionLog(itemId: string): ReviewDecisionLogEntry[] {
    return structuredClone(this.readState().reviewDecisionLog?.[itemId] ?? []);
  }

  getReviewQueue(
    labId: string,
    filters: ReviewQueueFilters = {}
  ): StoredReviewQueueResponse {
    const {
      status = 'pending',
      verdict = 'all',
      page = 1,
      limit = 20,
    } = filters;
    if (!Number.isInteger(page) || page < 1) {
      throw new RangeError(
        'page must be an integer greater than or equal to 1.'
      );
    }
    if (!Number.isInteger(limit) || limit < 1 || limit > 100) {
      throw new RangeError('limit must be an integer between 1 and 100.');
    }
    const state = this.readState();
    // FAQ-02: the queue shows each student's last submission only.
    const superseded = supersededSubmissionIds(state, labId);
    const filtered = Object.values(state.reviewItems).filter(
      (item) =>
        item.labId === labId &&
        !superseded.has(item.submissionId) &&
        (status === 'all' || item.status === status) &&
        (verdict === 'all' || item.verdict === verdict)
    );
    const totalItems = filtered.length;
    const totalPages = Math.ceil(totalItems / limit);
    const startIndex = (page - 1) * limit;
    return {
      items: structuredClone(filtered.slice(startIndex, startIndex + limit)),
      pagination: {
        page,
        limit,
        totalItems,
        totalPages,
        hasNextPage: page < totalPages,
        hasPrevPage: page > 1 && totalPages > 0,
      },
    };
  }

  // Authentication and class ownership are checked by the calling route.
  reviewItem(
    itemId: string,
    reviewedBy: AuthUser['id'],
    decision?: ReviewDecision
  ): StoredReviewQueueItem {
    return this.updateState((state) => {
      const item = state.reviewItems[itemId];
      if (!item) {
        throw new Error(`Review item '${itemId}' not found.`);
      }
      if (item.status === 'reviewed' && item.verdict !== 'unsure') {
        throw new Error(`Review item '${itemId}' is already reviewed.`);
      }
      const previousVerdict = item.verdict;
      if (decision?.decision === 'override') {
        item.verdict = decision.newVerdict;
        item.unsureReason =
          decision.newVerdict === 'unsure'
            ? (item.unsureReason ?? 'model_unsure')
            : null;
        if (decision.newVerdict === 'pass') item.evidence = [];
        // FAQ-09: a TA's violation rests on the lines the TA pointed to,
        // quoted from the stored code rather than from the model's guess.
        if (
          decision.newVerdict === 'violation' &&
          decision.evidenceLines?.length
        ) {
          const lines = splitSourceLines(
            state.submissions[item.submissionId]?.sourceCode ?? ''
          );
          item.evidence = decision.evidenceLines.map((line) => ({
            line,
            text: lines[line - 1] ?? '',
          }));
        }
        // Keep the queue's suggested deduction in step with the new verdict (FAQ-11).
        item.suggestedDeduction =
          decision.newVerdict === 'violation'
            ? constraintDeduction(
                state.labs[item.labId]?.constraints ?? [],
                item.constraintId,
                item.suggestedDeduction
              )
            : 0;
      }
      if (decision) item.reviewDecision = structuredClone(decision);
      item.status = 'reviewed';
      item.reviewedBy = reviewedBy;
      item.reviewedAt = new Date().toISOString();
      // FAQ-10: keep every decision, including a confirmed `unsure` that the
      // TA resolves later, with the verdict before and after.
      const entry: ReviewDecisionLogEntry = {
        decidedBy: reviewedBy,
        decidedAt: item.reviewedAt,
        decision: decision?.decision ?? 'confirm',
        previousVerdict,
        newVerdict: item.verdict,
        ...(decision?.decision === 'override' && decision.reason !== undefined
          ? { reason: decision.reason }
          : {}),
        ...(decision?.decision === 'override' && decision.evidenceLines
          ? { evidenceLines: [...decision.evidenceLines] }
          : {}),
      };
      if (!state.reviewDecisionLog) state.reviewDecisionLog = {};
      (state.reviewDecisionLog[itemId] ??= []).push(entry);
      return { result: structuredClone(item), changed: true };
    });
  }

  /**
   * Counts everything that blocks publishing a lab: review items still pending,
   * reviewed items whose verdict is still `unsure` (the TA has not decided
   * pass/violation), and submissions whose judging has not completed.
   */
  private countUnresolved(state: DataStoreState, labId: string): number {
    // FAQ-02: replaced submissions are neither reviewed nor marked, so they
    // do not hold up Publish.
    const superseded = supersededSubmissionIds(state, labId);
    const items = Object.values(state.reviewItems).filter(
      (item) =>
        item.labId === labId &&
        !superseded.has(item.submissionId) &&
        (item.status === 'pending' || item.verdict === 'unsure')
    ).length;
    const submissions = Object.values(state.submissions).filter(
      (submission) =>
        submission.labId === labId &&
        !superseded.has(submission.submissionId) &&
        submission.status !== 'completed'
    ).length;
    return items + submissions;
  }

  /** Reports readiness only; this method does not publish marks. */
  getPublishStatus(labId: string): PublishStatus {
    const state = this.readState();
    const unreviewedCount = this.countUnresolved(state, labId);
    const lab = state.labs[labId];
    if (!lab?.dueAt) {
      return { canPublish: unreviewedCount === 0, unreviewedCount };
    }
    // FAQ-12: Publish needs the deadline passed and an empty queue.
    const beforeDeadline = !deadlinePassed(lab);
    return {
      canPublish: unreviewedCount === 0 && !beforeDeadline,
      unreviewedCount,
      dueAt: lab.dueAt,
      ...(beforeDeadline ? { reasons: ['deadline-not-reached'] } : {}),
    };
  }

  /** Called only after an explicit, authorized publish request. */
  publishLab(labId: string): StoredLab {
    return this.updateState((state) => {
      const lab = state.labs[labId];
      if (!lab) throw new Error(`Lab '${labId}' not found.`);
      if (lab.status !== 'published' && !deadlinePassed(lab)) {
        throw new Error(`Lab '${labId}' is still before its deadline.`);
      }
      if (this.countUnresolved(state, labId) > 0) {
        throw new Error(`Lab '${labId}' still has unreviewed items.`);
      }
      if (lab.status !== 'published') {
        lab.status = 'published';
        lab.publishedAt = new Date().toISOString();
        return { result: structuredClone(lab), changed: true };
      }
      return { result: structuredClone(lab), changed: false };
    });
  }

  getSubmissionsByLab(labId: string): StoredSubmission[] {
    const submissions = Object.values(this.readState().submissions).filter(
      (s) => s.labId === labId
    );
    return structuredClone(submissions);
  }

  getSubmissionsByStudent(
    labId: string,
    studentAnonymousId: string
  ): StoredSubmission[] {
    const submissions = Object.values(this.readState().submissions).filter(
      (s) => s.labId === labId && s.studentAnonymousId === studentAnonymousId
    );
    return structuredClone(submissions);
  }

  getPublishedMarkSummary(
    submissionId: string
  ): PublishedMarkSummary | NotCountedMarkSummary | null {
    return (
      this.getPublishedMarkSummaries([submissionId]).get(submissionId) ?? null
    );
  }

  /** One store read for a whole submission list (the list page used to read it once per row). */
  getPublishedMarkSummaries(
    submissionIds: string[]
  ): Map<string, PublishedMarkSummary | NotCountedMarkSummary> {
    const state = this.readState();
    const out = new Map<string, PublishedMarkSummary | NotCountedMarkSummary>();
    const supersededByLab = new Map<string, Set<string>>();
    for (const submissionId of submissionIds) {
      const summary = publishedMarkFromState(
        state,
        submissionId,
        supersededByLab
      );
      if (summary) out.set(submissionId, summary);
    }
    return out;
  }

  createAppeal(input: {
    labId: string;
    submissionId: string;
    studentAnonymousId: string;
    reviewItemId: string;
    constraintId: string;
    studentReason: string;
  }): Appeal {
    return this.updateState((state) => {
      if (!state.appeals) state.appeals = {};
      const appeal: Appeal = {
        id: randomUUID(),
        labId: input.labId,
        submissionId: input.submissionId,
        studentAnonymousId: input.studentAnonymousId,
        reviewItemId: input.reviewItemId,
        constraintId: input.constraintId,
        studentReason: input.studentReason,
        status: 'pending',
        createdAt: new Date().toISOString(),
        decidedBy: null,
        decidedAt: null,
        decisionReason: null,
        history: [],
      };
      state.appeals[appeal.id] = structuredClone(appeal);
      return { result: structuredClone(appeal), changed: true };
    });
  }

  getAppeal(appealId: string): Appeal | null {
    return structuredClone(this.readState().appeals?.[appealId] ?? null);
  }

  getAppealsByLab(labId: string): Appeal[] {
    const appeals = Object.values(this.readState().appeals ?? {}).filter(
      (a) => a.labId === labId
    );
    return structuredClone(appeals);
  }

  getAppealsBySubmission(submissionId: string): Appeal[] {
    const appeals = Object.values(this.readState().appeals ?? {}).filter(
      (a) => a.submissionId === submissionId
    );
    return structuredClone(appeals);
  }

  decideAppeal(
    appealId: string,
    decidedBy: string,
    decision: 'accept' | 'reject',
    reason: string
  ): { appeal: Appeal; adjustment?: ScoreAdjustment } {
    return this.updateState((state) => {
      const appeal = state.appeals?.[appealId];
      if (!appeal) {
        throw new Error(`Appeal '${appealId}' not found.`);
      }
      if (appeal.status !== 'pending') {
        throw new Error(`Appeal '${appealId}' is already decided.`);
      }
      const submission = state.submissions[appeal.submissionId];
      if (!submission) {
        throw new Error(`Submission '${appeal.submissionId}' not found.`);
      }
      if (isSuperseded(state, submission.submissionId)) {
        throw new Error(
          `Submission '${submission.submissionId}' is not counted.`
        );
      }

      const oldScore = computeSubmissionMarkFromState(state, submission).score;
      const now = new Date().toISOString();
      const newStatus = decision === 'accept' ? 'accepted' : 'rejected';

      appeal.status = newStatus;
      appeal.decidedBy = decidedBy;
      appeal.decidedAt = now;
      appeal.decisionReason = reason;
      appeal.history.push({
        status: newStatus,
        decidedBy,
        decidedAt: now,
        reason,
      });

      let adjustment: ScoreAdjustment | undefined;
      if (decision === 'accept') {
        if (!state.removedDeductionItemIds) state.removedDeductionItemIds = {};
        state.removedDeductionItemIds[appeal.reviewItemId] = true;
        if (state.manualScoreOverrides) {
          delete state.manualScoreOverrides[submission.submissionId];
        }
        const newScore = computeSubmissionMarkFromState(
          state,
          submission
        ).score;
        if (!state.scoreAdjustments) state.scoreAdjustments = {};
        adjustment = {
          id: randomUUID(),
          labId: appeal.labId,
          submissionId: appeal.submissionId,
          reviewItemId: appeal.reviewItemId,
          action: 'appeal_accepted',
          oldScore,
          newScore,
          reason,
          decidedBy,
          decidedAt: now,
        };
        state.scoreAdjustments[adjustment.id] = structuredClone(adjustment);
      }

      return {
        result: {
          appeal: structuredClone(appeal),
          ...(adjustment ? { adjustment: structuredClone(adjustment) } : {}),
        },
        changed: true,
      };
    });
  }

  adjustSubmissionAfterPublish(
    labId: string,
    submissionId: string,
    decidedBy: string,
    input: {
      reviewItemId?: string;
      removeDeduction?: boolean;
      newScore?: number;
      reason: string;
    }
  ): { adjustment: ScoreAdjustment; mark: PublishedMarkSummary } {
    return this.updateState((state) => {
      const lab = state.labs[labId];
      if (!lab || lab.status !== 'published') {
        throw new Error(`Lab '${labId}' is not published.`);
      }
      const submission = state.submissions[submissionId];
      if (!submission || submission.labId !== labId) {
        throw new Error(`Submission '${submissionId}' not found in this lab.`);
      }
      if (isSuperseded(state, submissionId)) {
        throw new Error(`Submission '${submissionId}' is not counted.`);
      }

      const oldScore = computeSubmissionMarkFromState(state, submission).score;
      const now = new Date().toISOString();

      if (input.reviewItemId) {
        if (!state.removedDeductionItemIds) state.removedDeductionItemIds = {};
        state.removedDeductionItemIds[input.reviewItemId] =
          input.removeDeduction !== false;
        if (state.manualScoreOverrides) {
          delete state.manualScoreOverrides[submissionId];
        }
      }

      if (input.newScore !== undefined) {
        if (!state.manualScoreOverrides) state.manualScoreOverrides = {};
        state.manualScoreOverrides[submissionId] = Math.max(
          0,
          Math.min(10, Number(input.newScore.toFixed(2)))
        );
      }

      const computed = computeSubmissionMarkFromState(state, submission);
      if (!state.scoreAdjustments) state.scoreAdjustments = {};
      const adjustment: ScoreAdjustment = {
        id: randomUUID(),
        labId,
        submissionId,
        ...(input.reviewItemId ? { reviewItemId: input.reviewItemId } : {}),
        action: 'ta_override_after_publish',
        oldScore,
        newScore: computed.score,
        reason: input.reason,
        decidedBy,
        decidedAt: now,
      };
      state.scoreAdjustments[adjustment.id] = structuredClone(adjustment);

      const mark: PublishedMarkSummary = {
        published: true,
        publishedAt: lab.publishedAt ?? null,
        counted: true,
        score: computed.score,
        baseScore: computed.baseScore,
        isAccepted: computed.isAccepted,
        deductions: computed.deductions,
        appeals: Object.values(state.appeals ?? {}).filter(
          (a) => a.submissionId === submissionId
        ),
        scoreAdjustments: Object.values(state.scoreAdjustments).filter(
          (adj) => adj.submissionId === submissionId
        ),
      };

      return {
        result: {
          adjustment: structuredClone(adjustment),
          mark: structuredClone(mark),
        },
        changed: true,
      };
    });
  }
}

export const defaultDataStore = new DataStore();
