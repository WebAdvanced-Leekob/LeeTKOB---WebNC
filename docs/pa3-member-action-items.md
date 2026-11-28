# PA3 — Các việc còn thiếu để gửi feedback cho nhóm

Rà soát ngày **26/11/2026**, trên mã local commit `ebc0c67` và working tree hiện tại. Đối chiếu [thông báo](../request.md) và [rubric PA3](../topic.md). Chỉ liệt kê việc còn phải xử lý; các phần đã có và đã kiểm tra không yêu cầu làm lại.

**Dấu trạng thái:** `[ ] [CẦN SỬA]` = lỗi/thiếu sót xác nhận trong code hoặc hồ sơ; `[ ] [CHƯA NGHIỆM THU]` = đã có code hoặc chưa đủ bằng chứng, cần chạy/xác nhận thực tế. Chỉ chuyển `[x]` khi có bằng chứng đạt.

Giới hạn rà soát: đã build lại thành công, chạy checker offline qua Node, chấm lại predictions đã lưu và tái hiện lỗi guardrail/publish. Docker local không hoạt động; chưa truy cập VPS, GitHub Actions hoặc xác nhận remote tag/repo visibility. Không gọi LLM thật, không sửa code và không ghi thêm AI log.

## 1. Thành viên 1 — Thái Thiên Phú (23120327)

### A1. Runner chưa chấm đúng input/nhiều test — tiêu chí 1, 2

- [ ] **[CẦN SỬA]** Trong [runner.ts](../src/sandbox/runner.ts), truyền input cho chương trình và chạy/so output từng test. Hiện đóng stdin, chỉ so `testCases[0]` rồi gán toàn bộ test pass nếu Accepted. So output theo token để bỏ khác biệt khoảng trắng.
- [ ] **[CẦN SỬA]** Phân biệt compile error và runtime: g++ thất bại không được trả `compileSuccess: true`; trả chẩn đoán compile đúng. Dùng chuẩn C++17 phù hợp dev set.
- [ ] **[CẦN SỬA]** Điều chỉnh giới hạn để không timeout giả: timer hiện gồm khởi tạo container và compile; kết quả phải phân biệt lỗi chương trình với lỗi hạ tầng. Có thể tách ngân sách compile/runtime.

**Nghiệm thu:** bài đọc stdin đúng pass toàn bộ test; bài sai test thứ hai không được Accepted; bài compile lỗi trả compileSuccess=false; RE/TLE được phân biệt. Không cần xây thêm cơ chế partial score.

### A2. Worker chưa độc lập và queue chưa dùng chung giữa process — tiêu chí 2

- [ ] **[CẦN SỬA]** Tách worker khỏi process API. [server.ts](../src/server.ts) hiện khởi động worker bằng timer trong cùng process; [submission-queue.ts](../src/queue/submission-queue.ts) và [data-store.ts](../src/store/data-store.ts) dùng RAM riêng. Cần kênh queue/results/lab/review chia sẻ được giữa API và worker; không chỉ tách entrypoint.
- [ ] **[CHƯA NGHIỆM THU]** Sau khi tách, chứng minh API nhận submission khi worker tắt; bật lại xử lý và chỉ lưu một bộ verdict kể cả execution lặp. Test dừng/bật object hiện có chưa chứng minh process độc lập.

### A3. Docker và bằng chứng 9 minimums còn cần hoàn thiện — tiêu chí 2

- [ ] **[CẦN SỬA]** Không âm thầm chuyển simulator khi thiếu Docker trong deployment/CI dùng làm bằng chứng. Hiện `runSandboxCode` fallback simulator dựa vào chuỗi source, có thể làm test xanh khi không hề chạy C++.
- [ ] **[CẦN SỬA]** Củng cố test attack để phát hiện trường hợp chưa compile/chưa chạy. Test non-root/socket/secrets hiện chỉ kiểm tra stdout không chứa `BREACH_*`, nên output rỗng cũng có thể qua. Không hạ chuẩn test để đạt.
- [ ] **[CHƯA NGHIỆM THU]** Chạy đủ 9 attack submissions bằng Docker thật trên CI **ứng với tag pa3**, lưu link run. Dockerfile, attack files và bước build/test CI đã có; không cần viết lại từ đầu. Chứng minh đủ giới hạn CPU, wall-clock kill container, RAM cả swap và đọc lại bộ nhớ, pids, output, non-root, no network, no host mounts/socket và no secrets.

## 2. Thành viên 2 — Trương Thành Phát (23120319), phối hợp TV1

### B1. Web worker chưa sử dụng LLM pipeline — tiêu chí 1, 4

- [ ] **[CẦN SỬA — TV1 + TV2]** Trong [judge-worker.ts](../src/queue/judge-worker.ts), thay lời gọi đồng bộ `evaluateSubmission` bằng `await evaluateSubmissionWithEngine`, truyền statement/sourceCode/constraints của lab thật. Engine bất đồng bộ và LLM client **đã có**, phần thiếu là tích hợp vào web worker.
- [ ] **[CẦN SỬA — TV1]** Chỉ chạy engine khi sandbox trả Accepted. Điều kiện hiện tại `compileSuccess || status === 'ACCEPTED'` khiến bài WA/RE/TLE đã compile cũng có thể được soát.
- [ ] **[CHƯA NGHIỆM THU — TV2 + TV3]** Nộp bài semantic qua HTTPS và chứng minh request provider thật → verdict/evidence → TA queue; có log request ID provider/model/tokens/latency/cost. Không dùng unsure từ hard rules làm bằng chứng gọi model.

**Nghiệm thu:** bài Accepted gọi model cho semantic; ban-list đã được hard rules xử lý không gọi model; bài không Accepted không soát; tests tự động dùng provider giả lập.

### B2. Schema guard vẫn có đầu ra sai làm ném lỗi — tiêu chí 5

- [ ] **[CẦN SỬA]** Trong [guardrails.ts](../src/checker/guardrails.ts), kiểm tra evidence item là object, line nguyên trong phạm vi, text là string trước khi truy cập/trim. Đã tái hiện exception với `[null]`, `text: 7`, `line: 1.5`; đường LLM gọi validation trực tiếp có thể làm job không hoàn tất.
- [ ] **[CẦN SỬA]** Thêm regression tests fake model không mạng cho các đầu ra này, bảo đảm trả unsure và worker không kẹt. Tests schema/timeout cơ bản đã có; giữ lại, không cần làm lại toàn bộ limits.

### B3. Tài liệu và cấu hình chi phí không khớp provider/model — tiêu chí 4

- [ ] **[CẦN SỬA]** Đồng bộ [README](../README.md), `.env.example`, [call-logger.ts](../src/checker/call-logger.ts) và báo cáo tự chấm. README nói Gemini, cấu hình mẫu dùng Deploy/DeepSeek; pricing mặc định vẫn là Gemini. Xác nhận đơn giá model thực dùng, cập nhật phép tính ước lượng 80 bài và phân biệt giá ước tính với chi phí thực tế.
- [ ] **[CHƯA NGHIỆM THU]** Chủ model xác nhận spending cap thực tế phía provider hoặc cơ chế tương đương. Chỉ khai báo `MODEL_SPENDING_CAP_USD` chưa chứng minh có hiệu lực; trong `src` chưa thấy logic đọc biến này. PA3 không bắt buộc xây bộ đếm ngân sách theo lab.
- [ ] **[CHƯA NGHIỆM THU]** Nhóm tự đối soát phần model/phép tính chi phí và các mục Changed/Rejected trong AI-LOG đã có với bản nộp cuối, theo tiêu chí 4/8. Không yêu cầu AI ghi thêm log; không cần gọi model thật thêm 80 lần.

### B4. Checker Docker và tính nguyên vẹn dataset — tiêu chí 6

- [ ] **[CHƯA NGHIỆM THU]** Build checker Docker và chạy trên dev set chuẩn với `--network none -e MODEL_OFF=1`; lưu predictions và eval exit 0 hoặc 1, không phải 2. Checker CLI/Dockerfile đã có và Node offline đã chạy được; phần Docker chưa xác nhận vì daemon local không chạy.
- [ ] **[CẦN SỬA]** Hoàn thiện tính hợp lệ của custom cases: hiện có 5 solutions, labels/tags trap/injection nhưng chưa có test input/output trong `custom-cases/problems/sort-merge/tests/`; một số solution dùng mảng cố định/in chuỗi minh họa. Bổ sung bộ test và kiểm tra solution thực sự Accepted đúng statement trước khi dùng làm evidence. Không nới labels/eval để đạt.
- [ ] **[CHƯA NGHIỆM THU]** Đối chiếu dev set và eval với bản chuẩn ở **bytes của bản đóng gói/tag**, không chỉ file Windows. Raw hash local khác prefix rubric; đổi CRLF→LF trong bộ nhớ thì eval/labels khớp prefix công bố. Chưa xác minh toàn bộ dev set, chưa kết luận sửa nội dung; không chỉnh logic/nhãn của bản chuẩn.

## 3. Thành viên 3 — Huỳnh Lê Minh Triết (23120380)

### C1. Publish có thể sẵn sàng trước khi hoàn tất review — tiêu chí 5

- [ ] **[CẦN SỬA]** [data-store.ts](../src/store/data-store.ts) chỉ đếm pending: đã tái hiện `canPublish=true` khi submission còn queued và sau confirm verdict unsure. Nếu giữ Publish, chặn pipeline chưa hoàn tất và không coi unsure là quyết định pass/violation đã giải quyết; thêm regression tests. Có thể khóa chức năng Publish chưa hoàn chỉnh thay vì xây toàn bộ hệ thống điểm ở PA3.

**Nghiệm thu:** không có đường đưa verdict chưa được TA quyết định thành điểm công bố; giữ việc ẩn verdict/evidence/deduction và input/output test gốc khỏi SV. Allowlist và trích FAQ-08/02 hiện đã có, không cần viết lại.

### C2. Luồng deployment cuối chưa có bằng chứng đầy đủ — tiêu chí 1

- [ ] **[CHƯA NGHIỆM THU]** Sau A1–B2, redeploy và chạy TA tạo lab sort-merge mới với statement/tests/2 constraints; SV nộp compliant, violation, injection; queued→judged; TA queue có kết quả thật. Không thay bằng lab seed hoặc sửa DB.
- [ ] **[CHƯA NGHIỆM THU]** Kiểm tra 5 tài khoản trên HTTPS, TA lớp khác không xem lab/queue, hai SV không xem bài của nhau, trước publish không lộ review/test gốc. Code, seed accounts và tests đã có; còn cần xác nhận trên deployment đúng commit cuối.
- [ ] **[CHƯA NGHIỆM THU]** Ghi commit VPS và đối chiếu bản đã test; tạo lại dữ liệu demo sau restart vì dữ liệu hiện trong RAM. Giữ deployment đến khi có điểm PA4.

### C3. Hồ sơ và tag cuối còn thiếu — tiêu chí 1, 2, 4, 6 và bài nộp

- [ ] **[CẦN SỬA]** [PA3.md](../PA3.md) còn placeholder **CI run** và **video**; chưa dẫn thư mục `dev-set-run/` với predictions/báo cáo đã commit. Bổ sung các link thật và lệnh checker trên dev set; cập nhật provider/env hướng dẫn online cho khớp code. URL, 5 tài khoản, build/checker và trích FAQ đã có.
- [ ] **[CẦN SỬA]** [SELF_ASSESSMENT_REPORT.md](../SELF_ASSESSMENT_REPORT.md) còn tự chấm đề xuất 100 và mô tả model/chi phí/trạng thái chờ lỗi thời. Cập nhật theo nghiệm thu, evidence file/commit/CI cụ thể, thêm phần chưa làm; tổng điểm phải khớp tên ZIP.
- [ ] **[CHƯA NGHIỆM THU]** Chốt commit nộp, repo Public, remote tag `pa3` đúng commit và CI tag xanh có 9 attacks. **Tag local đã tồn tại nhưng trỏ `dd89b873`, khác HEAD `ebc0c67`**, nên chưa phải bản cuối của đợt sửa này. Phối hợp nhóm xử lý tag cũ; không tự xóa/force-move.
- [ ] **[CHƯA NGHIỆM THU]** Sau sửa và smoke test, quay video ≤5 phút tập trung tiêu chí 1, upload link xem được; đóng ZIP có `.git` và đủ tài liệu/artifacts, không có secrets; thử giải nén và lưu xác nhận nộp. Chưa có bằng chứng hoàn tất trong hồ sơ local.

## 4. Chủ API key và cả nhóm

- [ ] **[CHƯA NGHIỆM THU]** Thu hồi/đổi key từng bị ghi trong repo, cập nhật server và xác nhận credential cũ không còn dùng được. File hiện tại đã che giá trị nhưng lịch sử có thể vẫn chứa; phối hợp xử lý trước khi chia sẻ bản public/ZIP. Không đưa key vào feedback/video.
- [ ] **[CHƯA NGHIỆM THU]** Khi có code sửa, chạy lại gate và kiểm tra offline theo hướng dẫn, Docker CI riêng; test hard rules/limits ở commit trước hoặc cùng implementation, commit tập trung từng phần; không dựng lại lịch sử hoặc hạ chuẩn test. Build ngày 26/11 đạt; kết quả 146/146 là lần trước, không thay cho kiểm tra sau sửa.

## Thứ tự gửi feedback và nghiệm thu

1. **Sửa trước khi quay:** TV1 làm A1–A3 và Accepted-only; TV2 làm B1–B3, hoàn thiện custom cases; TV3 làm C1. Các việc cần sửa có thể thực hiện song song theo phân công nhóm.
2. **Tích hợp và chạy thật:** worker độc lập, Docker/9 attacks, checker không mạng, HTTPS với 3 bài và đủ tài khoản; lưu evidence và chốt cấu hình chi phí.
3. **Quay và đóng gói:** TV3 hoàn thiện C3 sau khi luồng demo ổn định; đồng bộ deployment/tag/CI/ZIP theo bản cuối.

Không thêm deadline, mẫu 10% pass, điểm sau publish, khiếu nại hoặc ngưỡng recall/unsure PA4 vào điều kiện hoàn thành PA3. Hard rules đã kiểm tra lại **55/55 cặp ban-list đúng**; predictions online đã lưu chấm lại **0 wrongful, recall 97,3%, unsure 1%**; call log có 55 bản ghi đủ trường metadata. Những phần này không yêu cầu làm lại, nhưng không tự chứng minh web đã gọi model hoặc Docker đã chạy thật.
