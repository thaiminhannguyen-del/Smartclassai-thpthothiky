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
    def read_digital(self): return 1 - val.get(self.pin, 0)   # module that: khong lua = 1, co lua = 0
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
ck(m['ac_out'].pin == pins.D7_PIN and m['snapshot']()['controls']['ac_wired'] is True, 'quat may lanh o D7'); ck([m[k].pin for k in ('air_in', 'sound_in', 'smoke_in', 'flame_in', 'buzzer')] == [pins.A0_PIN, pins.A1_PIN, pins.A2_PIN, pins.D3_PIN, pins.D5_PIN], 'so do chan')
val[pins.A2_PIN] = 90
ck(run(m, 50000) == 0 and 'smoke_pct' not in m['snapshot']()['readings'], 'MQ-2 dang nong len: khong dung so do')
val[pins.A2_PIN] = 10; ck(run(m, 20000) == 0 and m['snapshot']()['readings']['smoke_pct'] == 10, 'nong xong: co so do, khong bao')
# lua
val[pins.D3_PIN] = 1; run(m, 200); ck(s['level'] == 0, 'nhieu 0,2 giay khong bao lua')
val[pins.D3_PIN] = 0; run(m, 100); val[pins.D3_PIN] = 1; s['sync_now'] = False; run(m, 300)
ck(s['level'] == 2 and s['flame'] is True and s['sync_now'], '0,3 giay co lua: chay, gui web ngay')
ck(run(m, 300000) == 1, 'con lua: coi keu lien tuc 5 phut khong ngat, khong can Wi-Fi')
for v in ('mute', 'test'): ck(m['apply_command']({'target': 'buzzer', 'value': v}) == 'rejected' and run(m, 1000) == 1, 'dang co lua: khong tat duoc coi')
ck(m['snapshot']()['controls']['buzzer_on'] is True, 'web thay coi dang keu')
for _ in range(10): val[pins.D3_PIN] = 0; run(m, 1500); val[pins.D3_PIN] = 1; ck(run(m, 500) == 1, 'lua chap chon: coi khong ngat')
val[pins.D3_PIN] = 0; s['sync_now'] = False; run(m, 3100); ck(s['level'] == 0 and s['sync_now'] and run(m, 5000) == 0, 'het lua 3 giay: coi im, bao web')
# khoi / nhiet do tang nhanh (khi co MQ-2)
empty = {'acks': []}; cid = '0' * 8 + '-0000-4000-8000-' + '0' * 12
def web(**k): m['handle_sync_result'](empty, dict({'ok': True}, **k))
val[pins.A2_PIN] = 80; run(m, 2000); d = run(m, 9000); ck(s['level'] == 1 and 0 < d < .15, 'chi khoi: bip ngan (%.2f)' % d)
web(temp_rise=True, config={'smoke_threshold': 30, 'sound_red': 55}); d = run(m, 6000); ck(s['level'] == 2 and .6 < d < .9, 'khoi + nhiet do tang: keu don dap (%.2f)' % d)
ck(m['SMOKE_THRESHOLD'] == 30 and m['NOISE_LIMIT'] == 55, 'nhan nguong moi tu web')
web(commands=[{'id': cid, 'target': 'buzzer', 'value': 'mute'}], temp_rise=True); ck(run(m, 14000) == 0 and m['snapshot']()['controls']['buzzer_on'] is False, 'tat coi canh bao khoi')
ck(m['snapshot']()['acks'] == [{'id': cid, 'result': 'ok'}], 'xac nhan lenh')
m['handle_sync_result']({'acks': [{'id': cid, 'result': 'ok'}]}, {'ok': True}); ck(not m['pending_acks'], 'xoa xac nhan da gui')
val[pins.D3_PIN] = 1; run(m, 300); ck(run(m, 3000) == 1, 'dang tat coi ma co lua: keu ngay'); val[pins.D3_PIN] = 0
ck(0 < run(m, 20000) < .4 and s['level'] == 1, 'het lua, con khoi: ve bip ngan')
m['apply_command']({'target': 'buzzer', 'value': 'mute'}); ck(run(m, 119000) == 0 and 0 < run(m, 9000) < .15, 'het 2 phut van con khoi: keu lai')
val[pins.A2_PIN] = 10; run(m, 40000); ck(s['level'] == 0 and run(m, 3000) == 0, 'het khoi: im')
web(temp_rise=True); run(m, 200); ck(s['level'] == 1, 'chi nhiet do tang: canh bao som'); run(m, 15000); ck(s['level'] == 0, 'mat mang 15 giay: bo dau hieu cu cua web')
ck(m['apply_command']({'target': 'buzzer', 'value': 'test'}) == 'ok' and run(m, 1900) == 1 and run(m, 3000) < .1 and not s['buzzer_on'], 'thu coi 2 giay')
m['SMOKE_THRESHOLD'] = m['NOISE_LIMIT'] = 40
for bad in ({'target': 'buzzer', 'value': True}, {'target': 'light', 'value': True}, {}): ck(m['apply_command'](bad) == 'rejected', 'lenh sai')
for bad in (0, 101, True, '30'): m['handle_sync_result'](empty, {'ok': True, 'config': {'smoke_threshold': bad, 'sound_red': bad}})
ck(m['SMOKE_THRESHOLD'] == m['NOISE_LIMIT'] == 40, 'nguong sai bi bo qua')
# goi HTTPS chan chuong trinh: dang co lua thi coi keu lien tuc, khong thi im
val[pins.D3_PIN] = 1; run(m, 300); m['before_blocking'](); ck(s['buzzer_on'] is True, 'coi khong im khi dang gui mang')
val[pins.D3_PIN] = 0; run(m, 4000); m['before_blocking'](); ck(s['buzzer_on'] is False, 'binh thuong: khong ket coi')
# am thanh: nhac trat tu
m = boot(); s = m['state']
def sound(level, seconds):
    """Chay that 20 ms mot buoc, tra ve (so tieng bip, tong ms keu)."""
    beeps = ms = 0
    for i in range(seconds * 50):
        val[pins.A1_PIN] = (100 if s['buzzer_on'] else level) if i % 3 == 0 else 2   # micro nghe ca tieng coi
        clock[0] += 20; was = s['buzzer_on']; m['sample_sound'](); m['buzzer_step'](clock[0]); beeps += s['buzzer_on'] and not was; ms += 20 * s['buzzer_on']
        if i % 50 == 49: m['close_sound_second']()
    return beeps, ms
ck(sound(20, 20) == (0, 0) and s['sound_pct'] == 20, 'lop binh thuong: im')
ck(sound(60, 2)[0] == 0, 'on 2 giay (roi sach, ho): khong nhac')
ck(sound(20, 10)[0] == 0, 'het on: khong nhac')
b, t = sound(60, 8); ck(1 <= b <= 4 and m['snapshot']()['controls']['buzzer_on'], 'on 5 giay: bat dau bip, web thay coi dang keu (%d)' % b)
b, t = sound(60, 120); ck(75 <= b <= 85 and .3 < t / 120000 < .36, 'con on 2 phut: bip deu khong ngung (%d)' % b)
ck(55 < s['sound_pct'] < 61, 'do on gui web la cua lop, khong phai tieng coi (%.0f)' % s['sound_pct'])
sound(38, 10); ck(s['noise_tick'] is not None, 'chi giam sat nguong: chua thoi')
b, t = sound(20, 6); ck(b <= 4 and s['noise_tick'] is None and not s['buzzer_on'], 'trat tu hon: thoi keu trong 6 giay (%d)' % b)
ck(sound(20, 60)[0] == 0 and not m['snapshot']()['controls']['buzzer_on'], 'im lang: coi khong tu nhac vi tieng cua chinh no')
sound(70, 10); ck(s['noise_tick'] is not None, 'on lai: bip lai')
m['apply_command']({'target': 'buzzer', 'value': 'mute'}); ck(sound(80, 100)[0] == 0, 'tat coi 2 phut cho gio hoat dong nhom'); ck(sound(80, 30)[0] > 5, 'het 2 phut con on: bip lai')
val[pins.D3_PIN] = 1; run(m, 400); ck(run(m, 5000) == 1, 'dang nhac ma co lua: chuyen sang keu lien mot hoi')
val[pins.D3_PIN] = 0; run(m, 4000); sound(20, 20); ck(not s['buzzer_on'], 'het lua, lop yen: im')
def switch(v): m['handle_sync_result'](empty, {'ok': True, 'config': {'noise_buzzer': v}})
sound(70, 10); switch(0); ck(sound(90, 300) == (0, 0) and s['sound_pct'] == 90, 'gio ra choi: tat 5 phut khong keu, van do on')
val[pins.D3_PIN] = 1; run(m, 400); ck(run(m, 3000) == 1, 'tat nhac on: co lua van keu'); val[pins.D3_PIN] = 0; run(m, 4000)
for bad in (None, 'x', 5): switch(bad); ck(m['NOISE_ON'] is False, 'gia tri la: giu nguyen')
switch(1); ck(sound(90, 10)[0] > 3, 'bat lai: nhac on nhu cu'); sound(20, 20)
sound(70, 10); m['sound_in'] = None
for _ in range(3): clock[0] += 1000; m['buzzer_step'](clock[0]); clock[0] += 600; m['sample_sound'](); m['close_sound_second']()
m['buzzer_step'](clock[0]); ck(s['noise_tick'] is None and s['sound_pct'] is None, 'mat cam bien am thanh: thoi keu'); m['sound_in'] = In(pins.A1_PIN)
# chua lap: khong gui so bia
for k in ('air_in', 'sound_in', 'smoke_in', 'flame_in', 'buzzer'): m[k] = None
s.update(air_pct=None, sound_pct=None, smoke_pct=None, flame=None); run(m, 1000); m['sample_sound'](); m['close_sound_second']()
m['ac_out'] = None; ck(m['link_data']()['ac'] is None, 'khong cam quat: bao mach 1 la khong co'); snap = m['snapshot'](); ck(set(snap['readings']) == {'wifi_rssi'} and snap['controls'] == {'buzzer_wired': False, 'buzzer_on': False, 'ac_wired': False, 'ac_on': False}, 'chua lap thi khong gui')
# coi OhStem: PWM 2,5 kHz, khong dung muc bat/tat
import sys
made = []
class PWM:
    def __init__(self, pin, freq, duty): self.pin, self.freq, self.log = pin, freq, [duty]; made.append(self)
    def duty(self, v): self.log.append(v)
sys.modules['machine'].Pin = lambda n: n; sys.modules['machine'].PWM = PWM
w = boot(False); w['buzzer'].writes.clear(); val[pins.D3_PIN] = 1; run(w, 1000); val[pins.D3_PIN] = 0; run(w, 4000)
ck(made[0].pin == pins.D5_PIN and made[0].freq == 2500 and made[0].log == [0, 512, 0] and not w['buzzer'].writes, 'coi keu bang PWM 2,5 kHz roi tat han')
del sys.modules['machine'].PWM; w = boot(False); ck(w['tone'] is None, 'may khong tao duoc PWM rieng')
val[pins.D3_PIN] = 1; run(w, 1000); ck(w['buzzer'].analog == 512, 'dung PWM cua thu vien OhStem')
# mac dinh cua mach that: chan D3 = 1 khi khong co lua thi khong bao
w = boot(False); ck(run(w, 20000) == 0 and w['state']['flame'] is False and w['flame_raw'] == 1, 'chan D3 = 1: khong co lua, coi im')
# phan HTTPS chep nguyen tu mach 1: sua mot ben phai sua ca hai
a, b = (g['ROOT'] / 'ohstem/main.py').read_text(encoding='utf-8'), path.read_text(encoding='utf-8')
cut = lambda t: t[t.index('def _write_all('):t.index('async def join_wifi')]
ck(cut(a) == cut(b), 'ham HTTPS hai mach giong nhau')
print('PASS %d board 2 mock assertions; real board not tested' % g['checks'])
