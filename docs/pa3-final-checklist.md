# CHECKLIST KẾT THÚC PA#3 — Thành viên 3

> **Hạn chót theo checklist ban đầu:** 22:00, 25/11/2026 (giờ Việt Nam).
> **Trạng thái:** Đã deploy Azure VPS, HTTPS và sandbox C++ thật; smoke test tạo lab → nộp bài → kết quả 1/1 đã thành công theo ảnh xác nhận.
> **Deployment:** https://leetkob-pa3-nhom3tl.japaneast.cloudapp.azure.com
> **Việc tiếp theo:** Bước 2 — hoàn tất chức năng và chạy thử đầy đủ trước khi quay video.

## Phạm vi PA3 đã đối chiếu rubric (26/11/2026)

Xem [phân công đã chỉnh theo rubric](pa3-member-action-items.md), căn cứ `request.md` và rubric chi tiết trong `topic.md`.

- PA3 chưa áp ngưỡng recall/unsure; offline checker có eval exit 0 hoặc 1 đều được, không được exit 2. Tiêu chí 3 vẫn yêu cầu 0 wrongful deductions trên dev set và đúng toàn bộ cặp ban-list.
- Bắt buộc worker ở process độc lập, 9 sandbox attacks trên CI tag `pa3`, LLM thật, schema/timeout fallback, TA review và dữ liệu SV đúng quyền.
- Chưa bắt buộc xây đầy đủ điểm sau publish, deadline, bài cuối và mẫu 10% pass trong milestone này. Nếu có Publish thì phải chặn mọi đường công bố khi chưa được TA duyệt.
- Lần chạy dev set online đã commit và chấm lại khớp là bắt buộc; không cần gọi model lại chỉ vì artifact cũ. Chi phí 80 bài là phép ước tính, không phải yêu cầu chạy thêm 80 bài.
- Giữ deployment đến khi có điểm PA4; API đủ cho demo, không bắt buộc thêm frontend.

## BƯỚC 0: Nhánh và tài liệu trên máy cá nhân

- [x] Đang ở nhánh chore/pa3-final-docs (đã kiểm tra local).
- [x] PA3.md đã có URL deployment.
- [ ] Rà soát git status --short và git diff trước khi commit.

Không checkout/pull main khi có thay đổi chưa commit. Tại lần cập nhật này PA3.md đang sửa và checklist chưa được Git theo dõi; cần stage cả hai ở Bước 5. Không sửa/ghi nối tiếp AI-LOG.md theo yêu cầu người dùng.

## BƯỚC 1: Deployment Azure đã hoạt động

- [x] VM Ubuntu đã tạo, SSH thành công; Docker và Compose đã cài.
- [x] Container API truy cập Docker daemon: docker info có Client và Server.
- [x] Runner biên dịch/chạy C++ thật, stdout 42, một test pass.
- [x] DNS, Nginx, HTTPS hoạt động; /healthz trả 200.
- [x] TA ta-class-1 tạo lab: 201.
- [x] SV student-token nộp bài: 202; completed, compileSuccess true, passedTests 1/1.
- [x] Port 80/443 cho Internet; SSH 22 giới hạn IP quản trị theo ảnh xác nhận.
- [ ] Kiểm tra đủ 5 tài khoản trên endpoint có auth và đúng quyền ở Bước 2.
- [ ] Ghi commit đang chạy trên VPS: git rev-parse HEAD.

/healthz là endpoint công khai, không dùng để chứng minh token hợp lệ. Smoke test có constraints rỗng chưa chứng minh AI, review queue hoặc Human Gate.

### Khi nhóm push code mới

VPS chưa tự deploy. Trên **SSH Ubuntu**, trong đúng nhánh cần deploy:

~~~bash
cd ~/LeeTKOB---WebNC
git status --short
git branch --show-current
git pull --ff-only
sudo docker compose up -d --build
sudo docker compose ps -a
sudo docker compose logs --tail=80 leetkob-api
sudo docker compose exec -T leetkob-api docker info
curl -i https://leetkob-pa3-nhom3tl.japaneast.cloudapp.azure.com/healthz
git rev-parse HEAD
~~~

Nếu pull/build lỗi, xử lý trước khi tiếp tục. .env chỉnh trực tiếp trên VPS khi cần; không đưa key vào Git. Không cần tạo lại VM/DNS/HTTPS.

**Dữ liệu và hàng đợi đang trong RAM:** restart/redeploy API có thể làm mất lab, submissions, review và job. Cập nhật trước khi tạo dữ liệu quay; giữ VM chạy trong thời gian giảng viên kiểm tra.

## BƯỚC 2: Hoàn tất chức năng và chạy thử trước khi quay

### 2.1. Các điểm còn mở từ mã nguồn đã kiểm tra

Các mục sau chưa được sửa trong lần cập nhật tài liệu này:

- [ ] **LLM trong luồng web:** src/queue/judge-worker.ts gọi hàm đồng bộ evaluateSubmission, chỉ chạy hard rules; semantic để unsure. Phối hợp thành viên phụ trách nối và await evaluateSubmissionWithEngine, truyền statement/constraints/sourceCode phù hợp. Chỉ đặt key và MODEL_OFF=0 chưa làm web gọi AI thật.
- [ ] **Input/nhiều test:** runner chưa truyền input vào chương trình, chỉ so sánh output test đầu rồi suy ra số test pass. Hoàn tất chấm từng test; kiểm tra bài đúng/sai output.
- [ ] **Compile error:** không trả compileSuccess true khi g++ thất bại; phân biệt lỗi biên dịch và runtime.
- [ ] **Timeout:** wall-clock 3 giây hiện gồm khởi tạo container và biên dịch; kiểm tra bài đại diện, tách/điều chỉnh giới hạn có căn cứ để tránh timeout sai.
- [ ] **Docker bắt buộc:** deployment phải báo lỗi rõ khi Docker không hoạt động, không âm thầm simulator. Runner hiện không đọc SANDBOX_MODE.
- [ ] **Worker process độc lập:** tách worker khỏi process web; dùng queue/result store chia sẻ được giữa các process. Chứng minh API vẫn nhận bài khi worker tắt, bật lại chỉ lưu một bộ verdict.
- [ ] **Accepted-only:** chỉ bài Accepted đi qua hard rules và LLM; không dùng compileSuccess làm điều kiện đủ.
- [ ] **Schema/timeout:** output không hợp lệ hoặc timeout phải về unsure; có tests fake model không mạng.
- [ ] Sau sửa code: chạy gate, push/merge theo quy trình nhóm, cập nhật VPS và chạy lại smoke test.

### 2.2. Kiểm chứng đầy đủ trên HTTPS deployment

Dùng Postman/Thunder Client, đặt:

~~~text
baseUrl = https://leetkob-pa3-nhom3tl.japaneast.cloudapp.azure.com
classId = class-1
labId = ID trả về khi TA tạo lab demo mới
~~~

- [ ] Admin admin-token thực hiện thao tác được phép trên endpoint có auth.
- [ ] TA ta-class-1 tạo lab class-1 được.
- [ ] TA ta-class-2 tạo lab class-2 được, truy cập lab class-1 bị 403.
- [ ] SV student-token và student-token-2 đều nộp bài class-1 được, không xem bài của nhau.
- [ ] Token sai/không có token: 401 trên endpoint bảo vệ. SV không được tạo lab, review/publish.
- [ ] Lab có ban-list Do not call std::sort và semantic Must use recursive merge sort.
- [ ] Nộp 3 bài: merge sort đúng, bài gọi std::sort, bài có comment injection; lưu ID và response thật.
- [ ] LLM thật có requestId, tokens, latency và chi phí trong bằng chứng runtime/checker; không coi unsure là bằng chứng gọi AI.
- [ ] Hoàn tất phép tính ước lượng chi phí 80 bài theo model/đơn giá/token giả định nêu rõ; không bắt buộc chạy thêm 80 request. README và AI-LOG hiện có cần nhóm tự đối soát theo tiêu chí 4; không tự ghi thêm AI-LOG.
- [ ] Trước publish, SV không thấy verdict/evidence/deduction hoặc input/output test gốc.
- [ ] TA xem queue có item của lab vừa tạo; publish khi còn pending bị 400.
- [ ] TA đọc và quyết định từng item; không tự động confirm tất cả chỉ để qua gate.
- [ ] Nếu giữ chức năng Publish: chỉ cho phép sau khi mọi kết quả liên quan đã có quyết định TA; không chỉ dựa vào pending=0 khi job còn queued/processing hoặc unsure chưa được giải quyết. PA3 không bắt buộc hoàn thiện hệ thống điểm sau publish.

Route cho lab thật, thay ID trước khi gửi:

~~~text
POST {{baseUrl}}/api/v1/classes/{{classId}}/labs
POST {{baseUrl}}/api/v1/classes/{{classId}}/labs/{{labId}}/submissions
GET  {{baseUrl}}/api/v1/submissions/{{submissionId}}
GET  {{baseUrl}}/api/v1/classes/{{classId}}/labs/{{labId}}/review-queue
POST {{baseUrl}}/api/v1/classes/{{classId}}/labs/{{labId}}/review-queue/{{itemId}}/decision
GET  {{baseUrl}}/api/v1/classes/{{classId}}/labs/{{labId}}/publish-status
POST {{baseUrl}}/api/v1/classes/{{classId}}/labs/{{labId}}/publish
~~~

Body quyết định sau khi TA đọc bằng chứng:

~~~json
{"decision":"confirm"}
~~~

Hoặc:

~~~json
{"decision":"override","newVerdict":"pass","reason":"Lý do của TA"}
~~~

Schema tạo lab xem src/routes/labs.ts. Không dùng mock lab ID cố định thay lab vừa tạo.

### 2.3. Quality Gate và Docker Checker Offline

Trên **PowerShell máy cá nhân**, tại gốc repository:

~~~powershell
npm run check
~~~

- [ ] Gate mới nhất pass, ghi số test thật. Con số 146/146 trong checklist cũ không thay cho lần chạy mới.

Checker cần Docker Desktop đang chạy; eval yêu cầu Node >= 22:

~~~powershell
node --version
docker build -t leetkob-checker -f docker/Dockerfile.checker .
$taskDatasetPath = (Resolve-Path -LiteralPath './custom-cases').Path
docker run --rm --network none -e MODEL_OFF=1 --mount "type=bind,source=$taskDatasetPath,target=/data" leetkob-checker --dataset /data --out /data/predictions.jsonl
node dev-set/eval.mjs --data custom-cases --predictions custom-cases/predictions.jsonl
~~~

Dataset phải có problems/, solutions/ và labels.jsonl. Nếu dùng dev-set, thay đồng bộ đường dẫn dataset. Trên Ubuntu, bind mount cần quyền ghi cho UID 1000 của checker.

- [ ] Checker chạy thật trên bản sao dev set chuẩn với --network none, MODEL_OFF=1, tạo predictions hợp lệ; chạy riêng custom-cases nếu cần.
- [ ] Lưu kết quả eval thật: wrongful deductions, recall, unsure rate và exit status.

**Cách nghiệm thu PA3:** offline checker phải chạy trên dev set chuẩn, tạo predictions hợp lệ để eval exit 0 hoặc 1, không phải 2. Semantic unsure là yêu cầu model-off, nên eval báo FAIL do recall/unsure không tự làm mất điểm tiêu chí 6. Tiêu chí 3 vẫn yêu cầu hard rules đúng mọi cặp ban-list và 0 wrongful deductions. Lần chạy online dev set thật đã commit, có predictions/báo cáo/call log và chấm lại khớp là bắt buộc; không nhất thiết chạy lại nếu artifact đã đủ. Không gọi LLM thật trong automated tests, không sửa dev set/eval và không trộn evidence online/offline.

## BƯỚC 3: Quay video tối đa 5 phút

Chỉ quay sau khi các mục bắt buộc PA3 ở Bước 2 đã nghiệm thu; không chờ ngưỡng eval PA4 hoặc hoàn thiện hệ thống điểm. Chuẩn bị request/source code; không quay cảnh build/chờ lâu. Video ưu tiên luồng tiêu chí 1; checker/CI có thể dẫn bằng artifact thay vì quay đủ mọi phần.

1. **0:00–0:20:** URL HTTPS, /healthz, giới thiệu TA/SV.
2. **0:20–1:40:** TA tạo lab hai ràng buộc; SV nộp ba bài; kết quả sandbox và bằng chứng LLM thật.
3. **1:40–3:40:** SV xem trước publish → TA queue → publish bị chặn → TA xem và duyệt từng item → publish thành công.
4. **3:40–4:40:** Docker Checker offline không mạng, kết quả eval thật và giải thích unsure nếu có.
5. **4:40–5:00:** PA3.md, bằng chứng/CI đã có và cách chạy lại.

Không hiện API key, .env hoặc private SSH key. Nếu chưa có CI, cập nhật link thật sau Bước 6; không dựng bằng chứng giả.

- [ ] Video <= 5 phút, output đọc được.
- [ ] Upload YouTube Unlisted hoặc Drive cho người có link xem.
- [ ] Kiểm tra link bằng cửa sổ riêng tư.
- [ ] Link video: ___________________________.

## BƯỚC 4: Chốt tài liệu

- [x] PA3.md có deployment URL.
- [ ] PA3.md có link video và 5 tài khoản test đã kiểm chứng.
- [ ] Hướng dẫn Docker Checker/config khớp bản code cuối.
- [ ] SELF_ASSESSMENT_REPORT.md phản ánh đúng chức năng và bằng chứng.
- [ ] Rà soát đủ bằng chứng sandbox, online/offline checker, chi phí, dataset và báo cáo theo yêu cầu môn học.
- [ ] Link CI điền ở Bước 6 khi có run thật.

## BƯỚC 5: Commit và push nhánh tài liệu

Trên **PowerShell máy cá nhân**, trong repository:

~~~powershell
git status --short
git diff -- PA3.md SELF_ASSESSMENT_REPORT.md
git add PA3.md docs/pa3-final-checklist.md
# Chỉ stage SELF_ASSESSMENT_REPORT.md nếu đã sửa và rà soát.
git diff --cached --stat
git diff --cached
git commit -m "docs(pa3): finalize Azure deployment and submission checklist"
git push -u origin chore/pa3-final-docs
~~~

Không stage .env, key hoặc AI-LOG.md trong thao tác này. Các sửa code ở Bước 2 cần thành viên phụ trách commit/review trước khi chốt bài.

- [ ] Đã commit/push tài liệu và bằng chứng cần thiết.

## BƯỚC 6: PR, CI và merge

1. Mở PR: base main, compare chore/pa3-final-docs.
2. Đợi Quality Gate xanh; copy URL run thật từ Actions.
3. Điền link vào PA3.md, commit/push bổ sung:

~~~powershell
git add PA3.md
git commit -m "docs(pa3): add passing CI run link"
git push
~~~

4. Chờ CI trên commit mới nhất xanh; link đã ghi là run được dẫn chứng, không khẳng định là run của commit cuối nếu không đúng.
5. Chọn **Create a merge commit** để giữ lịch sử nhóm; không Squash and merge theo quy trình bài nộp.

- [ ] PR đã mở: ___________________________.
- [ ] PA3.md có link CI thật; CI commit cuối của PR xanh. Sau tạo tag cần thêm/xác nhận CI ứng với tag pa3 có đủ 9 sandbox attacks.
- [ ] PR đã merge, giữ lịch sử.

## BƯỚC 7: Đồng bộ VPS và tạo tag pa3

Sau khi mọi PR cần thiết đã merge, trên **máy cá nhân**, working tree phải sạch:

~~~powershell
git status --short
git switch main
git pull --ff-only origin main
git rev-parse HEAD
git tag --list pa3
~~~

Trên **SSH VPS**, xử lý mọi thay đổi local trước, rồi:

~~~bash
cd ~/LeeTKOB---WebNC
git status --short
git switch main
git pull --ff-only origin main
sudo docker compose up -d --build
sudo docker compose exec -T leetkob-api docker info
curl -i https://leetkob-pa3-nhom3tl.japaneast.cloudapp.azure.com/healthz
git rev-parse HEAD
~~~

- [ ] Commit VPS trùng main cuối; kiểm tra lại C++ và API sau redeploy, tạo lại dữ liệu demo nếu cần.

Trên **máy cá nhân**, kiểm tra tag remote:

~~~powershell
git ls-remote --tags origin refs/tags/pa3
~~~

Chỉ khi tag pa3 chưa tồn tại local và remote:

~~~powershell
git tag pa3
git push origin pa3
~~~

Nếu tag đã tồn tại, kiểm tra commit; không xóa/force-move tag trong quy trình này.

- [ ] Tag pa3 trên GitHub trỏ bản cuối đã kiểm chứng; repository Public, CI tag có 9 sandbox attacks; PA3.md dẫn thư mục dev-set run thật đã commit.

## BƯỚC 8: ZIP và nộp bài

**Tên ZIP theo checklist ban đầu:** 23120319-23120327-23120380_100.zip. Đối chiếu tên/đuôi điểm với thông báo nộp chính thức.

Giữ .git, loại secrets và dependency/cache. Không dùng git archive vì thiếu .git; không dựa vào Compress-Archive mặc định để giữ file ẩn.

Trên **PowerShell máy cá nhân**, từ gốc repository chuyển ra thư mục cha rồi chạy Python 3 (nếu máy dùng py, thay python bằng py):

~~~powershell
cd ..
@'
from pathlib import Path
from zipfile import ZipFile, ZIP_DEFLATED

repo = Path('LeeTKOB---WebNC').resolve()
output = repo.parent / '23120319-23120327-23120380_100.zip'
assert (repo / '.git').is_dir(), 'Khong tim thay repo/.git'
assert not output.exists(), 'ZIP da ton tai: xu ly ban cu truoc'
skip_dirs = {'node_modules', 'coverage', '.aws', '.codex'}
with ZipFile(output, 'x', ZIP_DEFLATED) as archive:
    for path in repo.rglob('*'):
        rel = path.relative_to(repo)
        if any(part in skip_dirs for part in rel.parts):
            continue
        if path.is_symlink() or not path.is_file():
            continue
        if path.name.startswith('.env') and path.name != '.env.example':
            continue
        if path.suffix.lower() in {'.pem', '.key'}:
            continue
        archive.write(path, str(Path(repo.name) / rel))
with ZipFile(output) as archive:
    names = set(archive.namelist())
    assert f'{repo.name}/.git/HEAD' in names
    assert f'{repo.name}/PA3.md' in names
    assert archive.testzip() is None
print(output)
'@ | python -
~~~

Script không tẩy secrets trong lịch sử Git: nhóm phải bảo đảm lịch sử .git không chứa secrets. Xem danh sách ZIP, loại file cá nhân/runtime log không cần thiết, giữ bằng chứng bắt buộc.

- [ ] ZIP hợp lệ, có .git/HEAD, PA3.md và tài liệu/dataset/bằng chứng yêu cầu.
- [ ] Thử giải nén ở thư mục khác, kiểm tra Git history và hướng dẫn chạy.
- [ ] Nộp đúng file qua kênh môn học trước hạn, lưu xác nhận.
- [ ] Giữ VPS chạy liên tục đến khi có điểm PA4 theo yêu cầu bài nộp.
- [ ] Sau khi có điểm PA4 và hết yêu cầu duy trì: deallocate VM ngừng phí compute; disk/IP có thể còn phí. Sao lưu trước khi xóa resource group nếu không dùng tiếp.

## TÓM TẮT TIẾN ĐỘ

| Bước | Công việc | Trạng thái |
|---|---|---|
| 0 | Nhánh tài liệu và deployment URL | Đã có |
| 1 | Azure, HTTPS, sandbox, smoke test | Đã xác nhận; còn đủ tài khoản |
| 2 | LLM web, runner, review/publish, gate/eval | Cần làm tiếp |
| 3 | Video | Chưa xác nhận |
| 4 | Báo cáo và link | Còn video/CI |
| 5 | Commit và push | Chưa xác nhận |
| 6 | PR, CI, merge | Chưa xác nhận |
| 7 | Đồng bộ VPS, tag | Chưa xác nhận |
| 8 | ZIP, nộp bài, duy trì deployment | Chưa xác nhận |

