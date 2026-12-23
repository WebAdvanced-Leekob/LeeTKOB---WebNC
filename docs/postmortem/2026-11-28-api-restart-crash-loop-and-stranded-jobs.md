# Post-mortem: API Restart Crash Loop & Worker Stranded Jobs (2026-11-28)

*A real incident on our Azure VPS deployment (PA#3 build), not a rehearsal. All times are `UTC+7`.*

## 1. Summary
On `2026-11-28` around `21:59`, after rebuilding the deployment with `docker compose up -d --build`, the public URL answered `502 Bad Gateway`: `leetkob-api` was in a restart loop because, on every start, it re-created the PA#02 fixture lab in the now-persistent `data-store.json` and threw `Lab '11111111-…' already exists`. While rehearsing the fix, we found a second fault that would have hit next: the non-root worker could not write `/app/call_log.jsonl` (`EACCES`), which dropped the model verdict and left every accepted submission stuck in `processing`. Both were fixed in PR #14 (`d49047d`); the deployment was healthy again on `2026-11-29` at `10:58`.

## 2. Impact
- **Who:** everyone using the public deployment. It was our PA#3 deployment before hand-in, so the people affected were the three team members testing it; no marker or student used it during the window.
- **How long:** the API was down (every request `502`) from the first report at `21:59:54` on `2026-11-28` until the fixed build was rebuilt on the VPS at `10:37:44` on `2026-11-29`: **about 12 h 38 min**. The fix existed from `22:03:18`, but PR #14 was only merged the next morning; we have no record of a redeploy in between, so we count the whole window.
- **How many:** while the API was down, no submission could be made (0 accepted). The second fault (`EACCES`) was caught in the local rehearsal, not on the VPS: there, **3 of 3** accepted submissions stayed in `processing` with no verdict. On the VPS, once the fix was deployed, the 3 test submissions were judged (see 10:58 below).
- **Wrong marks:** none. No lab was published on the deployment during the window, and the publish gate (`79f2436`, deployed since `20:35:27`) refuses to publish while any submission is unfinished, so a stranded job could not have produced a published wrong mark.

## 3. Timeline (`UTC+7`)
Messages are the team chat/session log of the person running the deployment; their exact output is quoted in Appendix A.

| Time | Event | Evidence |
| --- | --- | --- |
| `2026-11-28 21:46:13` | PR #13 merged; this build (`72d8fe1`) is the one the VPS was rebuilt with. | Merge commit `72d8fe1`; VPS `git rev-parse --short HEAD` prints `72d8fe1` (Appendix A, 22:01:21). |
| `2026-11-28 21:59:54` | **First sign.** After `docker compose up -d --build`, the public URL shows `502 Bad Gateway` (`nginx/1.24.0`). | Team member's message with a screenshot of the 502 page. |
| `2026-11-28 22:00:31` | `docker compose ps` on the VPS: `leetkob-api` is `Restarting (1)`, `leetkob-worker` is `Up`. | Team member's message with a screenshot of `docker compose ps`. |
| `2026-11-28 22:01:21` | API log on the VPS: `Error: Lab '11111111-1111-4111-8111-111111111111' already exists.` thrown from `dist/routes/review-queue.js:80:18` at import time. | `docker compose logs --tail=40 leetkob-api` (Appendix A). |
| `2026-11-28 22:01:40` | Regression test `tests/routes/restart.test.ts` (load the API twice on one persisted store) fails locally with the same error. | Test added in `a12dd29`; it fails on `72d8fe1` and passes on `a12dd29`. |
| `2026-11-28 22:03:18` | Fix: seed the fixture lab only if it is missing. | Commit `a12dd29`. |
| `2026-11-28 22:09:51` | Full-flow rehearsal with `docker compose` on the fixed build: 3 of 3 submissions stay `processing`; worker log shows `errno: -13` (`EACCES`) appending to `/app/call_log.jsonl`. | Rehearsal output (Appendix A). |
| `2026-11-28 22:19:55` | Rehearsal re-run on the patched working tree: `restart leetkob-api` → healthy, HTTP 200; `down` + `up` keeping the volume → the lab survives; `kill -9` of the worker mid-job → `Re-queued 1 job(s) left in processing`, then `completed`. | Rehearsal output (Appendix A). |
| `2026-11-28 22:20:36–37` | Worker and deployment fixes committed. | Commits `ce55d62`, `6768e6c`, `36e434d`. |
| `2026-11-29 10:31:32` | PR #14 merged to `main`. | Merge commit `d49047d`. |
| `2026-11-29 10:37:44` | Fixed build fetched and rebuilt on the VPS; API up. | Team member's message ("fetched code and rebuilt docker successfully"). |
| `2026-11-29 10:51:06` | Worker on the VPS cannot reach Docker (`permission denied … /var/run/docker.sock`): `DOCKER_GID` in the VPS `.env` did not match the host socket group. Fixed at `10:56:52`. | Team member's messages (Appendix A). |
| `2026-11-29 10:58:05` | **Resolved.** VPS review queue lists verdicts for the 3 test submissions (`C1 pass`, `C1 violation tru= 3`, …): judging works end to end. | `curl …/review-queue?status=all` output (Appendix A). |

## 4. Detection
- **How we found out:** a person saw the `502` page right after a redeploy (`21:59:54`). The `EACCES` fault was found by our own rehearsal (`22:09:51`) before it reached users.
- **How long after it started:** the crash loop began with the rebuild a few minutes before `21:59:54`, so it was seen within minutes, but only because someone was looking. Nothing would have told us otherwise.
- **Would our criterion 3 alert catch it today?**
  - **The crash loop: not by our in-app alerts; yes by the external uptime check.** Our alerts are evaluated inside the API process, and an API that cannot start cannot raise an alert. The Docker healthcheck marks the container unhealthy but notifies nobody. Since `2026-12-23` an external UptimeRobot check calls `/healthz` every 5 min from outside the VPS and e-mails the team when it fails, so a crash loop like this one would now be reported within about 5–10 minutes (follow-up table, last row).
  - **The stranded jobs: yes.** Since `86b57ee` (`2026-12-23`), the API checks the oldest unfinished job (queued, or `processing` with no result) every 5 s and fires `queue_oldest_job_age_breach` when it is older than the 60 s SLO target. A job stuck in `processing` would page within about 65 s. We saw this alert fire and resolve in a rehearsal on `2026-12-23` (Appendix B). When this incident happened, the only latency alert fired when a job *completed* late, so it could never fire for a job that never completed.

## 5. Root cause
1. **Startup seeding was not idempotent** (`src/routes/review-queue.ts`). The module created the PA#02 fixture lab at import time with `createLab`, which throws if the id exists. That was harmless while the store was in memory. When the store became a persistent JSON file on a Docker volume, the second start found the lab already there, threw before `app.listen`, and Docker restarted the container forever (`restart: unless-stopped`), so nginx had nothing to proxy to.
2. **Why it reached the VPS:** our tests always used a fresh store, so the second start never happened in CI. The first restart against a populated volume was the production rebuild.
3. **The non-root worker wrote to a read-only path.** The image runs as `node`, `/app` is owned by `root`, and only `/app/.leetkob-data` is writable. `CALL_LOG_PATH` defaulted to `process.cwd()/call_log.jsonl` (`/app/call_log.jsonl`), so `appendFile` failed with `EACCES`. The error was thrown inside `evaluateSemanticWithLlm`, which discarded a valid model verdict.
4. **No error boundary in the worker.** The exception escaped `processNext`, so the job stayed `processing` with no result, and nothing re-queued `processing` jobs when the worker restarted.

## 6. Fix
- **`a12dd29`:** seed the fixture lab only when `getLab(VALID_LAB_ID)` is null. **Check:** `tests/routes/restart.test.ts` fails on `72d8fe1` and passes after. In the rehearsal at `22:19:55`, `docker compose restart leetkob-api` came back healthy with HTTP 200.
- **`ce55d62`:** constraint-engine errors send every constraint to the TA as `unsure` instead of throwing; the worker re-queues `processing` jobs on start (`requeueStalled`); the result and review items are saved in one atomic write. **Check:** `tests/queue/judge-worker.test.ts`, plus the `kill -9` rehearsal (`Re-queued 1 job(s)` → `completed`).
- **`6768e6c`:** a failed call-log write is logged and the verdict is kept. **Check:** `tests/checker/llm-client.test.ts` ("keeps the model verdict when the call log cannot be written").
- **`36e434d`:** `CALL_LOG_PATH=/app/.leetkob-data/call_log.jsonl` on the writable volume.
- **On the VPS:** after `d49047d` was deployed and `DOCKER_GID` was corrected, the 3 test submissions were judged and appeared in the review queue (`10:58:05`).

## 7. Follow-up actions
| Action | Owner | Status | Reference |
| --- | --- | --- | --- |
| Regression test: the API restarts cleanly on an already-populated persisted store. | Huỳnh Lê Minh Triết | **Done** | `a12dd29`, `tests/routes/restart.test.ts` |
| Worker crash recovery (`requeueStalled`), atomic verdict storage, `unsure` fallback on engine error. | Huỳnh Lê Minh Triết | **Done** | `ce55d62`, `tests/queue/judge-worker.test.ts` |
| **Detection:** alert on the oldest unfinished job (queued or stuck in `processing`), evaluated by the API so it fires even when the worker is dead. | Huỳnh Lê Minh Triết | **Done** | `86b57ee`, `tests/audit/a5-slo-and-queue-alert.test.ts`; fired and resolved in the rehearsal in Appendix B |
| Shared `OBS_STORE_PATH` and `CALL_LOG_PATH` on `/app/.leetkob-data` for both containers. | Team (PA#5) | **Done** | `cb268df` |
| **Detection:** external uptime check on `https://leetkob-pa3-nhom3tl.japaneast.cloudapp.azure.com/healthz` (and `/`) during the marking window, so a crash loop pages someone (our in-app alerts cannot). | Huỳnh Lê Minh Triết | **Done** (`2026-12-23`, about `16:25`) | UptimeRobot, HTTP check every 5 min with an e-mail alert; public status page <https://stats.uptimerobot.com/8cq5qwmM26>; screenshot [uptime-monitor.png](uptime-monitor.png) (both monitors Up, 100%). The alert path has not been tested with a real outage. |

## Appendix A: output quoted in the timeline
VPS, `2026-11-28 22:01:21` (excerpt):
```
azureuser@leetkob-pa3:~/LeeTKOB---WebNC$ git branch --show-current && git rev-parse --short HEAD
main
72d8fe1
azureuser@leetkob-pa3:~/LeeTKOB---WebNC$ sudo docker compose logs --tail=40 leetkob-api
leetkob-api-1  | file:///app/dist/store/data-store.js:55
leetkob-api-1  |                 throw new Error(`Lab '${lab.id}' already exists.`);
leetkob-api-1  | Error: Lab '11111111-1111-4111-8111-111111111111' already exists.
leetkob-api-1  |     at DataStore.createLab (file:///app/dist/store/data-store.js:53:21)
leetkob-api-1  |     at file:///app/dist/routes/review-queue.js:80:18
leetkob-api-1  | Node.js v20.20.2
```

Local `docker compose` rehearsal, `2026-11-28 22:09:51` (excerpt):
```
s01: {"submissionId":"d05e9d04-5d8b-4d8a-b464-58352762fc74","status":"processing"}
s04: {"submissionId":"36cf3283-c6b4-4f9d-9674-e4cfb3b6b9e1","status":"processing"}
s09: {"submissionId":"22e99988-f185-4bc1-91b7-5c71f47d7db6","status":"processing"}
leetkob-worker-1  |     at async JudgeWorker.processNext (file:///app/dist/queue/judge-worker.js:96:34) {
leetkob-worker-1  |   errno: -13,
```

Local rehearsal after the fixes, `2026-11-28 22:19:14–22:19:55` (excerpt):
```
== Crash mid-job: kill -9 the worker while it is judging
before kill: processing   after kill: processing   after restart: completed
leetkob-worker-1  | Re-queued 1 job(s) left in processing.
== restart api
leetkob-api Up 9 seconds (healthy) {"status":"ok","service":"leetkob-api"} HTTP 200
== down + up (keep volume)
leetkob-api Up 11 seconds (healthy)  leetkob-worker Up 11 seconds  HTTP 200
{"canPublish":false,"unreviewedCount":2} <- lab survived restart
```

VPS, `2026-11-29 10:51:06` and `10:58:05` (excerpts):
```
azureuser@leetkob-pa3:~/LeeTKOB---WebNC$ sudo docker compose exec leetkob-worker docker info --format '{{.ServerVersion}}'
permission denied while trying to connect to the docker API at unix:///var/run/docker.sock

azureuser@leetkob-pa3:~/LeeTKOB---WebNC$ curl -s -H "Authorization: Bearer ta-class-1" "$B/api/v1/classes/class-1/labs/$LAB/review-queue?limit=100&status=all" | python3 -c "…"
fe63c0b9 C1 pass tru= 0 reviewed None []
e871a18f C1 violation tru= 3 reviewed N…
```

## Appendix B: the queue-age alert firing (rehearsal, 2026-12-23)
*A fault injected on purpose, on a local `docker compose` stack: the sandbox image was untagged at `12:02:57`, so the submission could not be judged, and re-tagged at `12:04:25`. It shows the detection follow-up working; it is not part of the incident above.*

Alert history from `/api/v1/obs/alerts` (times in UTC; `05:04:01Z` = `12:04:01+07`):
```json
{"time":"2026-12-23T05:04:01.812Z","rule":"queue_oldest_job_age_breach","severity":"critical","status":"firing","message":"Oldest unfinished submission has waited 64520ms (1 unfinished), above the 60000ms SLO target."}
{"time":"2026-12-23T05:04:57.495Z","rule":"slo_judge_latency_breach","severity":"warning","status":"firing","message":"Submission b3438132-ae22-4ccd-a9b4-f19f7ebe787d got its judge result 120200ms after it was submitted, exceeding SLO target of 60000ms."}
{"time":"2026-12-23T05:05:01.849Z","rule":"queue_oldest_job_age_breach","severity":"critical","status":"resolved","message":"Queue recovered: oldest unfinished submission is 0ms old (0 unfinished)."}
```
