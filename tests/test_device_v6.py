"""V6 firmware checks with the same mocked OhStem hardware as test_device.py. Not a physical test."""
from pathlib import Path
src = (Path(__file__).resolve().parent / 'test_device.py').read_text(encoding='utf-8')
header = src.split("m=load(ROOT/'ohstem/main.py')")[0]
g = {'__file__': str(Path(__file__).resolve().parent / 'test_device.py'), '__name__': 'v6'}
exec(compile(header, 'test_device_header', 'exec'), g)
m = g['load'](g['ROOT'] / 'ohstem/main.py'); s = m['state']; ck = g['ck']; clock = g['clock']
import tempfile
with tempfile.TemporaryDirectory() as tmp:
    m['QUEUE_PATH'] = str(Path(tmp) / 'q.json')
    # Pins unchanged
    ck(m['led_D3'].pin == g['pins'].D3_PIN and m['servo_D13'].pin == g['pins'].D13_PIN, 'V5 pins unchanged')
    # Web thresholds
    m['apply_web_config']({'light_threshold': 40, 'fan_temp_threshold': 28})
    ck(m['LIGHT_THRESHOLD'] == 40 and m['FAN_TEMP_THRESHOLD'] == 28, 'thresholds from web')
    s['system_active'] = True; s['light_mode'] = 'auto'; s['fan_mode'] = 'auto'
    s['temperature'] = 29; s['light_pct'] = 35; m['apply_outputs']()
    ck(s['fan_pct'] == 100 and s['light_on'], 'auto uses new thresholds')
    for bad in ({'light_threshold': 500}, {'fan_temp_threshold': True}, {'fan_temp_threshold': '25'}, None, []):
        m['apply_web_config'](bad)
    ck(m['LIGHT_THRESHOLD'] == 40 and m['FAN_TEMP_THRESHOLD'] == 28, 'invalid config ignored')
    # LCD text command
    ck(m['apply_command']({'target': 'lcd', 'value': 'Kiem tra 15 phut'}) == 'ok' and s['lcd_msg'] == 'Kiem tra 15 phut', 'lcd command')
    ck(m['apply_command']({'target': 'lcd', 'value': 'Có dấu'}) == 'rejected', 'lcd rejects non-ASCII')
    ck(m['apply_command']({'target': 'lcd', 'value': 'x' * 33}) == 'rejected', 'lcd rejects > 32 chars')
    snap = m['snapshot']()
    ck(snap['lcd_text'] == 'Kiem tra 15 phut' and snap['controls']['trash_open'] is False, 'snapshot has lcd + trash')
    ck(set(snap['readings']) == {'temperature', 'humidity', 'light_pct', 'light_a1_pct', 'wifi_rssi'}, 'no fake extra sensors')
    m['extra_readings'] = lambda: {'smoke_pct': 12, 'flame': False, 'bogus': 1, 'co2_ppm': None}
    snap = m['snapshot']()
    ck(snap['readings'].get('smoke_pct') == 12 and snap['readings'].get('flame') is False and 'bogus' not in snap['readings'] and 'co2_ppm' not in snap['readings'], 'extra sensors pass-through')
    # handle_sync_result applies config
    data = {'scans': [], 'acks': []}
    m['handle_sync_result'](data, {'ok': True, 'attendance_session': None, 'accepted_scan_ids': [], 'commands': [], 'config': {'light_threshold': 30, 'fan_temp_threshold': 30}})
    ck(m['LIGHT_THRESHOLD'] == 30 and m['FAN_TEMP_THRESHOLD'] == 30, 'sync result applies config')
    # May lanh: 2 muc nhiet
    m['apply_web_config']({'fan_temp_threshold': 30, 'ac_temp_threshold': 33})
    ck(m['AC_TEMP_THRESHOLD'] == 33 and m['ac_out'] is None, 'AC threshold from web, AC_PIN chua noi')
    s.update(system_active=True, fan_mode='auto', ac_mode='auto', ac_on=False, ac_manual=False)
    s['temperature'] = 35; m['apply_outputs'](); ck(s['ac_on'] and s['fan_pct'] == 100, 'chua co quat may lanh: quat thuong van chay')
    s['ac_on'] = False; m['link'].update(data={'ac': False}, tick=clock[0])   # mach 2 bao co quat may lanh
    for t, fan, ac, lbl in ((29, 0, False, '29C: khong bat gi'), (31, 100, False, '31C: chi quat'), (33, 0, True, '33C: may lanh, tat quat'),
                            (32.5, 0, True, '32.5C: van giu may lanh (tre 1 do)'), (31.9, 100, False, '31.9C: tat may lanh, quay lai quat'), (None, 0, False, 'mat so do: may lanh giu trang thai, quat nhu V5')):
        s['temperature'] = t; m['apply_outputs'](); ck(s['fan_pct'] == fan and s['ac_on'] == ac, lbl)
    m['apply_web_config']({'ac_temp_threshold': 28}); s['temperature'] = 30.5; m['apply_outputs']()
    ck(s['ac_on'] is False and s['fan_pct'] == 100, 'nguong may lanh luon cao hon nguong quat')
    for bad in ({'ac_temp_threshold': 99}, {'ac_temp_threshold': True}, {'ac_temp_threshold': '33'}):
        m['apply_web_config'](bad)
    ck(m['AC_TEMP_THRESHOLD'] == 28, 'AC threshold sai bi bo qua')
    m['apply_web_config']({'ac_temp_threshold': 33})
    ck(m['apply_command']({'target': 'ac', 'value': True}) == 'ok' and s['ac_on'] and s['ac_mode'] == 'manual', 'lenh web bat may lanh (thu cong)')
    s['temperature'] = 20; m['apply_outputs'](); ck(s['ac_on'], 'thu cong: giu may lanh')
    ck(m['apply_command']({'target': 'ac', 'value': 'on'}) == 'rejected', 'lenh may lanh sai kieu bi tu choi')
    ck(m['apply_command']({'target': 'ac_mode', 'value': 'auto'}) == 'ok' and not s['ac_on'], 'tu dong lai: 20C tat may lanh')
    m['local_disable'](); ck(not s['ac_on'] and s['fan_pct'] == 0, 'tat he thong -> tat may lanh')
    ck(m['apply_command']({'target': 'ac', 'value': True}) == 'rejected', 'he thong tat: tu choi bat may lanh')
    m['local_enable'](); ck(m['snapshot']()['controls']['ac_wired'] is True, 'mach 2 co quat may lanh'); m['link'].update(data=None, tick=None)
    snap = m['snapshot']()
    ck(snap['controls']['ac_mode'] == 'auto' and snap['controls']['ac_on'] is False and snap['controls']['ac_wired'] is False, 'snapshot co may lanh + chua noi day')
    # Chuyen sang thu cong thi giu nguyen den/quat dang chay, khong tu tat
    s.update(temperature=31, light_pct=10, light_mode='auto', fan_mode='auto', ac_mode='auto'); m['apply_outputs'](); ck(s['light_on'] and s['fan_pct'] == 100, 'tu dong: den sang, quat chay')
    for t in ('light_mode', 'fan_mode', 'ac_mode'): m['apply_command']({'target': t, 'value': 'manual'})
    ck(s['light_on'] and s['fan_pct'] == 100 and not s['ac_on'], 'sang thu cong: giu nguyen')
    s['light_pct'] = 90; s['temperature'] = 20; m['apply_outputs'](); ck(s['light_on'] and s['fan_pct'] == 100, 'thu cong: cam bien khong doi duoc')
    ck(m['apply_command']({'target': 'light', 'value': False}) == 'ok' and not s['light_on'] and m['apply_command']({'target': 'fan', 'value': 0}) == 'ok' and s['fan_pct'] == 0, 'tat bang tay')
    for t in ('light_mode', 'fan_mode', 'ac_mode'): m['apply_command']({'target': t, 'value': 'auto'})
    s['light_pct'] = 50; m['apply_web_config']({'light_threshold': 60}); ck(s['light_on'], 'nguong moi co tac dung ngay'); m['apply_web_config']({'light_threshold': 30}); ck(not s['light_on'], 'tra nguong cu')
    for v, want in ((25, 25), (2, 25), (True, 25), ('9', 25), (10, 10)): m['apply_web_config']({'trash_cm': v}); ck(m['TRASH_DISTANCE_CM'] == want, 'nguong thung rac')
    class FakePin:
        def __init__(self): self.v = None
        def write_digital(self, v): self.v = v
    fp = FakePin(); m['ac_out'] = fp; s['temperature'] = 35; m['apply_outputs']()
    ck(fp.v == 1 and m['snapshot']()['controls']['ac_wired'] is True, 'khi noi day: chan may lanh len 1')
print('PASS %d V6 firmware mock assertions; real board not tested' % g['checks'])
