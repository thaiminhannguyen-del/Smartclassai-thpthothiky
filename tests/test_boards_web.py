"""Hai file firmware that <-> ma may chu that (SQLite): moi so do, lenh va cai dat tren web phai khop. Phan cung gia lap."""
import json, subprocess, sys, tempfile, types, urllib.request, urllib.error
from pathlib import Path
here = Path(__file__).resolve().parent
g = {'__file__': str(here / 'test_device.py'), '__name__': 'web'}
exec(compile((here / 'test_device.py').read_text(encoding='utf-8').split("m=load(ROOT/'ohstem/main.py')")[0], 'test_device_header', 'exec'), g)
ck, clock = g['ck'], g['clock']
a, b = (g['load'](g['ROOT'] / 'ohstem' / f) for f in ('main.py', 'main_mach_2.py'))
s, z = a['state'], b['state']
a['QUEUE_PATH'] = str(Path(tempfile.mkdtemp()) / 'q.json')
node = subprocess.Popen(['node', '--experimental-sqlite', str(here / 'worker_server.mjs')], stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, text=True)
try:
    base = 'http://127.0.0.1:' + node.stdout.readline().strip()
    opener, cookie = urllib.request.build_opener(urllib.request.ProxyHandler({})), ['']
    def call(path, body=None, key=None):
        h = {'content-type': 'application/json', 'origin': base, 'cookie': cookie[0]}
        if key: h['x-device-key'] = key
        try: r = opener.open(urllib.request.Request(base + path, json.dumps(body).encode() if body is not None else None, h))
        except urllib.error.HTTPError as e: r = e
        if r.headers.get('set-cookie'): cookie[0] = r.headers['set-cookie'].split(';')[0]
        return r.status, json.loads(r.read())
    def sync(m):
        data = json.loads(json.dumps(m['snapshot']()))
        code, res = call('/api/device/sync', data, 'TEST_ONLY_TOKEN'); ck(code == 200, res)
        m['handle_sync_result'](data, res); return res
    web = lambda: {**(call('/api/admin/status')[1].get('controls') or {}), **call('/api/public/status')[1]}
    def order(target, value, m):
        code, res = call('/api/admin/command', {'target': target, 'value': value}); ck(code == 202, (target, value, res))
        sync(m); sync(m)
        log = call('/api/admin/log')[1]['logs'][0]['result']; return log, web()
    ok = 'Thiết bị đã xác nhận'
    call('/api/auth/login', {'password': 'TEST_ONLY_PASSWORD'})
    # So do
    s.update(temperature=27.5, humidity=66, light_pct=48); z.update(air_pct=12, sound_pct=9, flame=False)
    sync(b); sync(a); w = web()
    ck((w['temperature'], w['humidity'], w['light_pct'], w['air_pct'], w['sound_pct'], w['flame'], w['smoke_pct']) == (27.5, 66, 48, 12, 9, False, None), 'so do hai mach len web')
    ck(w['online'] and w['safety_online'] and w['alarm_level'] == 0, 'hai mach truc tuyen')
    # Tung nut dieu khien tren web
    for v in (False, True): r, w = order('master', v, a); ck(r == ok and w['system_active'] is v, 'bat/tat he thong')
    for v in (True, False): r, w = order('light', v, a); ck(r == ok and w['light_on'] is v and w['light_mode'] == 'manual', 'den')
    for v in (70, 0): r, w = order('fan', v, a); ck(r == ok and w['fan_pct'] == v, 'quat')
    for v in (True, False): r, w = order('ac', v, a); ck(r == ok and w['ac_on'] is v and w['ac_wired'] is True, 'may lanh')
    for t in ('light_mode', 'fan_mode', 'ac_mode'):
        for v in ('manual', 'auto'): r, w = order(t, v, a); ck(r == ok and w[t] == v, t)
    for v in (True, False): r, w = order('door', v, a); ck(r == ok and w['door_open'] is v, 'cua')
    r, w = order('lcd', 'Xin chao lop', a); ck(r == ok and w['lcd_text'] == 'Xin chao lop', 'chu LCD')
    for v in ('test', 'mute'): r, w = order('buzzer', v, b); ck(r == ok, 'coi')
    z['mute_until'] = None
    # Cai dat: gia tri nho nhat va lon nhat web cho phep deu phai duoc mach nhan
    names = {'light_threshold': (a, 'LIGHT_THRESHOLD'), 'fan_temp_threshold': (a, 'FAN_TEMP_THRESHOLD'), 'ac_temp_threshold': (a, 'AC_TEMP_THRESHOLD'), 'smoke_threshold': (b, 'SMOKE_THRESHOLD'), 'sound_red': (b, 'NOISE_LIMIT'), 'trash_cm': (a, 'TRASH_DISTANCE_CM')}
    defaults = call('/api/public/settings')[1]['settings']
    for k, (m, var) in names.items(): ck(m[var] == defaults[k], 'mac dinh web = mac dinh mach: ' + k)
    for cfg in ({'light_threshold': 5, 'fan_temp_threshold': 20, 'ac_temp_threshold': 22, 'trash_cm': 3, 'smoke_threshold': defaults['smoke_threshold'] + 5, 'sound_yellow': 1, 'sound_red': 2},
                {'light_threshold': 95, 'fan_temp_threshold': 39, 'ac_temp_threshold': 40, 'trash_cm': 40, 'sound_red': 100}, {k: defaults[k] for k in (*names, 'sound_yellow')}):
        code, res = call('/api/admin/settings', cfg); ck(code == 200, res); sync(a); sync(b)
        for k, v in cfg.items():
            if k in names: ck(names[k][0][names[k][1]] == v, 'mach nhan cai dat %s=%s' % (k, v))
    for v in (0, 1):
        code, res = call('/api/admin/settings', {'noise_buzzer': v}); ck(code == 200, res); sync(b); ck(b['NOISE_ON'] is bool(v), 'cong tac nhac trat tu')
        ck(call('/api/admin/log')[1]['logs'][0]['action'] == 'Còi nhắc trật tự: ' + ('Bật' if v else 'Tắt'), 'nhat ky cong tac')
    ck(call('/api/admin/settings', {'noise_buzzer': 2})[0] == 400, 'gia tri la')
    # Phan hoi nhanh: vua bam nut thi web bao mach hoi lien tuc, va tra ket qua dung lenh do
    code, res = call('/api/admin/command', {'target': 'light', 'value': True}); got = lambda: next(c['result'] for c in call('/api/admin/status')[1]['commands'] if c['id'] == res['id'])
    ck(got() is None and sync(a)['fast'] is True and a['link']['fast'] and s['light_on'], 'den sang ngay lan hoi dau'); sync(a); ck(got() == 'ok', 'web biet lenh da xong')
    order('light_mode', 'auto', a)
    # May lanh o mach 2, hai mach chi noi chuyen qua web
    s['temperature'] = 35; sync(b); sync(a); a['apply_outputs'](); sync(a); w = web(); ck(w['ac_wired'] and w['ac_on'] and w['fan_pct'] == 0, 'web thay may lanh')
    sync(b); b['ac_step'](clock[0]); ck(b['ac_out'].digital == 1, 'mach 2 bat quat may lanh theo tin web'); s['temperature'] = 27.5; a['apply_outputs'](); sync(a); sync(b); b['ac_step'](clock[0]); ck(b['ac_out'].digital == 0, 'mat: tat')
    # Hen gio
    timer = lambda **k: call('/api/admin/timers', {'action': 'add', 'time': '07:00', 'days': [1], **k})
    for bad in ({'target': 'door', 'value': True}, {'target': 'buzzer', 'value': 'mute'}, {'target': 'fan', 'value': 101}, {'target': 'light', 'value': 'x'}, {'target': 'light', 'value': True, 'time': '25:00'}, {'target': 'light', 'value': True, 'days': [7]}): ck(timer(**bad)[0] == 400, bad)
    code, res = timer(target='fan', value=60); ck(code == 200 and res['timers'][0]['next'] and res['timers'][0]['days'] == [1], res)
    tid = res['timers'][0]['id']; ck(call('/api/admin/timers', {'action': 'toggle', 'id': tid, 'enabled': False})[1]['timers'][0]['next'] is None, 'tam dung'); ck(call('/api/admin/timers', {'action': 'delete', 'id': tid})[1]['timers'] == [], 'xoa')
    # Diem danh: RFID va camera
    code, res = call('/api/admin/attendance-session', {'action': 'start', 'session_id': '11111111-1111-4111-8111-111111111111'}); ck(code == 200, res); sync(a); ck(a['attendance_session'], 'mach 1 biet buoi diem danh dang mo')
    a['camera_sample'](a['CAMERA_LABELS'][0], 97, clock[0])   # mau dau tien sau khi mo phien duoc bo qua co chu dich
    for label in a['CAMERA_LABELS']:
        for _ in range(a['AI_STABLE_SAMPLES']): clock[0] += 300; a['camera_sample'](label, 97, clock[0])
    n = len(a['pending_scans']); ck(n == len(a['CAMERA_LABELS']), n)
    sync(a); sync(a); ck(not a['pending_scans'], 'web nhan het luot diem danh')
    ck(sum(r['present'] for r in call('/api/admin/attendance')[1]['students']) == n, 'ten camera trong mach khop danh sach lop tren web')
    for uid in a['STUDENTS']: a['queue_scan'](uid)
    sync(a); rows = {r['uid'] for r in call('/api/admin/attendance')[1]['students'] if r['uid']}
    ck(not a['pending_scans'] and rows == set(a['STUDENTS']), 'the RFID trong mach khop danh sach lop tren web')
    # Khong khi kem, co lua
    z['air_pct'] = 60; sync(b); ck(web()['air_bad'] is True, 'khong khi kem bao web')
    z.update(flame=True, level=2, buzzer_on=True); sync(b); sync(a); a['fire_step'](clock[0]); ck(s['fire'] and s['door_open'], 'web chuyen tin lua: mach 1 mo cua')
    sync(a); w = web(); ck(w['alarm_level'] == 2 and w['door_open'] and w['flame'] and w['buzzer_on'], 'web: chay, cua mo, coi keu')
    r, w = order('door', False, a); ck('từ chối' in r and w['door_open'], 'web khong dong duoc cua khi co lua'); r, w = order('buzzer', 'mute', b); ck('từ chối' in r, 'web khong tat duoc coi khi co lua')
finally: node.kill()
print('PASS %d boards <-> web assertions; real firmware files + real Worker code, mocked hardware' % g['checks'])
