#!/usr/bin/env python3
"""Smart Class AI – MỘT camera IP làm 2 việc: điểm danh theo VỊ TRÍ CHỖ NGỒI + phát hiện bạo lực.

Điểm danh theo vị trí:
  * Vẽ ô chỗ ngồi của từng học sinh lên hình camera (1 lần, bằng --setup-seats).
  * YOLOv8 (có sẵn, KHÔNG cần huấn luyện) tìm người trong hình mỗi giây.
  * Ô nào có người ngồi ổn định ≥ 90% thời gian trong --seat-hold giây (mặc định 10)
    → học sinh của ô đó được ghi có mặt trong phiên điểm danh đang mở trên website.
  * Cuối giờ in danh sách chỗ trống.
  Lưu ý: camera biết "chỗ có người ngồi", không biết người đó là ai. Nên dùng kèm
  điểm danh khuôn mặt ở cửa (Camera AI OhStem) hoặc RFID để đối chiếu.

Phát hiện bạo lực: giống camera_ip_bao_luc.py (cần --model).

Cài đặt (1 lần):  pip install tensorflow tf_keras opencv-python ultralytics

1) Vẽ chỗ ngồi (cần màn hình):
    python camera_ip_lop_hoc.py --camera "rtsp://user:matkhau@192.168.1.20:554/stream1" --setup-seats cho_ngoi.json
   Kéo chuột vẽ từng ô (bao phần bàn + ghế của 1 bạn), Enter/Space sau mỗi ô, Esc khi xong,
   rồi gõ nhãn của từng ô (chi_kien, gia_hung…). Có thể sửa tay file cho_ngoi.json.

2) Chạy trong giờ học:
    python camera_ip_lop_hoc.py --camera "rtsp://…" --seats cho_ngoi.json --model out_bao_luc \\
        --web https://<website> --show
   (bỏ --model nếu chỉ điểm danh; bỏ --seats nếu chỉ phát hiện bạo lực)
"""
from __future__ import annotations

import argparse
import json
import os
import sys
import threading
import time
import uuid
import urllib.error
from collections import deque
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import camera_ip_bao_luc as base  # noqa: E402  (Camera, Website, ViolenceDetector, load_model, preprocess, beep)

LABEL_OK = base.normalize_label


# --------------------------------------------------------------------------- chỗ ngồi
def load_seats(path: str):
    data = json.loads(Path(path).read_text(encoding="utf-8"))
    seats = []
    for s in data.get("seats", []):
        label = LABEL_OK(str(s.get("label", "")))
        box = s.get("box")
        if not label or not (isinstance(box, list) and len(box) == 4 and all(isinstance(v, (int, float)) for v in box)):
            raise SystemExit(f"Ô chỗ ngồi không hợp lệ trong {path}: {s}")
        x1, y1, x2, y2 = box
        if not (0 <= x1 < x2 <= 1 and 0 <= y1 < y2 <= 1):
            raise SystemExit(f"Tọa độ ô {label} phải nằm trong 0..1: {box}")
        seats.append({"label": label, "box": (x1, y1, x2, y2)})
    if not seats:
        raise SystemExit(f"{path} chưa có ô chỗ ngồi nào")
    dup = {s["label"] for s in seats if sum(t["label"] == s["label"] for t in seats) > 1}
    if dup:
        raise SystemExit(f"Nhãn bị trùng ô: {dup}")
    return seats


def overlap_fraction(seat, person):
    """Phần diện tích ô chỗ ngồi bị khung người che (0..1)."""
    x1, y1 = max(seat[0], person[0]), max(seat[1], person[1])
    x2, y2 = min(seat[2], person[2]), min(seat[3], person[3])
    inter = max(0.0, x2 - x1) * max(0.0, y2 - y1)
    area = (seat[2] - seat[0]) * (seat[3] - seat[1])
    return inter / area if area > 0 else 0.0


class SeatTracker:
    """Mỗi ô: lưu lịch sử có/không người trong hold giây; ổn định ≥ 90% → có mặt."""

    def __init__(self, seats, hold_s=10.0, min_overlap=0.3, min_ratio=0.9):
        self.seats, self.hold, self.min_overlap, self.min_ratio = seats, hold_s, min_overlap, min_ratio
        self.hist = {s["label"]: deque() for s in seats}

    def occupied_now(self, persons):
        """persons: danh sách khung người đã chuẩn hóa 0..1. Mỗi người chỉ được tính cho 1 ô (ô bị che nhiều nhất)."""
        taken = set()
        for p in persons:
            best, frac = None, 0.0
            for s in self.seats:
                f = overlap_fraction(s["box"], p)
                if f > frac:
                    best, frac = s["label"], f
            if best and frac >= self.min_overlap:
                taken.add(best)
        return taken

    def update(self, persons, t):
        taken = self.occupied_now(persons)
        stable = []
        for s in self.seats:
            h = self.hist[s["label"]]
            h.append((t, s["label"] in taken))
            while h and t - h[0][0] > self.hold:
                h.popleft()
            span = t - h[0][0] if h else 0
            if len(h) >= 3 and span >= self.hold * 0.6:
                ratio = sum(v for _, v in h) / len(h)
                if ratio >= self.min_ratio:
                    stable.append((s["label"], round(ratio * 100, 1)))
        return taken, stable


class PersonDetector:
    def __init__(self, weights="yolov8n.pt", conf=0.35):
        from ultralytics import YOLO
        self.model, self.conf = YOLO(weights), conf

    def __call__(self, frame):
        h, w = frame.shape[:2]
        r = self.model(frame, classes=[0], conf=self.conf, verbose=False)[0]
        return [(x1 / w, y1 / h, x2 / w, y2 / h) for x1, y1, x2, y2 in r.boxes.xyxy.tolist()]


# --------------------------------------------------------------------------- website
class ClassSite(base.Website):
    def get(self, path):
        import json as _j
        import urllib.request
        headers = {"user-agent": "SCAI-camera-ip/1.0"}
        if self.session:
            headers["cookie"] = "lhtm_session=" + self.session
        with urllib.request.urlopen(urllib.request.Request(self.base + path, headers=headers), timeout=10) as r:
            return _j.loads(r.read().decode() or "{}")

    def attendance(self):
        try:
            return self.get("/api/admin/attendance")
        except urllib.error.HTTPError as e:
            if e.code == 401:
                self.login()
                return self.get("/api/admin/attendance")
            raise

    def send_seats(self, seats, taken):
        body = {"seats": [{"label": s["label"], "box": list(s["box"]), "taken": s["label"] in taken} for s in seats]}
        try:
            try:
                self._post("/api/admin/seats", body)
            except urllib.error.HTTPError as e:
                if e.code != 401:
                    raise
                self.login()
                self._post("/api/admin/seats", body)
        except urllib.error.HTTPError as e:
            print("⚠ Web không nhận sơ đồ chỗ ngồi:", e.code, e.read()[:200].decode("utf-8", "replace"))
        except (SystemExit, Exception) as e:
            print("⚠ Chưa gửi được sơ đồ chỗ ngồi:", e)

    def mark(self, label, confidence):
        body = {"event_id": "seat-" + uuid.uuid4().hex[:16], "label": label, "confidence": confidence}
        try:
            return self._post("/api/admin/ai-attendance", body)
        except urllib.error.HTTPError as e:
            if e.code == 401:
                self.login()
                return self._post("/api/admin/ai-attendance", body)
            if e.code == 409:
                return {"ok": False, "closed": True}
            raise


# --------------------------------------------------------------------------- vẽ chỗ ngồi
def setup_seats(cam_source, out_path):
    import cv2
    cam = base.Camera(cam_source)
    t0 = time.time()
    frame = None
    while time.time() - t0 < 20:
        frame, _ = cam.latest()
        if frame is not None:
            break
        time.sleep(0.2)
    cam.stop = True
    if frame is None:
        raise SystemExit("Không lấy được hình từ camera")
    h, w = frame.shape[:2]
    print("Kéo chuột vẽ từng ô chỗ ngồi, Enter/Space để lưu ô, Esc khi xong.")
    rois = cv2.selectROIs("Ve cho ngoi (Esc: xong)", frame, showCrosshair=False)
    cv2.destroyAllWindows()
    seats = []
    preview = frame.copy()
    for i, (x, y, rw, rh) in enumerate(rois, 1):
        cv2.rectangle(preview, (x, y), (x + rw, y + rh), (0, 200, 255), 2)
        cv2.putText(preview, str(i), (x + 4, y + 22), cv2.FONT_HERSHEY_SIMPLEX, 0.8, (0, 200, 255), 2)
    cv2.imwrite(str(Path(out_path).with_suffix(".jpg")), preview)
    for i, (x, y, rw, rh) in enumerate(rois, 1):
        while True:
            label = LABEL_OK(input(f"Nhãn học sinh của ô số {i} (vd chi_kien): "))
            if label:
                break
            print("  Chỉ dùng chữ thường không dấu và dấu gạch dưới.")
        seats.append({"label": label, "box": [round(x / w, 4), round(y / h, 4), round((x + rw) / w, 4), round((y + rh) / h, 4)]})
    Path(out_path).write_text(json.dumps({"image_size": [w, h], "seats": seats}, ensure_ascii=False, indent=1), encoding="utf-8")
    print(f"✓ Đã lưu {len(seats)} chỗ ngồi vào {out_path} (ảnh xem lại: {Path(out_path).with_suffix('.jpg')})")
    print("  Ảnh này có hình lớp học: không đưa lên GitHub/Internet.")


# --------------------------------------------------------------------------- chạy
def main(argv=None):
    import cv2
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--camera", required=True, help="link RTSP/HTTP của camera IP, hoặc số webcam (0)")
    ap.add_argument("--setup-seats", metavar="JSON", help="vẽ ô chỗ ngồi rồi lưu vào file này")
    ap.add_argument("--seats", metavar="JSON", help="file chỗ ngồi để điểm danh theo vị trí")
    ap.add_argument("--seat-hold", type=float, default=10, help="giây ngồi ổn định để tính có mặt (mặc định 10)")
    ap.add_argument("--min-overlap", type=float, default=0.3, help="phần ô bị người che để tính có người (0..1)")
    ap.add_argument("--yolo", default="yolov8n.pt", help="mô hình YOLO tìm người (tự tải lần đầu)")
    ap.add_argument("--model", help="thư mục mô hình bạo lực (Colab hoặc Teachable Machine Keras)")
    ap.add_argument("--threshold", type=float, default=75)
    ap.add_argument("--hold", type=float, default=1.5)
    ap.add_argument("--ratio", type=float, default=0.5)
    ap.add_argument("--fps", type=float, default=5)
    ap.add_argument("--local-config", action="store_true", help="không lấy cấu hình bạo lực từ trang Giám sát")
    ap.add_argument("--alert-labels", default="bao_luc")
    ap.add_argument("--web", help="địa chỉ website https://…")
    ap.add_argument("--no-remote-view", action="store_true", help="không bao giờ gửi hình lên web")
    ap.add_argument("--show", action="store_true", help="hiện cửa sổ xem (q: thoát)")
    args = ap.parse_args(argv)

    if args.setup_seats:
        return setup_seats(args.camera, args.setup_seats)
    if not args.seats and not args.model:
        ap.error("cần --seats (điểm danh) và/hoặc --model (bạo lực)")

    site = None
    if args.web:
        if not args.web.startswith("https://") and not args.web.startswith("http://127.0.0.1"):
            raise SystemExit("--web phải là https://")
        import getpass
        site = ClassSite(args.web, os.environ.get("SCAI_ADMIN_PASSWORD") or getpass.getpass("Mật khẩu quản trị website: "))
        site.login()

    seats = tracker = people = None
    if args.seats:
        seats = load_seats(args.seats)
        tracker = SeatTracker(seats, args.seat_hold, args.min_overlap)
        people = PersonDetector(args.yolo)
        print(f"✓ {len(seats)} chỗ ngồi: {', '.join(s['label'] for s in seats)}")
    vio = model = None
    cfg = base.LiveConfig(args.threshold, args.hold, args.ratio, max(0.5, args.fps), 30, True)
    if args.model:
        model, labels, size = base.load_model(args.model)
        vio = base.ViolenceDetector(labels, args.alert_labels.split(","))
        cfg.bind(vio)
        print(f"✓ Mô hình bạo lực: {labels} · {cfg.text()}")

    cam = base.Camera(args.camera)
    last_ai, vio_times = [0.0], deque(maxlen=20)
    if site:
        site.start_heartbeat(lambda: time.time() - last_ai[0] < 10, violence=bool(vio),
                             config=cfg if vio and not args.local_config else None,
                             stats=(lambda: {"fps": base.rate(vio_times), "peak": vio.take_peak()}) if vio else None)
    last_seat_send, last_taken = 0.0, None
    session_id, sent, roster, last_poll = None, set(), {}, 0.0
    last_seat_t, last_print, alarm_until = 0.0, 0.0, 0.0
    taken, persons = set(), []
    if site:
        level, alerting = vio.level if vio else None, lambda: time.time() < alarm_until
        base.LocalView.start(cam, args.web, level, alerting)
        if not args.no_remote_view:
            base.RemoteView(cam, site, level, alerting)
    try:
        while True:
            t = time.time()
            frame, stamp = cam.latest()
            if frame is None or t - stamp > 3:
                time.sleep(0.1)
                continue
            # --- phiên điểm danh trên website (mỗi 20 giây)
            if site and seats and t - last_poll > 20:
                last_poll = t
                try:
                    a = site.attendance()
                    sid = (a.get("active") or {}).get("id")
                    roster = {s["id"]: s for s in a.get("students", [])}
                    if sid != session_id:
                        session_id, sent = sid, {k for k, s in roster.items() if s.get("present")}
                        print(f"Phiên điểm danh: {'đang mở' if sid else 'chưa mở (mở ở trang Sĩ số)'}")
                    bad = [s["label"] for s in seats if roster and s["label"] not in roster]
                    if bad and t - last_print > 600:
                        print("⚠ Nhãn ô không có trong danh sách lớp:", bad)
                except Exception as e:
                    print("⚠ Không đọc được sĩ số:", e)
            # --- chỗ ngồi: mỗi giây 1 lần
            if seats and t - last_seat_t >= 1.0:
                last_seat_t = t
                persons = people(frame)
                taken, stable = tracker.update(persons, t)
                last_ai[0] = time.time()
                # sơ đồ chỗ ngồi trên web: gửi khi có thay đổi (cách nhau ≥ 10 giây) hoặc mỗi phút
                if site and t - last_seat_send >= (60 if taken == last_taken else 10):
                    last_seat_send, last_taken = t, set(taken)
                    threading.Thread(target=site.send_seats, args=(seats, set(taken)), daemon=True).start()
                for label, conf in stable:
                    if label in sent:
                        continue
                    if not site:
                        print(f"✓ {label}: có người ngồi ổn định ({conf}%)")
                        sent.add(label)
                    elif session_id:
                        r = site.mark(label, conf)
                        if r.get("accepted"):
                            name = roster.get(label, {}).get("name", label)
                            print(f"✓ Điểm danh theo chỗ ngồi: {name} ({r.get('present')}/{r.get('total')})")
                            sent.add(label)
                        elif r.get("closed"):
                            session_id = None
                if t - last_print > 60:
                    last_print = t
                    empty = [s["label"] for s in seats if s["label"] not in taken]
                    print(f"{time.strftime('%H:%M:%S')}  {len(persons)} người · {len(taken)}/{len(seats)} chỗ có người"
                          + (f" · chỗ trống: {', '.join(empty)}" if empty else ""))
            # --- bạo lực: mỗi khung
            if vio:
                probs = base.most_suspicious(model(base.preprocess_wide(frame, size) if cfg.wide else base.preprocess(frame, size),
                                                   training=False).numpy(), vio.alert_idx)
                alert = vio.update(probs, t)
                vio_times.append(t)
                last_ai[0] = time.time()
                if alert:
                    print(f"\n⚠⚠ {time.strftime('%H:%M:%S')} CẢNH BÁO: nghi có xô xát / bạo lực ({alert['confidence']}%)\n")
                    alarm_until = t + 5
                    threading.Thread(target=base.beep, daemon=True).start()
                    if site:
                        threading.Thread(target=site.send_alert, args=(alert,), daemon=True).start()
            if args.show:
                view = frame.copy()
                h, w = view.shape[:2]
                for s in seats or []:
                    x1, y1, x2, y2 = s["box"]
                    col = (0, 180, 0) if s["label"] in taken else (0, 0, 220)
                    cv2.rectangle(view, (int(x1 * w), int(y1 * h)), (int(x2 * w), int(y2 * h)), col, 2)
                    cv2.putText(view, s["label"] + (" v" if s["label"] in sent else ""), (int(x1 * w) + 4, int(y1 * h) + 18),
                                cv2.FONT_HERSHEY_SIMPLEX, 0.5, col, 1)
                for x1, y1, x2, y2 in persons:
                    cv2.rectangle(view, (int(x1 * w), int(y1 * h)), (int(x2 * w), int(y2 * h)), (255, 200, 0), 1)
                if vio:
                    msg = "CANH BAO: NGHI CO XO XAT" if t < alarm_until else f"Muc nghi ngo bao luc {vio.level():.0f}%"
                    cv2.putText(view, msg, (10, h - 14), cv2.FONT_HERSHEY_SIMPLEX, 0.7, (0, 0, 255) if t < alarm_until else (255, 255, 255), 2)
                cv2.imshow("Smart Class AI - camera lop hoc (q: thoat)", view)
                if cv2.waitKey(1) & 0xFF == ord("q"):
                    break
            time.sleep(max(0.0, 1.0 / cfg.fps - (time.time() - t)))
    except KeyboardInterrupt:
        pass
    finally:
        cam.stop = True
        if args.show:
            cv2.destroyAllWindows()
        if seats:
            print("Chỗ trống lúc dừng:", ", ".join(s["label"] for s in seats if s["label"] not in taken) or "không")
        print("Đã dừng.")


if __name__ == "__main__":
    sys.exit(main())
