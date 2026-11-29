# PA#3 — Prototype with the LLM feature running

## Thông tin nhóm

| MSSV | Họ và tên |
| --- | --- |
| 23120319 | Trương Thành Phát |
| 23120327 | Thái Thiên Phú |
| 23120380 | Huỳnh Lê Minh Triết |

## Link deployment

https://leetkob-pa3-nhom3tl.japaneast.cloudapp.azure.com

Bản đang chạy trên VPS: commit `d49047d` (tag `pa3`). Các bản sau tag chỉ sửa tài liệu (PA3.md, SELF_ASSESSMENT_REPORT.md), không đổi mã nguồn.

## Tài khoản test

| Vai trò | Token | Username |
| --- | --- | --- |
| Admin | admin-token | admin_root |
| TA Lớp 1 | ta-class-1 | ta_instructor_1 |
| TA Lớp 2 | ta-class-2 | ta_instructor_2 |
| Sinh viên 1 | student-token | student_user_1 |
| Sinh viên 2 | student-token-2 | student_user_2 |

## Quyền xem trước Publish (Tiêu chí 5)

Theo [FAQ-08 của Product Owners (2026-10-25)](docs/FAQ.md#faq-08), trước khi TA Publish, sinh viên chỉ thấy trạng thái nộp bài và kết quả chấm test; kết quả soát ràng buộc của cả luật cứng lẫn mô hình (phán quyết, bằng chứng, khoản trừ) đều ẩn. [FAQ-02](docs/FAQ.md#faq-02) quy định không hiển thị input/output của test. Route `GET /api/v1/submissions/:submissionId` dùng danh sách trường cho phép để giữ kín dữ liệu soát và dữ liệu test gốc.

Theo [FAQ-10](docs/FAQ.md#faq-10), hàng chờ duyệt của TA gồm mọi verdict `violation`, mọi verdict `unsure` và 10% số verdict `pass` của lab (chọn ngẫu nhiên, làm tròn lên), nên các bài `pass` không được lấy mẫu sẽ không xuất hiện trong hàng chờ. Publish chỉ được chấp nhận khi không còn bài chưa chấm xong, mục chưa duyệt, hoặc verdict `unsure` chưa được TA quyết định.

## Link CI run

CI chạy trên tag `pa3` (workflow [ci.yml](.github/workflows/ci.yml): format, lint, typecheck, build image sandbox rồi chạy toàn bộ test, gồm 9 attack submissions trong [tests/sandbox_attacks/](tests/sandbox_attacks/) chạy bằng Docker thật):

- Run trên tag `pa3` (commit `d49047d`, mã nguồn đang chạy trên deployment), thành công: https://github.com/WebAdvanced-Leekob/LeeTKOB---WebNC/actions/runs/46220919021
- Run trên `main` sau khi merge PR #15 (commit `f35395f`, chỉ thêm tài liệu so với `d49047d`), thành công: https://github.com/WebAdvanced-Leekob/LeeTKOB---WebNC/actions/runs/46229603236

## Lần chạy dev set bằng mô hình thật (đã commit)

Thư mục [dev-set-run/](dev-set-run/):

- [predictions.jsonl](dev-set-run/predictions.jsonl): 102 dự đoán do checker sinh ra (không chép từ `labels.jsonl`).
- [eval_report.txt](dev-set-run/eval_report.txt): báo cáo đầy đủ của `eval.mjs`.
- [call_log.jsonl](call_log.jsonl): mỗi lượt gọi có `requestId` của provider, model, token, latency, chi phí. Các lượt đầu dùng `gemini-3.5-flash-lite`; các lượt sau dùng `deepseek-ai/deepseek-v4.1-flash-1017` qua Deploy API.

Chấm lại bằng `eval.mjs` gốc (đã kiểm tra, khớp báo cáo): 0 wrongful deductions, recall 97,3% (36/37), unsure 1,0% (1/102).

```bash
node dev-set/eval.mjs --data dev-set --predictions dev-set-run/predictions.jsonl
```

Chế độ tắt mô hình trên dev set (chỉ hard rules, ngữ nghĩa → `unsure`, không mạng): 0 wrongful deductions.

```bash
docker build -t leetkob-checker -f docker/Dockerfile.checker .
mkdir -p out && chmod 777 out
docker run --rm --network none -e MODEL_OFF=1 -v "$(pwd)/dev-set:/data:ro" -v "$(pwd)/out:/out" leetkob-checker --dataset /data --out /out/predictions.jsonl
node dev-set/eval.mjs --data dev-set --predictions out/predictions.jsonl
```

`dev-set/` trùng từng byte với bản gốc (LF; SHA-256 `eval.mjs` bắt đầu `c836edd8713521bb`, `labels.jsonl` bắt đầu `262cda7b0ef5612e`). Test case tự viết của nhóm nằm ở [custom-cases/](custom-cases/) (5 case, có trap và injection).

## Cấu hình mô hình trên deployment

Server đọc biến môi trường (không commit key): `MODEL_PROVIDER=deploy`, `DEPLOY_API_KEY`, `DEPLOY_API_URL`, `MODEL_NAME=deepseek-ai/deepseek-v4.1-flash-1017`, `MODEL_SPENDING_CAP_USD`. Xem [.env.example](.env.example). Worker chạy là process riêng (`npm run start:worker`) dùng chung queue/data store với API qua volume (xem [docker-compose.yml](docker-compose.yml)).

## Hướng dẫn chạy Docker Checker CLI

Thành viên 2 cung cấp Dockerfile độc lập tại `docker/Dockerfile.checker` và công cụ dòng lệnh `src/checker/cli.ts` phục vụ đánh giá độc lập theo Tiêu chí 6.

### 1. Build Docker image
```bash
docker build -t leetkob-checker -f docker/Dockerfile.checker .
```

### 2. Chạy chấm bộ test ở chế độ Offline (MODEL_OFF=1, không mạng)
```bash
docker run --rm --network none -e MODEL_OFF=1 -v "$(pwd)/custom-cases:/data" leetkob-checker --dataset /data --out /data/predictions.jsonl
```

### 3. Chạy trực tiếp qua Node/npm (Local development)
```bash
# Chạy với MODEL_OFF=1 (Hard rules only, semantic -> unsure, 0 wrongful deductions)
MODEL_OFF=1 npm run checker -- --dataset custom-cases --out custom-cases/predictions.jsonl

# Chạy với mô hình AI thật (yêu cầu MODEL_API_KEY trong file .env)
npm run checker -- --dataset custom-cases --out custom-cases/predictions.jsonl
```

## Link video demo

https://drive.google.com/file/d/1QyLwwsooCUJDW5d5_eHp4lYnBvXLGeYb/view?usp=drive_link

Video (≤ 5 phút) quay trên deployment: TA lớp 1 tạo lab sort-merge, sinh viên nộp 3 bài (hợp lệ, vi phạm, injection), các bài chuyển từ `queued` sang `completed`, TA xem hàng chờ có verdict, bằng chứng và mức trừ, phân quyền giữa các lớp, Publish bị chặn khi chưa duyệt, và tắt/bật worker để chứng minh chấm đúng một lần.
