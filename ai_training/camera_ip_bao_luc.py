#!/usr/bin/env python3
"""Smart Class AI – phát hiện bạo lực học đường từ CAMERA IP (RTSP/HTTP), chạy trên laptop của giáo viên.

Đọc luồng video của camera IP bằng OpenCV, chạy mô hình bao_luc / binh_thuong
(từ notebook Colab hoặc Teachable Machine ▸ Export ▸ Tensorflow ▸ Keras),
và khi nghi có xô xát thì kêu bíp + gửi cảnh báo lên website (chỉ gửi nhãn + độ tin cậy,
KHÔNG gửi, KHÔNG lưu hình ảnh).

Cài đặt (1 lần, Python 3.10–3.12):
    pip install tensorflow tf_keras opencv-python

Chạy thử với webcam laptop (số 0) và hiện cửa sổ xem:
    python camera_ip_bao_luc.py --camera 0 --model out_bao_luc --show

Chạy với camera IP + gửi cảnh báo lên web:
    python camera_ip_bao_luc.py --camera "rtsp://user:matkhau@192.168.1.20:554/stream1" \
        --model out_bao_luc --web https://smartclassai-thpthothiky.netlify.app
  (mật khẩu quản trị được hỏi khi chạy, hoặc đặt biến môi trường SCAI_ADMIN_PASSWORD)

--model nhận:
  * thư mục kết quả Colab (có model.h5 và web_model/metadata.json), hoặc
  * thư mục giải nén từ Teachable Machine bản Keras (keras_model.h5 + labels.txt).

Quy tắc cảnh báo (giống trang Giám sát AI):
  trong --hold giây gần nhất, xác suất bao_luc trung bình ≥ --threshold %
  và ≥ 70% số khung vượt ngưỡng; sau mỗi cảnh báo chờ ≥ 30 giây.
"""
from __future__ import annotations

import argparse
import getpass
import json
import os
import re
import sys
import threading
import time
import urllib.error
import urllib.request
import uuid
from collections import deque
from pathlib import Path

os.environ.setdefault("TF_USE_LEGACY_KERAS", "1")
os.environ.setdefault("TF_CPP_MIN_LOG_LEVEL", "2")


def normalize_label(x: str) -> str:
    x = x.strip().lower()
    return re.sub(r"[\s\-]+", "_", x) if re.fullmatch(r"[a-z_ \-]{1,48}", x) else ""


# --------------------------------------------------------------------------- quyết định
class ViolenceDetector:
    """Bộ lọc theo thời gian: một khung hình mờ/nhòe không đủ để báo động."""

    def __init__(self, labels, alert_labels=("bao_luc",), threshold=80.0, hold_s=2.0, min_ratio=0.7, cooldown_s=30.0):
        self.labels = [normalize_label(l) for l in labels]
        self.alert_idx = [i for i, l in enumerate(self.labels) if l in {normalize_label(a) for a in alert_labels}]
        if not self.alert_idx:
            raise SystemExit(f"Mô hình không có nhãn cảnh báo {alert_labels}. Nhãn của mô hình: {self.labels}")
        self.threshold, self.hold, self.min_ratio, self.cooldown = threshold, hold_s, min_ratio, cooldown_s
        self.frames: deque[tuple[float, float]] = deque()
        self.last_alert = -1e9
        self.first_hit: float | None = None

    def update(self, probs, t: float):
        i = max(self.alert_idx, key=lambda k: probs[k])
        pct = float(probs[i]) * 100
        self.frames.append((t, pct))
        while self.frames and t - self.frames[0][0] > self.hold:
            self.frames.popleft()
        if pct >= self.threshold:
            self.first_hit = self.first_hit if self.first_hit is not None else t
        elif all(p < self.threshold for _, p in self.frames):
            self.first_hit = None
        span = t - self.frames[0][0] if self.frames else 0
        if len(self.frames) < 3 or span < self.hold * 0.8:
            return None
        mean = sum(p for _, p in self.frames) / len(self.frames)
        ratio = sum(p >= self.threshold for _, p in self.frames) / len(self.frames)
        if mean >= self.threshold and ratio >= self.min_ratio and t - self.last_alert >= self.cooldown:
            self.last_alert = t
            start = self.first_hit if self.first_hit is not None else self.frames[0][0]
            return {"label": self.labels[i], "confidence": round(mean, 1), "duration_ms": int((t - start) * 1000)}
        return None

    def level(self) -> float:
        return sum(p for _, p in self.frames) / len(self.frames) if self.frames else 0.0


# --------------------------------------------------------------------------- mô hình
def load_model(path: str):
    import tf_keras as keras
    p = Path(path)
    if (p / "model.h5").exists():  # Colab (scai_train.py)
        meta = json.loads((p / "web_model" / "metadata.json").read_text(encoding="utf-8"))
        return keras.models.load_model(p / "model.h5", compile=False), meta["labels"], int(meta.get("imageSize", 224))
    if (p / "keras_model.h5").exists():  # Teachable Machine ▸ Keras
        labels = []
        for line in (p / "labels.txt").read_text(encoding="utf-8").splitlines():
            parts = line.strip().split(" ", 1)
            if line.strip():
                labels.append(parts[1] if len(parts) == 2 and parts[0].isdigit() else line.strip())
        return keras.models.load_model(p / "keras_model.h5", compile=False), labels, 224
    raise SystemExit(f"Không thấy model.h5 hoặc keras_model.h5 trong {p}")


def preprocess(frame, size):
    """Giống trình duyệt và Teachable Machine: cắt vuông giữa → size×size → RGB → [-1, 1]."""
    import cv2
    import numpy as np
    h, w = frame.shape[:2]
    s = min(h, w)
    y, x = (h - s) // 2, (w - s) // 2
    img = cv2.resize(frame[y:y + s, x:x + s], (size, size), interpolation=cv2.INTER_AREA)
    img = cv2.cvtColor(img, cv2.COLOR_BGR2RGB).astype(np.float32) / 127.5 - 1.0
    return img[None]


# --------------------------------------------------------------------------- camera
class Camera:
    """Đọc camera ở luồng riêng, luôn giữ khung hình MỚI NHẤT (tránh trễ dồn của RTSP); tự kết nối lại khi rớt."""

    def __init__(self, source: str):
        self.source = int(source) if source.isdigit() else source
        self.frame = None
        self.stamp = 0.0
        self.ok = False
        self.stop = False
        self.lock = threading.Lock()
        threading.Thread(target=self._run, daemon=True).start()

    def _open(self):
        import cv2
        if isinstance(self.source, str) and self.source.startswith("rtsp"):
            os.environ.setdefault("OPENCV_FFMPEG_CAPTURE_OPTIONS", "rtsp_transport;tcp")
        cap = cv2.VideoCapture(self.source)
        cap.set(cv2.CAP_PROP_BUFFERSIZE, 1)
        return cap

    def _run(self):
        backoff = 1
        while not self.stop:
            cap = self._open()
            if not cap.isOpened():
                self.ok = False
                print(f"⚠ Không mở được camera, thử lại sau {backoff}s (kiểm tra link RTSP, Wi-Fi, mật khẩu)")
                time.sleep(backoff)
                backoff = min(backoff * 2, 30)
                continue
            print("✓ Đã kết nối camera")
            backoff = 1
            fails = 0
            while not self.stop:
                ok, frame = cap.read()
                if not ok or frame is None:
                    fails += 1
                    if fails > 25:
                        print("⚠ Mất tín hiệu camera, đang kết nối lại…")
                        break
                    time.sleep(0.04)
                    continue
                fails = 0
                with self.lock:
                    self.frame, self.stamp, self.ok = frame, time.time(), True
            cap.release()
            self.ok = False

    def latest(self):
        with self.lock:
            return (None, 0.0) if self.frame is None else (self.frame, self.stamp)


# --------------------------------------------------------------------------- website
class Website:
    def __init__(self, base: str, password: str):
        self.base = base.rstrip("/")
        self.password = password
        self.session = ""  # cookie lhtm_session (giữ trong bộ nhớ, không ghi ra đĩa)

    def _post(self, path, body):
        headers = {"content-type": "application/json", "origin": self.base, "user-agent": "SCAI-camera-ip/1.0"}
        if self.session:
            headers["cookie"] = "lhtm_session=" + self.session
        req = urllib.request.Request(self.base + path, data=json.dumps(body).encode(), method="POST", headers=headers)
        with urllib.request.urlopen(req, timeout=10) as r:
            for c in r.headers.get_all("set-cookie") or []:
                m = re.match(r"lhtm_session=([^;]*)", c)
                if m:
                    self.session = m.group(1)
            return json.loads(r.read().decode() or "{}")

    def login(self):
        try:
            self._post("/api/auth/login", {"password": self.password})
        except urllib.error.HTTPError as e:
            raise SystemExit(f"Đăng nhập website thất bại ({e.code}): kiểm tra địa chỉ và mật khẩu quản trị")
        print("✓ Đã đăng nhập website")

    def send_alert(self, alert: dict):
        body = {"event_id": "ipcam-" + uuid.uuid4().hex[:16], **alert}
        for attempt in range(3):
            try:
                r = self._post("/api/admin/safety/alert", body)
                print("✓ Đã gửi cảnh báo lên website" + (" (gộp với cảnh báo đang mở)" if r.get("merged") else ""))
                return r
            except urllib.error.HTTPError as e:
                if e.code == 401 and attempt < 2:
                    self.login()
                    continue
                print("⚠ Website từ chối cảnh báo:", e.code, e.read()[:200])
                return None
            except Exception as e:  # mất mạng: thử lại
                print("⚠ Gửi cảnh báo lỗi:", e)
                time.sleep(2 * (attempt + 1))
        return None


    def start_heartbeat(self, working, violence=True):
        """Mỗi phút báo web là chương trình còn chạy; working() = camera có hình và AI đang xử lý."""
        def run():
            time.sleep(5)
            while True:
                try:
                    self._post("/api/admin/safety/heartbeat", {"working": bool(working()), "violence": violence})
                except urllib.error.HTTPError as e:
                    if e.code == 401:
                        try:
                            self.login()
                            continue
                        except (SystemExit, Exception) as err:
                            print("⚠ Không đăng nhập lại được website:", err)
                except Exception as e:
                    print("⚠ Chưa báo được trạng thái camera lên web:", e)
                time.sleep(60)
        threading.Thread(target=run, daemon=True).start()


def beep():
    try:
        import winsound
        for _ in range(3):
            winsound.Beep(1000, 250)
    except Exception:
        print("\a\a\a", end="", flush=True)


# --------------------------------------------------------------------------- chạy
def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--camera", required=True, help='link RTSP/HTTP của camera IP, hoặc số webcam (0)')
    ap.add_argument("--model", required=True, help="thư mục mô hình (Colab hoặc Teachable Machine Keras)")
    ap.add_argument("--web", help="địa chỉ website, ví dụ https://smartclassai-thpthothiky.netlify.app")
    ap.add_argument("--threshold", type=float, default=80, help="ngưỡng %% (mặc định 80)")
    ap.add_argument("--hold", type=float, default=2.0, help="giây giữ ổn định (mặc định 2)")
    ap.add_argument("--alert-labels", default="bao_luc", help="nhãn gây cảnh báo, cách nhau dấu phẩy")
    ap.add_argument("--fps", type=float, default=5, help="số khung AI xử lý mỗi giây (mặc định 5)")
    ap.add_argument("--show", action="store_true", help="hiện cửa sổ xem camera (nhấn q để thoát)")
    args = ap.parse_args(argv)

    web = None
    if args.web:
        if not args.web.startswith("https://") and not args.web.startswith("http://127.0.0.1"):
            raise SystemExit("--web phải là https://")
        pw = os.environ.get("SCAI_ADMIN_PASSWORD") or getpass.getpass("Mật khẩu quản trị website: ")
        web = Website(args.web, pw)
        web.login()

    print("Đang tải mô hình…")
    model, labels, size = load_model(args.model)
    det = ViolenceDetector(labels, args.alert_labels.split(","), args.threshold, args.hold)
    print(f"✓ Mô hình: {labels} · ảnh {size}px · ngưỡng {args.threshold}% trong {args.hold}s")
    cam = Camera(args.camera)
    last_ai = [0.0]
    if web:
        web.start_heartbeat(lambda: time.time() - last_ai[0] < 10)

    import cv2
    period, last_stamp, shown_until = 1.0 / max(0.5, args.fps), 0.0, 0.0
    n, t_fps = 0, time.time()
    try:
        while True:
            t0 = time.time()
            frame, stamp = cam.latest()
            if frame is None or stamp == last_stamp:
                time.sleep(0.02)
                continue
            if t0 - stamp > 3:  # khung hình cũ: camera đang rớt
                time.sleep(0.1)
                continue
            last_stamp = stamp
            probs = model(preprocess(frame, size), training=False).numpy()[0]
            alert = det.update(probs, t0)
            last_ai[0] = time.time()
            n += 1
            if t0 - t_fps >= 5:
                top = int(probs.argmax())
                print(f"{time.strftime('%H:%M:%S')}  {n / (t0 - t_fps):.1f} khung/s  "
                      f"đoán: {labels[top]} {probs[top] * 100:.0f}%  mức nghi ngờ {det.level():.0f}%")
                n, t_fps = 0, t0
            if alert:
                print(f"\n⚠⚠ {time.strftime('%H:%M:%S')} CẢNH BÁO: nghi có xô xát / bạo lực "
                      f"({alert['confidence']}%, {alert['duration_ms'] / 1000:.1f}s) – giáo viên kiểm tra ngay\n")
                threading.Thread(target=beep, daemon=True).start()
                shown_until = t0 + 5
                if web:
                    threading.Thread(target=web.send_alert, args=(alert,), daemon=True).start()
            if args.show:
                view = frame.copy()
                lvl = det.level()
                color = (0, 0, 255) if lvl >= args.threshold or t0 < shown_until else (0, 160, 0)
                cv2.rectangle(view, (0, 0), (view.shape[1], 44), (20, 20, 20), -1)
                text = "CANH BAO: NGHI CO XO XAT" if t0 < shown_until else f"Muc nghi ngo {lvl:.0f}%"
                cv2.putText(view, text, (12, 31), cv2.FONT_HERSHEY_SIMPLEX, 0.9, color, 2)
                cv2.imshow("Smart Class AI - phat hien bao luc (q: thoat)", view)
                if cv2.waitKey(1) & 0xFF == ord("q"):
                    break
            time.sleep(max(0.0, period - (time.time() - t0)))
    except KeyboardInterrupt:
        pass
    finally:
        cam.stop = True
        if args.show:
            cv2.destroyAllWindows()
        print("Đã dừng.")


if __name__ == "__main__":
    sys.exit(main())
