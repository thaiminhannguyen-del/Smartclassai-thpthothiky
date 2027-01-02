"""join_wifi cua hai mach voi trinh dieu khien Wi-Fi ESP32 gia lap. Chua thu tren mach that."""
import asyncio, contextlib, io, types
from pathlib import Path
here = Path(__file__).resolve().parent
g = {'__file__': str(here / 'test_device.py'), '__name__': 'wifi'}
exec(compile((here / 'test_device.py').read_text(encoding='utf-8').split("m=load(ROOT/'ohstem/main.py')")[0], 'test_device_header', 'exec'), g)
ck = g['ck']
class Esp:
    """Giong ESP32: connect() khi dang noi thi bao Wifi Internal Error."""
    def __init__(self, end, busy=True): self.end, self.busy, self.polls, self.ok, self.scans = end, busy, 0, False, 0
    def active(self, *a): pass
    def config(self, **k): ck(k == {'reconnects': 2}, 'config')
    def disconnect(self): self.busy = False
    def connect(self, s, p):
        if self.busy: raise OSError('Wifi Internal Error')
        self.busy, self.polls = True, 0
    def status(self, *a):
        self.polls += 1
        if self.polls < 3: return 1001
        self.ok = self.end == 1010; return self.end
    def isconnected(self): return self.ok
    def scan(self): self.scans += 1; return [(b'Lop hoc', b'', 1, -50, 3, False)]
async def nap(ms): pass
for name in ('main.py', 'main_mach_2.py'):
    m = g['load'](g['ROOT'] / 'ohstem' / name); m['asleep_ms'] = nap
    def go(esp):
        m['wifi'] = esp; out = io.StringIO()
        with contextlib.redirect_stdout(out): ok = asyncio.run(m['join_wifi']())
        return ok, out.getvalue()
    ok, out = go(Esp(1010)); ck(ok and 'Internal' not in out, 'dang noi do dang van noi lai duoc')
    e = Esp(202); ok, out = go(e); ck(not ok and 'SAI MAT KHAU' in out and 'Lop hoc' in out, out)
    ok, out = go(e); ck(not ok and 'Internal' not in out and e.scans == 1, 'lan sau khong con Internal Error, chi quet mot lan')
    ok, out = go(Esp(201)); ck(not ok and 'KHONG THAY' in out, out)
    m['wifi_scanned'] = False; m['state']['flame' if 'mach_2' in name else 'fire'] = True
    e = Esp(201); go(e); ck(e.scans == 0, 'dang co lua thi khong quet')
print('PASS %d Wi-Fi mock assertions; real board not tested' % g['checks'])
