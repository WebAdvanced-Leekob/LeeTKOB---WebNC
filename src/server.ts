import 'dotenv/config';
import app from './app.js';
import { defaultObsStore } from './observability/obs-store.js';
import { defaultSubmissionQueue } from './queue/submission-queue.js';
import { secureProductionAccounts } from './store/seed-accounts.js';

const PORT = Number(process.env.PORT) || 3000;
const ALERT_EVAL_INTERVAL_MS =
  Number(process.env.ALERT_EVAL_INTERVAL_MS) || 5000;

// Fails fast (before listening) if production would run with public demo tokens.
const revoked = secureProductionAccounts();
if (revoked.length > 0) {
  console.warn(
    `Revoked ${revoked.length} public demo token(s) from the store.`
  );
}

// Node 20 stops the process on an unhandled rejection. Request handlers pass
// their errors to the 500 handler; anything that still escapes (a background
// timer, a stray promise) is logged instead of taking the API down while
// students are submitting.
function onUnhandledRejection(reason: unknown): void {
  const message = reason instanceof Error ? reason.message : String(reason);
  console.error('[api] Unhandled promise rejection:', reason);
  try {
    defaultObsStore.log(
      'error',
      'leetkob-api',
      'process',
      'Unhandled promise rejection',
      { error: message }
    );
  } catch {
    // Keep the console line even if the obs store is the failing part.
  }
}
process.on('unhandledRejection', onUnhandledRejection);

const server = app.listen(PORT, () => {
  console.log(`LeeTKOB API server running on port ${PORT}`);
});

// The API (not the worker) evaluates the queue-age alert, so it still fires
// when the worker process is down and jobs pile up or stay in processing.
const alertTimer = setInterval(() => {
  try {
    const metrics = defaultSubmissionQueue.getQueueMetrics();
    // Buffered request metrics and a queue sample for the dashboard series.
    defaultObsStore.flushMetrics({
      depth: metrics.unfinishedCount,
      oldestUnfinishedAgeMs: metrics.oldestUnfinishedAgeMs,
    });
    defaultObsStore.evaluateQueueAge(
      metrics.oldestUnfinishedAgeMs,
      metrics.unfinishedCount
    );
  } catch (error) {
    console.error('Queue-age alert evaluation failed:', error);
  }
}, ALERT_EVAL_INTERVAL_MS);
alertTimer.unref();

let shuttingDown = false;
async function shutdown(): Promise<void> {
  if (shuttingDown) return;
  shuttingDown = true;
  clearInterval(alertTimer);
  process.off('unhandledRejection', onUnhandledRejection);
  await new Promise<void>((resolve) => {
    server.close(() => resolve());
  });
  try {
    defaultObsStore.flushMetrics();
  } catch (error) {
    console.error('Could not write the last request metrics:', error);
  }
}

for (const signal of ['SIGTERM', 'SIGINT'] as const) {
  process.once(signal, () => {
    void shutdown();
  });
}
