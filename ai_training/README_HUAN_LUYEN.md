# Huấn luyện AI: điểm danh khuôn mặt và phát hiện bạo lực học đường

Tài liệu này hướng dẫn nhóm **thu thập dữ liệu, huấn luyện, đưa lên website và đo độ chính xác** cho 2 mô hình AI của Smart Class AI.

| | Điểm danh khuôn mặt | Phát hiện bạo lực |
|---|---|---|
| Nhãn | 10 học sinh + `nguoi_la` + `khong_co_ai` | `bao_luc`, `binh_thuong` |
| Chạy ở đâu | Camera AI OhStem V2 (đã có trong firmware) **hoặc** trang Giám sát AI | Trang Giám sát AI (webcam, điện thoại, camera IP qua OBS) **hoặc** lớp `bao_luc` trên Camera AI OhStem (mục 3.2) |
| Huấn luyện | Teachable Machine (dễ) hoặc notebook Colab (có báo cáo số liệu) | Notebook Colab (dữ liệu công khai + tự quay) hoặc Teachable Machine |
| Gửi lên máy chủ | nhãn + độ tin cậy, **không gửi ảnh** | nhãn + độ tin cậy + thời lượng, **không gửi ảnh/video** |

Các file trong thư mục này:

* `SCAI_huan_luyen_AI.ipynb`: notebook Google Colab, mở bằng Colab rồi chạy lần lượt (đã nhúng sẵn công cụ).
* `scai_train.py`: công cụ huấn luyện (MobileNetV2, chia train/test theo buổi quay, xuất TensorFlow.js, viết báo cáo).
* `build_notebook.py`: tạo lại notebook sau khi sửa `scai_train.py`.
* `camera_ip_bao_luc.py`: chạy phát hiện bạo lực trực tiếp từ camera IP (RTSP) trên laptop, gửi cảnh báo lên web.
* `camera_ip_lop_hoc.py`: một camera IP vừa điểm danh theo vị trí chỗ ngồi, vừa phát hiện bạo lực.

---

## 0. Quy tắc an toàn và quyền riêng tư (đọc trước)

1. **Xin đồng ý bằng văn bản** của học sinh (và phụ huynh) trước khi chụp ảnh khuôn mặt. Ai không đồng ý thì dùng thẻ RFID.
2. **Không đưa ảnh khuôn mặt lên GitHub** hoặc nơi công khai. Dữ liệu chỉ để trong Google Drive riêng của nhóm, xóa sau khi xong dự án.
3. Video "bạo lực" do nhóm **tự diễn, có giáo viên giám sát**: xô đẩy nhẹ, giằng co, giơ tay dọa. Không đánh thật, không quay cảnh bắt nạt có thật.
4. AI chỉ **báo cho giáo viên đến kiểm tra**, không tự kết luận ai có lỗi. Cảnh báo nói về *một cảnh* trong lớp, không gắn với tên học sinh.
5. Hệ thống không ghi hình. Mô hình chạy trên máy tính của giáo viên, máy chủ chỉ nhận nhãn và độ tin cậy.

---

## 1. Điểm danh khuôn mặt

### 1.1 Nhãn (phải viết đúng từng chữ)

`chi_kien`, `gia_hung`, `hao_nam`, `the_phat`, `hoang_thinh`, `thien_kim`, `kha_uyen`, `thanh_nguyen`, `khanh_ngoc`, `thanh_tan`

và thêm 2 lớp "nền" để AI biết khi nào **không** phải học sinh trong lớp:

* `nguoi_la`: người ngoài (giáo viên, bạn lớp khác, có đồng ý). Nếu thiếu lớp này, AI sẽ cố gán người lạ thành 1 trong 10 bạn.
* `khong_co_ai`: khung hình trống (bàn ghế, bảng, cửa).

Firmware và website tự bỏ qua 2 nhãn này, chỉ điểm danh 10 nhãn học sinh khi độ tin cậy ≥ 90%.

### 1.2 Thu thập ảnh

* Mỗi bạn **≥ 150 ảnh**, chia **≥ 3 buổi** khác nhau (mỗi buổi 1 thư mục con `buoi1/`, `buoi2/`…).
* Thay đổi: ánh sáng (đèn bật/tắt, sáng/chiều), khoảng cách 0,5–1,5 m, quay nhẹ đầu trái/phải, đeo/không đeo kính, khẩu trang (nếu lớp hay đeo).
* Quay **đúng vị trí đặt camera thật** trong mô hình lớp học.
* Cách nhanh: quay video 20–30 giây mỗi buổi rồi để công cụ tự cắt khung hình (đặt file `.mp4` trong thư mục của bạn đó).

### 1.3 Cách A: Teachable Machine (dùng được cho Camera AI OhStem)

1. Vào <https://teachablemachine.withgoogle.com/> ▸ **Get Started** ▸ **Image Project** ▸ **Standard image model**.
2. Tạo 12 lớp, đặt tên đúng như mục 1.1, rồi **Hold to Record** hoặc **Upload** ảnh cho từng lớp.
3. **Train Model** ▸ **Export Model** ▸ **Upload my model** ▸ copy link.
4. Dán link vào:
   * trang cấu hình của **Camera AI OhStem** (theo [hướng dẫn OhStem](https://docs.ohstem.vn/en/latest/yolo_uno/thung-rac-thong-minh-yolo-uno/cau-hinh-camera.html)), đặt độ chính xác 90. Trên YOLO UNO đặt `CAMERA_MODE = 'uart'` nếu camera đã nối D5/D6 (không đổi dây); **hoặc**
   * trang **Giám sát AI ▸ Điểm danh khuôn mặt** trên website (dùng webcam laptop).

### 1.4 Cách B: Colab (có báo cáo độ chính xác cho KHKT)

1. Đưa ảnh vào Google Drive theo cấu trúc `SCAI_du_lieu/diem_danh/<nhãn>/<buổi>/*.jpg`.
2. Mở `SCAI_huan_luyen_AI.ipynb` bằng Google Colab, chọn GPU T4, chạy mục 1, 2, 3.
3. Kết quả: `report.md` (độ chính xác, precision/recall từng bạn), `confusion.png`, thư mục `web_model/`.

Công cụ chia **train/test theo buổi chụp**: ảnh kiểm tra là của buổi AI chưa từng thấy, nên con số trung thực hơn cách chia ngẫu nhiên.

---

## 2. Phát hiện bạo lực học đường

### 2.1 Dữ liệu

* **Công khai**: *Real Life Violence Situations* (Kaggle, khoảng 1.000 video bạo lực + 1.000 video bình thường). Notebook tự tải về; nhóm cần đọc điều khoản sử dụng trên trang Kaggle và trích nguồn trong báo cáo.
* **Tự quay trong mô hình lớp** (rất quan trọng vì góc camera khác hẳn video ngoài đời):
  * `bao_luc/`: khoảng 30 video × 10 giây: xô đẩy, giằng co, túm áo, giơ tay dọa, đẩy ngã lên nệm (diễn an toàn).
  * `binh_thuong/`: khoảng 60 video × 10 giây, gồm các cảnh **dễ nhầm**: đập tay, khoác vai, ôm bạn, chạy đuổi vui, tập thể dục, giơ tay phát biểu, đi lại, cúi nhặt đồ. Có những cảnh này thì AI ít báo động giả hơn.
  * Quay nhiều góc, nhiều mức ánh sáng, nhiều nhóm bạn khác nhau.

### 2.2 Huấn luyện

Chạy mục 4 của notebook (khoảng 15–30 phút với GPU T4). Mỗi video lấy 8 khung hình. Video dùng để kiểm tra không bao giờ xuất hiện khi học.

`report.md` có thêm 2 chỉ số quan trọng:

* **Bỏ sót bạo lực** (có xô xát nhưng AI nói bình thường): càng thấp càng tốt.
* **Báo động giả** (bình thường nhưng AI báo bạo lực): càng thấp càng tốt.

### 2.3 Cách website quyết định cảnh báo

Một khung hình đơn lẻ dễ sai (người bị nhòe, che khuất). Trang Giám sát AI chỉ cảnh báo khi:

* trong **2 giây** gần nhất, xác suất `bao_luc` trung bình **≥ 80%**, và
* **≥ 70%** số khung hình trong 2 giây đó vượt 80%,
* sau mỗi cảnh báo, chờ ít nhất **30 giây** mới cảnh báo lại.

Khi cảnh báo: trang kêu 3 tiếng bíp, hiện khung đỏ, máy chủ ghi vào nhật ký, trang chính hiện thông báo đỏ "Camera AI nghi có xô xát / bạo lực". Giáo viên bấm **"Đúng, đã xử lý"** hoặc **"Báo nhầm"**; số lần báo nhầm dùng để tính độ chính xác thực tế.

---

## 3. Đưa lên website

1. Áp dụng bảng mới (chỉ thêm bảng `safety_alerts`, không đổi dữ liệu cũ). Sao lưu trước:
   ```powershell
   cd worker
   npx.cmd wrangler d1 export DB --remote --output=../backup-truoc-ai.sql --config wrangler.jsonc
   npx.cmd wrangler d1 migrations apply DB --remote --config wrangler.jsonc
   ```
2. Mô hình bạo lực: giải nén `out_bao_luc_web_model.zip` vào `worker/public/models/bao-luc/`.
   Mô hình điểm danh: dùng link Teachable Machine, hoặc giải nén vào `worker/public/models/diem-danh/` (thư mục này đã được `.gitignore`, không lên GitHub).
3. `npx.cmd wrangler deploy --config wrangler.jsonc --keep-vars`
4. Đăng nhập trang chính ▸ **Giám sát** ▸ **Mở Giám sát AI** (hoặc vào `/giam-sat.html`).
   * **Điểm danh**: mở phiên ở trang Sĩ số ▸ nhập link mô hình ▸ **Tải mô hình** ▸ **Bật camera + AI**. Mỗi bạn đứng trước camera khoảng 1,5 giây.
   * **Bạo lực**: chọn tab Phát hiện bạo lực ▸ nhập `/models/bao-luc/` ▸ Tải ▸ Bật camera. Để tab mở (có thể thu nhỏ cửa sổ, nhưng đừng đóng tab).

### 3.1 Dùng camera khác (camera IP, điện thoại, webcam USB)

Trang Giám sát AI nhận **bất kỳ camera nào mà máy tính nhìn thấy như một webcam** (chọn ở ô "Camera"):

* **Webcam USB / webcam laptop**: cắm vào là dùng được.
* **Điện thoại**: cài DroidCam hoặc Iriun (điện thoại + máy tính) để điện thoại thành webcam.
* **Camera IP** (Imou, Ezviz, TP-Link Tapo, Hikvision…): trình duyệt **không đọc trực tiếp link RTSP**, nên đi qua OBS Studio (miễn phí):
  1. Bật RTSP trong ứng dụng của camera, lấy link dạng `rtsp://user:matkhau@192.168.1.20:554/stream1` (mỗi hãng một dạng, tìm "RTSP URL + tên hãng"). Máy tính và camera phải cùng mạng Wi-Fi/LAN.
  2. Mở OBS ▸ Sources ▸ **+** ▸ **Media Source** ▸ bỏ chọn "Local File" ▸ dán link RTSP vào ô Input ▸ OK.
  3. Bấm **Start Virtual Camera** (góc phải dưới).
  4. Tải lại trang Giám sát AI ▸ ô Camera chọn **OBS Virtual Camera** ▸ Bật camera + AI.

  **Cách 2 (không cần OBS, không cần mở trình duyệt): chạy chương trình Python `camera_ip_bao_luc.py`** trên laptop:
  ```powershell
  pip install tensorflow tf_keras opencv-python
  python camera_ip_bao_luc.py --camera "rtsp://user:matkhau@192.168.1.20:554/stream1" --model out_bao_luc --web https://<website> --show
  ```
  `--model` là thư mục tải từ Colab (có `model.h5`) hoặc thư mục Teachable Machine ▸ Export ▸ Tensorflow ▸ **Keras** (có `keras_model.h5` + `labels.txt`). Chương trình hỏi mật khẩu quản trị, tự kết nối lại khi camera rớt mạng, kêu bíp và gửi cảnh báo lên web (banner đỏ + nhật ký), không lưu hình. Bỏ `--web` để chỉ chạy thử tại máy; dùng `--camera 0` để thử bằng webcam.

  Mật khẩu camera chỉ nằm trong OBS trên máy giáo viên, không đưa lên website. Camera IP chỉ truyền hình ảnh; **AI vẫn chạy trên máy tính**, nên máy tính phải bật và để mở tab Giám sát AI.

Nên đặt camera **cao, nhìn bao quát lớp**, giống góc đã quay video huấn luyện. Nếu góc camera khác nhiều so với lúc quay dữ liệu, AI sẽ kém chính xác; khi đó quay thêm video `bao_luc`/`binh_thuong` từ chính camera này rồi huấn luyện lại.

### 3.2 Camera IP: điểm danh theo vị trí chỗ ngồi + phát hiện bạo lực

Chương trình `camera_ip_lop_hoc.py` cho **một camera IP nhìn bao quát lớp** làm cả 2 việc:

* **Điểm danh theo chỗ ngồi**: vẽ ô chỗ ngồi của từng bạn lên hình camera (1 lần). YOLOv8 (có sẵn, **không cần huấn luyện**) tìm người mỗi giây; ô có người ngồi ổn định ≥ 90% thời gian trong 10 giây thì bạn của ô đó được ghi có mặt trong phiên đang mở. Chương trình in danh sách chỗ trống.
* **Phát hiện bạo lực**: như `camera_ip_bao_luc.py` (thêm `--model`).

```powershell
pip install tensorflow tf_keras opencv-python ultralytics
# 1) Vẽ chỗ ngồi: kéo chuột từng ô (bàn + ghế của 1 bạn), Enter sau mỗi ô, Esc khi xong, rồi gõ nhãn
python camera_ip_lop_hoc.py --camera "rtsp://..." --setup-seats cho_ngoi.json
# 2) Trong giờ học (mở phiên ở trang Sĩ số trước)
python camera_ip_lop_hoc.py --camera "rtsp://..." --seats cho_ngoi.json --model out_bao_luc --web https://<website> --show
```

Lưu ý quan trọng: camera biết **chỗ có người ngồi**, không biết **người đó là ai** (ngồi nhầm chỗ hoặc ngồi hộ thì vẫn tính). Vì vậy nên kết hợp: Camera AI OhStem hoặc RFID ở cửa xác nhận **ai** vào lớp, camera IP xác nhận **chỗ nào** có người và phát hiện xô xát. Đặt camera cao, phía trước lớp, để các bạn không che nhau. Nếu đổi chỗ ngồi thì chạy lại bước vẽ. File `cho_ngoi.jpg` có hình lớp học, không đưa lên GitHub.

Đề xuất số liệu cho báo cáo: so sánh sĩ số từ chỗ ngồi với sĩ số thật trong 10 tiết (đúng/sai từng ô).

### 3.3 Một Camera AI OhStem làm cả 2 việc

Camera AI OhStem chỉ chạy **một mô hình** mỗi lúc, nhưng một mô hình có thể có nhiều lớp. Huấn luyện **một** mô hình Teachable Machine gồm: 10 lớp học sinh + `nguoi_la` + `khong_co_ai` + **`bao_luc`** (video nhóm diễn xô đẩy, chụp ở góc camera thật). Firmware YOLO UNO:

* lớp học sinh, độ tin cậy ≥ 90%, khi đang mở phiên → điểm danh (như cũ);
* lớp `bao_luc` ≥ 80%, ít nhất 3 lần trong 2 giây → gửi cảnh báo lên web (hiện banner đỏ, ghi nhật ký), cách nhau ≥ 30 giây, kể cả khi không có phiên điểm danh.

Hạn chế: điểm danh cần mặt **gần** camera, còn bạo lực cần nhìn **rộng** cả lớp, nên một camera đặt một chỗ khó làm tốt cả hai. Cách khuyên dùng: Camera AI OhStem đặt ở cửa để điểm danh; một camera khác (webcam/IP) nhìn bao quát lớp chạy trang Giám sát AI để phát hiện bạo lực.

Cần Internet để tải thư viện TensorFlow.js lần đầu. Máy tính nên có Chrome/Edge bản mới; laptop phổ thông chạy được khoảng 5 khung hình/giây.

---

## 4. Bảng thử nghiệm cho báo cáo KHKT (nhóm điền)

**Điểm danh**: mỗi bạn đứng trước camera 10 lần, ở 2 điều kiện ánh sáng.

| Học sinh | Số lần thử | Nhận đúng | Nhận nhầm thành bạn khác | Không nhận | Thời gian TB (giây) |
|---|---|---|---|---|---|
| chi_kien | 10 | | | | |
| … | | | | | |
| **Người lạ (5 người × 5 lần)** | 25 | — | (điểm danh nhầm = lỗi nghiêm trọng) | | |

**Phát hiện bạo lực**: diễn lại trước camera thật, không dùng video đã huấn luyện.

| Kịch bản | Số lần | AI cảnh báo | Không cảnh báo | Thời gian đến khi cảnh báo (giây) |
|---|---|---|---|---|
| Xô đẩy, giằng co (diễn) | 20 | | | |
| Học bình thường 5 phút | 10 | (= báo động giả) | | — |
| Đập tay, khoác vai, đùa vui | 20 | (= báo động giả) | | — |

Ghi thêm số liệu từ `report.md` (độ chính xác trên tập kiểm tra) và ảnh `confusion.png`.

---

## 5. Giới hạn (nên nêu trung thực trong báo cáo)

* Mô hình phân loại **từng khung hình**, không hiểu chuỗi hành động dài. Bộ lọc 2 giây giúp giảm nhầm nhưng vẫn có thể nhầm các trò chơi mạnh tay với xô xát.
* Dữ liệu tự quay ít, diễn lại nên khác thực tế. Độ chính xác trong báo cáo chỉ đúng với điều kiện đã thử.
* Nhận diện khuôn mặt bằng phân loại ảnh có thể nhầm giữa người giống nhau, và cần huấn luyện lại khi lớp thay đổi học sinh.
* AI là công cụ hỗ trợ, **không thay thế giáo viên giám sát**.
