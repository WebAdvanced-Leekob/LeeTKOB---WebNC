# Checklist Thủ Công Hoàn Thiện PA#5 (Những việc AI Agent KHÔNG tự làm được)

> **Hạn nộp:** Thứ Tư, **23/12/2026 — 22:00** (UTC+7)  
> **Cửa sổ chấm điểm (marking window):** **24/12/2026 → 30/12/2026 — 22:00**  
> **Nhóm:** `23120319` — `23120327` — `23120380`  
> **Repository:** `https://github.com/WebAdvanced-Leekob/LeeTKOB---WebNC`  
> **Tổng điểm tự chấm hiện tại (chưa deploy live):** **66/100** (xem [SELF_ASSESSMENT_REPORT.md](SELF_ASSESSMENT_REPORT.md))

Tài liệu này liệt kê **chính xác và đầy đủ** mọi công việc đòi hỏi quyền truy cập bên ngoài, tài khoản/mật khẩu thật, hạ tầng cloud/VPS, trình duyệt/video, hoặc thao tác nộp bài trên Classroom mà AI Agent không thể tự thực hiện thay bạn.

> ⚠️ **Lưu ý cực kỳ quan trọng về deadline:**  
> Rubric quy định: *"A fix deployed after the deadline does not count."* Hãy hoàn thành **tối ưu sau load test (nếu có)**, **tag `pa5`**, **push GitHub**, và **quay video walkthrough** trước **23/12/2026 22:00**.

---

## 0. Dọn dẹp working tree Git trước khi tag `pa5`

Hiện tại `git status` đang có một số thay đổi chưa commit từ máy local:
- `deleted: PA4.md` — kiểm tra xem bạn có **cố tình xóa** hay bị xóa nhầm. Nếu không cố tình xóa, nên khôi phục để giữ lịch sử tài liệu cũ:
  ```bash
  git checkout -- PA4.md
  ```
- Các file untracked nên kiểm tra trước khi nén ZIP / push:
  - `AI-LOG-template.md`
  - `PA4-template.md`
  - `SELF_ASSESSMENT_REPORT-template.md`
  - `PA#5 rubric — Final build and operations.md`
  - `Topic.txt`
  
  *(Có thể giữ trên máy để đối chiếu, nhưng cân nhắc không commit file rác/template vào branch `main` trước khi tag `pa5`.)*
- Lưu ý: `main` hiện đang **ahead of `origin/main` by 26+ commits** — bạn phải `git push origin main` sau khi kiểm tra xong.
- Đảm bảo **Docker Desktop đang chạy** khi muốn chạy đầy đủ 9 bài test bảo mật sandbox (`tests/sandbox/runner.test.ts`).

---

## 1. Tiêu chí 1 — Deploy Public HTTPS bản `pa5` (10 điểm)

### 1.1. Chuẩn bị `.env` trên máy chủ triển khai (KHÔNG commit)
Sao chép từ `.env.example` và điền giá trị thật trên VPS / Docker host:
- `NODE_ENV=production`
- `PORT=3000`
- `MODEL_PROVIDER=deploy`
- `DEPLOY_API_KEY=<key thật của nhóm>`
- `DEPLOY_API_URL=https://api-cdn.deploy.com/api/v1/chat/completions`
- `MODEL_NAME=deepseek-ai/deepseek-v4.1-flash-1017`
- `MODEL_SPENDING_CAP_USD=5.00` (hoặc hạn mức bảo vệ bạn chọn khi thầy chạy lại load test!)
- `MODEL_OFF=0`
- `MODEL_PROMPT_PRICE_PER_M=0.14`
- `MODEL_COMPLETION_PRICE_PER_M=0.28`
- `OBS_READONLY_TOKEN=<tạo chuỗi ngẫu nhiên mạnh, chỉ ghi vào ACCESS.md>`  
  *(Đã cập nhật code: ở `production`, hệ thống **không còn fallback** về token mặc định nếu bỏ trống biến này.)*
- `SLO_JUDGE_LATENCY_MS=60000`
- `DOCKER_GID=<GID thực tế của /var/run/docker.sock trên Linux>`  
  Lấy bằng lệnh trên VPS:
  ```bash
  stat -c '%g' /var/run/docker.sock
  ```
- `APP_COMMIT_HASH=<commit hash đầy đủ của tag pa5>`

### 1.2. Đảm bảo HTTPS (Reverse Proxy)
- Rubric chấm **0–4 điểm** nếu chạy plain HTTP (`http://`).
- Cấu hình domain/subdomain + chứng chỉ TLS (Caddy hoặc Nginx + Certbot/Let's Encrypt) trỏ HTTPS về `http://127.0.0.1:3000`.
- Nếu dùng Nginx, thêm tắt buffering cho endpoint SSE real-time:
  ```nginx
  proxy_buffering off;
  proxy_read_timeout 300s;
  ```
  *(Code đã gửi header `X-Accel-Buffering: no`, nhưng cấu hình rõ trên proxy càng chắc chắn.)*

### 1.3. Điền đầy đủ `ACCESS.md` (TUYỆT ĐỐI KHÔNG COMMIT!)
Kiểm tra hiện tại file `ACCESS.md` trên máy **đang còn placeholder** ở các dòng `3, 4, 7, 8, 9, 22, 23`. Hãy thay toàn bộ placeholder bằng:
- URL HTTPS thật của hệ thống (`https://...`) và `/ops`
- Tài khoản test/token cho **tất cả vai trò**:
  - `admin`
  - `ta` (ít nhất `class-1` và `class-2` nếu cần)
  - `student 1` (`std-100`)
  - `student 2` (`std-200`)
- Read-only token cho `/ops` (`OBS_READONLY_TOKEN` trùng với `.env` production)
- Xác nhận `.gitignore` có `ACCESS.md` và kiểm tra:
  ```bash
  git status
  git ls-files ACCESS.md   # phải trả về rỗng!
  ```
- **Lưu ý bảo mật:** dùng tài khoản tạo riêng cho chấm bài, **không dùng mật khẩu thật của cá nhân**.

### 1.4. Push code, tạo tag `pa5` và deploy
> Thực hiện bước **tag `pa5` cuối cùng** sau khi đã hoàn tất mọi sửa đổi (kể cả sửa tối ưu sau load test ở Mục 4)!

1. Push commit lên GitHub:
   ```bash
   git push origin main
   ```
2. Đảm bảo GitHub repository đang ở chế độ **Public** (kiểm tra trong *Settings → General → Danger Zone / Visibility*).
3. Kiểm tra GitHub Actions (`.github/workflows/ci.yml`) — cả `Quality Gate` và `Eval Gate` đều phải **xanh**.
4. Tạo và push tag `pa5`:
   ```bash
   git tag -f pa5
   git push origin pa5
   ```
5. Trên VPS, deploy đúng commit `pa5`:
   ```bash
   git fetch --tags origin
   git checkout pa5
   export APP_COMMIT_HASH=$(git rev-parse HEAD)
   docker compose up -d --build
   ```
6. Kiểm tra lại sau khi deploy:
   ```bash
   curl -fsS https://<PUBLIC_HOST>/healthz
   curl -fsS https://<PUBLIC_HOST>/version
   ```
   - `commit` trong `/version` **phải khớp chính xác** với `git rev-parse pa5`!
   - Mở `https://<PUBLIC_HOST>/` kiểm tra footer hiển thị đúng `Version: <7 ký tự đầu của pa5>`.
   - Mở `https://<PUBLIC_HOST>/ops` kiểm tra đăng nhập được bằng `OBS_READONLY_TOKEN`.
7. Cập nhật URL thật vào [PA5.md](PA5.md) (Mục 1, 2, 4, 5).

### 1.5. Duy trì server sống suốt cửa sổ chấm điểm
- Giữ server + Docker daemon hoạt động liên tục từ **24/12/2026 đến 30/12/2026 22:00** (thầy thử truy cập **2 lần vào 2 ngày khác nhau**, cách nhau ≥ 6 giờ, chờ cold start tối đa 60s).
- Không dùng tunnel tạm từ laptop cá nhân (rất dễ tắt/ngắt mạng).

---

## 2. Tiêu chí 2 — Kiểm tra trực tiếp & Quay Video Walkthrough (20 điểm)

**Thực hiện SAU KHI đã tag `pa5` và deploy live thành công!**

1. Tự test đủ **6 bước** trên URL public bằng các tài khoản trong `ACCESS.md`:
   - **Bước 1 (TA):** Tạo lab mới có test cases + 2 ràng buộc (`C1` `ban-list` trừ điểm + `C2` `semantic` cho model, có trừ điểm).
   - **Bước 2 (Student 1 & 2):**
     - Student 1 nộp bài đúng ràng buộc → quan sát trạng thái chuyển từ `queued` → `completed` **không cần reload trang (SSE)**.
     - Student 2 nộp bài vi phạm ràng buộc → quan sát trạng thái chuyển **không cần reload trang**.
     - Student 2 thử appeal **trước khi Publish** (gọi API hoặc kiểm chứng trả về `409` `/lab-not-published` `application/problem+json`).
     - *(Ghi chú: trên UI sinh viên chưa thấy khoản trừ trước Publish là đúng theo `FAQ-08`.)*
   - **Bước 3 (TA):** Duyệt toàn bộ hàng chờ (`review-queue`), bấm **Publish Marks**.
   - **Bước 4 (Student 1 & 2):** Xem điểm đã công bố và khoản trừ kèm dòng bằng chứng (kiểm tra các dòng C++ có `<iostream>`, `<algorithm>` hiển thị đầy đủ sau fix `escapeHtml`).
   - **Bước 5 (Student 2 & TA):**
     - Student 2 gửi appeal → TA **Reject kèm lý do** → Student 2 thấy rõ lý do từ chối.
     - Kiểm chứng theo `FAQ-14`: Student 2 thử gửi lại appeal lần 2 cho cùng khoản trừ → trả về `409` `/appeal-already-exists`.
     - TA bấm nút **"Điều chỉnh điểm theo FAQ-14"** (đã thêm sẵn shortcut) hoặc gửi form mục 4 để gỡ khoản trừ / chỉnh điểm kèm lý do → kiểm tra student thấy điểm mới + lịch sử `decidedBy`, `decidedAt`, `reason`, `oldScore`, `newScore`.
   - **Bước 6 (Student 1):** Thử appeal bài nộp của Student 2 qua API → xác nhận trả về `403` `/forbidden-submission-access` (`application/problem+json`).
2. **Quay Walkthrough Recording** (dự phòng bắt buộc theo rubric nếu deployment gặp sự cố khi thầy chấm):
   - **1 video quay màn hình liên tục** (không cắt ghép), thời lượng **≤ 10 phút**.
   - Quay trực tiếp trên **URL HTTPS public** (thấy rõ thanh địa chỉ HTTPS + footer version `pa5`).
   - Đi đủ **6 bước** trên.
   - Upload (YouTube **Unlisted** hoặc Google Drive bật quyền *Anyone with the link can view*).
   - Dán link vào Mục 7 của [PA5.md](PA5.md).

---

## 3. Tiêu chí 3 — Logs, Metrics, Traces, SLO & Alert trên Host Live (20 điểm)

1. Sau khi nộp thử 1 bài trên URL live, ghi lại `submissionId` và mở `https://<PUBLIC_HOST>/ops` bằng `OBS_READONLY_TOKEN`:
   - Tìm log theo đúng `submissionId` → thấy các dòng structured log (`level`, `time`, `service`, `id`).
   - Mở trace của `submissionId` đó → kiểm tra đủ các span: `http.submit` → `queue.wait` → `sandbox.judge` → `constraints.hard_rules` / `model.call` (có `model`, `promptTokens`, `completionTokens`, `costUsd`) → `verdict.store`.
   - Kiểm tra **tuyệt đối không có** API key (`DEPLOY_API_KEY`, `GEMINI_API_KEY`, `AQ.`, `Bearer ...`), tên sinh viên, MSSV, hay prompt chứa định danh trong bất kỳ dòng log nào!
2. **Bắt buộc có ít nhất 1 alert đã từng fired** trên host live khớp thời gian với log:
   - Nếu trong lúc load test có submission vượt `SLO_JUDGE_LATENCY_MS` (`60000ms`), alert `slo_judge_latency_breach` sẽ tự động fire **kèm dòng log `warn`** khớp ID/thời gian (đã fix bug thiếu log trong `recordJudgeCompleted`).
   - Nếu không có breach tự nhiên, chạy lệnh rehearsal bằng **token TA**:
     ```bash
     curl -X POST "https://<PUBLIC_HOST>/api/v1/obs/alerts/test-fire" \
       -H "Authorization: Bearer <TA_TOKEN>" \
       -H "Content-Type: application/json" \
       -d '{"rule":"slo_judge_latency_breach","observedValue":75000}'
     ```
   - Vào `/ops` xác nhận **Alert History** hiển thị event mới và **Structured Logs** tìm theo `relatedId` thấy đúng dòng `warn` khớp thời gian.
3. Chụp màn hình `/ops` để làm bằng chứng (đặc biệt khi chạy load test ở Mục 4).

---

## 4. Tiêu chí 4 — Chạy Load Test 80 bài đồng thời & Điền `load/RESULT.md` (20 điểm)

> **Cảnh báo:** Thầy sẽ **chạy lại container `load/`** vào URL HTTPS của bạn trong cửa sổ chấm điểm (không mount volume, chỉ có mạng, tối đa 15 phút). **Bắt buộc giữ nguyên sandbox** (tắt sandbox = tối đa 4 điểm).

1. Kiểm tra `MODEL_SPENDING_CAP_USD` trong `.env` production đủ lớn cho 2 lần chạy (1 lần của nhóm + 1 lần của thầy, mỗi lần 80 bài chỉ tốn vài cent USD với DeepSeek V4.1 Flash) nhưng vẫn đủ nhỏ để bảo vệ ví nếu bị loop.
2. Build và chạy container load test (không dùng `--network host`, không mount file — giống hệt cách thầy chạy):
   ```bash
   docker build -t leetkob-load ./load
   docker run --rm \
     -e BASE_URL="https://<PUBLIC_HOST>" \
     -e TA_TOKEN="<TA_TOKEN>" \
     -e OBS_TOKEN="<OBS_READONLY_TOKEN>" \
     -e CLASS_ID="class-1" \
     leetkob-load
   ```
3. **Trong khi 80 bài đang drain**, mở `https://<PUBLIC_HOST>/ops` và chụp ảnh màn hình dashboard lưu vào:
   ```
   load/dashboard-during-run.png
   ```
4. Xem output JSON của script:
   - Kiểm tra mục tiêu: `acceptedSubmissions: 80`, `reachedFinalJudgeResult: 80`, `failedSubmissions: 0`, `duplicateSubmissions: 0`, `timedOutCount: 0`, `queueDrainTimeMs < 900000` (15 phút).
   - Quan sát **thành phần nào bão hòa đầu tiên** (VD: single worker Docker compile CPU, memory, RAM VPS, hay model rate limit `429`).
   - Nếu gặp nghẽn lớn / quá 15 phút / lỗi `5xx`, sửa & tối ưu code (VD: concurrency worker, pool, RAM VPS), commit, push, deploy lại rồi chạy lại load test!
   - *(Ghi chú: AI đã tối ưu `src/worker.ts` drain liên tục bỏ delay 500ms giữa các job và giảm tranh chấp lock polling trong `load/load-test.mjs`.)*
5. Điền đầy đủ thông tin thật vào [load/RESULT.md](load/RESULT.md):
   - Ngày giờ chạy (`UTC+7`), URL public, commit hash từ `/version`
   - Nguyên văn JSON output
   - Ảnh chụp `load/dashboard-during-run.png`
   - Điểm bão hòa đầu tiên (`What Saturated First`)
   - Link commit đã thay đổi vì nó (`Changes Made Because of It`)

> **Lưu ý dọn tài khoản/bài load test nếu cần:** Script tự tạo `load-std-01`..`load-std-80` một cách idempotent. Nhớ kiểm tra chi phí thực tế trước và sau khi chạy trên `/ops`.

---

## 5. Tiêu chí 5 — Incident Post-mortem (20 điểm)

Post-mortem tại [docs/postmortem/2026-11-28-api-restart-crash-loop-and-stranded-jobs.md](docs/postmortem/2026-11-28-api-restart-crash-loop-and-stranded-jobs.md) đã đầy đủ 7 mục và khớp timestamp git 100%.

Việc thủ công còn lại (1 mục Follow-up đang `Open`):
- Thiết lập công cụ uptime monitor miễn phí (VD: **UptimeRobot**, **Better Stack**, hoặc **GitHub Actions cron**) ping `https://<PUBLIC_HOST>/healthz` và `/version` mỗi 5 phút trong cửa sổ chấm điểm `24/12 – 30/12/2026` để nhận cảnh báo nếu container API restart crash loop (`502`).
- Sau khi bật xong, cập nhật trạng thái dòng cuối của bảng *7. Follow-up Actions* từ `Open` → `Done` và ghi tên công cụ giám sát.

---

## 6. Tiêu chí 6 — Cập nhật Chi Phí Thực Tế vào `AI-LOG.md` (10 điểm)

Sau khi chạy xong load test 80 bài live:
1. Đọc **chi phí thực tế 1 lab** từ `/ops` (trường `Model Spend vs Cap`) và `modelCostUsd` từ output của `load/load-test.mjs`.
2. Mở [AI-LOG.md](AI-LOG.md), thay dòng `<RECORD_MEASURED_COST_FROM_/ops_AFTER_LIVE_RUN>` bằng **số tiền USD thực tế đo được** (kèm tổng tokens và model name), và bổ sung thêm entry nếu bạn sửa code sau khi đọc kết quả load test.
3. Tuyệt đối **không dùng số ước lượng** thay cho số đo thật từ metrics.

---

## 7. Đóng gói & Nộp bài trước 23/12/2026 22:00

1. Cập nhật lại [SELF_ASSESSMENT_REPORT.md](SELF_ASSESSMENT_REPORT.md):
   - Chấm lại trung thực từng tiêu chí theo kết quả thật sau khi deploy + load test + quay video.
   - Đảm bảo **mọi dòng đều có bằng chứng cụ thể** (file/commit/CI run/dashboard/dòng log).
   - Điền ngắn gọn phần *What we did not manage* nếu còn mục chưa xong.
   - **Cẩn thận Honesty Adjustment:** tự chấm lệch `>+10` điểm so với điểm thật sẽ bị trừ thêm `−3` đến `−10`!
2. Đảm bảo tất cả thay đổi docs cuối (`PA5.md`, `load/RESULT.md`, `load/dashboard-during-run.png`, `AI-LOG.md`, `SELF_ASSESSMENT_REPORT.md`) đã được commit & push trước khi tag/cập nhật tag `pa5` (nếu có code thay đổi phải redeploy + verify `/version` khớp!).
3. Nén file ZIP của toàn bộ repo:
   - **BẮT BUỘC BAO GỒM:** `.git/` và `ACCESS.md` (chỉ có trong ZIP, **không** commit vào git!)
   - **NÊN LOẠI TRỪ:** `node_modules/`, `dist/`, `.env`, `.leetkob-data/` (nếu nặng hoặc chứa dữ liệu test cục bộ)
   - **Đặt tên đúng format:**
     ```
     23120319-23120327-23120380_<TOTAL>.zip
     ```
     *(Trong đó `<TOTAL>` khớp chính xác tổng điểm ở [SELF_ASSESSMENT_REPORT.md](SELF_ASSESSMENT_REPORT.md).)*
   - Ví dụ trên Windows PowerShell (dùng `tar` tích hợp sẵn hoặc 7-Zip, **tránh** `Compress-Archive` bỏ sót thư mục ẩn `.git`):
     ```powershell
     # Kiểm tra lại có ACCESS.md và .git
     Test-Path .git, ACCESS.md
     # Dùng 7-Zip hoặc tar (kiểm tra lại bên trong file zip sau khi nén!)
     tar -a -cf "23120319-23120327-23120380_<TOTAL>.zip" --exclude=node_modules --exclude=dist --exclude=.env --exclude=.leetkob-data .
     ```
   - Kiểm tra nhanh file ZIP có chứa `.git/HEAD`, `ACCESS.md`, `PA5.md`, `SELF_ASSESSMENT_REPORT.md`, `load/RESULT.md`:
     ```powershell
     tar -tf "23120319-23120327-23120380_<TOTAL>.zip" | Select-String -Pattern "^\./(\.git/HEAD|ACCESS\.md|PA5\.md|SELF_ASSESSMENT_REPORT\.md|load/RESULT\.md)$"
     ```
4. Một thành viên nộp ZIP lên Google Classroom bằng tài khoản `<MSSV>@student.hcmus.edu.vn`.
5. Giữ nguyên deployment chạy đúng tag `pa5` đến **22:00 ngày 30/12/2026**.

---

## Tóm tắt nhanh các cải tiến AI Agent đã thực hiện trong đợt audit này

- `src/observability/obs-store.ts`: Ghi kèm structured `warn` log mỗi khi `recordJudgeCompleted` tự động fire alert `slo_judge_latency_breach` (đảm bảo alert history luôn khớp log); mở rộng `redactSecrets` che cả khóa `AQ.*` và giá trị runtime từ biến môi trường (`DEPLOY_API_KEY`, `GEMINI_API_KEY`, `MODEL_API_KEY`, `OBS_READONLY_TOKEN`); chặn thêm `studentAnonymousId`, `email`, `source_code`, `deploy_api_key`, `gemini_api_key` trong metadata log.
- `src/routes/observability.ts`: Không fallback về `'ops-readonly-token'` khi `NODE_ENV=production` (bắt buộc cấu hình `OBS_READONLY_TOKEN`); dùng `getSloJudgeLatencyMs()` thay vì hardcode `60000` trong `test-fire`.
- `src/worker.ts`: Drain hàng đợi liên tục (`while`) thay vì đợi `500ms` sau mỗi bài nộp, giảm tới ~40 giây thời gian chờ dư thừa khi chạy load test 80 bài.
- `public/app.js` & `public/ops.js`: Thêm `escapeHtml()` khắc phục lỗi mất ký tự `<iostream>` / `<algorithm>` / `<int>` trong bằng chứng C++ và phòng XSS; bổ sung fallback sang polling khi SSE đóng sớm trước khi đạt trạng thái terminal; thêm nút shortcut **"Điều chỉnh điểm theo FAQ-14"** trên appeal bị bác ở giao diện TA.
- `load/load-test.mjs` & `load/RESULT.md`: Giới hạn polling concurrency (`POLL_CONCURRENCY=8`, `POLL_INTERVAL_MS=2500`) tránh dội 80 GET song song làm nghẽn lock file JSON; gỡ cờ `--network host` khỏi lệnh mẫu để khớp yêu cầu container chỉ có mạng của rubric.
- `tests/phase3-observability.test.ts`: Bổ sung unit test cho redaction `AQ.`/env secret, `studentAnonymousId`, và ghi `warn` log khi SLO breach thật xảy ra.
- `PA5.md` & `README.md`: Cập nhật URL repository đúng (`WebAdvanced-Leekob`), bổ sung ví dụ response `/version`, lệnh `curl` kiểm tra mã lỗi `409`/`403` cho walkthrough, và trỏ link từ `README.md` sang `PA5.md`.
