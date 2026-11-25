# PA3 — Các việc từng thành viên cần hoàn thành

Ngày rà soát: 25/11/2026. Tiếp tục từ **Bước 2** của [checklist cuối](pa3-final-checklist.md). Chỉ quay video sau khi các lỗi chặn luồng đã được sửa và nghiệm thu trên deployment.

Tài liệu phân công dựa trên mã nguồn, [FAQ](FAQ.md), [kế hoạch nhóm](../divide-task.md) và các lần kiểm tra cục bộ. Chưa đối chiếu rubric gốc của giảng viên; hoàn thành danh sách này không tự động bảo đảm điểm 100.

## 1. Thành viên 1 — Thái Thiên Phú (23120327)

Phụ trách sandbox, queue và worker. Ưu tiên sửa runner trước khi nghiệm thu luồng web.

- [ ] **Chấm input và từng test thật** trong `src/sandbox/runner.ts`: truyền stdin cho mỗi test, thực thi từng test, đếm đúng `passedTests/totalTests`; bỏ việc chỉ so output test đầu rồi suy ra tất cả pass. So output theo token, bỏ khác biệt khoảng trắng theo quy tắc judge.
- [ ] **Phân biệt compile và runtime**: dùng `g++ -std=c++17 -O2`; g++ thất bại phải trả `compileSuccess: false` cùng chẩn đoán compile; phân biệt CE, WA, RE, TLE và các giới hạn tài nguyên trong kết quả phù hợp hợp đồng hiện có.
- [ ] **Tách giới hạn compile và chạy**: wall-clock hiện tính cả khởi tạo container và biên dịch; thiết lập ngân sách riêng có căn cứ để tránh bài hợp lệ bị timeout trước khi chạy.
- [ ] **Bắt buộc Docker thật ở deployment**: thiếu daemon/image phải báo lỗi rõ; không âm thầm dùng simulator để trả kết quả chấm. Không dùng simulator làm bằng chứng an toàn.
- [ ] **Kiểm soát đầy đủ tài nguyên**: giới hạn cả stdout/stderr theo byte, chấm dứt container khi vượt giới hạn và xác nhận container được dọn sạch.
- [ ] **Chạy đủ 9 attack submissions bằng Docker thật**; kiểm tra từng chương trình đã biên dịch/chạy. Các test chỉ kiểm tra không có chuỗi `BREACH_*` phải tránh đạt giả do chương trình chưa chạy hoặc compile lỗi.
- [ ] **Phối hợp TV2 nối engine bất đồng bộ** trong `src/queue/judge-worker.ts`: gọi và `await evaluateSubmissionWithEngine({ statement, sourceCode, constraints })` từ lab thật.
- [ ] **Chỉ soát bài Accepted**: thay điều kiện `compileSuccess || ACCEPTED` bằng kiểm tra kết quả Accepted phù hợp; WA/RE/TLE/CE không được đưa vào soát ràng buộc.
- [ ] **Giữ worker ổn định và idempotent** khi engine lỗi, job lặp hoặc worker dừng/bật: không kẹt `processing`, không tạo trùng review items; phối hợp TV3 để publish nhận biết job chưa hoàn tất.

**Nghiệm thu:** bài đọc stdin đúng qua toàn bộ test; bài chỉ đúng test đầu có số pass chính xác; bài sai output, CE, RE và timeout có kết quả đúng; Docker hỏng không được trả Accepted giả; 9 attack cases có bằng chứng chạy thật; xử lý lặp một job không tạo thêm kết quả/review.

## 2. Thành viên 2 — Trương Thành Phát (23120319)

Phụ trách hard rules, LLM, guardrails, checker và chi phí.

- [ ] **Bàn giao pipeline dùng được từ worker** cho TV1: nhận statement/constraints/sourceCode thật; hard rules quyết định ban-list, semantic gọi provider khi bật model; `MODEL_OFF=1` không gọi mạng.
- [ ] **Sửa schema/evidence guard** trong `src/checker/guardrails.ts`: kiểm tra từng evidence item là object, `line` là số nguyên trong phạm vi, `text` là string. Các đầu ra `[null]`, `text: 7`, `line: 1.5` phải về `unsure`, không ném lỗi làm hỏng job.
- [ ] **Ánh xạ evidence về dòng source gốc** sau khử comment/định danh; kiểm tra dòng có code kèm comment để tránh evidence hợp lệ bị từ chối vì prompt chứa bản đã làm sạch.
- [ ] **Rà soát sanitizer và injection**: không chỉ dựa vào danh sách tên cố định; kiểm tra định danh trong code/string, comment, raw string và số dòng sau làm sạch. Không gửi tên, MSSV hoặc comment của sinh viên cho provider.
- [ ] **Giới hạn request thật**: timeout cần hủy fetch/retry còn chạy; lỗi provider và timeout có fallback cùng nguyên nhân rõ ràng.
- [ ] **Thực thi spending cap**: `MODEL_SPENDING_CAP_USD` hiện chỉ có trong cấu hình/tài liệu, chưa có logic áp dụng trong `src`; khi vượt cap, dừng gọi model và trả `unsure` với nguyên nhân phù hợp. Lưu bằng chứng cấu hình hạn mức phía provider nếu có.
- [ ] **Đồng bộ provider/model/đơn giá** giữa `.env.example`, code và README. Cấu hình mẫu dùng Deploy/DeepSeek nhưng giá mặc định và README còn theo Gemini. Xác minh giá từ nguồn provider rồi tính lại chi phí lab 80 bài bằng token đo thật; phân biệt ước lượng và chi phí đã phát sinh.
- [ ] **Log runtime trung thực**: request ID từ provider, model, tokens, latency, cost; phân biệt ID cục bộ sinh dự phòng với ID thật. Không ghi key vào log. Có bằng chứng log phát sinh từ lần nộp web, không chỉ CLI.
- [ ] **Checker Docker offline thật**: build `docker/Dockerfile.checker`, chạy `--network none -e MODEL_OFF=1`, tạo predictions và lưu exit code của eval; không gọi LLM thật trong automated tests.
- [ ] **Chất lượng semantic online**: giữ predictions/log thật và cấu hình tái lập. Khi đánh giá chất lượng bằng eval, mục tiêu là 0 wrongful deductions, recall ≥90%, unsure ≤20%; trình bày riêng kết quả online/offline.
- [ ] **Hoàn thiện custom cases**: ít nhất 5 ca có trap/injection; bổ sung test input/output và kiểm tra mọi solution thực sự Accepted đúng đề trước khi dùng làm minh chứng. Một số solution hiện dùng mảng cố định hoặc in chuỗi minh họa. Không sửa nhãn/eval chỉ để đạt chỉ số.

**Nghiệm thu:** bài nộp qua HTTPS có semantic verdict và log provider thật; dữ liệu sai schema/evidence/timeout đều về `unsure` an toàn; model không quyết mức trừ; hard rules không phạt nhầm các ca bẫy; checker offline không mạng tạo file hợp lệ; chi phí khớp model thực dùng.

## 3. Thành viên 3 — Huỳnh Lê Minh Triết (23120380)

Phụ trách web flow, review, publish, deployment và hồ sơ nộp.

- [ ] **Sửa Human Gate** tại `src/store/data-store.ts` và `src/routes/review-actions.ts`: chặn publish khi còn job queued/processing, khi pipeline chưa hoàn tất hoặc khi còn `unsure` chưa được giải quyết. Không chỉ kiểm tra số item `pending`.
- [ ] **Quyết định unsure đúng FAQ-09**: TA phải chọn pass/violation; không cho confirm unsure để qua gate. Chọn violation phải chỉ evidence hợp lệ; lưu người duyệt, thời gian, lý do và quyết định cũ/mới.
- [ ] **Cập nhật mức trừ sau override**: chuyển sang pass thì mức trừ bằng 0; chuyển sang violation thì lấy mức trừ từ constraint do TA cấu hình, không lấy từ model.
- [ ] **Chỉ hiện bài được tính** theo FAQ-02: bài mới nhất trước hạn của từng sinh viên, dù kết quả là AC hay không; không giữ mọi lần nộp trong queue hiện hành. Phối hợp TV1/TV2 xử lý kết quả cũ đến muộn.
- [ ] **Rà soát deadline và publish** theo FAQ-12: model Lab hiện chưa có deadline; chặn publish trước hạn, giữ publish lặp an toàn và xử lý bài nộp sau khi đã công bố.
- [ ] **Rà soát mẫu 10% pass** theo FAQ-10: queue có mọi violation/unsure và mẫu pass ngẫu nhiên làm tròn lên; lưu lựa chọn ổn định, cho TA kiểm tra các verdict ngoài mẫu.
- [ ] **Hoàn thiện điểm sau publish** theo FAQ-08/11: bài Accepted có điểm `max(0, 10 - tổng khoản trừ được duyệt)`, mỗi constraint chỉ trừ một lần; bài không Accepted mặc định 0. Sinh viên thấy điểm và các khoản trừ đã duyệt của mình, không thấy đề xuất bị bác hoặc unsure.
- [ ] **Giữ kín trước publish**: sinh viên chỉ thấy trạng thái/kết quả test được phép; không lộ verdict, evidence, deduction hay input/output gốc của test. Rà soát hiển thị verdict tổng/từng test theo FAQ-02.
- [ ] **Kiểm chứng 5 tài khoản trên HTTPS**: Admin; TA class-1; TA class-2; hai sinh viên class-1. Chứng minh 401 khi thiếu/sai token, 403 khi sai vai trò/lớp, sinh viên không xem bài của nhau.
- [ ] **Nghiệm thu kịch bản 3 bài**: merge sort đúng, vi phạm ban-list, comment injection; tất cả có kết quả chạy thật. TA tạo lab mới, xem queue/evidence, thử publish bị chặn, quyết định từng item rồi chủ động publish.
- [ ] **Redeploy sau tích hợp**, xác nhận commit trên VPS, chạy lại smoke test và tạo lại dữ liệu demo. Dữ liệu/queue hiện ở RAM, restart có thể làm mất dữ liệu.
- [ ] **Hoàn thiện hồ sơ**: `PA3.md` có deployment, 5 tài khoản đã kiểm chứng, CI run thật, hướng dẫn Docker khớp code và video ≤5 phút; `SELF_ASSESSMENT_REPORT.md` tự chấm theo bằng chứng và có link commit đối soát.
- [ ] **Chốt bài theo Bước 5–8**: review diff, PR/CI xanh trên bản cuối, merge giữ lịch sử, đồng bộ VPS, kiểm tra tag `pa3`, ZIP có `.git` và không có secrets/dependencies; thử giải nén/chạy lại, nộp đúng hạn và giữ deployment hoạt động khi chấm.

**Nghiệm thu:** queued job và confirmed-unsure không mở publish; TA xử lý đầy đủ mới publish được; sinh viên thấy đúng dữ liệu trước/sau công bố; đủ bằng chứng phân quyền và luồng HTTPS; tài liệu không còn placeholder CI/video.

## 4. Việc chung cần xử lý ngay

- [ ] **Chủ key thu hồi/đổi credential từng xuất hiện trong `AI-LOG.md`**; cập nhật môi trường deployment bằng key mới. Giá trị trong file hiện tại đã được che; lịch sử Git/bản sao cũ vẫn có thể chứa giá trị đó. Phối hợp nhóm trước khi thay đổi lịch sử Git.
- [ ] Đối chiếu rubric/brief PA3 gốc để chốt phạm vi các mục FAQ về deadline, mẫu pass, bài được tính và điểm sau publish; không tự bỏ qua nếu tiêu chí chấm yêu cầu.
- [ ] Viết regression tests cho các lỗi logic trước khi sửa; giữ lịch sử test/implementation có thể đối soát. Automated tests dùng mock/stub cho LLM, không gọi API trả phí thật.
- [ ] Không coi 146 tests xanh là bằng chứng sandbox Docker hoặc pipeline LLM web đã hoạt động.
- [ ] Không ghi thêm log AI theo yêu cầu người dùng; không đưa secrets vào tài liệu, ảnh/video hoặc commit.

## 5. Mốc kiểm chứng đã có

Các số sau là kết quả rà soát cục bộ, không phải xác nhận deployment mới nhất:

| Kiểm tra | Kết quả | Giới hạn bằng chứng |
| --- | --- | --- |
| Format, lint, typecheck, build | Đạt | Mã tại thời điểm rà soát |
| Vitest | 146/146 đạt | Docker local không chạy; sandbox dùng simulator |
| Dev set offline mới | 0 wrongful; recall 40,5%; unsure 46,1%; FAIL | Node CLI, MODEL_OFF bật; chưa chạy Docker không mạng |
| Custom cases offline mới | 0 wrongful; recall 33,3%; unsure 50%; FAIL | Node CLI, MODEL_OFF bật |
| Chấm lại predictions cũ trong `dev-set-run/` | 0 wrongful; recall 97,3%; unsure 1%; PASS | Chấm lại artifact đã lưu, chưa gọi lại model |
| Human Gate | Tái hiện publish-ready khi còn queued job và sau confirm unsure | Cần regression tests và sửa logic |
| Evidence guard | Tái hiện exception với null, text số, line thập phân | Cần fallback an toàn |

## 6. Thứ tự phối hợp trước khi quay

1. TV1 sửa runner/Docker; TV2 sửa engine/guardrails; TV3 sửa review/publish và dữ liệu trả cho sinh viên.
2. TV1 + TV2 tích hợp worker với engine bất đồng bộ, cập nhật tests để không gọi LLM thật trong gate.
3. Cả nhóm chạy gate, Docker attacks/checker và nghiệm thu HTTPS; lưu bằng chứng gắn với commit đang chạy.
4. TV2 chốt báo cáo model/chi phí/eval; TV3 cập nhật PA3 và báo cáo tự chấm.
5. Chỉ khi nghiệm thu đạt mới quay video, merge, đồng bộ VPS, tạo tag và đóng gói nộp bài.
