# SCAI V6 – nâng cấp từ V5

V6 giữ nguyên V5: giao diện, đăng nhập quản trị, phiên điểm danh AI + RFID, giao thức `POST /api/device/sync`,
khóa `X-Device-Key`, cơ sở dữ liệu D1 hiện có và **toàn bộ chân cắm** (D3 đèn, D7 quạt, D13 cửa, D12 thùng rác,
A3/A2 siêu âm, A1 ánh sáng, A0 RGB, D9/D10 nút, LCD, DHT20, RFID). Chỉ **thêm** chức năng mới.

## Mới trong V6

| Mục | Nội dung | Ai xem |
|---|---|---|
| Tổng quan | Điểm sức khỏe lớp học 0–100, ô CO₂, tiếng ồn (đèn xanh/vàng/đỏ), khói MQ-2 + lửa (ghi “Chưa lắp cảm biến” khi chưa có) | Công khai |
| Băng báo cháy | Đỏ “CÓ CHÁY – SƠ TÁN NGAY” (2 dấu hiệu) hoặc vàng “cảnh báo sớm” (1 dấu hiệu), hiện ở mọi trang | Công khai |
| Sơ đồ lớp | Bản sao số 2D: đèn sáng, quạt quay theo %, cửa và nắp thùng rác mở, camera, RGB, LCD hiện đúng chữ; bấm thiết bị để điều khiển | Thông số công khai; thiết bị cần đăng nhập |
| Thiết bị | 19 bộ phận (thêm máy lạnh): đã lắp / đề xuất / thiết kế, trạng thái thật | Công khai (trạng thái đèn, quạt, cửa cần đăng nhập) |
| Biểu đồ | 24 giờ / 7 ngày / 30 ngày cho 6 chỉ số, đường ngưỡng, xuất Excel | Công khai |
| Cảnh báo & nhật ký | 3 dấu hiệu cháy, lịch sử cảnh báo, nhật ký ai bật/tắt gì, thiết bị có xác nhận không, xuất Excel | Nhật ký cần đăng nhập |
| Điện năng | Giờ bật đèn/quạt, kWh, tiền điện tiết kiệm so với bật suốt thời gian lớp hoạt động | Công khai |
| Học liệu | Giáo viên đăng link (Drive, YouTube, PDF…) hoặc văn bản, hạn nộp; học sinh xem không cần tài khoản | Xem công khai, đăng cần đăng nhập |
| Sơ tán | Bật khi có sự cố: so với danh sách có mặt, học sinh quẹt RFID / đứng trước camera hoặc giáo viên đánh dấu tay; hiện tên em chưa ra | Cần đăng nhập |
| Cài đặt | Chỉnh ngưỡng bật đèn, bật quạt (YOLO UNO nhận ngay ở lần đồng bộ kế tiếp), CO₂, tiếng ồn, khói, trọng số điểm, công suất, giá điện | Cần đăng nhập |
| Sĩ số | Nút “Xuất Excel các phiên” (tối đa 30 phiên gần nhất) | Cần đăng nhập |
| LCD | Gửi dòng chữ (không dấu, ≤ 32 ký tự) từ web lên LCD 1602 trong 30 giây | Cần đăng nhập |

## Lỗi đã sửa so với V5

1. Giao diện ghi “Cửa servo **D2**” nhưng firmware dùng **D13** → sửa thành D13.
2. Số đo nhiệt độ, độ ẩm, ánh sáng bị hiện chữ nhỏ màu xám (CSS `.sensor-reading span` áp cho cả con số) → số đo hiện lớn, rõ.
3. Lịch sử phiên ghi cứng “/10” → lấy theo sĩ số thật.
4. Nhãn “Tự động (trên 30°C / dưới 30%)” giờ đổi theo ngưỡng đang cài.

## Triển khai (cập nhật Worker cũ, KHÔNG tạo database mới)

Trong thư mục `worker/` (PowerShell):

```powershell
npm.cmd install
npx.cmd wrangler d1 export DB --remote --output=../lhtm-truoc-v6.sql --config wrangler.jsonc   # sao lưu trước
npx.cmd wrangler d1 migrations list DB --remote --config wrangler.jsonc                        # phải thấy 0004/0005 chưa áp dụng
npx.cmd wrangler d1 migrations apply DB --remote --config wrangler.jsonc                       # chỉ thêm bảng/cột mới
npx.cmd wrangler deploy --config wrangler.jsonc --keep-vars
```

Sau đó nạp `ohstem/main.py` mới lên YOLO UNO (điền lại Wi-Fi, WORKER_URL, DEVICE_TOKEN như bản V5 của bạn).
Mạch V5 cũ vẫn chạy được với Worker V6 (chỉ thiếu ngưỡng từ web và chữ LCD) nên có thể nâng cấp web trước, mạch sau.

Lửa, khói, không khí, âm thanh và còi nằm ở **mạch YOLO UNO số 2**: xem [HUONG_DAN_MACH_2.md](HUONG_DAN_MACH_2.md).
Cảm biến gắn thêm vào mạch 1 (vd CO₂): đọc giá trị trong hàm `extra_readings()` ở `ohstem/main.py`.
Web tự hiện số đo, tự tính điểm sức khỏe và báo cháy, không cần sửa web.

## Kiểm thử

```powershell
python tests/test_device.py          # 10.085 phép thử firmware V5 (1 phép sửa: 40 °C giờ bật máy lạnh thay vì quạt)
python tests/test_device_v6.py       # 28 phép thử firmware V6 (có máy lạnh)
node --experimental-sqlite tests/test_worker.mjs   # 3.262 phép thử Worker V5 (vẫn đạt)
node --experimental-sqlite tests/test_v6.mjs       # 74 phép thử chức năng V6 (có trợ lý AI, máy lạnh)
```

Đã chạy thêm: Worker V6 trên `wrangler dev` (D1 cục bộ, áp dụng đủ 4 migration) với một mạch giả lập gửi dữ liệu
mỗi 3 giây, mở bằng Chrome qua mọi trang, đăng nhập, mở phiên điểm danh, điều khiển quạt, gửi chữ LCD, đổi ngưỡng,
đăng học liệu, chạy sơ tán: không có lỗi JavaScript, trang điện thoại không bị tràn ngang.
**Chưa thử** trên Cloudflare thật, YOLO UNO thật, camera thật.

## Bản xem trước

`preview/scai-v6-preview.html` là bản demo một tệp (số liệu và tên học sinh đều giả, có dải vàng ghi rõ).
`preview/demo-shim.js` chỉ dùng cho bản xem trước; **không** đưa vào `worker/public/`.

## Giao diện sáng/tối và song ngữ (cập nhật 13/12/2026)
- Nút **VI/EN** và nút **mặt trăng/mặt trời** nằm trên thanh đầu trang; lựa chọn được nhớ trong trình duyệt (localStorage `scai-lang`, `scai-theme`). Lần đầu mở, chế độ sáng/tối theo cài đặt của máy.
- `worker/public/i18n.js` dịch phần chữ hiển thị sang tiếng Anh ngay trên trình duyệt (từ điển + mẫu câu có số; sửa từ điển ở `preview/i18n_dict.py` rồi chạy `python3 preview/build_i18n.py`). Dữ liệu, API và firmware không đổi. Tên học sinh và nội dung học liệu do giáo viên nhập giữ nguyên.
- Thêm chữ mới vào giao diện: nhớ thêm bản dịch vào từ điển trong `i18n.js`, nếu không chữ đó sẽ hiện tiếng Việt ở chế độ EN.
- Màu chế độ tối nằm cuối `worker/public/theme.css` (`html[data-theme="dark"]`).
- Bảng màu chốt: xanh dương đậm (`data-palette="navy"` đặt trong `i18n.js`; khối CSS navy sinh tự động từ bảng "sky" bằng `preview/gen_navy_palette.py`). Các bảng màu cũ (vangxanh, camxanh, cam, tim, vang, xanh) vẫn còn trong `theme.css`; muốn đổi thì sửa dòng `root.dataset.palette` trong `preview/build_i18n.py` rồi chạy lại.

## Trợ lý AI (ô chat) – thêm 13/12/2026
- Nút **Trợ lý AI** ở góc phải dưới, có trên mọi trang. Học sinh hay khách hỏi về lớp (nóng không, cần bật đèn không, có cảnh báo cháy không, học liệu mới…) và nhận câu trả lời dựa trên **số đo thật**.
- API: `POST /api/public/chat` gửi `{message, lang, history}`. Trợ lý chỉ dùng dữ liệu công khai (số đo, ngưỡng, 5 học liệu mới), **không** gửi tên học sinh, UID thẻ hay dữ liệu quản trị cho AI. Khi mạch ngoại tuyến, trợ lý nói rõ là chưa có số đo, không đưa số cũ.
- Nếu Cloudflare đã bật **Workers AI** (binding `AI` trong `wrangler.jsonc`, mô hình mặc định `@cf/meta/llama-3.1-8b-instruct`, đổi bằng biến `AI_MODEL`), trợ lý trả lời bằng mô hình ngôn ngữ. Nếu chưa bật hoặc hết lượt miễn phí, web tự chuyển sang **trả lời theo luật** (vẫn dùng số đo thật).
- Workers AI có hạn mức miễn phí mỗi ngày; xem trang giá của Cloudflare trước khi dùng nhiều. Nếu không muốn dùng AI, xóa khối `"ai"` trong `wrangler.jsonc`.
- Kiểm thử: `tests/test_v6.mjs` có 9 phép thử cho chat (luật, tiếng Anh, AI giả lập, AI lỗi, khác nguồn, mất kết nối).

## Máy lạnh – 2 mức nhiệt (thêm 13/12/2026)

| Nhiệt độ (chế độ tự động) | Quạt D7 | Máy lạnh |
|---|---|---|
| ≤ ngưỡng quạt (mặc định 30 °C) | Tắt | Tắt |
| Trên ngưỡng quạt, dưới ngưỡng máy lạnh | **Bật 100 %** | Tắt |
| ≥ ngưỡng máy lạnh (mặc định 33 °C) | Tắt (đỡ tốn điện, phòng đóng kín) | **Bật** |
| Đang bật máy lạnh, nhiệt hạ còn dưới ngưỡng − 1 °C | Quay lại theo mức trên | Tắt |

- Hai ngưỡng chỉnh ở **Cài đặt** trên web, YOLO UNO nhận ở lần đồng bộ kế tiếp. Web chặn ngưỡng máy lạnh ≤ ngưỡng quạt;
  firmware cũng tự giữ ngưỡng máy lạnh luôn cao hơn ngưỡng quạt ít nhất 1 °C.
- Khoảng trễ 1 °C để máy lạnh không bật/tắt liên tục khi nhiệt độ dao động quanh ngưỡng (máy nén dễ hỏng).
- Mất số đo DHT20: máy lạnh giữ nguyên trạng thái, quạt tắt (giống V5).
- Điều khiển trên web: Tổng quan → Điều khiển thiết bị → ô **Máy lạnh** (Bật / Tắt / Tự động), hoặc bấm máy lạnh trên Sơ đồ lớp.
  Tắt hệ thống (nút D9 hoặc web) thì máy lạnh tắt và không nhận lệnh bật.
- Điện năng: thêm “Công suất máy lạnh lớp thật (W)” (mặc định 1.000 W) trong Cài đặt; chỉ cộng giờ chạy khi máy lạnh đã nối dây.
- Trợ lý AI trả lời theo 2 mức: “nóng vừa → chỉ bật quạt”, “nóng cao → bật máy lạnh, tắt quạt”.

**Chưa nối dây.** Trong `ohstem/main.py` đặt `AC_PIN = None`, nên firmware chỉ tính trạng thái và báo lên web
(web ghi “chưa nối dây”), không xuất tín hiệu ra chân nào; sơ đồ chân V5 giữ nguyên. Khi lắp thật:
1. Chọn một chân còn trống (không trùng D3, D7, D9, D10, D12, D13, A0–A3) và đặt `AC_PIN = D4_PIN` (ví dụ).
2. Dùng **module relay 5 V có cách ly quang** để đóng/ngắt một máy lạnh mini hoặc quạt làm mát mô phỏng chạy điện áp thấp,
   hoặc **module phát hồng ngoại (IR)** để bật/tắt máy lạnh thật bằng tín hiệu remote (cần thêm code gửi mã IR).
3. **Không bao giờ nối trực tiếp điện 220 V vào mô hình hay YOLO UNO.** Máy lạnh thật trong lớp phải do thợ điện lắp
   qua CB/contactor đúng tải; học sinh chỉ điều khiển qua IR hoặc module đã được giáo viên kiểm tra.

Cơ sở dữ liệu: migration `0005_v6_ac.sql` chỉ THÊM 3 cột (`ac_mode`, `ac_on`, `ac_wired`) vào bảng `telemetry`.
Sao lưu D1 trước khi chạy như mục Triển khai. Mạch chưa nạp firmware mới vẫn đồng bộ bình thường (web để trống máy lạnh).

## Học tập tại nhà: đăng nhập học sinh và giáo viên (thêm 31/12/2026)
Vào web sẽ chọn **Học sinh**, **Giáo viên** hoặc xem trang lớp không cần đăng nhập. Trang mới: `/hoc-tap`. Không đổi phần cứng, chân nối hay firmware.

- Học sinh (dùng ở nhà): việc tối nay, bài học kèm nút Hiểu/Chưa hiểu, bài tập có lưu nháp khi mất mạng, học bù buổi vắng, hỏi giáo viên, hẹn gặp, báo điểm danh sai.
- Giáo viên: tổng kết phần chưa hiểu và câu làm sai, giao bài, in phiếu bài tập, trả lời câu hỏi, công cụ trên lớp, cấp PIN. Tài khoản giáo viên cũng điều khiển được thiết bị như quản trị viên.

Bật trên web thật (trong thư mục `worker`):
1. Sao lưu: `npx wrangler d1 export lhtm-db --remote --output backup.sql.bak`
2. `npm run db:remote` để thêm các bảng của `0007_lms.sql` (không sửa bảng cũ).
3. `npm run deploy`
4. Vào web, chọn Giáo viên, tên `admin`, mật khẩu quản trị hiện có. Mở **Tài khoản**, cấp PIN cho từng em và tạo tài khoản giáo viên. PIN chỉ hiện một lần; lần đăng nhập đầu phải đổi.

Bảo mật: PIN lưu dạng băm; sai 5 lần khóa 15 phút; học sinh tự thoát sau 60 phút không dùng; quyền kiểm tra ở máy chủ; đáp án chỉ gửi sau khi nộp; câu hỏi ẩn tên thì các bạn không nhận được tên, giáo viên vẫn thấy.

Giới hạn hiện nay: trang Học tập mới có tiếng Việt; danh sách lớp lấy từ `CLASS` trong `worker/src/index.js`; duyệt "em có đi học" chỉ bỏ gói học bù, không sửa sổ điểm danh gốc; chưa thử trên Cloudflare thật. Gia sư AI, ôn tập, nhận xét và nhóm học chưa làm.

Kiểm thử: `node --experimental-sqlite tests/test_lms.mjs` và `node --experimental-sqlite tests/test_lms_browser.mjs` (cần Playwright). Bản demo cho Netlify: chạy `python3 preview/build_preview.py`, sẽ tạo thêm `preview/hoc-tap.html`.

## Nhắn tin Zalo (thêm 31/12/2026)
Dùng Zalo Bot chính thức. Ai nhận tin gì:
- Giáo viên, quản trị: camera nghi có xô xát, cảnh báo cháy (mỗi loại cách nhau ít nhất 5 phút).
- Học sinh: có bài tập mới, giáo viên đã trả lời câu hỏi (không kèm nội dung).
- Phụ huynh: con vắng mặt, chỉ gửi khi giáo viên bấm **Báo phụ huynh** ở mục Tổng kết.

Cài đặt:
1. Trong Zalo, tìm **Zalo Bot Manager** và chọn Tạo bot; tên bắt đầu bằng "Bot". Zalo nhắn lại token.
2. Trong thư mục `worker`: `npm run db:remote` (migration `0009_zalo.sql`), `npx wrangler secret put ZALO_BOT_TOKEN`, `npm run deploy`. Không đưa token lên GitHub.
3. Đăng nhập `admin` ▸ Tài khoản ▸ **Nhận tin qua Zalo** ▸ Kết nối.
4. Mỗi người lấy mã trên web rồi nhắn cho bot. Mã của phụ huynh do giáo viên cấp, hạn 7 ngày. Nhắn **HUY** để dừng.

Gói miễn phí theo một nguồn tháng 12/2026: 50 người dùng mỗi bot, 3.000 tin mỗi tháng; xem lại trên trang của Zalo trước khi dùng. Kiểm thử: `node --experimental-sqlite tests/test_zalo.mjs` (máy chủ Zalo giả; chưa gửi tin thật).

## AI: điểm danh khuôn mặt và phát hiện bạo lực (thêm tháng 12/2026)

- Trang mới `/giam-sat.html` (nút **Mở Giám sát AI** trong mục Giám sát): chạy mô hình Teachable Machine/Colab bằng TensorFlow.js ngay trên máy giáo viên, chỉ gửi nhãn + độ tin cậy.
- API mới (cần đăng nhập): `POST /api/admin/ai-attendance`, `GET /api/admin/safety`, `POST /api/admin/safety/alert`, `POST /api/admin/safety/ack`. `/api/admin/status` có thêm `safety_open`.
- Migration `0006_ai_safety.sql` (chỉ thêm bảng `safety_alerts`).
- Hướng dẫn huấn luyện + notebook Colab: `ai_training/README_HUAN_LUYEN.md`.
- Kiểm thử: `node --experimental-sqlite tests/test_ai.mjs`.

### Giám sát bạo lực học đường (cập nhật 31/12/2026)
- Vào bằng mục **An toàn** trên menu, hoặc `/giam-sat`. Cần tài khoản giáo viên hoặc quản trị; học sinh không vào được.
- Cảnh báo khi nhãn `bao_luc` trung bình từ 80% trong 2 giây và ít nhất 70% số khung vượt ngưỡng. AI chỉ nghi ngờ, giáo viên kiểm tra rồi bấm **Đúng, đã xử lý** hoặc **Báo nhầm**.
- Trang đếm số cảnh báo đúng và báo nhầm trong 50 cảnh báo gần nhất. Số này không cho biết vụ việc AI bỏ sót; muốn có độ nhạy phải thử theo bảng trong `ai_training/README_HUAN_LUYEN.md`.
- Hai camera: **Camera AI OhStem ở cửa** điểm danh khuôn mặt như cũ (không đổi firmware hay chân nối); **camera IP trong lớp** phát hiện bạo lực và xem chỗ ngồi.
- Laptop chạy `ai_training/camera_ip_lop_hoc.py` cho camera trong lớp: gửi cảnh báo, sơ đồ chỗ ngồi và báo còn chạy mỗi phút (migration `0008_safety_camera.sql`, API `GET/POST /api/admin/seats`, `POST /api/admin/safety/heartbeat`).
- Mục **Vị trí trong lớp** đối chiếu người qua cửa với ô có người ngồi. Camera chỉ biết ô có người, không biết là ai. Ô có người ngồi ổn định 10 giây vẫn được ghi có mặt theo tên của ô.
- **Thử cảnh báo** phát chuỗi điểm số giả qua đúng bộ lọc để kiểm tra chuông và màn hình; trên web thật không ghi vào lịch sử.
- Chưa kèm mô hình: nhóm phải huấn luyện rồi đặt vào `worker/public/models/bao-luc/` hoặc dán link Teachable Machine.
- Luôn để trang hiện trên màn hình; trình duyệt chạy chậm hoặc dừng khi trang bị ẩn.
