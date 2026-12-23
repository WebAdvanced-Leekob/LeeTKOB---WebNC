/** Upper bound so a typo cannot start dozens of sandbox containers at once. */
export const MAX_WORKER_CONCURRENCY = 8;

/**
 * How many submissions the single worker process judges at the same time
 * (WORKER_CONCURRENCY). Unset or invalid means 1, the old one-at-a-time
 * behaviour; values above MAX_WORKER_CONCURRENCY are capped. Each job gets its
 * own sandbox container, so N lanes can use up to N sandbox CPU/memory limits.
 */
export function resolveWorkerConcurrency(
  env: NodeJS.ProcessEnv = process.env
): number {
  const raw = env.WORKER_CONCURRENCY?.trim();
  if (!raw) return 1;
  const value = Number(raw);
  if (!Number.isInteger(value) || value < 1) return 1;
  return Math.min(value, MAX_WORKER_CONCURRENCY);
}
