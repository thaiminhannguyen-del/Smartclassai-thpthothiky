"""Mach doc cau tra loi cua web: du do dai, chia khuc, hoac khong ghi do dai va bao loi luc may chu dong ket noi."""
import json, ssl, socket
from pathlib import Path
here = Path(__file__).resolve().parent
g = {'__file__': str(here / 'test_device.py'), '__name__': 'http'}
exec(compile((here / 'test_device.py').read_text(encoding='utf-8').split("m=load(ROOT/'ohstem/main.py')")[0], 'test_device_header', 'exec'), g)
ck = g['ck']
want = {'ok': True, 'config': {'x': {'y': 1}}, 'commands': [{'id': 'a', 'target': 'light', 'value': True, 'text': 'Đèn } "'}]}
body = json.dumps(want, ensure_ascii=False).encode()
class Conn:
    """Giong luong cua MicroPython: read(n) doc toi khi du n; loi giua chung thi mat phan da doc."""
    def __init__(self, raw, reset): self.raw, self.reset, self.sent = raw, reset, b''
    def settimeout(self, t): pass
    def connect(self, a): pass
    def close(self): pass
    def write(self, b): self.sent += bytes(b); return len(b)
    def _take(self, n):
        out, self.raw = self.raw[:n], self.raw[n:]
        if len(out) < n and self.reset: raise OSError(128, 'ENOTCONN')
        return out
    def read(self, n): return self._take(n)
    def readline(self): return self._take(self.raw.index(b'\n') + 1)
head = b'HTTP/1.1 200 OK\r\nContent-Type: application/json\r\n'
k = len(body) // 2
replies = {'content-length': head + b'Content-Length: %d\r\n\r\n' % len(body) + body,
           'chunked': head + b'Transfer-Encoding: chunked\r\n\r\n%x\r\n' % k + body[:k] + b'\r\n%x\r\n' % (len(body) - k) + body[k:] + b'\r\n0\r\n\r\n',
           'khong ghi do dai': head + b'Connection: close\r\n\r\n' + body}
for f in ('main.py', 'main_mach_2.py'):
    m = g['load'](g['ROOT'] / 'ohstem' / f)
    for name, raw in replies.items():
        for reset in (False, True):
            c = Conn(raw, reset)
            m['socket'] = type('S', (), {'getaddrinfo': staticmethod(lambda *a: [(2, 1, 0, '', ('1.2.3.4', 443))]), 'socket': staticmethod(lambda *a: c), 'SOCK_STREAM': 1})
            m['ssl'] = type('T', (), {'wrap_socket': staticmethod(lambda s, **k: s)})
            ck(m['post_https_json']({'a': 1}) == want, (f, name, reset))
            ck(c.sent.startswith(b'POST /api/device/sync HTTP/1.1\r\n') and b'Connection: close' in c.sent, 'yeu cau')
print('PASS', g['checks'], 'HTTP read assertions')
