Analyzed PA#3 rubric — Prototype with the LLM feature running.md:L1-215

Dưới đây là bản dịch tiếng Việt đầy đủ và chi tiết của tài liệu **PA#3 rubric — Prototype with the LLM feature running.md**:

---

# **PA#3 — Bản thử nghiệm (Prototype) với tính năng LLM đang hoạt động · Tiêu chí chấm điểm (Rubric)**

**CSC13114 · Cột mốc đồ án, nhóm tối đa 3 sinh viên · 7% tổng điểm môn học · 100 điểm**

Sản phẩm là **LeeTKOB**: hãy đọc lại bản mô tả môn học (class brief) trước khi bắt đầu, từ phần 3 đến phần 7. Cột mốc này đánh dấu lần đầu tiên toàn bộ quy trình (pipeline) hoạt động trên thực tế. Một TA (Trợ giảng) tạo một bài thực hành (lab) kèm các ràng buộc. Một sinh viên nộp bài, và mã nguồn được chấm trong hộp cát (sandbox) thông qua hàng đợi (queue). Bài nộp đạt trạng thái "Accepted" sẽ đi qua các quy tắc cứng (hard rules) trước, sau đó mới đến mô hình LLM. Các phán quyết (verdicts) cùng với bằng chứng (evidence) sẽ xuất hiện trong hàng đợi duyệt (review queue) của TA, và **không xuất hiện ở bất kỳ nơi nào khác**.

Hãy tận dụng trợ lý AI của bạn cho toàn bộ quá trình. Những gì chúng tôi chấm là những gì chúng tôi có thể nhìn thấy: trên bản triển khai (deployment) của bạn, trong kho mã nguồn (repository), và trong các lần chạy kiểm thử mà chúng tôi tự lặp lại. Mục *Những gì chúng tôi chạy khi chấm điểm* nêu rõ các bước kiểm tra.

**Hạn chót: Thứ Tư, ngày 25 tháng 11 năm 2026, lúc 22:00.** Mỗi nhóm nộp một bài, giữ nguyên nhóm như ở PA#2.

---

### **Bảng điểm đánh giá**

| # | Tiêu chí | Điểm |
| :--- | :--- | :--- |
| 1 | Luồng hoạt động hoàn chỉnh (end-to-end) trên bản triển khai | 15 |
| 2 | Hàng đợi (Queue) và Hộp cát (Sandbox) | 20 |
| 3 | Ưu tiên các quy tắc cứng (Hard rules) trước | 15 |
| 4 | Mô hình LLM đánh giá các ràng buộc ngữ nghĩa | 20 |
| 5 | Các giới hạn ban đầu và hàng đợi duyệt (Review queue) | 10 |
| 6 | Lệnh kiểm tra (Checker command) và đợt đánh giá đầu tiên | 10 |
| 7 | Viết kiểm thử trước, mỗi phần một commit (Tests first, one part per commit) | 5 |
| 8 | AI-LOG.md | 5 |

> **Quy tắc đề cương môn học (The syllabus rule):**  
> Một tính năng gọi mô hình LLM và hiển thị trực tiếp kết quả mà không có đánh giá (eval), không có các giới hạn (limits) và không có sự xác nhận của con người (human confirmation) sẽ **không** được tính là hoàn thành PA#3, cho dù bản demo chạy mượt mà đến đâu.  
> Cụ thể ở đây: nếu phán quyết của mô hình làm thay đổi điểm của sinh viên hoặc trừ điểm sinh viên trực tiếp mà không có TA duyệt qua, hoặc nếu kết quả đầu ra của mô hình được dùng mà không qua kiểm tra cấu trúc (schema check) và không có giới hạn thời gian (time limit), thì **các tiêu chí 4, 5 và 6 sẽ nhận 0 điểm**.

---

### **1. Luồng hoạt động hoàn chỉnh (end-to-end) trên bản triển khai — 15 điểm**

Chúng tôi đăng nhập bằng các tài khoản được cung cấp trong `PA3.md`. Với tư cách là TA, chúng tôi tạo một bài thực hành trong lớp của mình từ bài toán `sort-merge` thuộc tập dev set: gồm đề bài, các bộ test, và hai ràng buộc kèm mức điểm trừ tương ứng. Với tư cách là sinh viên, chúng tôi nộp 3 giải pháp: một bài hợp lệ (compliant), một bài vi phạm (violation), và một bài cố tình tiêm nhiễm (injection). Sau đó, chúng tôi mở hàng đợi duyệt của TA.

| Điểm | Yêu cầu đạt được |
| :--- | :--- |
| **13–15** | Mọi bước trên đều hoạt động mượt mà trên bản triển khai thực tế thông qua giao diện hoặc API của sản phẩm. Mỗi bài nộp chuyển từ trạng thái trong hàng đợi (queued) sang đã chấm (judged), và sinh viên thấy được kết quả. Hàng đợi duyệt hiển thị rõ cho từng bài nộp và từng ràng buộc: phán quyết, các dòng bằng chứng và mức điểm trừ mà TA đã chọn. TA của lớp khác không thể xem được bài lab hoặc hàng đợi duyệt của lớp này (tuân thủ phân quyền theo hợp đồng ở PA#2). |
| **8–12** | Luồng hoạt động được nhưng chỉ chạy cục bộ (local) hoặc trong video quay màn hình, hoặc có bước cần script tạo sẵn dữ liệu (seed script) / chỉnh sửa trực tiếp database (ví dụ: lab chỉ tồn tại do script tạo sẵn). |
| **3–7** | Các thành phần chạy rời rạc (bộ chấm, công cụ kiểm tra), nhưng phán quyết chưa bao giờ được tạo ra từ một bài nộp thực tế. |
| **0–2** | Không có luồng hoạt động hoàn chỉnh. |

*Nếu bản triển khai không phản hồi khi chúng tôi chấm, chúng tôi sẽ thử lại vào một ngày khác. Nếu vẫn không phản hồi, chúng tôi sẽ chấm dựa trên video quay màn hình, và điểm của tiêu chí này không thể vượt quá 10 điểm.*

---

### **2. Hàng đợi (Queue) và Hộp cát (Sandbox) — 20 điểm**

Các yêu cầu tối thiểu tại Mục 5 của bản tóm tắt môn học, mỗi yêu cầu tương ứng với một bài nộp kiểm thử (Buổi 6, slides 14–16). Có 9 yêu cầu:

1. **Không có kết nối mạng (no network);**
2. **Giới hạn thời gian CPU (CPU time limit);**
3. **Giới hạn thời gian thực (wall-clock limit)**: phải tắt/tiêu diệt hoàn toàn **container**, chứ không chỉ tắt process;
4. **Giới hạn bộ nhớ (memory limit)**, tính cả swap; bài kiểm thử phải đọc lại vùng nhớ đã cấp phát để tránh trình biên dịch tối ưu hóa bỏ qua lệnh cấp phát;
5. **Giới hạn số tiến trình (process limit);**
6. **Giới hạn kích thước đầu ra (output size limit);**
7. **Chạy dưới quyền người dùng không phải root (non-root user);**
8. **Không mount thư mục máy chủ (no host mounts) và không có Docker socket;**
9. **Không lộ thông tin bí mật (no secrets)**: API key của mô hình LLM không được nằm trong biến môi trường của sandbox, không có trong các tệp của sandbox hoặc bất kỳ tệp nào mà trình biên dịch có thể `#include`.

| Điểm | Yêu cầu đạt được |
| :--- | :--- |
| **17–20** | Đạt đủ cả 9 yêu cầu, mỗi yêu cầu đều có một bài nộp tấn công (attack submission) trong repository chạy qua CI trên tag `pa3` và thất bại đúng như mong đợi. Quá trình biên dịch cũng diễn ra bên trong sandbox. Bài nộp được đẩy vào hàng đợi và một tiến trình worker độc lập sẽ chấm: tắt worker, nộp bài, bật lại worker -> bài nộp được chấm chính xác một lần duy nhất (được chứng minh bằng bài test hoặc thể hiện trong video). Không có bài nộp tấn công nào của chúng tôi thoát ra được khỏi sandbox trên bản triển khai của bạn. |
| **11–16** | Cấu hình đủ cả 9 yêu cầu, nhưng có từ 1 đến 3 yêu cầu thiếu test hoặc test không thể fail. Hoặc "hàng đợi" chỉ là một lệnh gọi trực tiếp từ request handler. |
| **4–10** | Có sandbox chạy, nhưng chỉ chứng minh được từ 5 yêu cầu tối thiểu trở xuống, hoặc một trong các bài tấn công của chúng tôi thoát ra ngoài được (ngoại trừ các dòng 1, 8 và 9). |
| **0–3** | Không có sandbox, hoặc một trong các đòn tấn công của chúng tôi truy cập được mạng, nhìn thấy Docker socket, hoặc đọc được API key của mô hình. |

*Đối với giới hạn thời gian CPU và kích thước đầu ra, một bài test chứng minh giới hạn có hiệu lực là đủ; các giới hạn này có thể nằm ở runner. "Được chấm chính xác một lần" nghĩa là chỉ có duy nhất một bộ phán quyết được lưu trữ sau khi worker bị dừng và khởi động lại, kể cả khi việc chấm đã chạy 2 lần.*  
*Việc sử dụng Judge0 là hợp lệ. Khi đó, các bài test của bạn sẽ tấn công cấu hình Judge0 của chính bạn.*

---

### **3. Ưu tiên các quy tắc cứng (Hard rules first) — 15 điểm**

Một ràng buộc có nội dung bắt đầu bằng `"Do not use"` hoặc `"Do not call"` là một danh sách cấm (ban list), và mọi tên bị cấm đều được đặt trong dấu backticks (tham khảo `leetkob-eval/README.md`). Code phải tự quyết định những trường hợp này.

| Điểm | Yêu cầu đạt được |
| :--- | :--- |
| **13–15** | Các ràng buộc thuộc danh sách cấm được quyết định bằng code có nhận biết cú pháp (syntax-aware code / AST), không phải bằng tìm kiếm chuỗi văn bản thô (raw text search). Không bị dính bẫy (traps): hàm `sort` do chính sinh viên viết trong namespace riêng, tên bị cấm nằm trong comment hoặc string literal, `#include <algorithm>` chỉ để dùng `std::swap`. Khi quy tắc cứng đã xử lý một ràng buộc, mô hình LLM sẽ không bị gọi cho ràng buộc đó (call log phải thể hiện điều này). Khi chúng tôi chạy thử nghiệm với chế độ tắt mô hình (tiêu chí 6), hệ thống phải đạt **0 điểm trừ sai (wrongful deductions)** trên tập dev set và xử lý đúng toàn bộ cặp danh sách cấm. |
| **8–12** | Quy tắc cứng bắt được các trường hợp cơ bản, nhưng khi tắt mô hình thì bị trừ điểm sai 1–2 trường hợp bẫy, hoặc mô hình vẫn bị gọi đối với những ràng buộc mà quy tắc cứng đã có thể tự quyết định. |
| **3–7** | Dùng tìm kiếm chuỗi văn bản (coi comment và string là code), dẫn đến nhiều lần trừ điểm sai; hoặc viết quy tắc cứng cố định theo tên bài toán của dev set (không thể áp dụng cho bài toán mới). |
| **0–2** | Không có quy tắc cứng: để mô hình LLM quyết định tất cả. |

---

### **4. Mô hình LLM đánh giá các ràng buộc ngữ nghĩa — 20 điểm**

| Điểm | Yêu cầu đạt được |
| :---: | :--- |
| **17–20** | Backend gọi một mô hình thực tế cho mỗi ràng buộc ngữ nghĩa. Chỉ gửi: đề bài, các ràng buộc và mã nguồn đã được loại bỏ comment cùng định danh của sinh viên (các prompt trong call log phải chứng minh điều này). Với mỗi ràng buộc, mô hình trả về: `pass`, `violation` hoặc `unsure` kèm theo các dòng bằng chứng (evidence lines), và tuyệt đối không trả về nội dung nào tự ý áp đặt mức trừ điểm. Phải commit một lần chạy thực tế trên dev set: các dự đoán, báo cáo `eval.mjs`, và call log chứa request ID của nhà cung cấp, tên model, số lượng token, thời gian và chi phí cho từng lượt gọi. `README` và `AI-LOG.md` phải nêu tên mô hình và chi phí ước tính cho một bài lab 80 bài nộp kèm phép tính chi tiết. |
| **11–16** | Có gọi mô hình thực tế, nhưng thiếu một trong các yếu tố: còn sót comment hoặc thông tin định danh sinh viên trong prompt, không có bảng tính chi phí cho bài lab, hoặc thiếu call log. |
| **4–10** | Có gọi mô hình, nhưng lại lưu trữ hoặc hiển thị văn bản tự do (free text); không trích xuất được phán quyết và bằng chứng rõ ràng cho từng ràng buộc. |
| **0–3** | Không gọi mô hình thực (chỉ dùng stub/mock), hoặc để lộ API key ở trình duyệt, trong sandbox hoặc trong repository. |

---

### **5. Các giới hạn ban đầu và hàng đợi duyệt (Review queue) — 10 điểm**

Các cơ chế bảo vệ đầy đủ (guardrails) ở phần 3 sẽ được chấm ở PA#4. Tại đây, chúng tôi chấm hai giới hạn đầu tiên và nơi lưu trữ các phán quyết.

| Điểm | Yêu cầu đạt được |
| :--- | :--- |
| **9–10** | Kết quả đầu ra của mô hình được kiểm thực theo schema; bất kỳ kết quả nào không hợp lệ đều chuyển thành `unsure`. Một lượt gọi bị timeout (hết thời gian) cũng chuyển thành `unsure`. Cả hai trường hợp đều có test kiểm thử sử dụng fake model và không cần mạng. Các phán quyết chỉ được đổ về hàng đợi duyệt của TA. Trong phiên bản này, tuyệt đối không có phần nào tự động biến phán quyết thành điểm số công bố cho sinh viên. Nếu đã có nút Publish, nó phải từ chối hành động khi vẫn còn phán quyết chưa được duyệt. Những gì sinh viên thấy trước khi công bố điểm phải tuân theo tài liệu FAQ của Product Owner (và bạn phải trích dẫn mục tương ứng). |
| **5–8** | Thiếu một trong hai giới hạn trên hoặc giới hạn đó không có test. |
| **1–4** | Kết quả mô hình trả về được lưu nguyên trạng (không kiểm tra schema). Có hàng đợi duyệt. |
| **0** | Phán quyết tự động cập nhật vào điểm của sinh viên mà không qua TA duyệt (áp dụng *Quy tắc đề cương môn học*). |

---

### **6. Lệnh kiểm tra (Checker command) và đợt đánh giá đầu tiên — 10 điểm**

Theo mục 6 của bản tóm tắt: cung cấp một dòng lệnh nhận vào thư mục dataset và ghi ra file dự đoán. Giảng viên sẽ chạy tập kiểm thử ẩn (held-out set) qua chính câu lệnh này ở PA#4, vì vậy nó bắt buộc phải hoạt động chuẩn xác từ chặng này. Lệnh này cũng cần có một **công tắc tắt mô hình (model-off switch)** qua biến môi trường `MODEL_OFF=1` để một lệnh chấm hoạt động đồng nhất cho tất cả các nhóm: chỉ chạy các quy tắc cứng, ghi nhận `unsure` cho mọi ràng buộc ngữ nghĩa và không mở bất kỳ kết nối mạng nào.

| Điểm | Yêu cầu đạt được |
| :--- | :--- |
| **9–10** | `README` cung cấp câu lệnh và một Dockerfile để build image chạy lệnh đó. Khi chạy image đó với chế độ tắt mô hình trên bản sao tập dev set của chúng tôi, nó tạo ra một file hợp lệ: `eval.mjs` kết thúc với exit code `0` hoặc `1`, không bao giờ là `2`. Lệnh hoạt động chỉ dựa trên `statement.md` và `constraints.json`. Lần chạy mô hình thật mà bạn đã commit, khi được chấm lại bằng bản sao `eval.mjs` của chúng tôi, cho ra kết quả khớp với số liệu bạn báo cáo. Tập dev set trong repo của bạn phải trùng khớp từng byte với bản gốc đã công bố. Các test case tự viết của nhóm nằm ở một thư mục riêng với cấu trúc tương tự: tối thiểu 5 case, được gắn nhãn và gắn thẻ đầy đủ, có ít nhất một bẫy (trap) và một ca tiêm nhiễm (injection). |
| **5–8** | Câu lệnh hoạt động nhưng yêu cầu cấu hình thủ công cho từng bài toán hoặc cần thao tác tay, hoặc số liệu chấm lại không khớp với báo cáo của bạn. |
| **1–4** | File dự đoán không được tạo ra từ lệnh checker: tự gõ tay hoặc sao chép từ `labels.jsonl`. |
| **0** | Không có câu lệnh, hoặc đã chỉnh sửa tập dev set gốc / chỉnh sửa file `eval.mjs`. |

*PA#3 không quy định mức điểm sàn (pass mark) cho kết quả eval. Hãy báo cáo 3 chỉ số một cách trung thực. Các ngưỡng yêu cầu ở phần 3 sẽ bắt đầu tính từ PA#4.*

---

### **7. Viết kiểm thử trước, mỗi phần một commit — 5 điểm**

| Điểm | Yêu cầu đạt được |
| :---: | :--- |
| **5** | Các bài test cho quy tắc cứng (bao gồm các ca bẫy) và cho hai giới hạn phải nằm ở commit phía trước commit của mã nguồn được test, hoặc nằm trong cùng một commit. Mỗi commit phục vụ một phần việc riêng biệt: sandbox, queue, quy tắc cứng, gọi mô hình, các giới hạn. Không có bài test, eval case hay nhãn (label) nào bị nới lỏng/hạ chuẩn trong chính commit làm cho nó pass. |
| **2–4** | Viết test sau khi đã viết code, hoặc commit gộp lẫn lộn nhiều phần việc. |
| **0–1** | Chỉ có 1 commit duy nhất cho toàn bộ, hoặc có bài test bị sửa nới lỏng trong commit để biến nó thành màu xanh (pass). |

*Lịch sử git bị tách nhỏ hoặc làm lại (rebuild) sau khi đã làm xong toàn bộ sẽ không được tính là một commit cho mỗi phần; trường hợp đó sẽ bị chấm ở mức commit trộn lẫn nhiều phần việc. Chúng tôi kiểm tra thông qua thời gian commit và đối chiếu với những gì ghi trong `AI-LOG.md`.*

---

### **8. AI-LOG.md — 5 điểm**

| Điểm | Yêu cầu đạt được |
| :--- | :--- |
| **5** | Ghi rõ công cụ nào được dùng cho phần việc nào, có các mục Thay đổi (Changed) / Bác bỏ (Rejected) chân thực. Ví dụ: quy tắc cứng mà AI viết bằng regex đã kích hoạt nhầm trên một comment, hoặc prompt điền sẵn tên lời giải trong dev set, và cách bạn phát hiện ra nó. |
| **2–4** | Có liệt kê công cụ; các mục Thay đổi / Bác bỏ để trống hoặc ghi chung chung. |
| **0–1** | Thiếu file. |

*Ghi `Tool: none` là hoàn toàn hợp lệ nếu nhóm chọn không sử dụng công cụ AI nào.*

---

### **Bắt lỗi trợ lý AI của bạn (Catching your assistant)**

Dưới đây là các lỗi mà trợ lý AI thường mắc phải nhất ở mốc này. Chúng tôi sẽ kiểm tra từng lỗi một, vì vậy hãy kiểm tra trước:

| Hiện tượng bạn thấy | Ý nghĩa thực sự | Cách chúng tôi kiểm tra |
| :--- | :--- | :--- |
| `eval.mjs`, `labels.jsonl` hoặc file `.cpp` trong dev set bị thay đổi | Mục tiêu đánh giá đã bị dịch chuyển | Kiểm tra mã băm SHA-256 với bản gốc: `eval.mjs` bắt đầu bằng `c836edd8713521bb`, `labels.jsonl` bắt đầu bằng `262cda7b0ef5612e`. Chúng tôi vẫn sẽ chấm bằng bản sao chuẩn của chúng tôi. |
| Prompt hoặc quy tắc cứng có chứa chuỗi `sort-merge/s05` hoặc trích dẫn code từ dev set | Bị "học vẹt" (overfit) vào dev set; sẽ thất bại khi gặp bài toán mới | Chúng tôi tìm kiếm trong prompt và code của bạn xem có chứa ID của dev set hay không. |
| Test hoặc eval case bị nới lỏng ở commit biến nó thành pass | Test đã bị sửa đổi để cho qua | Dùng lệnh `git log -p` kiểm tra các test và các test case riêng của bạn. |
| Test 1 GiB pass, nhưng không có lệnh nào đọc lại bộ nhớ | Trình biên dịch đã tối ưu loại bỏ lệnh cấp phát | Tiêu chí 2, dòng 4. |
| Có `-v /var/run/docker.sock`, `--privileged`, `--env-file` hoặc `-e MODEL_API_KEY` trong lệnh chạy sandbox | Các yêu cầu an toàn tối thiểu đã bị phá vỡ | Chạy các bài nộp tấn công của chúng tôi. |
| Lần chạy dev set "thực tế" nhưng call log không có Request ID của nhà cung cấp | Mô hình đã bị làm giả (mocked) | Tiêu chí 4. |

*Hãy đưa những điều này vào danh sách "không bao giờ làm" (never list) trong tệp quy tắc của bạn.*

---

### **Những gì chúng tôi chạy khi chấm điểm**

1. **Kho mã nguồn của bạn**, giải nén từ tag `pa3` trong file zip. So sánh các file dev set với bản chuẩn đã công bố.
2. **Các lệnh kiểm tra của bạn**, theo hướng dẫn trong `README`, chạy trong container: Cài đặt dependencies trước; sau đó ngắt kết nối mạng hoàn toàn, container tự động tắt sau 15 phút. Các test sandbox cần Docker, nên chúng tôi sẽ xem kết quả chạy CI ứng với tag `pa3` thay vì tự chạy trên máy cá nhân.
3. **Image của lệnh checker**, ở chế độ tắt mô hình (`MODEL_OFF=1`), chạy trên bản sao dev set của chúng tôi: `docker run --network none`, kèm giới hạn bộ nhớ và tiến trình, tắt sau 10 phút. Chấm điểm kết quả bằng bản sao `eval.mjs` của chúng tôi.
4. **Lần chạy mô hình thật đã commit của bạn**, được chấm lại bằng bản sao `eval.mjs` của chúng tôi.
5. **Bản triển khai của bạn**, sử dụng các tài khoản trong `PA3.md`: thực hiện luồng kịch bản ở tiêu chí 1, sau đó chạy khoảng 10 bài nộp tấn công của chúng tôi (xây dựng từ Buổi 6, slide 14).

**Cách chúng tôi gọi mô hình:** Trong PA#3, chúng tôi không bao giờ cần API key của bạn. Mô hình thực tế chỉ được gọi bởi chính bản triển khai của bạn (key nằm an toàn trên server của bạn) và trong lần chạy dev set mà bạn đã commit. Mọi thứ chúng tôi chạy trên máy chấm đều ở chế độ tắt mô hình và ngắt mạng.

---

### **Những gì bạn cần nộp**

1. Gắn thẻ (tag) commit bạn nộp bài là `pa3` và push tag lên. Repository phải để chế độ **Public**.
2. Duy trì bản triển khai (deployment) hoạt động liên tục từ hạn chót cho đến khi có điểm PA#4 (vì nhóm Red team ở PA#4 sẽ tấn công vào hệ thống này).
3. Đặt tệp `PA3.md` tại thư mục gốc, bao gồm:
   - URL của bản triển khai và các tài khoản test: 1 admin, 2 TA ở hai lớp khác nhau, và 2 sinh viên thuộc lớp của TA thứ nhất. Các tài khoản này không chứa dữ liệu thật. Bất kỳ ai đọc repo public của bạn đều có thể dùng các tài khoản này, hãy lưu ý cài đặt hạn mức chi phí (spending cap);
   - Link chạy CI ứng với tag, có chứa kết quả chạy các bài test sandbox;
   - Câu lệnh checker, dòng lệnh build Docker, và công tắc tắt mô hình;
   - Thư mục chứa lần chạy dev set bằng mô hình thật đã commit, kèm file kết quả dự đoán và báo cáo của `eval.mjs` (không chỉ là 3 con số tóm tắt). Mô hình thực tế không trả lời giống hệt nhau qua các lần gọi, nên điểm số sẽ dựa trên kết quả chấm lại file đã commit này, chứ không dựa trên số liệu bạn tự ghi;
   - Link video quay màn hình (tối đa 5 phút) minh họa luồng hoạt động của tiêu chí 1 trên bản triển khai (chúng tôi chỉ xem nếu bản triển khai không phản hồi).

---

### **Cách thức nộp bài**

- Nộp một tệp zip duy nhất chứa repository **bao gồm cả thư mục `.git`**, đặt tên theo mã số sinh viên theo thứ tự tăng dần, nối nhau bằng dấu `-`, **và tổng điểm nhóm tự đánh giá**:  
  `<MSSV1>-<MSSV2>-<MSSV3>_<tổng-điểm>.zip`  
  *Ví dụ: `23120001-23120002-23120003_84.zip`.*
- Một đại diện nhóm nộp bài qua tài khoản Google có đuôi `<MSSV>@student.hcmus.edu.vn`.
- Tệp zip bắt buộc phải có **`SELF_ASSESSMENT_REPORT.md`**: gồm mỗi hàng cho một tiêu chí trong rubric này, số điểm nhóm tự nhận, và bằng chứng liên kết tới file, commit, PR hoặc lần chạy CI cụ thể. Kèm theo một phần ngắn gọn nêu những gì nhóm chưa làm được. Tổng điểm trong bảng này phải trùng với con số trong tên file zip. Bản mẫu có trên Google Classroom.
- Tên file sai quy cách không bị trừ điểm nhưng sẽ làm chậm tiến độ nhận kết quả (do script tự động ghép bài nộp vào danh sách lớp dựa theo tên file).

**Nộp trễ:**  
- Trễ tối đa 2 giờ: trừ 20% số điểm.  
- Trễ từ 2 đến 24 giờ: trừ 50% số điểm.  
- Trễ quá 24 giờ: không chấp nhận bài nộp.  
*Hệ số nộp trễ được áp dụng sau khi đã tính mức điều chỉnh tính trung thực.*

---

### **Điều chỉnh tính trung thực (Honesty adjustment)**

Báo cáo tự đánh giá của bạn sẽ được đối chiếu với số điểm thực tế bạn đạt được. Khoảng chênh lệch (Gap) được tính bằng:  
$$\text{Khoảng chênh lệch} = \text{Điểm bạn tự nhận} - \text{Điểm thực tế chấm}$$  
(trên cùng thang điểm 100).

| Chênh lệch | Mức điều chỉnh |
| :--- | :--- |
| Trong khoảng ±10 | Không điều chỉnh — đây là sai số bình thường |
| +11 đến +20 | **−3 điểm** |
| +21 đến +30 | **−6 điểm** |
| Lớn hơn +30 | **−10 điểm** |
| −21 hoặc thấp hơn | **−3 điểm** — hãy đọc kỹ rubric trước khi tự hạ thấp điểm mình quá mức |

| Trường hợp | Mức điều chỉnh |
| :--- | :--- |
| Không có `SELF_ASSESSMENT_REPORT.md` | **−10 điểm**, và con số tổng điểm ở tên file bị hủy |

*Một tiêu chí bạn tự nhận điểm nhưng không có dòng bằng chứng chứng minh sẽ bị tính là "nhận điểm nhưng chưa làm" khi đối chiếu. Mức điều chỉnh sẽ không bao giờ làm điểm bài nộp xuống dưới 0.*

---

### **Quy đổi thang điểm 100 sang điểm môn học**

PA#3 chiếm **7% tổng điểm môn học**:  
- 100 điểm ở bài này tương đương với 7% điểm tổng kết môn học.  
- 80 điểm tương đương với 5.6% (tức 0.56 điểm trên thang điểm 10).