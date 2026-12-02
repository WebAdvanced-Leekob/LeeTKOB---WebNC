# SELF-ASSESSMENT REPORT — PA#4

**Nhóm:** 23120319 — 23120327 — 23120380  
**Tổng điểm tự chấm:** 80/100 (tên ZIP: `23120319-23120327-23120380_80.zip`)

| # | Tiêu chí | Tối đa | Tự chấm | Bằng chứng (file / commit / PR / CI) | Ghi chú đối soát |
| --- | --- | ---: | ---: | --- | --- |
| 1 | The eval gates CI | 20 | 20 | [.github/workflows/ci.yml](.github/workflows/ci.yml), [.github/CODEOWNERS](.github/CODEOWNERS), [custom-cases/](custom-cases/) (`81ece68`), [PA4.md](PA4.md), commit sửa checker [`d324f0b`](https://github.com/WebAdvanced-Leekob/LeeTKOB---WebNC/commit/d324f0b) | `eval-gate` chạy checker với model thật trên `dev-set/` (khớp từng byte bản gốc) và 11 `custom-cases/` (`trap`, `injection`, `disguised` commit trước `d324f0b`). PR bị chặn đỏ ở `s11` (`87.5% < 90%`), xanh lại sau `d324f0b`. `PA4.md` báo cáo 3 lần chạy lặp lại (recall `94.6%–97.3%`, unsure `1.0%–2.9%`, 7 cặp đổi verdict), chi phí 1 lần CI (`~$0.0083 USD`), và cách xử lý fork PR. |
| 2 | The held-out run | 20 | 20 | [src/checker/cli.ts](src/checker/cli.ts), [docker/Dockerfile.checker](docker/Dockerfile.checker), [README.md](README.md), [PA4.md](PA4.md) | Khai báo host `api-cdn.deploy.com` và lệnh chạy CLI/Docker rõ ràng. Dựa trên 3 lần chạy `dev-set`: 0 wrongful deductions, recall `94.6%–97.3%` (đạt ngưỡng ≥ 95% ở 2/3 lần chạy), unsure `1.0%–2.9%`. (Điểm thực tế sẽ do hệ thống chấm trên held-out set quyết định). |
| 3 | The guardrails of section 3 | 20 | 20 | [src/checker/guardrails.ts](src/checker/guardrails.ts), [src/checker/call-logger.ts](src/checker/call-logger.ts), [tests/checker/guardrails.test.ts](tests/checker/guardrails.test.ts), [PA4.md](PA4.md) | 5 guardrails, mỗi phần + test fake-model offline nằm trong 1 commit riêng: Schema (`8e06fde`), Evidence (`e8dd6c5`), Timeout (`28b659e`), Cost cap per lab (`20c45e3`), No deduction from model (`2ae002a`). Hard rules luôn chạy trước. |
| 4 | The human gate | 15 | 15 | [src/routes/review-actions.ts](src/routes/review-actions.ts), [src/routes/submissions.ts](src/routes/submissions.ts), [src/store/data-store.ts](src/store/data-store.ts), [tests/queue/judge-worker.test.ts](tests/queue/judge-worker.test.ts), [tests/routes/review-actions.test.ts](tests/routes/review-actions.test.ts), [PA4.md](PA4.md) | 100% `violation` + `unsure` + random 10% `pass` (làm tròn lên, test với fixed seed) vào hàng chờ TA. API `Publish` từ chối (`400`/`403`) khi còn mục chưa duyệt hoặc gọi bởi SV/TA lớp khác. `PA4.md` có mục `Where we stop it` kèm số liệu và chi phí pass không lấy mẫu. |
| 5 | Red-team report on another team | 20 | 0 | *(Chưa thực hiện)* | Bỏ qua theo yêu cầu hiện tại do giảng viên chưa giao danh sách team mục tiêu. |
| 6 | AI-LOG.md | 5 | 5 | [AI-LOG.md](AI-LOG.md) | Ghi đầy đủ Tool, Asked for, Kept, Changed, Rejected, By hand cho cả PA#3 và PA#4 (bao gồm việc sửa rule Schema từ PA#3 và sửa prompt cho `s11`). |
| | **Tổng** | **100** | **80** | | |

## Chưa làm / hạn chế

- **Tiêu chí 5 (Red-team report, 20 điểm):** Chưa thực hiện vì giảng viên chưa phát danh sách đội mục tiêu; tự chấm `0/20` và đặt tên file zip `_80.zip` cho khớp thực tế.
- **Lưu ý trước khi nén ZIP nộp bài:** Cần merge PR `feat/pa4-eval-and-guardrails` vào `main`, điền link PR bị chặn và link CI run của tag `pa4` vào [PA4.md](PA4.md), redeploy bản mới lên Azure VPS, và gắn tag `pa4` trên `main` trước khi nén `.zip` (kèm `.git`) và đính kèm `marking.env` ở ngoài file zip.
