# SELF-ASSESSMENT REPORT — PA#5

**Nhóm:** 23120319 — 23120327 — 23120380  
**Tổng điểm tự chấm hiện tại (chưa deploy live):** 66/100 *(cập nhật lại sau khi deploy HTTPS, chạy load test live và điền `load/RESULT.md` + quay video walkthrough)*

| # | Tiêu chí | Tối đa | Tự chấm | Bằng chứng (file / commit / test) | Ghi chú đối soát |
| --- | --- | ---: | ---: | --- | --- |
| 1 | A public deployment of `pa5` | 10 | 4 | [src/utils/version.ts](src/utils/version.ts), [Dockerfile](Dockerfile), [docker-compose.yml](docker-compose.yml), [PA5.md](PA5.md), commits `c1ec5be`, `cb268df`, `01be914` | Đã sẵn sàng `/version`, footer UI, `Dockerfile` (đã copy `public/` & inject `APP_COMMIT_HASH`), `docker-compose.yml`, hướng dẫn deploy/rollback trong `PA5.md` và `ACCESS.md` (gitignored). Chưa tự chấm cao vì **cần deploy lên host HTTPS live** trước khi nộp. |
| 2 | Publishing, appeals and real-time results | 20 | 18 | [src/store/data-store.ts](src/store/data-store.ts), [src/routes/labs.ts](src/routes/labs.ts), [src/routes/submissions.ts](src/routes/submissions.ts), [src/routes/appeals.ts](src/routes/appeals.ts), [public/app.js](public/app.js), [tests/phase2-walkthrough.test.ts](tests/phase2-walkthrough.test.ts), commits `716e3a6`–`756c004` | Đủ 6 bước walkthrough, SSE real-time (`fetch` stream + fallback polling) không cần reload trang, đúng RFC 9457 & `FAQ-02/04/06/08/11/12/13/14`, toàn bộ test pass. Còn chờ kiểm tra thực tế trên URL HTTPS và quay video walkthrough. |
| 3 | Logs, metrics and traces | 20 | 18 | [src/observability/obs-store.ts](src/observability/obs-store.ts), [src/routes/observability.ts](src/routes/observability.ts), [public/ops.html](public/ops.html), [public/ops.js](public/ops.js), [tests/phase3-observability.test.ts](tests/phase3-observability.test.ts), commits `92d149f`–`9b8ba40` | Structured logs có lọc secret/PII, distributed traces xuyên suốt API → queue → sandbox → hard rules/LLM → store (via `AsyncLocalStorage`), dashboard `/ops` đủ metrics & model spend vs cap, SLO `submission_judge_latency_p95` & alert history. Cần kích hoạt alert thật/rehearsal trên host live để có lịch sử khớp log trên URL chấm. |
| 4 | Load test: 80 submissions at once | 20 | 0 | [load/load-test.mjs](load/load-test.mjs), [load/Dockerfile](load/Dockerfile), [load/RESULT.md](load/RESULT.md), commits `bb9a625`, `6c7d5a5`, `7528b72` | Đã hoàn tất script 80 sinh viên đồng thời trong ≤ 10s + Dockerfile + endpoint tạo student idempotent. Tự chấm `0/20` tạm thời vì **chưa chạy container lên bản deploy HTTPS live** và chưa có output/screenshot thật trong `load/RESULT.md`. |
| 5 | One incident post-mortem | 20 | 18 | [docs/postmortem/2026-11-28-api-restart-crash-loop-and-stranded-jobs.md](docs/postmortem/2026-11-28-api-restart-crash-loop-and-stranded-jobs.md), commits `6131f46`, `e602638` | Đủ 7 mục trên sự cố thật PR #14 (`d49047d`), mọi mốc timeline khớp timestamp git (`+07:00`), root cause rõ 3 cơ chế, link fix & test, có action `Done` và action cải thiện phát hiện (`/ops`). |
| 6 | `AI-LOG.md` | 10 | 8 | [AI-LOG.md](AI-LOG.md) | Đầy đủ PA#2–PA#5, có `Changed`/`Rejected` thật kèm lỗi thực tế bắt được bởi Vitest (`756c004`, `a4cb64a`) và audit Docker (`cb268df`). Cần điền **chi phí thực tế 1 lab** đọc từ `/ops` sau khi chạy load test live để đạt tối đa 10/10. |
| | **Tổng** | **100** | **66** | | **Nhắc nhở:** cập nhật `<total>` trong tên file ZIP khớp với bảng này trước khi nộp! |

## Chưa làm / cần thực hiện thủ công trước hạn 23/12/2026 22:00

1. **Deploy lên host HTTPS public** và cập nhật URL thật + `OBS_READONLY_TOKEN` production vào [PA5.md](PA5.md) và [ACCESS.md](ACCESS.md) (`ACCESS.md` **không** được commit).
2. **Chạy container load test** (`load/`) vào URL HTTPS live (giữ nguyên sandbox), lưu ảnh chụp `/ops` vào `load/dashboard-during-run.png`, điền output thật + bottleneck + commit tối ưu vào [load/RESULT.md](load/RESULT.md).
3. **Kích hoạt ít nhất 1 alert** trên bản deploy live (hoặc qua `POST /api/v1/obs/alerts/test-fire` với token TA) để lịch sử alert khớp thời gian với log trên `/ops`.
4. **Điền chi phí thực tế 1 lab** (đọc từ `/ops` sau lần chạy load test) vào [AI-LOG.md](AI-LOG.md).
5. **Tag & Push:** `git tag pa5 && git push origin main pa5`.
6. **Quay walkthrough recording** (≤ 10 phút, 6 bước Tiêu chí 2) trên URL public sau khi tag `pa5`, gắn link vào [PA5.md](PA5.md).
7. **Cập nhật lại điểm tự chấm** trong file này cho khớp trạng thái cuối cùng rồi nén repo (**kèm `.git`** + `ACCESS.md`) thành `<StudentID1>-<StudentID2>-<StudentID3>_<total>.zip`.
