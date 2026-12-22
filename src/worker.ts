import 'dotenv/config';
import { defaultJudgeWorker } from './queue/judge-worker.js';
import { defaultSubmissionQueue } from './queue/submission-queue.js';

const POLL_INTERVAL_MS = Number(process.env.WORKER_POLL_INTERVAL_MS) || 500;

// This is the only worker process, so a job still marked 'processing' was
// left behind when the previous worker stopped; judge it again.
const recovered = await defaultSubmissionQueue.requeueStalled();
if (recovered > 0) {
  console.log(`Re-queued ${recovered} job(s) left in processing.`);
}

defaultJudgeWorker.start();
console.log(
  `LeeTKOB Judge Worker started (poll interval: ${POLL_INTERVAL_MS}ms)`
);

let activeJob: Promise<void> | undefined;
const workerTimer = setInterval(() => {
  if (activeJob) return;
  activeJob = (async () => {
    try {
      // Drain queued jobs back-to-back instead of waiting a full poll interval per submission.
      while (!shuttingDown && (await defaultJudgeWorker.processNext())) {
        // Keep draining until queue is empty or shutdown begins.
      }
    } catch (error: unknown) {
      console.error('Judge worker failed:', error);
    } finally {
      activeJob = undefined;
    }
  })();
}, POLL_INTERVAL_MS);

let shuttingDown = false;
async function shutdown(): Promise<void> {
  if (shuttingDown) return;
  shuttingDown = true;
  clearInterval(workerTimer);
  defaultJudgeWorker.stop();
  await activeJob;
}

for (const signal of ['SIGTERM', 'SIGINT'] as const) {
  process.once(signal, () => {
    void shutdown();
  });
}
