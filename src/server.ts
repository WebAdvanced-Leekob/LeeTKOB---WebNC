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

const server = app.listen(PORT, () => {
  console.log(`LeeTKOB API server running on port ${PORT}`);
});

// The API (not the worker) evaluates the queue-age alert, so it still fires
// when the worker process is down and jobs pile up or stay in processing.
const alertTimer = setInterval(() => {
  try {
    const metrics = defaultSubmissionQueue.getQueueMetrics();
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
  await new Promise<void>((resolve) => {
    server.close(() => resolve());
  });
}

for (const signal of ['SIGTERM', 'SIGINT'] as const) {
  process.once(signal, () => {
    void shutdown();
  });
}
