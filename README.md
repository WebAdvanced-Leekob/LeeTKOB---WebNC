# LeeTKOB — Online Judge & Constraint Review System

**CSC13114 — Advanced Web Application Development (Phát triển ứng dụng Web nâng cao)**  
**Current Milestone:** PA#5 — Final build, running and observed (see [PA5.md](PA5.md) & [manual.md](manual.md))  
**Repository:** [https://github.com/WebAdvanced-Leekob/LeeTKOB---WebNC](https://github.com/WebAdvanced-Leekob/LeeTKOB---WebNC) (Tags: `pa2`, `pa3`, `pa4`, `pa5`)

---

## 1. Thông tin nhóm

| MSSV | Họ và tên | Vai trò phân công | Phân hệ chính |
| :---: | :--- | :--- | :--- |
| **23120319** | **Trương Thành Phát** | Thành viên 2 | **AI, Hard Rules, LLM & Constraint Engine** (Tiêu chí 3, 4, 5, 6, 7) |
| **23120327** | **Thái Thiên Phú** | Thành viên 1 | **Infrastructure, Queue & Sandbox Runner** (Tiêu chí 2, 7) |
| **23120380** | **Huỳnh Lê Minh Triết** | Thành viên 3 | **Web Flow, TA Review Queue & Deployment** (Tiêu chí 1, 5, 8) |

---

## 2. Mô hình AI & Bảng tính chi phí cho bài Lab 80 sinh viên (Tiêu chí 4)

### 2.1. Cấu hình mô hình
* **Nhà cung cấp (Provider):** Deploy API OpenAI-compatible (`https://api-cdn.deploy.com/api/v1/chat/completions`, hỗ trợ fallback Google Gemini REST API)
* **Model Host (dùng cho held-out container proxy):** `api-cdn.deploy.com` (hoặc `generativelanguage.googleapis.com` nếu `MODEL_PROVIDER=gemini`)
* **Tên mô hình (Model Name):** `deepseek-ai/deepseek-v4.1-flash-1017`
* **Đơn giá niêm yết (Pricing):**
  * **Input (Prompt tokens):** \$0.14 / 1,000,000 tokens
  * **Output (Completion tokens):** \$0.28 / 1,000,000 tokens
* **Hạn mức an toàn (Safety Spending Cap):** \$5.00 USD (cấu hình qua biến môi trường `MODEL_SPENDING_CAP_USD=5.00`, được kiểm tra trước mỗi lần gọi LLM qua `call_log.jsonl`)

### 2.2. Phép tính số học chi tiết (Cost Arithmetic) cho bài lab 80 sinh viên
Trong một bài lab C++ chuẩn gồm 80 sinh viên với mỗi bài nộp có 2 ràng buộc (1 ban-list và 1 ràng buộc ngữ nghĩa):
1. **Ràng buộc Ban-list (ví dụ: `Do not use std::sort`):**
   * Được xử lý 100% bằng bộ phân tích cú pháp AST-lite (**Hard Rules Parser**).
   * **Số lượt gọi LLM:** 0 lượt gọi.
   * **Chi phí:** **\$0.00 USD**.
2. **Ràng buộc Ngữ nghĩa (Semantic Constraint — ví dụ: `Must implement Merge Sort recursively`):**
   * Số bài nộp cần đánh giá: 80 bài (chỉ đánh giá bài nộp đạt trạng thái `ACCEPTED`).
   * **Số lượt gọi mô hình:** 80 lượt gọi.
   * **Ước lượng Token trung bình mỗi bài nộp** (mã nguồn đã được khử toàn bộ comment, chuỗi thừa và định danh sinh viên):
     * Prompt tokens: ~300 tokens / request (bao gồm mô tả đề bài, ràng buộc và mã nguồn C++ sạch).
     * Completion tokens: ~100 tokens / response (JSON schema `{ "verdict": "pass" | "violation" | "unsure", "evidence": [...] }`).
   * **Tổng lượng token tiêu thụ:**
     $$\text{Prompt Tokens} = 80 \times 300 = 24,000 \text{ tokens}$$
     $$\text{Completion Tokens} = 80 \times 100 = 8,000 \text{ tokens}$$
   * **Tính toán chi phí:**
     $$\text{Prompt Cost} = \frac{24,000}{1,000,000} \times \$0.14 = \$0.00336 \text{ USD}$$
     $$\text{Completion Cost} = \frac{8,000}{1,000,000} \times \$0.28 = \$0.00224 \text{ USD}$$
     $$\textbf{Tổng chi phí cho toàn bài lab 80 sinh viên} = \$0.00336 + \$0.00224 = \mathbf{\$0.00560 \text{ USD}} \approx 142 \text{ VNĐ}$$
   * *(Nếu bài lab có tối đa 2 ràng buộc ngữ nghĩa cần gọi AI $\rightarrow 160$ requests $\rightarrow$ Tổng chi phí là **\$0.01120 USD** $\approx$ 284 VNĐ).*

### 2.3. Số đo thực tế trên deployment (đối chiếu với ước tính trên)
Bốn lượt gọi model thật trên deployment (lab sort-merge, đã ghi trong `call_log.jsonl` kèm `requestId` của provider) dùng trung bình **~1,001 prompt tokens** và **~86 completion tokens** mỗi lượt (prompt thực tế lớn hơn ước tính 300 vì chứa cả đề bài). Với đơn giá DeepSeek V4.1 Flash:

$$80 \times 1{,}001 = 80{,}100 \text{ prompt tokens} \rightarrow \$0.01121,\quad 80 \times 86 = 6{,}880 \text{ completion tokens} \rightarrow \$0.00193$$

Tổng khoảng **\$0.0131 USD** cho 80 bài với 1 ràng buộc ngữ nghĩa, khoảng **\$0.0263 USD** với 2 ràng buộc ngữ nghĩa. Đây là số đo từ mẫu nhỏ (4 lượt gọi), vẫn là ước tính chứ không phải hóa đơn. Cột `costUsd` trong call log của server được tính theo đơn giá trong biến môi trường của server (`MODEL_PROMPT_PRICE_PER_M`, `MODEL_COMPLETION_PRICE_PER_M`), nên có thể lệch so với đơn giá DeepSeek nếu biến này chưa đặt đúng.


---

## 3. Hướng dẫn chạy Standalone Checker CLI & Docker (Tiêu chí 6)

Công cụ Checker CLI độc lập (`src/checker/cli.ts`) và `docker/Dockerfile.checker` cho phép Giảng viên và TA chạy đánh giá tự động các bộ dữ liệu bài nộp (dev set, held-out set) mà không phụ thuộc vào Web Server.

### 3.1. Chạy bằng Docker độc lập (Chế độ chấm thi của Giảng viên)
Đóng gói và chạy container trong môi trường bị ngắt hoàn toàn kết nối Internet (`--network none`) và cờ `MODEL_OFF=1`:

```bash
# 1. Build image Docker cho Checker
docker build -t leetkob-checker -f docker/Dockerfile.checker .

# 2. Chạy chấm bộ test offline (không có mạng, hard rules chạy, semantic -> unsure, 0 wrongful deductions)
docker run --network none -e MODEL_OFF=1 -v $(pwd)/custom-cases:/data leetkob-checker --dataset /data --out /data/predictions.jsonl
```

### 3.2. Chạy trực tiếp qua npm / Node.js
```bash
# Chạy với MODEL_OFF=1 (Hard rules bắt vi phạm, semantic gán unsure, không gọi mạng)
MODEL_OFF=1 npm run checker -- --dataset custom-cases --out predictions.jsonl

# Chạy với mô hình AI thật (yêu cầu MODEL_API_KEY trong .env)
npm run checker -- --dataset custom-cases --out predictions.jsonl
```

### 3.3. Định dạng đầu ra `predictions.jsonl`
Mỗi dòng là một bản ghi JSON chuẩn (`PredictionRecord`):
```json
{"solution":"custom-cases/s02","constraint":"C1","verdict":"violation","evidence":[{"line":8,"text":"    std::sort(arr.begin(), arr.end());"}]}
```

---

## 4. Kiểm thử & Cổng chất lượng (Quality Gate)

Dự án tuân thủ nghiêm ngặt quy trình TDD và cổng chất lượng CI chặn merge khi có lỗi:

```bash
# Chạy toàn bộ cổng chất lượng (Format check, Lint, Typecheck, Test)
npm run check

# Chạy riêng bộ test Vitest
npm test

# Chạy riêng các bài kiểm thử phân hệ Constraint Checker & Hard Rules
npx vitest run tests/checker/
```

