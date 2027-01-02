# Mạch YOLO UNO số 2 – mạch an toàn

Mạch 1 đã hết chân nên thêm mạch 2 cho 4 cảm biến và còi. **Dây và chân của mạch 1 giữ nguyên.** Hai mạch không nối dây với nhau:
mỗi mạch tự vào Wi-Fi và gửi số đo lên cùng một web. Còi kêu ngay tại mạch 2, không cần Wi-Fi.

![Sơ đồ cắm dây](ohstem/so_do_mach_2.svg)

## Cắm dây

Cổng ghi đúng như chữ in trên mạch. Hàng vàng là cổng A, hàng trắng là cổng D.

| Module (mã OhStem) | Cổng trên mạch | Chân trong chương trình | Đọc gì |
|---|---|---|---|
| Chất lượng không khí MQ-135 (OHA0031) | vàng **A1-A0** | A0 | 0–100 %, càng cao càng kém |
| Cảm biến âm thanh (OHA0025) | vàng **A2-A1** | A1 | 0–100 %, độ ồn |
| Cảm biến lửa (OHA0047) | trắng **D4-D3** | D3 | có lửa = 1 |
| Còi báo (OHA0230) | trắng **D6-D5** | D5 | bật/tắt |
| Khói/gas MQ-2, **chưa có** | vàng **A3-A2**, để trống | tắt (`None`) | 0–100 % |

Khi có MQ-2: cắm vào cổng A3-A2, đổi `SMOKE_PIN = None` thành `SMOKE_PIN = A2_PIN` rồi nạp lại.

- Chọn cổng theo tài liệu OhStem cho Yolo UNO: [MQ-135 và âm thanh](https://docs.ohstem.vn/en/latest/yolo_uno/thanh_pho_thong_minhyolouno/bai-6.html),
  [lửa](https://docs.ohstem.vn/en/latest/yolo_uno/yolo_uno_khoi_lenh/cam_bien/lua.html), [còi](https://docs.ohstem.vn/en/latest/yolo_uno/yolo_uno_khoi_lenh/cam_bien/coi_bao.html).
- Cắm, rút dây khi đã ngắt nguồn. Mạch 2 cần nguồn riêng (USB-C, hoặc jack DC 6–12 V như chữ in trên mạch).
- Dùng module OhStem 3,3 V. Module MQ 5 V của hãng khác có thể đưa quá 3,3 V vào chân A: không cắm thẳng.
- Chưa có cảm biến nào thì đổi chân đó thành `None` ở đầu `ohstem/main_mach_2.py`. Để chân trống mà vẫn bật sẽ đọc ra số rác và có thể báo động giả.

## Cập nhật web trước, nạp mạch sau

Trong thư mục `worker/`:

```powershell
npx.cmd wrangler d1 export DB --remote --output=../truoc-mach-2.sql --config wrangler.jsonc
npx.cmd wrangler d1 migrations apply DB --remote --config wrangler.jsonc
npx.cmd wrangler deploy --config wrangler.jsonc --keep-vars
```

Migration `0010_board2_safety.sql` chỉ thêm cột. Phải chạy trước khi deploy.

Sau đó mở `ohstem/main_mach_2.py` trong OhStem App, điền `WIFI_SSID`, `WIFI_PASSWORD`, `DEVICE_TOKEN` (**giống mạch 1**), rồi nạp vào **mạch 2**.
Giữ nguyên `DEVICE_ID = 'lhtm-yolo-uno-2'`. Mạch 1 không cần nạp lại.

## Còi và đèn

| Tình huống | Còi | Đèn RGB trên mạch |
|---|---|---|
| Mới bật, MQ đang nóng lên (60 giây) | im (cảm biến lửa vẫn hoạt động) | xanh dương |
| Bình thường | im | xanh lá |
| 1 dấu hiệu: lửa, hoặc khói, hoặc nhiệt độ tăng nhanh (từ mạch 1) | bíp ngắn mỗi 3 giây | vàng |
| 2 dấu hiệu trở lên | kêu dồn dập | đỏ |
| Chưa có MQ-2: lửa kéo dài trên 5 giây | kêu dồn dập | đỏ |

Giáo viên đăng nhập, vào **Cảnh báo** để "Tắt còi 2 phút" hoặc "Thử còi 2 giây". Hết 2 phút mà vẫn còn nguy hiểm, hoặc tình hình nặng hơn, còi kêu lại.

## Chỉnh ngưỡng bằng số đo thật

Ngưỡng có sẵn (khói 40 %, không khí 35 %, ồn 20/40 %) chỉ là điểm bắt đầu. Mạch in số đo ra Serial mỗi 5 giây.

1. MQ mới mua nên cắm điện liên tục khoảng 24–48 giờ trước khi lấy số liệu cho báo cáo.
2. Ghi số khói khi không khí sạch trong 5 phút, rồi đặt ngưỡng cao hơn số lớn nhất khoảng 15 %. Chỉnh ở web, mục **Cài đặt**.
3. Thử lửa bằng bật lửa cách cảm biến 30–50 cm, **có giáo viên bên cạnh**, xa giấy và rèm. Nếu lúc bình thường web báo "CÓ LỬA" thì đổi `FLAME_ON_VALUE = 0`.
4. Bấm "Thử còi". Nếu còi chỉ "tách" một tiếng thì đổi `BUZZER_PWM = True`.

## Nói đúng trong báo cáo

- MQ-135 và cảm biến âm thanh cho **phần trăm**, không phải ppm CO₂ hay dB. Muốn ghi ppm hoặc dB phải có máy đo chuẩn để đối chiếu.
- Ánh nắng mạnh có thể làm cảm biến lửa báo nhầm; cồn, nước hoa, keo xịt làm MQ-2 tăng. Vì vậy cần 2 dấu hiệu mới báo cháy.
- Hiện **chưa có cảm biến khói**, nên đừng ghi là hệ thống phát hiện khói. Cháy âm ỉ chưa có ngọn lửa sẽ không được phát hiện.
- Đây là mô hình học tập, không thay thế hệ thống PCCC đạt chuẩn.

Kiểm thử: `python tests/test_device_board2.py` và `node --experimental-sqlite tests/test_board2.mjs` (phần cứng giả lập; **chưa chạy trên mạch thật**).
