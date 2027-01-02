"""Chạy trọn chương trình camera_ip_bao_luc.py với máy chủ thật (SQLite): video giả, mô hình giả luôn trả 72% bạo lực.
72% thấp hơn ngưỡng 75% nên lúc đầu không được báo; đổi cấu hình trên web xuống 70% thì phải báo mà không cần chạy lại.
Cần numpy và opencv-python-headless. Chạy: python3 tests/test_camera_ip.py"""
import json, os, re, subprocess, sys, tempfile, threading, time, urllib.error
from pathlib import Path
import cv2
import numpy as np
R = Path(__file__).resolve().parents[1]
sys.dont_write_bytecode = True
sys.path.insert(0, str(R / 'ai_training'))
import camera_ip_bao_luc as k
n = 0
def ck(ok, msg):
    global n
    assert ok, msg
    n += 1

# --- bộ lọc theo thời gian
for step in (.2, .51, .9):  # máy nhanh, máy chậm
    d = k.ViolenceDetector(['binh_thuong', 'bao_luc'])
    ck(sum(bool(d.update([.1, .9], i * step)) for i in range(int(6 / step))) == 1, f'cảnh báo khi {step}s mỗi khung')
d = k.ViolenceDetector(['binh_thuong', 'bao_luc'])
ck(not any(d.update([.01, .99] if i == 20 else [.9, .1], i * .2) for i in range(60)), 'một khung nhiễu không báo')
d = k.ViolenceDetector(['binh_thuong', 'bao_luc'])
ck(not any(d.update([.01, .99], i * 20) for i in range(5)), 'khung rời rạc do rớt mạng không báo')
c = k.LiveConfig(75, 1.5, .5, 5, 30, True); good = dict(threshold=70, hold_s=1, ratio=.5, fps=10, cooldown_s=30, wide=False, updated_at=5)
for bad in (None, {}, {**good, 'threshold': 5}, {**good, 'fps': '9'}, {**good, 'hold_s': True}, {**good, 'wide': 1}):
    ck(not c.apply(bad) and c.threshold == 75, 'bỏ qua cấu hình sai')
ck(c.apply(good) and c.threshold == 70 and not c.wide and not c.apply(good), 'nhận cấu hình đúng một lần')

# --- link camera lưu trên máy
with tempfile.TemporaryDirectory() as tmp:
    k.__file__ = str(Path(tmp) / 'x.py'); k.input = lambda _: '"rtsp://cam/1"'
    ck(k.camera_source(None) == 'rtsp://cam/1', 'hỏi link lần đầu'); del k.input
    ck(k.camera_source(None) == 'rtsp://cam/1' and k.camera_source('0') == '0', 'lần sau đọc lại')

    # --- chạy trọn chương trình
    video = str(Path(tmp) / 'v.avi'); w = cv2.VideoWriter(video, cv2.VideoWriter_fourcc(*'MJPG'), 25, (320, 180))
    for i in range(1500): w.write(np.full((180, 320, 3), i % 255, np.uint8))
    w.release()
    real = cv2.VideoCapture
    class Slow:  # phát video đúng tốc độ như camera thật
        def __init__(self, s): self.c = real(s)
        def read(self): time.sleep(.04); return self.c.read()
        def __getattr__(self, a): return getattr(self.c, a)
    cv2.VideoCapture = Slow
    shapes = set()
    class Out:
        def __init__(self, a): self.a = a
        def numpy(self): return self.a
    def model(x, training): shapes.add(x.shape); return Out(np.tile([.28, .72], (len(x), 1)))
    k.load_model = lambda p: (model, ['binh_thuong', 'bao_luc'], 224)
    k.beep = lambda: None
    naps = time.sleep; k.time = type('T', (), {**{a: staticmethod(getattr(time, a)) for a in ('time', 'strftime')}, 'sleep': staticmethod(lambda s: naps(min(s, 1)))})
    srv = subprocess.Popen(['node', '--experimental-sqlite', str(R / 'tests/worker_server.mjs')], stdout=subprocess.PIPE, text=True)
    try:
        url = re.search(r'http://127\.0\.0\.1:\d+|\d{4,5}', srv.stdout.readline()).group(0)
        url = url if url.startswith('http') else 'http://127.0.0.1:' + url
        os.environ['SCAI_ADMIN_PASSWORD'] = os.environ.get('TEST_ADMIN', 'TEST_ONLY_PASSWORD')
        threading.Thread(target=k.main, args=(['--camera', video, '--model', 'x', '--web', url],), daemon=True).start()
        web = k.Website(url, os.environ['SCAI_ADMIN_PASSWORD']); web.login()
        import urllib.request
        get = lambda: json.loads(urllib.request.urlopen(urllib.request.Request(url + '/api/admin/safety', headers={'cookie': 'lhtm_session=' + web.session})).read())
        def wait(f, s=20):
            end = time.time() + s
            while time.time() < end:
                x = get()
                if f(x): return x
                time.sleep(.3)
            raise AssertionError(f'chờ quá lâu: {get()}')
        x = wait(lambda x: x['camera'] and x['camera']['config_at'] == 0 and x['camera']['working'] and x['camera']['fps'])
        ck(x['open'] == 0 and 71 < x['camera']['peak'] < 73, '72% dưới ngưỡng 75%: không báo, web thấy mức nghi ngờ')
        ck(3.5 < x['camera']['fps'] <= 5.5 and (3, 224, 224, 3) in shapes, 'chạy 5 khung/giây, nhìn 3 ô')
        # hình cho trang Giám sát: chỉ đúng địa chỉ web và đúng máy này
        def pic(origin=url, host=None):
            h = {**({'origin': origin} if origin else {}), **({'host': host} if host else {})}
            try:
                r = urllib.request.urlopen(urllib.request.Request('http://127.0.0.1:8765/frame.jpg', headers=h), timeout=5); return r.status, r.headers, r.read()
            except urllib.error.HTTPError as e: return e.code, e.headers, b''
        s, h, jpg = pic(); ck(s == 200 and h['access-control-allow-origin'] == url and h['x-level'] == '72', 'trang web lấy được hình và mức nghi ngờ')
        ck(cv2.imdecode(np.frombuffer(jpg, np.uint8), 1).shape == (180, 320, 3), 'hình JPEG đúng cỡ')
        for bad in ({'origin': 'https://evil.example'}, {'origin': None}, {'host': 'evil.example:8765'}):
            s, h, jpg = pic(**bad); ck(s == 403 and not jpg and not h['access-control-allow-origin'], 'từ chối nơi khác lấy hình')
        cfg = web._post('/api/admin/safety/config', dict(threshold=70, hold_s=1, ratio=.5, fps=10, cooldown_s=30, wide=False))['config']
        x = wait(lambda x: x['camera']['config_at'] == cfg['updated_at'] and x['open'] == 1)
        ck(x['alerts'][0]['confidence'] == 72, 'đổi ngưỡng trên web: chương trình báo ngay, không chạy lại')
        x = wait(lambda x: x['camera']['fps'] > 7); ck((1, 224, 224, 3) in shapes, 'đổi FPS và vùng quan sát khi đang chạy')
    finally:
        srv.kill()
print(f'PASS {n} test_camera_ip (video và mô hình giả; camera thật, TensorFlow thật: NOT TESTED)')
os._exit(0)
