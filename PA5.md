# PA#5 — Final Build, Running and Observed

## 1. Public URL & Version Endpoint
- **Public HTTPS URL:** [https://leetkob-pa3-nhom3tl.japaneast.cloudapp.azure.com](https://leetkob-pa3-nhom3tl.japaneast.cloudapp.azure.com)
- **Health endpoint:** `https://leetkob-pa3-nhom3tl.japaneast.cloudapp.azure.com/healthz`
- **Version endpoint:** `https://leetkob-pa3-nhom3tl.japaneast.cloudapp.azure.com/version` — returns e.g.:
  ```json
  { "service": "leetkob-api", "version": "1.0.0", "commit": "<full-sha>", "shortCommit": "<7-char>" }
  ```
- **Web UI (TA & Student):** `https://leetkob-pa3-nhom3tl.japaneast.cloudapp.azure.com/` (footer also displays `Version: <shortCommit>`)
- **Observability Dashboard (Read-only):** `https://leetkob-pa3-nhom3tl.japaneast.cloudapp.azure.com/ops`
- **Submitted tag:** `pa5`

## 2. Deployment & Rollback

### Where environment configuration lives
- **Local / Development:** `.env` (copied from `.env.example`, never committed).
- **Production (Docker host / VPS):** `.env` on the deployment host (outside git) containing:
  - `DEPLOY_API_KEY` / `GEMINI_API_KEY`, `MODEL_PROVIDER`, `MODEL_NAME`
  - `MODEL_SPENDING_CAP_USD`, `MODEL_OFF=0`
  - `OBS_READONLY_TOKEN` (required in production — no default fallback; shared in `ACCESS.md` only)
  - `SEED_ADMIN_TOKEN`, `SEED_TA1_TOKEN`, `SEED_TA2_TOKEN`, `SEED_STUDENT1_TOKEN`, `SEED_STUDENT2_TOKEN` — bearer tokens of the marking accounts (admin, TA class-1, TA class-2, student 1 `std-100`, student 2 `std-200`). With `NODE_ENV=production` the API refuses to start while any of them is unset, and revokes the public demo tokens (`admin-token`, `ta-class-1`, …) from a persisted store. Generate them with `openssl rand -hex 24`; share them only in `ACCESS.md`.
  - `SLO_JUDGE_LATENCY_MS=60000`
  - `WORKER_CONCURRENCY` (optional, 1–8; docker-compose defaults the worker to 3): how many submissions the single worker judges at once, each in its own sandbox container (1 CPU / 256 MB). Scale with this, never with a second worker container — on start a worker re-queues every job left in `processing`, which would include the other worker's running jobs.
  - `DOCKER_GID` (host Docker socket group ID on Linux)
  - `APP_COMMIT_HASH` (set to the deployed commit hash so `/version` matches `pa5`)
- **Persistent state:** Docker volume `leetkob-data` mounted at `/app/.leetkob-data/` stores `data-store.json`, `submission-queue.json`, `obs-store.json`, and `call_log.jsonl`.

### Deploy (one command on Docker host with HTTPS reverse proxy)
```bash
git fetch --tags origin
git checkout pa5
export APP_COMMIT_HASH=$(git rev-parse HEAD)
docker compose up -d --build
```
Verify after startup:
```bash
curl -fsS https://leetkob-pa3-nhom3tl.japaneast.cloudapp.azure.com/healthz
curl -fsS https://leetkob-pa3-nhom3tl.japaneast.cloudapp.azure.com/version
```

### Rollback to previous release
```bash
# 1. Check previous release tag or commit
git log --oneline -n 10

# 2. Switch back to previous tag (e.g., pa4) or commit hash
git checkout <PREVIOUS_TAG_OR_COMMIT>
export APP_COMMIT_HASH=$(git rev-parse HEAD)

# 3. Rebuild and restart services (persistent volume leetkob-data is preserved)
docker compose up -d --build

# 4. Verify active version matches the rollback target
curl -fsS https://leetkob-pa3-nhom3tl.japaneast.cloudapp.azure.com/version
```

## 3. Product Owners' FAQ Entries Relied On
- **FAQ-02 (`docs/FAQ.md#faq-02`):** Before Publish, students see the overall judge verdict and each test's verdict (never test inputs/outputs). **Only each student's last submission counts:** earlier ones are still judged, but they are not reviewed, do not appear in the TA queue, do not block Publish, show `counted: false` and no mark after Publish, and cannot be appealed (`409 /submission-not-counted`). The student's submission list marks the counted one. The 10% pass sample is kept over the counted submissions.
- **FAQ-03 (`docs/FAQ.md#faq-03`):** A lab may have a deadline (`dueAt`, optional field when the TA creates the lab). A submission the server receives after it gets `409 /submission-deadline-passed`; one received before it stays valid while it waits in the queue. **Team decision:** a lab created without a deadline accepts submissions until it is published (then `409 /lab-already-published`), so the walkthrough can be run without waiting for a deadline.
- **FAQ-04 (`docs/FAQ.md#faq-04`):** Non-Accepted submissions default to `0` points and skip constraint review.
- **FAQ-06 (`docs/FAQ.md#faq-06`):** Lab page shows all constraints, deductions, and the disclosure that code is reviewed by hard rules and a model before TA approval.
- **FAQ-08 (`docs/FAQ.md#faq-08`):** Before Publish, constraint-review results (hard rule and model verdicts, evidence, deductions) are strictly hidden from students. After Publish, only confirmed deductions are visible; rejected proposals, `unsure`, and the 10% sample remain hidden.
- **FAQ-05 (`docs/FAQ.md#faq-05`):** Sandbox defaults: `g++ -std=c++17 -O2`, 10 s to compile, CPU 1 s per test, wall time 3 × CPU, 256 MB, 16 processes (threads included), 1 MB of output per test. Code over 64 KB is refused at submit (`413 /source-code-too-large`) and is not recorded as a submission. Per-lab limit changes by the TA are not implemented (defaults only).
- **FAQ-10 (`docs/FAQ.md#faq-10`):** Every TA decision on a review item is logged with who, when, the verdict before and after (and reason / evidence lines): `GET /api/v1/classes/:classId/labs/:labId/review-queue/:itemId/history`, plus a `TA review decision recorded` log line under the submission id.
- **FAQ-11 (`docs/FAQ.md#faq-11`):** Score = `max(0, 10 - sum(unique constraint deductions))`.
- **FAQ-12 (`docs/FAQ.md#faq-12`):** Publish is idempotent and applies once all queue items are resolved **and the deadline has passed** (before it: `409 /deadline-not-reached`; `publish-status` shows `reasons: ["deadline-not-reached"]`). After Publish, TAs may adjust an individual submission's mark with a mandatory reason and audit trail.
- **FAQ-13 (`docs/FAQ.md#faq-13`):** Students may appeal each confirmed deduction after Publish within 7 days, with a reason. TAs must provide a reason for accept/reject.
- **FAQ-14 (`docs/FAQ.md#faq-14`):** Students cannot reopen a rejected appeal (one student appeal per deduction). TAs can still adjust the mark post-publish via `POST /api/v1/classes/:classId/labs/:labId/submissions/:submissionId/adjust` with a reason and audit log (`decidedBy`, `decidedAt`, `reason`, `oldScore`, `newScore`).

### Quick walkthrough error-contract checks (Steps 2, 5 & 6)
Steps 2 and 6 can also be done on the student page: the **Khiếu nại** form is always shown (submission ID prefilled with the student's counted submission, editable), and a refused appeal shows its detail with the status and problem type, e.g. `[409 lab-not-published]` or `[403 forbidden-submission-access]`.
```bash
# Step 2: Early appeal before Publish -> 409 /lab-not-published (application/problem+json)
curl -i -X POST "https://leetkob-pa3-nhom3tl.japaneast.cloudapp.azure.com/api/v1/submissions/<SUB2_ID>/appeals" \
  -H "Authorization: Bearer <STUDENT2_TOKEN>" -H "Content-Type: application/json" \
  -d '{"reviewItemId":"<ITEM_ID>","reason":"Early appeal test"}'

# Step 5: Duplicate student appeal after reject (FAQ-14) -> 409 /appeal-already-exists
curl -i -X POST "https://leetkob-pa3-nhom3tl.japaneast.cloudapp.azure.com/api/v1/submissions/<SUB2_ID>/appeals" \
  -H "Authorization: Bearer <STUDENT2_TOKEN>" -H "Content-Type: application/json" \
  -d '{"reviewItemId":"<ITEM_ID>","reason":"Reopen attempt"}'

# Step 6: Cross-student appeal -> 403 /forbidden-submission-access
curl -i -X POST "https://leetkob-pa3-nhom3tl.japaneast.cloudapp.azure.com/api/v1/submissions/<SUB2_ID>/appeals" \
  -H "Authorization: Bearer <STUDENT1_TOKEN>" -H "Content-Type: application/json" \
  -d '{"reviewItemId":"<ITEM_ID>","reason":"Not my submission"}'
```

## 4. Observability Tools, SLO & Alert
- **Dashboard & Tools:** Built-in `/ops` dashboard (`https://leetkob-pa3-nhom3tl.japaneast.cloudapp.azure.com/ops`, read-only token in `ACCESS.md`):
  - Summary metrics API: `GET /api/v1/obs/summary`
  - Structured log search by ID: `GET /api/v1/obs/logs?id=<submissionId>`
  - Distributed trace waterfall: `GET /api/v1/obs/traces/<submissionId>` (`http.submit` → `queue.wait` → `sandbox.judge` → `constraints.hard_rules` / `model.call` → `verdict.store`)
  - Alert history: `GET /api/v1/obs/alerts`
  - **Errors:** the error rate is 5xx only (server errors); 4xx (refused requests such as an early appeal or a bad token) are counted apart. Request counts come from counters and 10-second buckets (last hour), not from the capped event list, so they stay right after a load run. `/healthz`, `/version` and the dashboard's own polling are not counted.
  - **Last 30 minutes** table on `/ops`, one row per minute: requests, 5xx/4xx, max queue depth, oldest unfinished job, submissions judged, slowest submit→result and SLO breaches.
- **Secret/PII protection:** Redacts API keys/tokens and strips `sanitizedPrompt`, `sourceCode`, `studentName`, and `mssv` from all logged metadata.
- **SLO:** `submission_judge_latency_p95` — 95% of submissions receive a final judge result within 60 seconds (`SLO_JUDGE_LATENCY_MS=60000`), **measured from the moment the API accepts the submission to the stored verdict (queue wait included)**. `/ops` shows it as `slo.observedP95Ms`; the worker's own processing time is shown separately as "Judge Time".
- **Alert rules (history at `GET /api/v1/obs/alerts`, each with a matching `leetkob-alerts` log line):**
  - `queue_oldest_job_age_breach` (critical, stateful): evaluated every 5 s by the API process (`ALERT_EVAL_INTERVAL_MS`); goes `firing` when the oldest unfinished submission (queued, or stuck in `processing` by a dead worker) is older than `SLO_JUDGE_LATENCY_MS`, and `resolved` when it drops back. It fires during a backlog, before any late job completes.
  - `slo_judge_latency_breach` (warning): written when a submission's submit-to-verdict latency exceeds `SLO_JUDGE_LATENCY_MS`.
  - Rehearsal endpoint (TA/Admin only, labelled as a rehearsal): `POST /api/v1/obs/alerts/test-fire`.

## 5. Load Test (80 submissions)
- **Command:**
  ```bash
  docker build -t leetkob-load ./load
  docker run --rm \
    -e BASE_URL="https://leetkob-pa3-nhom3tl.japaneast.cloudapp.azure.com" \
    -e TA_TOKEN="<TA_TOKEN>" \
    -e OBS_TOKEN="<OBS_READONLY_TOKEN>" \
    -e CLASS_ID="class-1" \
    leetkob-load
  ```
- **Duplicates:** before and after the run the script lists the lab's submissions as the TA and counts, per student, how many the server stored (`serverNewSubmissions`, `createdTwice`, `studentsWithoutSubmission`); `duplicateSubmissionIdsInResponses` is the old response-id check. The exit code is non-zero if any student has 0 or 2+ new submissions.
- **Report:** [load/RESULT.md](load/RESULT.md)

## 6. Incident Post-mortem
- **Document:** [docs/postmortem/2026-11-28-api-restart-crash-loop-and-stranded-jobs.md](docs/postmortem/2026-11-28-api-restart-crash-loop-and-stranded-jobs.md)

## 7. Walkthrough Recording
- **Link (unlisted video, ≤ 10 min, recorded after tagging `pa5`):** [https://youtu.be/iuaeSZIz1b0](https://youtu.be/iuaeSZIz1b0)
