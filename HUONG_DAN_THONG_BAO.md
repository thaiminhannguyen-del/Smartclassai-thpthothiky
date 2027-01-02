# Thông báo qua Zalo, Telegram và email

Cài kênh nào thì web dùng kênh đó; không cần đủ cả ba. Mỗi người tự bật kênh của mình ở **Tài khoản ▸ Nhận thông báo** và chọn loại tin cho từng kênh.

| Loại tin | Ai nhận | Khi nào |
|---|---|---|
| Kết quả điểm danh | Giáo viên, quản trị | Kết thúc phiên điểm danh (phiên không có ai thì không gửi) |
| Cảnh báo bất thường | Giáo viên, quản trị | Nghi xô xát, nguy cơ cháy (mỗi loại cách nhau ít nhất 5 phút), không khí kém (ít nhất 30 phút) |
| Con vắng mặt | Phụ huynh | Giáo viên bấm **Báo phụ huynh** ở mục Tổng kết |
| Bài mới, có trả lời | Học sinh | Ngay khi giáo viên giao bài hoặc trả lời |

## Lấy khóa

Thêm khóa ở Netlify ▸ **Project configuration** ▸ **Environment variables**. Không đưa khóa lên GitHub, không gửi cho ai.

### Telegram: `TELEGRAM_BOT_TOKEN`
1. Trong Telegram, tìm **@BotFather**, nhắn `/newbot`, đặt tên và tên người dùng (kết thúc bằng `bot`).
2. Chép token BotFather gửi lại.

### Zalo: `ZALO_BOT_TOKEN`
1. Mở **Zalo Bot Creator** bằng một trong các cách:
   - Điện thoại: mở https://zalo.me/s/botcreator, hoặc tìm tài khoản chính thức **Zalo Bot Manager** trong Zalo rồi chọn **Tạo bot** ở menu cuối khung chat.
   - Máy tính: mở https://bot.zaloplatforms.com/docs/create-bot và quét mã QR bằng Zalo.
2. Đặt tên bắt đầu bằng "Bot", viết vài câu mô tả, bấm **Tạo Bot**.
3. Chép token Zalo nhắn lại.

### Email: `MAIL_URL` và `MAIL_SECRET`
Thư gửi từ chính Gmail của bạn, qua Google Apps Script.
1. Đăng nhập Gmail dùng để gửi, mở https://script.google.com ▸ **Dự án mới**, xóa mã có sẵn, dán toàn bộ tệp `mail/Code.gs`, bấm Lưu.
2. Chọn hàm **caiDat** ▸ **Chạy** ▸ cấp quyền. Trong Nhật ký thực thi có dòng `MAIL_SECRET = ...`, chép phần sau dấu bằng.
3. **Triển khai ▸ Tùy chọn triển khai mới ▸ Ứng dụng web**: Thực thi với tư cách **Tôi**, Người có quyền truy cập **Bất kỳ ai**. Chép địa chỉ kết thúc bằng `/exec` làm `MAIL_URL`.

Gmail giới hạn số thư mỗi ngày; hàm `caiDat` in số thư còn lại.

## Bật
1. Sau khi thêm biến: Netlify ▸ **Deploys** ▸ **Trigger deploy**.
2. Đăng nhập `admin` ▸ Tài khoản ▸ **Nhận thông báo** ▸ bấm **Kết nối** ở kênh vừa cài.
3. Ở **Kênh của tôi**: Zalo và Telegram thì lấy mã rồi nhắn cho bot; email thì nhập địa chỉ và bấm Xác nhận trong thư. Bấm **Gửi tin thử**.

Dừng nhận: bấm trên web, nhắn **HUY** cho bot, hoặc mở liên kết cuối thư.

Kiểm thử: `node tests/test_notify.mjs` (Zalo, Telegram, Apps Script giả; chưa gửi tin thật).
