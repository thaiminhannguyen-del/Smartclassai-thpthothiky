# Mạch YOLO UNO số 2 – mạch an toàn và máy lạnh

Mạch 1 đã hết chân nên thêm mạch 2 cho các cảm biến, còi và quạt làm máy lạnh. **Dây và chân của mạch 1 giữ nguyên**, nhưng chương trình của mạch 1 có thay đổi, nên **phải nạp lại cả hai mạch**.

## Hai mạch nói chuyện với nhau thế nào

Không nối dây giữa hai mạch. Chúng gửi số liệu cho nhau mỗi giây qua cùng mạng Wi-Fi (UDP, cổng 50505), **không cần Internet**. Riêng tin "có lửa" và "hết lửa" được gửi ngay.

| Tình huống | Mạch 2 | Mạch 1 | Web |
|---|---|---|---|
| Có lửa | còi kêu liên tục đến khi hết lửa 3 giây | mở cửa (D13) ngay và giữ mở, màn hình hiện `!!! CO CHAY !!!` | báo CHÁY, nhắn Zalo nếu đã bật |
| Hết lửa | còi im | chờ 30 giây không thấy lửa lại rồi đóng cửa | hết báo cháy |
| Lớp ồn khoảng 5 giây | còi bíp đều 0,5 giây, nghỉ 1 giây, lặp lại đến khi lớp trật tự hơn | màn hình luân phiên hiện độ ồn | hiện mức ồn |
| Nóng tới ngưỡng máy lạnh (mặc định 33 °C) | quạt máy lạnh chạy | đo nhiệt độ, ra lệnh, tắt quạt thường | hiện máy lạnh đang bật |
| Không khí kém | gửi số đo | màn hình luân phiên hiện không khí | dải báo "mở cửa sổ" và một dòng trong lịch sử cảnh báo |

- Còi kêu tại mạch 2, không cần Wi-Fi. **Mở cửa thì cần cả hai mạch vào cùng một mạng Wi-Fi.**
- Một số Wi-Fi trường chặn máy này nói với máy kia (client isolation). Khi đó mạch 1 nhận tin lửa qua web, cần Internet và chậm hơn vài giây. Dùng bộ phát Wi-Fi riêng cho mô hình là chắc nhất.
- Mỗi lần gửi web, mạch bị chặn một lúc. Nếu mạng chậm thì cửa có thể mở trễ vài giây. Hãy đo thời gian thật rồi mới ghi vào báo cáo.
- Trong lúc có lửa, thẻ RFID, web hay nút tắt hệ thống đều không đóng được cửa. Mạch 2 mất liên lạc giữa chừng thì cửa vẫn mở.
- Tin giữa hai mạch có chữ ký làm từ `DEVICE_TOKEN`, nên hai mạch phải dùng chung khóa này.
- Cảm biến lửa báo nhầm thì cửa cũng mở. Đừng để nắng chiếu thẳng vào cảm biến.

![Sơ đồ cắm dây](ohstem/so_do_mach_2.svg)

## Cắm dây

Cổng ghi đúng như chữ in trên mạch. Hàng vàng là cổng A, hàng trắng là cổng D.

| Module (mã OhStem) | Cổng trên mạch | Chân trong chương trình | Đọc gì |
|---|---|---|---|
| Chất lượng không khí MQ-135 (OHA0031) | vàng **A1-A0** | A0 | 0–100 %, càng cao càng kém |
| Cảm biến âm thanh (OHA0025) | vàng **A2-A1** | A1 | 0–100 %, độ ồn |
| Cảm biến lửa (OHA0047) | trắng **D4-D3** | D3 | có lửa = 0 (đo trên mạch thật: không lửa = 1) |
| Còi báo (OHA0230) | trắng **D6-D5** | D5 | PWM 2,5 kHz |
| Quạt mini làm **máy lạnh** (OHA0087) | trắng **D8-D7** | D7 | bật/tắt |
| Khói/gas MQ-2, **chưa có** | vàng **A3-A2**, để trống | tắt (`None`) | 0–100 % |

Khi có MQ-2: cắm vào cổng A3-A2, đổi `SMOKE_PIN = None` thành `SMOKE_PIN = A2_PIN` rồi nạp lại.

- Chọn cổng theo tài liệu OhStem cho Yolo UNO: [MQ-135 và âm thanh](https://docs.ohstem.vn/en/latest/yolo_uno/thanh_pho_thong_minhyolouno/bai-6.html),
  [lửa](https://docs.ohstem.vn/en/latest/yolo_uno/yolo_uno_khoi_lenh/cam_bien/lua.html), [còi](https://docs.ohstem.vn/en/latest/yolo_uno/yolo_uno_khoi_lenh/cam_bien/coi_bao.html).
- Cắm, rút dây khi đã ngắt nguồn. Mạch 2 cần nguồn riêng (USB-C, hoặc jack DC 6–12 V như chữ in trên mạch).
- Dùng module OhStem 3,3 V. Module MQ 5 V của hãng khác có thể đưa quá 3,3 V vào chân A: không cắm thẳng.
- Chưa có cảm biến nào thì đổi chân đó thành `None` ở đầu `ohstem/main_mach_2.py`. Để chân trống mà vẫn bật sẽ đọc ra số rác và có thể báo động giả.

## Cập nhật web trước, nạp mạch sau

Web, máy chủ và dữ liệu chạy trên Netlify: làm theo [HUONG_DAN_NETLIFY.md](HUONG_DAN_NETLIFY.md) trước.
Khóa `DEVICE_TOKEN` trong hai mạch phải giống hệt biến `DEVICE_TOKEN` trên Netlify. Serial báo lỗi 401 nghĩa là khóa không khớp.
Hai mạch gửi số đo về địa chỉ `WEB_URL` ở đầu chương trình.

Sau đó mở `ohstem/main_mach_2.py` trong OhStem App, điền `WIFI_SSID`, `WIFI_PASSWORD`, `DEVICE_TOKEN` (**giống mạch 1**), rồi nạp vào **mạch 2**.
Giữ nguyên `DEVICE_ID = 'lhtm-yolo-uno-2'`.

Làm tương tự với `ohstem/main.py` cho **mạch 1**: chép lại Wi-Fi, khóa và các cài đặt riêng ở đầu file cũ (ví dụ phần camera) rồi nạp. Không đổi dây.

Thử: cho mạch 2 thấy lửa, cửa phải mở và còi kêu. Sau đó rút dây Internet của bộ phát (vẫn để Wi-Fi) và thử lại: cửa vẫn phải mở. Serial của mạch 2 in `Mach 1:` kèm số đo là đã liên lạc được, `None` là chưa.

## Còi và đèn

| Tình huống | Còi | Đèn RGB trên mạch |
|---|---|---|
| Mới bật, MQ đang nóng lên (60 giây) | im (cảm biến lửa vẫn hoạt động) | xanh dương |
| Bình thường | im | xanh lá |
| Có lửa | **kêu liên tục** đến khi hết lửa | đỏ |
| Lớp ồn | bíp đều mỗi 1,5 giây đến khi trật tự hơn (mạch nghe lớp trong khoảng nghỉ; thôi kêu khi độ ồn thấp hơn ngưỡng 10 %) | xanh lá |
| Chỉ có khói, hoặc chỉ nhiệt độ tăng nhanh (từ mạch 1) | bíp ngắn mỗi 3 giây | vàng |
| Khói và nhiệt độ tăng nhanh cùng lúc | kêu dồn dập | đỏ |

Giáo viên đăng nhập, vào **Cảnh báo** để "Tắt còi 2 phút" hoặc "Thử còi 2 giây". Hết 2 phút mà vẫn còn nguy hiểm, hoặc tình hình nặng hơn, còi kêu lại.
**Đang có lửa thì không tắt còi được từ web.** Giờ hoạt động nhóm có thể dùng "Tắt còi 2 phút".

**Còi nhắc trật tự** có ô riêng ở trang **Tổng quan** (cần đăng nhập): kéo thanh để chỉnh mức ồn làm còi kêu, hoặc bấm **Tắt (giờ ra chơi)** để tắt hẳn đến khi bật lại. Tắt nhắc ồn không ảnh hưởng còi báo lửa. Mạch vừa khởi động thì mặc định là bật cho đến khi nhận được cài đặt từ web.

## Quạt làm máy lạnh

Cảm biến nhiệt độ nằm ở mạch 1, nên **mạch 1 quyết định, mạch 2 làm theo**: tự động theo nhiệt độ, bấm tay trên web, hoặc hẹn giờ.

- Quạt thường chạy khi nhiệt độ trên 30 °C. Từ 33 °C thì quạt máy lạnh chạy và quạt thường tắt. Xuống dưới 32 °C thì đổi lại. Hai ngưỡng chỉnh trên web.
- Có lửa thì quạt máy lạnh tắt ngay. Mất liên lạc với mạch 1 quá 30 giây cũng tắt.
- Không cắm quạt thì đổi `AC_PIN = None`; khi đó quạt thường vẫn chạy lúc nóng trên 33 °C.
- Đây là quạt mô phỏng máy lạnh. **Không nối 220 V vào mạch.**

Thử: trên web, ô **Máy lạnh**, bấm **Bật**. Serial của mạch 2 phải in `May lanh: BAT`.

## Ngưỡng và hẹn giờ trên web

Đăng nhập rồi mở trang **Tổng quan**, phần **Điều khiển thiết bị**. Mỗi thiết bị có thanh chỉnh ngưỡng ngay bên dưới, kèm số đang đo. Cảm biến lửa chỉ báo có hoặc không nên không có ngưỡng trên web; độ nhạy vặn trên module nếu có biến trở.

**Hẹn giờ tự động** đặt được cho đèn, quạt, máy lạnh, còi nhắc trật tự, điểm danh và cả hệ thống. Web gửi lệnh khi tới giờ nên mạch cần có Internet; nếu mất mạng thì làm bù khi có mạng lại trong 30 phút. Bật/tắt theo hẹn giờ sẽ chuyển thiết bị sang Thủ công; muốn trả về tự động thì thêm một hẹn giờ "Về tự động theo ngưỡng". Cửa và còi báo lửa không hẹn giờ được.

## Chỉnh ngưỡng bằng số đo thật

Ngưỡng có sẵn (khói 40 %, không khí 35 %, ồn 20/40 %) chỉ là điểm bắt đầu. Mạch in số đo ra Serial mỗi 5 giây.

1. MQ mới mua nên cắm điện liên tục khoảng 24–48 giờ trước khi lấy số liệu cho báo cáo.
2. Ghi số khói khi không khí sạch trong 5 phút, rồi đặt ngưỡng cao hơn số lớn nhất khoảng 15 %. Chỉnh ở web, mục **Cài đặt**.
3. **Bắt buộc thử bằng lửa thật** sau khi nạp: bật lửa cách cảm biến 30–50 cm, có giáo viên bên cạnh, xa giấy và rèm. Serial phải in `Chan lua D3 doi: 1 -> 0`, rồi `Lua: True`. Nếu số ở chân D3 có đổi mà vẫn `Lua: False` thì đổi `FLAME_ON_VALUE = 1`. Nếu số không đổi thì xem lại dây, cổng D4-D3, và vặn biến trở trên module nếu có.
4. Mở nguồn mạch 2, còi bíp một tiếng ngắn là còn tốt. Còi dùng tín hiệu PWM 2,5 kHz (`BUZZER_HZ`). Không nghe bíp thì xem lại cổng D6-D5.

## Nói đúng trong báo cáo

- MQ-135 và cảm biến âm thanh cho **phần trăm**, không phải ppm CO₂ hay dB. Muốn ghi ppm hoặc dB phải có máy đo chuẩn để đối chiếu.
- Ánh nắng mạnh có thể làm cảm biến lửa báo nhầm; cồn, nước hoa, keo xịt làm MQ-2 tăng. Theo yêu cầu an toàn, chỉ cần thấy lửa là báo cháy và mở cửa, nên phải thử kỹ chỗ đặt cảm biến lửa.
- Hiện **chưa có cảm biến khói**, nên đừng ghi là hệ thống phát hiện khói. Cháy âm ỉ chưa có ngọn lửa sẽ không được phát hiện.
- Đây là mô hình học tập, không thay thế hệ thống PCCC đạt chuẩn.

Kiểm thử: `python tests/test_boards_web.py` (hai mạch với mã máy chủ thật), `python tests/test_two_boards.py`, `python tests/test_device_board2.py` và `node --experimental-sqlite tests/test_board2.mjs` (phần cứng giả lập; **chưa chạy trên mạch thật**).
