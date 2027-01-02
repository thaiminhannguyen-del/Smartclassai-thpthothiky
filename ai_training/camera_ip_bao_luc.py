#!/usr/bin/env python3
"""Smart Class AI – phát hiện bạo lực học đường từ CAMERA IP (RTSP/HTTP), chạy trên laptop của giáo viên.

Đọc luồng video của camera IP bằng OpenCV, chạy mô hình bao_luc / binh_thuong
(từ notebook Colab hoặc Teachable Machine ▸ Export ▸ Tensorflow ▸ Keras),
và khi nghi có xô xát thì kêu bíp + gửi cảnh báo lên website (nhãn + độ tin cậy).
Hình chỉ được gửi lên web khi có giáo viên đã đăng nhập đang bấm xem; không lưu lại. Tắt hẳn bằng --no-remote-view.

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

Quy tắc cảnh báo:
  trong --hold giây gần nhất, xác suất bao_luc trung bình ≥ --threshold %
  và ≥ --ratio số khung vượt ngưỡng; sau mỗi cảnh báo chờ ≥ 30 giây.
  Mặc định (bản nhạy): 75%, 1,5 giây, một nửa số khung, nhìn cả 3 ô trái – giữa – phải.

Chỉnh thông số:
  * Có --web: chỉnh ở trang Giám sát an toàn ▸ Cấu hình. Chương trình tự nhận trong khoảng 30 giây,
    không cần tắt mở lại. Cấu hình trên web được ưu tiên hơn các tham số dòng lệnh.
  * Không có --web, hoặc thêm --local-config: dùng --threshold, --hold, --ratio, --fps, --cooldown.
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

    def __init__(self, labels, alert_labels=("bao_luc",), threshold=75.0, hold_s=1.5, min_ratio=0.5, cooldown_s=30.0):
        self.labels = [normalize_label(l) for l in labels]
        self.alert_idx = [i for i, l in enumerate(self.labels) if l in {normalize_label(a) for a in alert_labels}]
        if not self.alert_idx:
            raise SystemExit(f"Mô hình không có nhãn cảnh báo {alert_labels}. Nhãn của mô hình: {self.labels}")
        self.threshold, self.hold, self.min_ratio, self.cooldown = threshold, hold_s, min_ratio, cooldown_s
        self.frames: deque[tuple[float, float]] = deque()
        self.last_alert = -1e9
        self.first_hit: float | None = None
        self.begin = 0.0  # lúc bắt đầu chuỗi khung hình liên tục
        self.peak = 0.0  # mức nghi ngờ cao nhất từ lần báo web trước

    def configure(self, threshold, hold_s, min_ratio, cooldown_s):
        """Đổi thông số khi đang chạy; không xóa khung hình và thời điểm cảnh báo gần nhất."""
        self.threshold, self.hold, self.min_ratio, self.cooldown = threshold, hold_s, min_ratio, cooldown_s

    def take_peak(self) -> float:
        peak, self.peak = self.peak, 0.0
        return round(peak, 1)

    def update(self, probs, t: float):
        i = max(self.alert_idx, key=lambda k: probs[k])
        pct = float(probs[i]) * 100
        if not self.frames or t - self.frames[-1][0] > max(3.0, self.hold):  # mới chạy hoặc camera vừa rớt: tính lại từ đầu
            self.frames.clear()
            self.begin = t
        self.frames.append((t, pct))
        # Luôn giữ ít nhất 3 khung: máy chậm (1–2 khung/giây) vẫn cảnh báo được, chỉ trễ hơn
        while len(self.frames) > 3 and t - self.frames[0][0] > self.hold:
            self.frames.popleft()
        if pct >= self.threshold:
            self.first_hit = self.first_hit if self.first_hit is not None else t
        elif all(p < self.threshold for _, p in self.frames):
            self.first_hit = None
        if len(self.frames) < 3 or t - self.begin < self.hold * 0.8:
            return None
        mean = sum(p for _, p in self.frames) / len(self.frames)
        self.peak = max(self.peak, mean)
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
def preprocess_wide(frame, size):
    """Khung hình ngang: cắt 3 ô vuông trái – giữa – phải để không bỏ sót hai bên lớp học."""
    import numpy as np
    h, w = frame.shape[:2]
    if w <= h * 1.1:
        return preprocess(frame, size)
    return np.concatenate([preprocess(frame[:, x:x + h], size) for x in (0, (w - h) // 2, w - h)])


def most_suspicious(probs, alert_idx):
    """Lấy ô có xác suất bạo lực cao nhất."""
    return max(probs, key=lambda p: max(p[i] for i in alert_idx))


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


# --------------------------------------------------------------------------- hình cho trang Giám sát
def to_jpeg(frame, width, quality) -> bytes:
    import cv2
    h, w = frame.shape[:2]
    if w > width:
        frame = cv2.resize(frame, (width, h * width // w), interpolation=cv2.INTER_AREA)
    ok, jpg = cv2.imencode(".jpg", frame, [cv2.IMWRITE_JPEG_QUALITY, quality])
    return jpg.tobytes() if ok else b""


class RemoteView:
    """Cho máy khác đã đăng nhập giáo viên xem hình. Cứ 5 giây hỏi web một lần có ai đang xem không;
    chỉ khi có người xem mới gửi hình nhỏ, mỗi giây một khung. Web chỉ giữ khung mới nhất."""

    IDLE, LIVE = 5.0, 1.0

    def __init__(self, cam, web, level=None, alerting=None):
        self.cam, self.web, self.level, self.alerting = cam, web, level, alerting
        threading.Thread(target=self._run, daemon=True).start()

    def _run(self):
        watch, clear = False, True  # lần đầu: xóa khung còn sót nếu lần trước bị tắt đột ngột
        while True:
            t0 = time.time()
            wait = self.IDLE
            try:
                frame, stamp = self.cam.latest()
                fresh = watch and frame is not None and t0 - stamp < 3
                jpg = to_jpeg(frame, 640, 60) if fresh else b""
                now_watch = self.web.send_frame(jpg, round(self.level()) if self.level else "", bool(self.alerting and self.alerting()), clear)
                if now_watch != watch:
                    print("● Có giáo viên đang xem hình camera trên web" if now_watch else "○ Không còn ai xem hình trên web, đã ngừng gửi")
                clear, watch = watch and not now_watch, now_watch
                wait = 0.2 if clear else self.LIVE if watch else self.IDLE
            except Exception as e:  # mất mạng, hết phiên đăng nhập (luồng báo trạng thái sẽ đăng nhập lại)
                if watch:
                    print("⚠ Chưa gửi được hình lên web:", e)
                watch, clear, wait = False, True, 15.0
            time.sleep(max(0.05, wait - (time.time() - t0)))


class LocalView:
    """Đưa hình camera lên trang Giám sát mở trên CHÍNH laptop này: http://127.0.0.1:8765/frame.jpg
    Chỉ nghe ở 127.0.0.1 nên máy khác không xem được, hình không đi qua Internet và không lưu lại.
    Chỉ nhận yêu cầu từ địa chỉ web đang dùng (--web); trang khác mở trên máy này bị từ chối."""

    PORT = 8765

    def __init__(self, cam, site: str, level=None, alerting=None, port=PORT):
        from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
        origin = "/".join(site.split("/")[:3]).lower()

        class Handler(BaseHTTPRequestHandler):
            protocol_version = "HTTP/1.1"
            timeout = 30

            def do_GET(self):
                host = (self.headers.get("host") or "").lower()
                if (self.headers.get("origin") or "").lower() != origin or host not in (f"127.0.0.1:{port}", f"localhost:{port}"):
                    return self.reply(403, b"", False)
                if self.path.split("?")[0] != "/frame.jpg":
                    return self.reply(404, b"")
                frame, stamp = cam.latest()
                if frame is None or time.time() - stamp > 3:
                    return self.reply(503, b"")
                jpg = to_jpeg(frame, 960, 75)
                self.reply(200 if jpg else 503, jpg)

            def reply(self, code, body, cors=True):
                try:
                    self.send_response(code)
                    if cors:
                        self.send_header("access-control-allow-origin", origin)
                        self.send_header("access-control-expose-headers", "x-level, x-alert")
                        self.send_header("x-level", str(round(level())) if level else "")
                        self.send_header("x-alert", "1" if alerting and alerting() else "0")
                    self.send_header("vary", "origin")
                    self.send_header("cache-control", "no-store")
                    self.send_header("content-type", "image/jpeg")
                    self.send_header("content-length", str(len(body)))
                    self.end_headers()
                    self.wfile.write(body)
                except OSError:  # trang web vừa đóng
                    self.close_connection = True

            def log_message(self, *a):
                pass

        class Server(ThreadingHTTPServer):
            daemon_threads = True
            allow_reuse_address = os.name != "nt"  # trên Windows, bật cờ này cho phép hai chương trình chiếm chung cổng

        self.server = Server(("127.0.0.1", port), Handler)
        threading.Thread(target=self.server.serve_forever, daemon=True).start()

    @classmethod
    def start(cls, *args, **kw):
        """Không mở được cổng thì vẫn giám sát bình thường, chỉ thiếu hình trên web."""
        try:
            view = cls(*args, **kw)
            print("✓ Xem hình camera ở trang Giám sát trên chính laptop này")
            return view
        except OSError as e:
            print(f"⚠ Trang web sẽ không có hình camera (cổng {cls.PORT} đang bận, có thể chương trình đã mở sẵn): {e}")


# --------------------------------------------------------------------------- cấu hình
class LiveConfig:
    """Thông số đang dùng. Trang Giám sát trên web đổi thì chương trình đổi theo, không cần chạy lại."""

    LIMITS = {"threshold": (50, 99), "hold_s": (0.5, 10), "ratio": (0.3, 1), "fps": (1, 15), "cooldown_s": (30, 600)}

    def __init__(self, threshold, hold_s, ratio, fps, cooldown_s, wide):
        self.threshold, self.hold_s, self.ratio = threshold, hold_s, ratio
        self.fps, self.cooldown_s, self.wide = fps, cooldown_s, wide
        self.updated_at = None  # None = đang dùng thông số dòng lệnh
        self.detector = None

    def bind(self, detector):
        self.detector = detector
        detector.configure(self.threshold, self.hold_s, self.ratio, self.cooldown_s)

    def apply(self, c) -> bool:
        """Nhận cấu hình từ web. Bỏ qua nếu thiếu hoặc sai để một phản hồi lỗi không làm hỏng việc giám sát."""
        if not isinstance(c, dict) or c.get("updated_at") == self.updated_at:
            return False
        number = lambda v: isinstance(v, (int, float)) and not isinstance(v, bool)
        if not number(c.get("updated_at")) or not isinstance(c.get("wide"), bool) or not all(
                number(c.get(k)) and lo <= c[k] <= hi for k, (lo, hi) in self.LIMITS.items()):
            print("⚠ Cấu hình từ web không hợp lệ, giữ cấu hình đang dùng")
            return False
        for k in self.LIMITS:
            setattr(self, k, float(c[k]))
        self.wide, self.updated_at = c["wide"], c["updated_at"]
        if self.detector:
            self.bind(self.detector)
        print("✓ Dùng cấu hình trên web: " + self.text())
        return True

    def text(self):
        return (f"ngưỡng {self.threshold:g}% · giữ {self.hold_s:g}s · {self.ratio * 100:.0f}% số khung · "
                f"{self.fps:g} khung/s · nghỉ {self.cooldown_s:g}s · {'nhìn 3 ô' if self.wide else 'chỉ nhìn ô giữa'}")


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


    def send_frame(self, jpg: bytes, level, alert: bool, clear: bool) -> bool:
        """Gửi một khung hình (hoặc rỗng để hỏi thăm). Trả về True nếu đang có người xem."""
        q = f"?level={level}&alert={int(alert)}&clear={int(clear)}"
        req = urllib.request.Request(self.base + "/api/admin/camera/frame" + q, data=jpg, method="POST", headers={
            "content-type": "image/jpeg", "origin": self.base, "user-agent": "SCAI-camera-ip/1.0", "cookie": "lhtm_session=" + self.session})
        with urllib.request.urlopen(req, timeout=10) as r:
            return json.loads(r.read().decode()).get("watch") is True

    def start_heartbeat(self, working, violence=True, config=None, stats=None):
        """Mỗi 30 giây báo web là chương trình còn chạy và nhận cấu hình mới.
        working() = camera có hình và AI đang xử lý; stats() = {"fps", "peak"}."""
        def run():
            time.sleep(5)
            while True:
                try:
                    body = {"working": bool(working()), "violence": violence, **(stats() if stats else {})}
                    if config and config.updated_at is not None:
                        body["config_at"] = config.updated_at
                    r = self._post("/api/admin/safety/heartbeat", body)
                    if config and config.apply(r.get("config")):
                        continue  # báo lại ngay để trang Giám sát biết cấu hình đã được nhận
                except urllib.error.HTTPError as e:
                    if e.code == 401:
                        try:
                            self.login()
                            continue
                        except (SystemExit, Exception) as err:
                            print("⚠ Không đăng nhập lại được website:", err)
                except Exception as e:
                    print("⚠ Chưa báo được trạng thái camera lên web:", e)
                time.sleep(30)
        threading.Thread(target=run, daemon=True).start()


def rate(times) -> float:
    """Số khung mỗi giây tính từ các mốc thời gian gần nhất."""
    ts = list(times)
    return round((len(ts) - 1) / (ts[-1] - ts[0]), 1) if len(ts) > 1 and ts[-1] > ts[0] else 0.0


def beep():
    try:
        import winsound
        for _ in range(3):
            winsound.Beep(1000, 250)
    except Exception:
        print("\a\a\a", end="", flush=True)


def camera_source(given):
    """Link camera: lấy từ --camera; không có thì đọc link_camera.txt cạnh chương trình, lần đầu hỏi rồi lưu lại.
    Link có mật khẩu camera nên chỉ nằm trên laptop này, không gửi lên web."""
    if given:
        return given
    f = Path(__file__).resolve().with_name("link_camera.txt")
    link = f.read_text(encoding="utf-8-sig").strip().strip('"') if f.exists() else ""
    if not link:
        link = input("Dán link RTSP của camera rồi nhấn Enter (chỉ hỏi lần đầu): ").strip().strip('"')
        if not link:
            raise SystemExit("Chưa có link camera")
        f.write_text(link, encoding="utf-8")
        print(f"✓ Đã lưu link vào {f.name} trên máy này. Muốn đổi camera thì xóa tệp đó.")
    return link


# --------------------------------------------------------------------------- chạy
def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--camera", help="link RTSP/HTTP của camera IP, hoặc số webcam (0); bỏ trống thì dùng link_camera.txt")
    ap.add_argument("--model", required=True, help="thư mục mô hình (Colab hoặc Teachable Machine Keras)")
    ap.add_argument("--web", help="địa chỉ website, ví dụ https://smartclassai-thpthothiky.netlify.app")
    ap.add_argument("--threshold", type=float, default=75, help="ngưỡng %% coi là bạo lực (mặc định 75)")
    ap.add_argument("--hold", type=float, default=1.5, help="giây giữ ổn định (mặc định 1,5)")
    ap.add_argument("--ratio", type=float, default=0.5, help="tỉ lệ khung hình phải vượt ngưỡng, 0–1 (mặc định 0.5)")
    ap.add_argument("--center-only", action="store_true", help="chỉ nhìn ô vuông giữa hình như bản cũ (ít báo nhầm hơn)")
    ap.add_argument("--cooldown", type=float, default=30, help="giây nghỉ giữa hai cảnh báo (mặc định 30)")
    ap.add_argument("--local-config", action="store_true", help="có --web nhưng vẫn dùng thông số dòng lệnh, không lấy cấu hình trên web")
    ap.add_argument("--alert-labels", default="bao_luc", help="nhãn gây cảnh báo, cách nhau dấu phẩy")
    ap.add_argument("--fps", type=float, default=5, help="số khung AI xử lý mỗi giây (mặc định 5)")
    ap.add_argument("--no-remote-view", action="store_true", help="không bao giờ gửi hình lên web; chỉ xem được trên laptop này")
    ap.add_argument("--show", action="store_true", help="hiện cửa sổ xem camera (nhấn q để thoát)")
    args = ap.parse_args(argv)

    source = camera_source(args.camera)
    web = None
    if args.web:
        if not args.web.startswith("https://") and not args.web.startswith("http://127.0.0.1"):
            raise SystemExit("--web phải là https://")
        pw = os.environ.get("SCAI_ADMIN_PASSWORD") or getpass.getpass("Mật khẩu quản trị website: ")
        web = Website(args.web, pw)
        web.login()

    print("Đang tải mô hình…")
    model, labels, size = load_model(args.model)
    det = ViolenceDetector(labels, args.alert_labels.split(","))
    cfg = LiveConfig(args.threshold, args.hold, args.ratio, max(0.5, args.fps), args.cooldown, not args.center_only)
    cfg.bind(det)
    print(f"✓ Mô hình: {labels} · ảnh {size}px\n  {cfg.text()}")
    cam = Camera(source)
    last_ai, speed = [0.0], [0.0]
    if web:
        web.start_heartbeat(lambda: time.time() - last_ai[0] < 10, config=None if args.local_config else cfg,
                            stats=lambda: {"fps": round(speed[0], 1), "peak": det.take_peak()})

    import cv2
    last_stamp, shown_until = 0.0, 0.0
    if web:
        alerting = lambda: time.time() < shown_until
        LocalView.start(cam, args.web, det.level, alerting)
        if not args.no_remote_view:
            RemoteView(cam, web, det.level, alerting)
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
            views = preprocess_wide(frame, size) if cfg.wide else preprocess(frame, size)
            probs = most_suspicious(model(views, training=False).numpy(), det.alert_idx)
            alert = det.update(probs, t0)
            last_ai[0] = time.time()
            n += 1
            if t0 - t_fps >= 5:
                top = int(probs.argmax())
                speed[0] = n / (t0 - t_fps)
                print(f"{time.strftime('%H:%M:%S')}  {speed[0]:.1f} khung/s  "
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
                color = (0, 0, 255) if lvl >= cfg.threshold or t0 < shown_until else (0, 160, 0)
                cv2.rectangle(view, (0, 0), (view.shape[1], 44), (20, 20, 20), -1)
                text = "CANH BAO: NGHI CO XO XAT" if t0 < shown_until else f"Muc nghi ngo {lvl:.0f}%"
                cv2.putText(view, text, (12, 31), cv2.FONT_HERSHEY_SIMPLEX, 0.9, color, 2)
                cv2.imshow("Smart Class AI - phat hien bao luc (q: thoat)", view)
                if cv2.waitKey(1) & 0xFF == ord("q"):
                    break
            time.sleep(max(0.0, 1.0 / cfg.fps - (time.time() - t0)))
    except KeyboardInterrupt:
        pass
    finally:
        cam.stop = True
        if args.show:
            cv2.destroyAllWindows()
        print("Đã dừng.")


if __name__ == "__main__":
    sys.exit(main())
