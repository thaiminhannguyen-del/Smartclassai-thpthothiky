"""Mach so 2 (an toan): logic voi phan cung OhStem gia lap. Chua thu tren mach that."""
import types
from pathlib import Path
src = (Path(__file__).resolve().parent / 'test_device.py').read_text(encoding='utf-8')
g = {'__file__': str(Path(__file__).resolve().parent / 'test_device.py'), '__name__': 'b2'}
exec(compile(src.split("m=load(ROOT/'ohstem/main.py')")[0], 'test_device_header', 'exec'), g)
ck, clock, pins = g['ck'], g['clock'], g['pins']
val = {}
class In(g['Pin']):
    def read_analog_percent(self): return val.get(self.pin, 5)
    def read_digital(self): return val.get(self.pin, 0)
pins.Pins = In
path = g['ROOT'] / 'ohstem/main_mach_2.py'
def boot(mq2=True):
    clock[0] = 1000; val.clear(); m = g['load'](path); ck(m['smoke_in'] is None, 'mac dinh: chua co MQ-2')
    if mq2: m['smoke_in'] = In(pins.A2_PIN)
    return m
def run(m, ms):
    on = total = 0
    for _ in range(ms // 100):
        clock[0] += 100; m['sample'](clock[0]); m['buzzer_step'](clock[0]); on += m['state']['buzzer_on']; total += 1
    return on / total
m = boot(); s = m['state']
ck([m[k].pin for k in ('air_in', 'sound_in', 'smoke_in', 'flame_in', 'buzzer')] == [pins.A0_PIN, pins.A1_PIN, pins.A2_PIN, pins.D3_PIN, pins.D5_PIN], 'so do chan')
val[pins.A2_PIN] = 90
ck(run(m, 50000) == 0 and 'smoke_pct' not in m['snapshot']()['readings'], 'MQ-2 dang nong len: khong dung so do')
val[pins.A2_PIN] = 10; ck(run(m, 20000) == 0 and m['snapshot']()['readings']['smoke_pct'] == 10, 'nong xong: co so do, khong bao')
# lua
val[pins.D3_PIN] = 1; run(m, 200); ck(s['level'] == 0, 'nhieu 0,2 giay khong bao lua')
val[pins.D3_PIN] = 0; run(m, 100); val[pins.D3_PIN] = 1; s['sync_now'] = False; run(m, 300)
ck(s['level'] == 1 and s['flame'] is True and s['sync_now'], '0,3 giay co lua: canh bao som, gui web ngay')
d = run(m, 9000); ck(0 < d < .15, 'canh bao som: bip ngan (%.2f)' % d)
val[pins.A2_PIN] = 80; run(m, 2000); ck(s['level'] == 2, 'lua + khoi = chay')
d = run(m, 6000); ck(.6 < d < .9, 'chay: keu don dap (%.2f), khong can Wi-Fi' % d)
# tat coi tu web
cid = '0' * 8 + '-0000-4000-8000-' + '0' * 12
empty = {'acks': []}
m['handle_sync_result'](empty, {'ok': True, 'alarm_level': 2, 'commands': [{'id': cid, 'target': 'buzzer', 'value': 'mute'}], 'config': {'smoke_threshold': 30}})
ck(run(m, 100000) == 0 and m['SMOKE_THRESHOLD'] == 30 and m['snapshot']()['controls']['buzzer_on'] is False, 'tat coi 2 phut + nhan nguong moi')
ck(m['snapshot']()['acks'] == [{'id': cid, 'result': 'ok'}], 'xac nhan lenh')
ck(run(m, 30000) > .2, 'het 2 phut van chay: keu lai')
m['handle_sync_result']({'acks': [{'id': cid, 'result': 'ok'}]}, {'ok': True, 'alarm_level': 2})
ck(not m['pending_acks'], 'xoa xac nhan da gui')
val[pins.A2_PIN] = 10; val[pins.D3_PIN] = 0; run(m, 30000); ck(s['level'] == 0 and run(m, 3000) == 0, 'het nguy hiem: im, muc cu cua web het han')
# tat coi luc canh bao som, sau do thanh chay -> keu lai
val[pins.D3_PIN] = 1; run(m, 500); m['apply_command']({'target': 'buzzer', 'value': 'mute'}); ck(run(m, 5000) == 0, 'tat coi canh bao som')
val[pins.A2_PIN] = 80; run(m, 2000); ck(run(m, 3000) > .6, 'nang hon thi keu lai ngay')
# web bao chay tu mach 1
m = boot(); s = m['state']; m['handle_sync_result'](empty, {'ok': True, 'alarm_level': 2}); ck(run(m, 5000) > .6, 'web bao chay (mach 1) -> coi keu')
ck(run(m, 15000) < .7 and run(m, 3000) == 0, 'mat mang 15 giay: bo muc cu cua web')
ck(m['apply_command']({'target': 'buzzer', 'value': 'test'}) == 'ok' and run(m, 1500) == 1 and run(m, 3000) < .4 and not s['buzzer_on'], 'thu coi 2 giay')
for bad in ({'target': 'buzzer', 'value': True}, {'target': 'light', 'value': True}, {}): ck(m['apply_command'](bad) == 'rejected', 'lenh sai')
for bad in (0, 101, True, '30'): m['handle_sync_result'](empty, {'ok': True, 'config': {'smoke_threshold': bad}})
ck(m['SMOKE_THRESHOLD'] == 40, 'nguong sai bi bo qua')
# goi HTTPS chan chuong trinh: dang chay thi coi keu lien tuc
val[pins.D3_PIN] = 1; val[pins.A2_PIN] = 90; run(m, 80000); m['before_blocking'](); ck(s['buzzer_on'] is True, 'coi khong im khi dang gui mang')
# CHUA co MQ-2 (bo module hien co): lua keo dai 5 giay = chay, khong can Wi-Fi
q = boot(False); z = q['state']; val[pins.D3_PIN] = 1
d = run(q, 4000); ck(z['level'] == 1 and d < .2 and 'flame_long' not in q['snapshot']()['readings'], 'lua ngan: chi bip')
z['sync_now'] = False; run(q, 1500); ck(z['level'] == 2 and z['sync_now'] and q['snapshot']()['readings']['flame_long'] is True and run(q, 3000) > .6, 'lua tren 5 giay: keu don dap')
val[pins.D3_PIN] = 0; run(q, 11000); ck(z['level'] == 0, 'tat lua: im sau 10 giay')
for _ in range(6): val[pins.D3_PIN] = 1; run(q, 1000); val[pins.D3_PIN] = 0; run(q, 1500)
ck(z['level'] == 1, 'chop ngan lap lai khong thanh chay')
run(q, 11000)
for _ in range(8): val[pins.D3_PIN] = 1; run(q, 600); val[pins.D3_PIN] = 0; run(q, 200)
ck(z['level'] == 2, 'ngon lua chap chon van tinh la keo dai')
val[pins.D3_PIN] = 0; run(q, 12000); val[pins.D3_PIN] = 1; run(q, 500); clock[0] += 5000; run(q, 300); ck(z['level'] == 2, 'HTTPS chan 5 giay khong lam dem lai tu dau')
# co MQ-2 thi lua keo dai mot minh van la canh bao som
w = boot(); val[pins.D3_PIN] = 1; run(w, 9000); ck(w['state']['level'] == 1, 'co MQ-2: can them khoi')
# am thanh
for peak in (10, 20, 30, 40, 50): val[pins.A1_PIN] = peak; m['sample_sound'](); val[pins.A1_PIN] = 0; m['sample_sound'](); m['close_sound_second']()
ck(s['sound_pct'] == 30, 'do on = trung binh 5 dinh')
# chua lap: khong gui so bia
for k in ('air_in', 'sound_in', 'smoke_in', 'flame_in', 'buzzer'): m[k] = None
s.update(air_pct=None, sound_pct=None, smoke_pct=None, flame=None); run(m, 1000); m['sample_sound'](); m['close_sound_second']()
snap = m['snapshot'](); ck(set(snap['readings']) == {'wifi_rssi'} and snap['controls'] == {'buzzer_wired': False, 'buzzer_on': False}, 'chua lap thi khong gui')
# phan HTTPS chep nguyen tu mach 1: sua mot ben phai sua ca hai
a, b = (g['ROOT'] / 'ohstem/main.py').read_text(encoding='utf-8'), path.read_text(encoding='utf-8')
cut = lambda t: t[t.index('def _write_all('):t.index('async def join_wifi')]
ck(cut(a) == cut(b), 'ham HTTPS hai mach giong nhau')
print('PASS %d board 2 mock assertions; real board not tested' % g['checks'])
