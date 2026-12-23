# Post-mortem: API Restart Crash Loop & Worker Stranded Jobs (2026-11-28)

## 1. Summary
On the evening of `2026-11-28` (`UTC+7`), restarting the deployed `leetkob-api` container against a persisted JSON data store put the API into a crash loop (`nginx 502`), because the PA#02 fixture lab was unconditionally re-created at module import time and threw `'already exists'`. During the same incident response, we found and fixed a compounding worker failure where writing `call_log.jsonl` threw `EACCES` inside the non-root worker container (`/app` owned by `root`), causing model verdicts to be dropped and jobs to remain stranded in `processing`. Both issues were resolved in PR #14 (`d49047d`) with regression tests and persistent volume configuration.

## 2. Impact
- **Who was affected:** Any user (TA, student, or reviewer) hitting the deployed API during restarts, plus any accepted submission processed by the worker container before `CALL_LOG_PATH` was moved onto the writable volume.
- **Duration:** From the first restart after enabling persistent storage on `2026-11-28` until PR #14 was merged on `2026-11-29T10:31:32+07:00` (with the core API fix committed at `2026-11-28T22:03:18+07:00` and worker/volume fixes at `2026-11-28T22:20:37+07:00`).
- **Marks affected:** No wrong published mark was issued because the publish gate blocked publishing while jobs were unfinished (commit `79f2436`, `2026-11-28T20:35:27+07:00`). However, affected submissions could not complete judging automatically until the worker recovered and `CALL_LOG_PATH` was corrected.

## 3. Timeline (UTC+7)
| Time (`+07:00`) | Event | Evidence |
| --- | --- | --- |
| `2026-11-28T20:35:27+07:00` | Publish gate hardening lands to block publishing labs with queued submissions or unresolved `unsure` verdicts. | Commit `79f2436` (*fix(publish): block publish on queued submissions and unresolved unsure verdicts*) |
| `2026-11-28T21:40:04+07:00` | Request body limit raised to 5 MB after large lab payloads failed JSON parsing; merged in PR #13 at `21:46:13+07:00`. | Commits `3a34339`, `72d8fe1` (PR #13) |
| `2026-11-28` (prior to `22:03+07:00`) | Restarting `leetkob-api` against persisted `data-store.json` triggers `'already exists'` on `VALID_LAB_ID` during startup, putting `leetkob-api` in a crash loop (`nginx 502`). | Documented in commit message `a12dd29` |
| `2026-11-28T22:03:18+07:00` | Fix committed to seed the PA#02 fixture lab only if missing, plus regression test `tests/routes/restart.test.ts`. | Commit `a12dd29` (`src/routes/review-queue.ts`, `tests/routes/restart.test.ts`) |
| `2026-11-28T22:20:36+07:00` | Worker hardened: constraint-engine exceptions route every constraint to TA review as `unsure`, worker re-queues stalled `processing` jobs on startup, and results + review items are saved atomically. | Commit `ce55d62` (`src/queue/judge-worker.ts`, `src/queue/submission-queue.ts`, `src/store/data-store.ts`, `src/worker.ts`, `tests/queue/judge-worker.test.ts`) |
| `2026-11-28T22:20:36+07:00` | LLM client updated so `call_log.jsonl` write failures (`EACCES`) are logged loudly without dropping verdicts, and torn JSONL lines are skipped when reading spending cap. | Commit `6768e6c` (`src/checker/call-logger.ts`, `src/checker/llm-client.ts`, `tests/checker/llm-client.test.ts`) |
| `2026-11-28T22:20:37+07:00` | `docker-compose.yml` updated to set `CALL_LOG_PATH: /app/.leetkob-data/call_log.jsonl` on the writable persistent volume. | Commit `36e434d` (`docker-compose.yml`) |
| `2026-11-29T10:31:32+07:00` | All four fixes merged to `main` via PR #14 (`fix/seed-on-restart`). | Merge commit `d49047d` (PR #14) |

## 4. Detection
- **How we found out:** Observed `nginx 502` on the API after a container restart and `EACCES` errors when the non-root worker attempted to append to `/app/call_log.jsonl`.
- **Time to detect:** Manual detection during deployment/restart verification; no automated SLO alert existed at the time of the incident (`2026-11-28`).
- **Would Criterion 3's alert catch it today?** **Yes for worker/latency stalls:** the `obs-store.ts` dashboard added in PA#5 Phase 3 tracks HTTP `4xx/5xx` error rate, queue depth, `oldestQueuedAgeMs`, `model.errors`, and fires `slo_judge_latency_breach` whenever judging exceeds `SLO_JUDGE_LATENCY_MS` (`60000ms`), with matching structured log lines. An API crash loop (`nginx 502`) still requires external uptime probing on `/healthz` (handled by Docker Compose healthcheck and external monitoring).

## 5. Root Cause
Three interacting mechanisms caused the outage and stranded jobs:
1. **Non-idempotent startup seeding (`src/routes/review-queue.ts`):** When `DataStore` moved from in-memory to persisted JSON (`data-store.json`), the import-time call to `defaultDataStore.createLab({ id: VALID_LAB_ID, ... })` ran on every startup without checking `defaultDataStore.getLab(VALID_LAB_ID)`, throwing `'already exists'` and exiting the API process before listening on port `3000`.
2. **Read-only working directory for non-root worker (`docker-compose.yml` + `Dockerfile`):** The runtime container runs as user `node`, while `/app` is owned by `root`. Only `/app/.leetkob-data` was `chown`ed to `node:node` and mounted as a volume. Because `CALL_LOG_PATH` defaulted to `path.join(process.cwd(), 'call_log.jsonl')` (`/app/call_log.jsonl`), `fs.appendFile` failed with `EACCES`, throwing out of `evaluateSemanticWithLlm` and discarding the valid model verdict.
3. **Missing error boundary and crash recovery in worker (`src/queue/judge-worker.ts`, `src/worker.ts`):** Unhandled errors from the constraint engine left jobs stuck in `processing` with no atomic save and no `requeueStalled()` step on startup.

## 6. Fix
- **PR #14 (`d49047d`):**
  - `a12dd29`: Guarded fixture seeding with `if (!defaultDataStore.getLab(VALID_LAB_ID))` and added `tests/routes/restart.test.ts` (loads the API twice against the same persisted store and verifies no throw and no duplicate fixture).
  - `ce55d62`: Wrapped constraint evaluation in `try/catch` (falling back to `unsure` for TA review), added `SubmissionQueue.requeueStalled()` on worker startup, and made `DataStore.completeSubmission()` write sandbox result + review items atomically. Verified via `tests/queue/judge-worker.test.ts`.
  - `6768e6c`: Wrapped `appendCallLog()` in `try/catch` (logs error without discarding verdict) and skipped torn JSONL lines in `readCallLog()`. Verified via `tests/checker/llm-client.test.ts`.
  - `36e434d`: Configured `CALL_LOG_PATH: /app/.leetkob-data/call_log.jsonl` in `docker-compose.yml`.

## 7. Follow-up Actions
| Action | Owner | Status | Reference |
| --- | --- | --- | --- |
| Add regression test verifying API can restart cleanly against an already-populated persisted `data-store.json`. | Huỳnh Lê Minh Triết | **Done** | Commit `a12dd29`, `tests/routes/restart.test.ts` |
| Add worker crash recovery (`requeueStalled`), atomic verdict storage, and `unsure` fallback on engine error. | Huỳnh Lê Minh Triết | **Done** | Commit `ce55d62`, `tests/queue/judge-worker.test.ts` |
| Add structured logs, queue age/depth metrics, `model.errors`, and `slo_judge_latency_breach` alert dashboard (`/ops`) to detect stalled jobs and `EACCES`/model failures automatically. | Team (PA#5 Phase 3) | **Done** | Commits `92d149f`, `6da33b5`, `3cd0526`, `dc19d41` |
| Share `OBS_STORE_PATH` and `CALL_LOG_PATH` on `/app/.leetkob-data` for both `leetkob-api` and `leetkob-worker` in `docker-compose.yml`. | Team (PA#5 Phase 4) | **Done** | Commit `cb268df` |
| Configure external uptime check hitting `<PUBLIC_URL>/healthz` and `<PUBLIC_URL>/version` during the PA#5 marking window (`2026-12-24` to `2026-12-30`) to alert on API crash loops (`502`). | Deployment Owner | **Open** | Complete when public host goes live |
