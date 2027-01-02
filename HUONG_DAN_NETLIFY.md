# Web và máy chủ chạy trên Netlify

Giao diện, máy chủ API và dữ liệu đều nằm ở https://smartclassai-thpthothiky.netlify.app. **Không còn dùng Cloudflare Worker và D1.**

| Phần | Trước | Bây giờ |
|---|---|---|
| Giao diện | Worker Assets | Netlify, thư mục `dist/` (build chép từ `worker/public`) |
| API `/api/*` | Cloudflare Worker | Netlify Function `netlify/functions/api.mjs`, chạy lại đúng mã trong `worker/src` |
| Dữ liệu | Cloudflare D1 | một tệp SQLite trong Netlify Blobs, tự tạo ở lần gọi đầu, tự sao lưu mỗi ngày và giữ 14 bản |
| Bản demo số liệu giả | trang chủ Netlify | `/demo/` |

## Bật lần đầu (làm theo thứ tự)

1. Netlify ▸ project **smartclassai-thpthothiky** ▸ **Project configuration** ▸ **Environment variables**, thêm:

   | Tên | Giá trị |
   |---|---|
   | `ADMIN_PASSWORD` | mật khẩu quản trị, tự đặt, nên dài từ 12 ký tự |
   | `DEVICE_TOKEN` | **giống hệt** dòng `DEVICE_TOKEN` trong chương trình của hai mạch |

   Tùy chọn: `ZALO_BOT_TOKEN`, `TELEGRAM_BOT_TOKEN`, `MAIL_URL`, `MAIL_SECRET` (thông báo, xem `HUONG_DAN_THONG_BAO.md`), `CAMERA_PUBLIC_URL`. Không đưa các giá trị này lên GitHub.
2. Merge pull request vào `main`. Netlify tự đăng bản mới. Thêm hoặc đổi biến sau khi đăng thì phải bấm **Trigger deploy** một lần.
3. Mở `https://smartclassai-thpthothiky.netlify.app/api/health`. Thấy `"ok":true` là xong. Mục nào `false` là còn thiếu mục đó.
4. Nạp lại **cả hai mạch** (`ohstem/main.py`, `ohstem/main_mach_2.py`). Địa chỉ nằm ở dòng `WEB_URL`. Serial in `HTTPS sync OK` là mạch 1 đã gửi được; `Web HTTP 401` là sai khóa, `Web HTTP 503` là thiếu biến môi trường.
   Không vào được Wi-Fi thì Serial in lý do (sai mật khẩu, không thấy Wi-Fi) và danh sách Wi-Fi mạch nhìn thấy. Mạch chỉ bắt được Wi-Fi 2,4 GHz.

Dữ liệu cũ trên Cloudflare **không tự chuyển sang**: điểm danh, tài khoản học sinh và cài đặt bắt đầu lại từ đầu. Muốn giữ lịch sử thì xuất Excel từ web cũ trước khi tắt.

## Nhịp gửi và hạn mức Netlify

- Có người mở web, có lệnh hoặc có báo động: mạch gửi mỗi 3,5 giây. Không ai xem: 12 giây. Có lửa thì mạch 2 vẫn gửi ngay.
- Khi Wi-Fi chặn hai mạch nói trực tiếp, mạch luôn gửi nhanh để tin lửa không bị chậm.
- Gói Free có 300 credit mỗi tháng (tính đến 1/2027): mỗi lần đăng bản chính tốn 15, hàm chạy 10 credit mỗi GB-giờ, 2 credit mỗi 10.000 lượt gọi. **Hết credit thì mọi trang trong cùng tài khoản Netlify bị tạm dừng đến chu kỳ sau.**
- Ước tính với mỗi lượt gọi 0,25 giây: khoảng 0,5 credit mỗi giờ khi không ai xem, 2,5 credit mỗi giờ khi có người xem. **Rút điện hai mạch khi hết giờ học.** Xem số thật ở Netlify ▸ Billing sau ngày đầu.
- Nguồn: https://docs.netlify.com/manage/billing/billing-for-credit-based-plans/how-credits-work/

## Khác so với trước

- Trợ lý AI trả lời theo luật cố định từ số đo thật (Workers AI là dịch vụ riêng của Cloudflare).
- Chương trình camera IP: dùng `--web https://smartclassai-thpthothiky.netlify.app`.
- Bản xem trước của pull request dùng kho dữ liệu riêng, không đụng dữ liệu thật.

## Kiểm thử

```
npm install
npm test
python tests/test_boards_web.py     # hai firmware với máy chủ Netlify giả lập
```
Chưa thử với mạch YOLO UNO thật.
