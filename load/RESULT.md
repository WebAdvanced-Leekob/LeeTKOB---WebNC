# Load Test Result — 80 Submissions at Once

> Run the containerized load script against the live HTTPS deployment tagged `pa5` (with sandbox minimums enabled) and fill in the actual measured output below.

## Run Metadata
- **Date & time:** `<YYYY-MM-DD HH:MM UTC+7>`
- **Target URL:** `<https://PUBLIC_HOST>`
- **Commit hash:** `<pa5 commit hash from GET /version>`
- **Sandbox enabled:** Yes (all section 5 minimums active)

## Command Used
```bash
docker build -t leetkob-load ./load
docker run --rm --network host \
  -e BASE_URL="https://<PUBLIC_HOST>" \
  -e TA_TOKEN="<TA_TOKEN>" \
  -e OBS_TOKEN="<OBS_READONLY_TOKEN>" \
  -e CLASS_ID="class-1" \
  leetkob-load
```

## Script Output
```json
{
  "acceptedSubmissions": "<FILL_IN>",
  "reachedFinalJudgeResult": "<FILL_IN>",
  "failedSubmissions": "<FILL_IN>",
  "failedByStatus": {},
  "duplicateSubmissions": 0,
  "latencyP50Ms": "<FILL_IN>",
  "latencyP95Ms": "<FILL_IN>",
  "queueDrainTimeMs": "<FILL_IN>",
  "submissionsReachedModel": "<FILL_IN>",
  "modelCostUsd": "<FILL_IN>"
}
```

## Dashboard Screenshot During Run
- Attach screenshot of `<PUBLIC_URL>/ops` captured while the 80 submissions were draining: `load/dashboard-during-run.png`

## What Saturated First
- `<e.g., single judge worker CPU / sandbox compilation / model rate limit (429)>`

## Changes Made Because of It
- Commit: `<commit hash or PR link>`
- Summary: `<describe optimization or retry/cap handling added>`
