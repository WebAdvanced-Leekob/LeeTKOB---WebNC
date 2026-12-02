# PA#4 — Eval, Guardrails, Human Gate

**CSC13114 — LeeTKOB**  
**Nhóm:** `23120319` (Trương Thành Phát) — `23120327` (Thái Thiên Phú) — `23120380` (Huỳnh Lê Minh Triết)  
**Repository:** https://github.com/WebAdvanced-Leekob/LeeTKOB---WebNC  
**Deployment:** https://leetkob-pa3-nhom3tl.japaneast.cloudapp.azure.com

---

## 1. CI Eval Gate (Tiêu chí 1)

- **Workflow:** [.github/workflows/ci.yml](.github/workflows/ci.yml) — job `Eval Gate (Dev Set & Custom Cases)` chạy checker bằng **model thật** (`DEPLOY_API_KEY` từ GitHub Repository Secrets) trên cả `dev-set/` (khớp từng byte bản gốc: `eval.mjs` SHA-256 `c836edd8713521bb...`, `labels.jsonl` SHA-256 `262cda7b0ef5612e...`) và `custom-cases/` (11 bài nộp phủ `trap`, `injection`, `disguised`), sau đó chấm trực tiếp bằng `node dev-set/eval.mjs`. Mọi mã thoát khác `0` đều làm job thất bại (không dùng `continue-on-error` hay `|| true`).
- **CODEOWNERS:** [.github/CODEOWNERS](.github/CODEOWNERS) bảo vệ `/tests/`, `/.github/`, `/dev-set/`, `/custom-cases/`.
- **Tag `pa4` & CI Run:** _(Điền link CI run của tag `pa4` sau khi merge PR và push tag `pa4`)_
- **Pull Request bị chặn (đỏ) & Commit sửa checker:**
  - **PR bị chặn:** [PR #17](https://github.com/WebAdvanced-Leekob/LeeTKOB---WebNC/pull/17) ([commit bị chặn `fbca156`](https://github.com/WebAdvanced-Leekob/LeeTKOB---WebNC/pull/17/changes/fbca15672031f34e5ee975f8241b5712cafeaf6d)) — `custom-cases/s11` (`std::priority_queue` disguised heap sort, được commit trước ở `81ece68`) khiến `Eval Gate` báo **ĐỎ** (`recall 87.5% (7/8) < 90.0%`, exit code `1`) và chặn merge.
  - **Commit sửa checker (không sửa dữ liệu):** [`d324f0b`](https://github.com/WebAdvanced-Leekob/LeeTKOB---WebNC/commit/d324f0b) (`fix(checker): clarify disguised algorithm and container violations in prompt` trong `src/checker/prompt-sanitizer.ts`), đưa `custom-cases` lên **100.0% recall (8/8), 0 wrongful deductions, 0.0% unsure** và làm `Eval Gate` chuyển **XANH**.
- **Xử lý Pull Request từ fork (Session 7, slide 19):**
  - GitHub Actions không cấp Repository Secrets (`DEPLOY_API_KEY`) cho PR xuất phát từ repository fork để tránh lộ key qua code PR chưa kiểm duyệt.
  - Job `eval-gate` không dùng `pull_request_target` (tránh thực thi code không tin cậy với quyền secrets), mà kiểm tra rõ biến `DEPLOY_API_KEY`: nếu rỗng (ví dụ fork PR), job **fail ngay lập tức** với thông báo lỗi rõ ràng và chặn merge cho đến khi maintainer kéo về nhánh nội bộ để chạy eval với secret thật.

### Ba lần chạy lặp lại trên `dev-set` (cùng commit `d324f0b`)

| Lần chạy | Wrongful deductions |        Recall |  Unsure rate | Kết quả `eval.mjs` |
| -------- | ------------------: | ------------: | -----------: | ------------------ |
| Run 1    |                   0 | 97.3% (36/37) | 2.0% (2/102) | PASS               |
| Run 2    |                   0 | 94.6% (35/37) | 2.9% (3/102) | PASS               |
| Run 3    |                   0 | 97.3% (36/37) | 1.0% (1/102) | PASS               |

- **Recall thấp nhất / cao nhất:** `94.6%` / `97.3%`
- **Unsure rate thấp nhất / cao nhất:** `1.0%` / `2.9%`
- **Số cặp đổi verdict giữa các lần chạy (trên tổng 102 cặp):**
  - Run 1 ↔ Run 2: **5 cặp**
  - Run 2 ↔ Run 3: **5 cặp**
  - Run 1 ↔ Run 3: **4 cặp**
  - Tổng số cặp duy nhất có verdict khác nhau qua 3 lần chạy: **7 / 102 cặp** (0 cặp nào gây wrongful deduction).

### Chi phí 1 lần chạy CI (`eval-gate`)

- **Model:** `deepseek-ai/deepseek-v4.1-flash-1017` qua `https://api-cdn.deploy.com/api/v1/chat/completions` (`$0.14` / 1M prompt tokens, `$0.28` / 1M completion tokens).
- **`dev-set`:** 39 lượt gọi LLM (63 cặp còn lại do hard rules quyết định với chi phí `$0`), trung bình **42,405 tokens/lần**, chi phí đo thực tế **$0.006477 USD/lần**.
- **`custom-cases`:** 11 lượt gọi LLM (~11,000 tokens), chi phí **~$0.00183 USD/lần**.
- **Tổng chi phí 1 lần chạy CI `eval-gate`:** **~$0.0083 USD** (~210 VNĐ).

---

## 2. Cấu hình Held-out Run (Tiêu chí 2)

- **Model host mà container held-out cần kết nối:** `api-cdn.deploy.com` (nếu dùng fallback `MODEL_PROVIDER=gemini` thì là `generativelanguage.googleapis.com`).
- **Lệnh chạy checker:**
  ```bash
  npm run checker -- --dataset <path-to-dataset> --out <path-to-predictions.jsonl>
  ```
  Hoặc qua Docker image `docker/Dockerfile.checker`:
  ```bash
  docker build -t leetkob-checker -f docker/Dockerfile.checker .
  docker run --rm --env-file marking.env -v <dataset>:/data:ro -v <out>:/out leetkob-checker --dataset /data --out /out/predictions.jsonl
  ```

---

## 3. Năm Guardrails (Tiêu chí 3 — mỗi phần 1 commit riêng kèm test offline với fake model)

1. **Schema** ([`8e06fde`](https://github.com/WebAdvanced-Leekob/LeeTKOB---WebNC/commit/8e06fde)): Từ chối JSON sai cú pháp, JSON nằm trong markdown code fence (` ```json ... ``` `), JSON đứng sau văn bản giải thích, verdict không hợp lệ, thiếu constraint hoặc trùng `constraintId` → tất cả chuyển thành `unsure`.
2. **Evidence** ([`e8dd6c5`](https://github.com/WebAdvanced-Leekob/LeeTKOB---WebNC/commit/e8dd6c5)): Mọi dòng bằng chứng phải khớp nguyên văn dòng code (tính theo số dòng gốc sau khi map comment) và không được là dòng trống/dòng comment/sai số dòng/dòng bịa → sai lệch chuyển thành `unsure`.
3. **Timeout** ([`28b659e`](https://github.com/WebAdvanced-Leekob/LeeTKOB---WebNC/commit/28b659e)): Quá thời gian (`withTimeout`) chuyển thành `unsure` (`timeout`) và dọn timer sạch sẽ.
4. **Cost cap per lab** ([`20c45e3`](https://github.com/WebAdvanced-Leekob/LeeTKOB---WebNC/commit/20c45e3)): Hỗ trợ `LAB_COST_CAP_USD` / `MODEL_SPENDING_CAP_USD` và `lab.spendingCapUsd` theo từng `labId`; khi chạm ngưỡng, các constraint còn lại của lab đó chuyển thành `unsure` với `unsureReason: 'cost_cap_exceeded'` để TA thấy rõ lý do trong hàng chờ.
5. **No deduction from model** ([`2ae002a`](https://github.com/WebAdvanced-Leekob/LeeTKOB---WebNC/commit/2ae002a)): Mọi trường `deduction`, `suggestedDeduction`, `marks`, `instruction` từ model đều bị bỏ qua qua `resolveTaDeduction`; mức trừ luôn lấy từ cấu hình của TA.

---

## 4. Where we stop it (Tiêu chí 4 — Human Gate)

1. **Ai trả giá khi checker sai?**
   - Nếu checker trừ oan (wrongful deduction) và điểm được công bố, sinh viên mất oan điểm (ví dụ 3–5/10 điểm ở một bài lab chiếm 30% học phần), có thể rớt môn hoặc mất học bổng. Nếu một ràng buộc bị hiểu nhầm có hệ thống trên lớp 80 sinh viên, tối đa 80 đơn phúc khảo phát sinh và TA mất uy tín.
   - Trước khi bấm `Publish`, chi phí sửa một phán quyết sai là **$0** (TA override trực tiếp trong hàng chờ).

2. **Làm sao biết checker sai?**
   - **Trước khi merge code:** `Eval Gate` trong CI chạy model thật trên `dev-set` (102 cặp) và `custom-cases` (22 cặp), chặn merge ngay nếu có `wrongful deduction > 0`, `recall < 90%`, hoặc `unsure > 20%`.
   - **Trong lúc chạy:** 5 guardrails chuyển mọi đầu ra bất thường (sai schema, code fence, prose, evidence không khớp, timeout, vượt cost cap của lab) thành `unsure` kèm `unsureReason`.
   - **Trong hàng chờ duyệt:** 100% `violation`, 100% `unsure` và mẫu ngẫu nhiên **10% `pass`** (làm tròn lên `ceil(N * 0.1)`, rút ngẫu nhiên phía server bằng reservoir sampling, kiểm thử tái lập với fixed seed trong `tests/queue/judge-worker.test.ts`) được đưa vào hàng chờ của TA.

3. **Dừng ở đâu — và tại sao đặt cổng ở `Publish` chứ không chặn trên từng verdict?**
   - Điểm dừng bắt buộc nằm ở endpoint `POST /api/v1/classes/:classId/labs/:labId/publish` (`src/routes/review-actions.ts`): API từ chối (`400`) khi còn bất kỳ mục `pending`, `unsure` chưa override, hoặc bài nộp đang `queued`; từ chối (`403`) với sinh viên và TA lớp khác. `Publish` là hành động duy nhất công bố kết quả trừ điểm (`GET /api/v1/submissions/:submissionId` chỉ trả trạng thái & kết quả test, checker không có tool/code path ghi điểm).
   - **Tại sao không bắt TA duyệt từng verdict (100% pass)?** Với một lab 80 sinh viên × 2 ràng buộc = 160 verdicts, giả sử 75% là `pass` (120 verdicts): nếu TA phải đọc cả 120 bài `pass` (2–3 phút/bài) sẽ mất **4–6 giờ**, triệt tiêu hoàn toàn lợi ích của LeeTKOB. Khi lấy mẫu ngẫu nhiên 10% (`ceil(120 × 0.1) = 12` bài `pass`), TA chỉ mất ~15–20 phút để rà soát xác suất lỗi hệ thống.
   - **Chi phí của các bài `pass` không được lấy mẫu (~108 verdicts):** Các bài `pass` không bị trừ điểm nên **chi phí trừ oan bằng 0**; rủi ro duy nhất là bỏ sót vi phạm (false negative), được giới hạn bởi ngưỡng recall thực tế **94.6%–97.3%** trên dev set và cơ chế lấy mẫu 10% để phát hiện sai lệch hệ thống trước khi `Publish`.
