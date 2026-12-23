import 'dotenv/config';
import { defaultJudgeWorker } from './queue/judge-worker.js';
import { defaultSubmissionQueue } from './queue/submission-queue.js';
import { resolveWorkerConcurrency } from './queue/worker-concurrency.js';

const POLL_INTERVAL_MS = Number(process.env.WORKER_POLL_INTERVAL_MS) || 500;
const CONCURRENCY = resolveWorkerConcurrency(process.env);

// This is the only worker process, so a job still marked 'processing' was
// left behind when the previous worker stopped; judge it again. Scale with
// WORKER_CONCURRENCY, never with a second worker container (it would requeue
// the first one's running jobs).
const recovered = await defaultSubmissionQueue.requeueStalled();
if (recovered > 0) {
  console.log(`Re-queued ${recovered} job(s) left in processing.`);
}

defaultJudgeWorker.start(CONCURRENCY);
console.log(
  `LeeTKOB Judge Worker started (poll interval: ${POLL_INTERVAL_MS}ms, concurrency: ${CONCURRENCY})`
);

let shuttingDown = false;
// One drain loop per lane, so a burst of submissions is judged N at a time.
const lanes: (Promise<void> | undefined)[] = Array.from({
  length: CONCURRENCY,
});

async function drain(lane: number): Promise<void> {
  try {
    // Drain queued jobs back-to-back instead of waiting a full poll interval per submission.
    while (!shuttingDown && (await defaultJudgeWorker.processNext())) {
      // Keep draining until queue is empty or shutdown begins.
    }
  } catch (error: unknown) {
    console.error(`Judge worker lane ${lane + 1} failed:`, error);
  }
}

function startLane(lane: number): void {
  const run = drain(lane);
  lanes[lane] = run;
  // Free the lane only after it was recorded, even if drain() ended synchronously.
  void run.then(() => {
    if (lanes[lane] === run) lanes[lane] = undefined;
  });
}

const workerTimer = setInterval(() => {
  for (let lane = 0; lane < CONCURRENCY; lane += 1) {
    if (!lanes[lane]) startLane(lane);
  }
}, POLL_INTERVAL_MS);

async function shutdown(): Promise<void> {
  if (shuttingDown) return;
  shuttingDown = true;
  clearInterval(workerTimer);
  defaultJudgeWorker.stop();
  await Promise.all(lanes);
}

for (const signal of ['SIGTERM', 'SIGINT'] as const) {
  process.once(signal, () => {
    void shutdown();
  });
}
