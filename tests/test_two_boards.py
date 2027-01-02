"""Hai mach noi chuyen voi nhau qua mang Wi-Fi gia lap, khong co Internet. Chua thu tren mach that."""
import types
from pathlib import Path
src = (Path(__file__).resolve().parent / 'test_device.py').read_text(encoding='utf-8')
g = {'__file__': str(Path(__file__).resolve().parent / 'test_device.py'), '__name__': 'link'}
exec(compile(src.split("m=load(ROOT/'ohstem/main.py')")[0], 'test_device_header', 'exec'), g)
ck, clock = g['ck'], g['clock']
net, air, log = {}, {'on': True}, []
class Sock:
    def __init__(self, ip): self.ip, self.box = ip, []; net[ip] = self
    def setsockopt(self, *a): pass
    def setblocking(self, v): pass
    def bind(self, a): ck(a == ('0.0.0.0', 50505), 'cong 50505')
    def close(self): net.pop(self.ip, None)
    def recvfrom(self, n):
        if not self.box: raise OSError(11)
        return self.box.pop(0)
    def sendto(self, data, to):
        log.append((self.ip, data))
        for ip, other in list(net.items()):
            if air['on'] and ip != self.ip and to[0] in (ip, '192.168.1.255'): other.box.append((data, (self.ip, 50505)))
def board(name, ip):
    m = g['load'](g['ROOT'] / 'ohstem' / name)
    m['DEVICE_TOKEN'] = 'TEST_ONLY_TOKEN'
    m['socket'] = types.SimpleNamespace(AF_INET=2, SOCK_DGRAM=2, socket=lambda *a: Sock(ip))
    m['wifi'] = types.SimpleNamespace(isconnected=lambda: True, ifconfig=lambda: (ip, '255.255.255.0', '', ''))
    return m
clock[0] = 1000
a, b = board('main.py', '192.168.1.10'), board('main_mach_2.py', '192.168.1.20')
s, z, servo = a['state'], b['state'], a['servo_D13']
angle = []; servo.servo_write = angle.append
def run(ms, one=True, two=True):
    for _ in range(ms // 100):
        clock[0] += 100; t = clock[0]
        for m, on in ((b, two), (a, one)):
            if not on: continue
            m['link_read'](t)
            if m is a: a['fire_step'](t)
            else: b['ac_step'](t)
            if m['link']['sent'] is None or t - m['link']['sent'] >= 1000 or (m is b and m.get('told') != z['flame']):
                m['told'] = z['flame']; m['link_send'](m['link_data'](), t)
pa, pb = (lambda: a['peer_data'](clock[0])), (lambda: b['peer_data'](clock[0]))
s.update(temperature=29.5, humidity=70); z.update(flame=False, air_pct=42, sound_pct=18)
run(4000); ck(pa()['air_pct'] == 42 and pa()['flame'] is False and pb()['temperature'] == 29.5, 'hai mach nhan so do cua nhau, khong can Internet')
ck(all(b'TEST_ONLY_TOKEN' not in d for _, d in log), 'khong gui khoa qua mang')
run(13000); ck(pa() and pb(), 'doi ma dung mot lan: van lien lac')
ck(not s['fire'] and not angle, 'binh thuong: khong dong vao cua')
# May lanh: mach 1 do nhiet do va quyet dinh, quat o mach 2 lam theo
out = b['ac_out']; ck(pa()['ac'] is False and a['ac_ready']() and not out.digital, 'mach 1 biet mach 2 co quat may lanh, dang tat')
s['temperature'] = 34; a['apply_outputs'](); run(1500); ck(out.digital == 1 and z['ac_on'] and pa()['ac'] is True and s['fan_pct'] == 0, 'nong 34 do: quat may lanh chay, quat thuong tat')
z['flame'] = True; b['ac_step'](clock[0]); ck(out.digital == 0, 'co lua: tat may lanh ngay'); z['flame'] = False; run(1500); ck(out.digital == 1, 'het lua: chay lai')
air['on'] = False; run(20000); ck(out.digital == 1, 'mat lien lac ngan: giu nguyen'); run(20000); ck(out.digital == 0, 'mat lien lac qua 30 giay: tu tat')
air['on'] = True; run(2500); ck(out.digital == 1, 'noi lai: chay tiep')
s['temperature'] = 29.5; a['apply_outputs'](); run(1500); ck(out.digital == 0, 'mat: tat may lanh'); log.clear(); angle.clear(); run(1500)
# Co lua
old = [d for ip, d in log if ip == '192.168.1.20']
z['flame'] = True; run(300); ck(s['fire'] and s['door_open'] and angle == [180] and s['door_deadline'] is None, 'co lua: mo cua trong 0,3 giay')
fire_packet = log[-1][1] if log[-1][0] == '192.168.1.20' else [d for ip, d in log if ip == '192.168.1.20'][-1]
a['open_door_five_seconds'](); a['close_door'](); a['local_disable']()
ck(angle == [180] and s['door_open'] and s['door_deadline'] is None, 'the RFID, nut bam, tat he thong: cua van mo')
ck(a['apply_command']({'target': 'door', 'value': False}) == 'rejected' and a['apply_command']({'target': 'door', 'value': True}) == 'ok' and angle == [180], 'web khong dong duoc cua luc co lua')
run(600000); ck(s['door_open'] and angle == [180], 'con lua 10 phut: cua van mo')
air['on'] = False; run(60000); ck(pa() is None and s['fire'] and s['door_open'], 'mach 2 mat lien lac giua dam chay: cua van mo')
air['on'] = True; z['flame'] = False; run(25000); ck(s['door_open'], 'het lua chua du 30 giay: chua dong')
z['flame'] = True; run(1000); z['flame'] = False; run(25000); ck(s['door_open'], 'lua lai: dem lai tu dau')
run(8000); ck(not s['fire'] and not s['door_open'] and angle == [180, 90], 'het lua 30 giay: dong cua')
a['open_door_five_seconds'](); ck(s['door_open'] and s['door_deadline'] is not None, 'the RFID mo cua 5 giay nhu cu'); a['close_door']()
# Gia mao, phat lai
def inject(d): net['192.168.1.10'].box.append((d, ('192.168.1.66', 50505)))
run(30000); angle.clear()
inject(fire_packet); run(300); ck(not s['fire'], 'phat lai goi "co lua" cu: bo qua')
fake = dict(b, link=b['link']); b['DEVICE_TOKEN'] = 'SAI_KHOA'; inject(b['link_pack']({'flame': True}, clock[0])); b['DEVICE_TOKEN'] = 'TEST_ONLY_TOKEN'
run(300); ck(not s['fire'], 'sai khoa: bo qua')
for junk in (b'', b'x' * 50, b'\xff' * 700, old[0][:-3], a['link_pack']({'flame': True}, clock[0])): inject(junk)
run(1000); ck(not s['fire'] and not angle and pa(), 'goi rac / goi cua chinh mach 1: bo qua, van lien lac')
# Wi-Fi chan mach-voi-mach: dung tin web chuyen
air['on'] = False; run(7000); ck(pa() is None, 'mat duong truc tiep')
a['handle_sync_result']({'scans': [], 'acks': []}, {'ok': True, 'peer': {'flame': True, 'air_pct': 40, 'sound_pct': 20}})
run(300); ck(s['fire'] and angle == [180], 'du phong: web bao co lua thi mo cua')
run(20000); ck(pa() is None and s['door_open'], 'tin web cu qua 15 giay: khong dung nua, cua van mo')
a['handle_sync_result']({'scans': [], 'acks': []}, {'ok': True, 'peer': None}); run(300); ck(s['door_open'], 'web khong co tin mach 2: khong coi la het lua')
# Mach 1 khoi dong lai
air['on'] = True; z['flame'] = True; a = board('main.py', '192.168.1.10'); s = a['state']; angle = []; a['servo_D13'].servo_write = angle.append
run(3000); ck(s['fire'] and angle == [180], 'mach 1 khoi dong lai giua dam chay: mo cua lai')
# Loi socket, mat Wi-Fi: khong chet chuong trinh, tu noi lai
def boom(*_): raise OSError(113)
net['192.168.1.10'].sendto = boom; run(1500); ck(a['link']['sock'] is not None, 'loi gui: tao lai socket')
up = a['wifi']; a['wifi'] = types.SimpleNamespace(isconnected=lambda: False); run(1500); ck(a['link']['sock'] is None and s['door_open'], 'mat Wi-Fi')
a['wifi'] = up; run(3000); ck(a['link']['sock'] is not None and pa(), 'co Wi-Fi lai: tu noi lai')
# Chay dung tac vu that cua hai file (task_link, task_sync), dong ho that
import asyncio, time as real
async def live():
    global a, b
    net.clear(); a, b = board('main.py', '192.168.1.10'), board('main_mach_2.py', '192.168.1.20')
    posts = {'a': 0, 'b': 0}
    async def nap(ms): await asyncio.sleep(ms / 1000)
    for m, k in ((a, 'a'), (b, 'b')):
        m['asleep_ms'] = nap; m['time'].ticks_ms = lambda: int(real.monotonic() * 1000)
        def post(data, k=k): posts[k] += 1; return {'ok': True}
        m['post_https_json'] = post
        async def joined(): return True
        m['join_wifi'] = joined
    a['QUEUE_PATH'] = '/tmp/scai-test-queue.json'
    tasks = [asyncio.ensure_future(f()) for f in (a['task_link'], b['task_link'], a['task_sync'], b['task_sync'])]
    await asyncio.sleep(2.5); ck(a['peer_data'](a['time'].ticks_ms()) is not None, 'tac vu that: hai mach lien lac')
    b['state']['flame'] = True; await asyncio.sleep(.5); ck(a['state']['fire'] and a['state']['door_open'], 'tac vu that: co lua, cua mo duoi 0,5 giay')
    n = posts['a']; await asyncio.sleep(9); ck(posts['a'] > n, 'cua mo khan cap: mach 1 van gui so do len web')
    for t in tasks: t.cancel()
asyncio.run(live())
cut = lambda f: (lambda t: t[t.index('# ===== HAI MACH'):t.index('# ===== HET PHAN CHUNG')])((g['ROOT'] / 'ohstem' / f).read_text(encoding='utf-8'))
ck(cut('main.py') == cut('main_mach_2.py'), 'phan noi chuyen hai mach giong nhau')
# Nhip gui web: chi thua khi web bao khong ai xem va khong phai cho tin lua qua web
for m in (a, b):
    L, t = m['link'], clock[0]
    def wait(idle, tick, web): L.update(idle=idle, tick=tick, web=web); return m['sync_wait'](t)
    ck(wait(False, t, None) == 2000 and wait(True, t, {'flame': False}) == 12000 and wait(True, None, None) == 12000, 'nhip gui')
    ck(wait(True, t - 7000, {'flame': False}) == 2000, 'mat noi truc tiep thi gui nhanh')
    m['link_from_web']({'ok': True, 'idle': True, 'fast': True}, t); ck(m['sync_wait'](t) == 600, 'vua bam nut tren web: hoi lien tuc')
    m['link_from_web']({'ok': True}, t); ck(L['idle'] is False and L['fast'] is False, 'may chu cu khong co idle: gui nhanh')
print('PASS %d two-board link mock assertions; real boards not tested' % g['checks'])
