# Load Test Result — 80 Submissions at Once

## Run Metadata
- **Date & time:** 2026-12-23 15:03 UTC+7 (`2026-12-23T08:03:00.046Z`)
- **Target URL:** https://leetkob-pa3-nhom3tl.japaneast.cloudapp.azure.com
- **Commit hash:** `f914425ec4c8e657faafac69ecd8a460d8d8d3ee` (from `GET /version`, merge of PR #20)
- **Sandbox enabled:** Yes (Docker sandbox with the FAQ-05 limits; real Gemini calls for the semantic constraint)
- **Worker:** one `leetkob-worker` container, `concurrency: 2` (as printed in its start-up log)
- **Lab used:** `97f50fe7-afa2-4950-a3b9-85136ea9ad69`, created by the script: 1 test case, `C1` ban-list (`std::sort`), `C2` semantic (recursive Merge Sort)

## Command Used
```powershell
docker build -t leetkob-load ./load
$env:TA_TOKEN  = Read-Host "Token TA1"
$env:OBS_TOKEN = Read-Host "Token OBS"
docker run --rm `
  -e BASE_URL="https://leetkob-pa3-nhom3tl.japaneast.cloudapp.azure.com" `
  -e TA_TOKEN -e OBS_TOKEN `
  -e CLASS_ID="class-1" `
  leetkob-load 2>&1 | Tee-Object -FilePath load\run-output.txt
```
Tokens are passed from environment variables, so they are not in the command line or the output. Exit code: `0`. Full console output: [`run-output.txt`](run-output.txt).

## Script Output
```json
{
  "timestamp": "2026-12-23T08:03:00.046Z",
  "baseUrl": "https://leetkob-pa3-nhom3tl.japaneast.cloudapp.azure.com",
  "labId": "97f50fe7-afa2-4950-a3b9-85136ea9ad69",
  "studentCount": 80,
  "sendDurationMs": 7728,
  "acceptedSubmissions": 80,
  "reachedFinalJudgeResult": 80,
  "completedCount": 80,
  "judgeFailedCount": 0,
  "timedOutCount": 0,
  "failedSubmissions": 0,
  "failedByStatus": {},
  "serverNewSubmissions": 80,
  "createdTwice": 0,
  "studentsWithoutSubmission": 0,
  "duplicateSubmissionIdsInResponses": 0,
  "retries429": 0,
  "latencyP50Ms": 143119,
  "latencyP95Ms": 264827,
  "queueDrainTimeMs": 287933,
  "submissionsReachedModel": 80,
  "modelCostUsd": 0.059431
}
```

**Reading:**
- **Correctness held under load.** All 80 submissions were accepted within 7.7 s, all 80 reached a final judge result, and the server stored exactly one new submission per student (0 created twice, 0 missing).
- **Latency did not hold.** The SLO is "95% of submissions receive a final judge result within 60 s". Under this burst p50 was 143 s and p95 was 265 s, and the queue took 288 s (4 min 48 s) to drain. **The SLO was missed for this burst.** The dashboard screenshot shows "Compliance: 100%" only because it was taken 1–2 minutes in, when only 16 jobs had finished.

## Dashboard Screenshot During Run
![/ops during the run](dashboard-during-run.png)

Taken at about 15:04 UTC+7, while the queue was draining:
- queue depth 64, oldest queued job 53 s
- 16 jobs done, judge time p50 3 687 ms / p95 20 926 ms
- 16 model calls, average 3 617 ms, 2 errors
- unsure share 6.25% (2 of 32 verdicts)
- 0 HTTP 5xx

The per-minute table shows a maximum queue depth of 76 at 15:03.

## What Saturated First
**The worker's two judge lanes, not the host.** Evidence from [`load-stats.txt`](load-stats.txt): `uptime` and `docker stats --no-stream` were sampled every ~17 s from 08:03:24 to 08:08:48 UTC on the VPS.

| Resource | Peak during the run | Verdict |
| :--- | :--- | :--- |
| Host load average (1 min) | 1.34 (08:05:58) | Not saturated |
| `leetkob-worker` CPU / RAM | 12.01% / 82.7 MiB of 7.7 GiB | Mostly idle |
| `leetkob-api` CPU / RAM | 42.29% during the 8 s burst, then < 25% / 74.2 MiB | Not saturated; 0 HTTP 5xx, 0 HTTP 429 |
| Gemini | 80 calls, $0.059, 2 errors seen on `/ops` | Not saturated; no rate limiting |
| Judge queue | depth 76, oldest job > 50 s within 2 min | **Saturated first** |

The throughput fits a lane limit:
- 80 jobs drained in 288 s, which is about 3.6 s per job.
- With 2 lanes, that is about 7.2 s per job per lane.
- This matches one job's serial work as shown on `/ops`: about 3.7 s judging (p50) plus a Gemini call of about 3.6 s on average.

So each job waits for a free lane while the CPU sits mostly idle: the limit is how many jobs run at once (`WORKER_CONCURRENCY = 2`), not CPU, memory or the model. The rows marked `--` in `docker stats` are the short-lived sandbox containers, which exit before they can be sampled.

## Changes Made Because of It
- **Commit:** `80be5ce` — *perf(worker): judge up to WORKER_CONCURRENCY submissions in parallel in the single worker process*
- **Summary:** before this commit the worker judged one submission at a time, so the queue was the bottleneck by design. The commit runs up to `WORKER_CONCURRENCY` lanes in one worker process (capped at 8), and each job is still judged exactly once. Test: `tests/audit/b3-worker-concurrency.test.ts`.
- **Measured locally** on Docker with the sandbox on and the model off: 1 lane drained 80 jobs in 176.7 s (p95 159.1 s); 3 lanes drained them in 63.4 s (p95 53.6 s).
- **On the VPS, this run** (2 lanes, real model calls) still missed the 60 s SLO. Host CPU and memory stayed far below their limits, so the next lever is more lanes (a higher `WORKER_CONCURRENCY` in the VPS `.env`), not a bigger machine. That change has not been made or re-measured yet.
