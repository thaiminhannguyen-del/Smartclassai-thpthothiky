# SCAI V6 - MACH YOLO UNO SO 2 (mach an toan): lua, khoi, chat luong khong khi, am thanh, coi bao.
# Mach so 1 (ohstem/main.py) giu nguyen day va chan. Hai mach chay doc lap, cung gui len mot Worker.
# Cam day (module OhStem, day Grove), theo chu in tren mach:
#   cong A1-A0 = MQ-135 (khong khi)   cong A2-A1 = am thanh   cong D4-D3 = cam bien lua   cong D6-D5 = coi bao
#   cong A3-A2 = de danh cho MQ-2 (khoi/gas), CHUA CO
# Coi tu keu tai cho, KHONG can Wi-Fi. Day la mo hinh hoc tap, khong thay the he thong PCCC dat chuan.
# Khong chia se file da dien mat khau. DEVICE_TOKEN dung CHUNG voi mach so 1.
WIFI_SSID = 'NHAP_WIFI_SSID'
WIFI_PASSWORD = 'NHAP_WIFI_PASSWORD'
WORKER_URL = 'https://lophocthongminh.tranthanhliem-cmpp.workers.dev'
DEVICE_TOKEN = 'NHAP_DEVICE_TOKEN'
DEVICE_ID = 'lhtm-yolo-uno-2'
HTTP_TIMEOUT = 4

from pins import *
from yolo_uno import *
import yolo_uno
import network
import socket
import ssl
import time
import json

# CHUA LAP cam bien nao thi doi chan do thanh None (vd AIR_PIN = None).
# Chan de trong ma van bat se doc ra so rac va co the bao dong gia.
AIR_PIN = A0_PIN
SOUND_PIN = A1_PIN
SMOKE_PIN = None         # Chua co MQ-2. Khi da cam MQ-2 vao cong A3-A2: doi thanh A2_PIN
FLAME_PIN = D3_PIN
BUZZER_PIN = D5_PIN

FLAME_ON_VALUE = 1       # Module lua OhStem: co lua = 1. Loai khac thuong nguoc lai: doi thanh 0.
BUZZER_PWM = False       # Neu coi chi "tach" mot tieng ma khong keu: doi thanh True.
SMOKE_THRESHOLD = 40     # %; web gui nguong moi xuong
MQ_WARMUP_MS = 60000     # MQ-2/MQ-135 can nong len; truoc do khong dung so do
SAMPLE_MS = 100
FLAME_SAMPLES = 3        # 3 lan doc lien tiep (0,3 giay) moi tin
FLAME_LONG_MS = 5000     # chi dung khi CHUA co MQ-2: lua keo dai 5 giay = chay
HOLD_MS = 10000          # giu moi dau hieu them 10 giay de coi va web khong nhap nhay
MUTE_MS = 120000         # tat coi tu web: 2 phut, sau do neu van con nguy hiem thi keu lai
TEST_MS = 2000
SYNC_MS = 3500
SERVER_FRESH_MS = 15000  # muc bao tu web chi co gia tri trong 15 giay

air_in = Pins(AIR_PIN) if AIR_PIN is not None else None
sound_in = Pins(SOUND_PIN) if SOUND_PIN is not None else None
smoke_in = Pins(SMOKE_PIN) if SMOKE_PIN is not None else None
flame_in = Pins(FLAME_PIN) if FLAME_PIN is not None else None
buzzer = Pins(BUZZER_PIN) if BUZZER_PIN is not None else None
wifi = network.WLAN(network.STA_IF)

state = {'air_pct': None, 'sound_pct': None, 'smoke_pct': None, 'flame': None,
         'level': 0, 'flame_tick': None, 'smoke_tick': None, 'long_tick': None, 'flame_since': None, 'server_level': 0, 'server_tick': None,
         'mute_until': None, 'mute_level': 0, 'test_until': None, 'buzzer_on': False, 'sync_now': False}
boot_tick = time.ticks_ms()
warm = False
flame_count = 0
flame_miss = 0
sound_peak = None
sound_peaks = []
pending_acks = []
seen_commands = {}
seen_order = []
shutdown = False


def write_buzzer(on):
    on = bool(on)
    if buzzer is None or on == state['buzzer_on']: return
    if BUZZER_PWM: buzzer.write_analog(512 if on else 0)
    else: buzzer.write_digital(1 if on else 0)
    state['buzzer_on'] = on


def read_pct(pin):
    if pin is None: return None
    try:
        v = float(pin.read_analog_percent())
        return v if 0 <= v <= 100 else None
    except Exception as exc:
        print('Analog:', exc)
        return None


def smooth(old, new):
    # Lam muot de mot lan doc nhieu khong gay bao dong gia.
    if new is None: return None
    return new if old is None else old * 0.9 + new * 0.1


def recent(key, tick):
    if state[key] is not None and time.ticks_diff(tick, state[key]) >= HOLD_MS: state[key] = None
    return state[key] is not None


def sample(tick):
    # Goi moi 100 ms.
    global warm, flame_count, flame_miss
    if not warm and time.ticks_diff(tick, boot_tick) >= MQ_WARMUP_MS: warm = True
    if warm:
        state['smoke_pct'] = smooth(state['smoke_pct'], read_pct(smoke_in))
        state['air_pct'] = smooth(state['air_pct'], read_pct(air_in))
    if flame_in is not None:
        try:
            flame_count = min(FLAME_SAMPLES, flame_count + 1) if flame_in.read_digital() == FLAME_ON_VALUE else 0
            if flame_count >= FLAME_SAMPLES:
                flame_miss = 0
                state['flame_tick'] = tick
                if state['flame_since'] is None: state['flame_since'] = tick
                if smoke_in is None and time.ticks_diff(tick, state['flame_since']) >= FLAME_LONG_MS: state['long_tick'] = tick
            else:
                # Ngon lua chap chon: chi tinh lai tu dau khi 10 lan doc lien (1 giay) khong thay lua
                flame_miss += 1
                if flame_miss >= 10: state['flame_since'] = None
            state['flame'] = recent('flame_tick', tick)
        except Exception as exc:
            flame_count = 0
            state['flame'] = None
            print('Flame:', exc)
    update_level(tick)


def sample_sound():
    # Tieng on thay doi rat nhanh: lay dinh cao nhat cua moi giay.
    global sound_peak
    v = read_pct(sound_in)
    if v is not None and (sound_peak is None or v > sound_peak): sound_peak = v


def close_sound_second():
    # Trung binh 5 dinh gan nhat = muc on (%), khong phai dB.
    global sound_peak
    if sound_peak is None:
        sound_peaks[:] = []
        state['sound_pct'] = None
        return
    sound_peaks.append(sound_peak)
    if len(sound_peaks) > 5: sound_peaks.pop(0)
    state['sound_pct'] = sum(sound_peaks) / len(sound_peaks)
    sound_peak = None


def update_level(tick):
    # 1 dau hieu = canh bao som, 2 dau hieu = chay. Giong quy tac tren web.
    # Co MQ-2: lua + khoi. Chua co MQ-2: lua + lua keo dai tren 5 giay.
    smoke = state['smoke_pct']
    if smoke is not None and smoke >= SMOKE_THRESHOLD: state['smoke_tick'] = tick
    level = (1 if state['flame'] else 0) + (1 if recent('smoke_tick', tick) or recent('long_tick', tick) else 0)
    if level > state['level']: state['sync_now'] = True   # bao len web ngay, khong doi 3,5 giay
    state['level'] = level


def alarm_level(tick):
    # Gop muc tai cho voi muc cua web (web biet them "nhiet do tang nhanh" tu mach so 1).
    st = state['server_tick']
    server = state['server_level'] if st is not None and time.ticks_diff(tick, st) < SERVER_FRESH_MS else 0
    return max(state['level'], server)


def is_muted(tick, level):
    if state['mute_until'] is None: return False
    # Het gio tat, hoac tinh hinh nang hon luc tat -> keu lai.
    if time.ticks_diff(tick, state['mute_until']) >= 0 or level > state['mute_level']:
        state['mute_until'] = None
        return False
    return True


def buzzer_step(tick):
    if state['test_until'] is not None:
        if time.ticks_diff(tick, state['test_until']) < 0:
            write_buzzer(True)
            return
        state['test_until'] = None
    level = alarm_level(tick)
    if level == 0 or is_muted(tick, level): write_buzzer(False)
    elif level >= 2: write_buzzer(tick % 600 < 450)   # chay: keu don dap
    else: write_buzzer(tick % 3000 < 150)             # canh bao som: bip ngan moi 3 giay


def apply_command(cmd):
    if cmd.get('target') != 'buzzer' or buzzer is None: return 'rejected'
    tick = time.ticks_ms()
    if cmd.get('value') == 'mute':
        state['mute_until'] = time.ticks_add(tick, MUTE_MS)
        state['mute_level'] = alarm_level(tick)
        state['test_until'] = None
        write_buzzer(False)
    elif cmd.get('value') == 'test':
        state['test_until'] = time.ticks_add(tick, TEST_MS)
    else:
        return 'rejected'
    return 'ok'


def _write_all(sock, data):
    # MicroPython socket / TLS: write(); CPython test stubs: sendall().
    if hasattr(sock, 'write'):
        pos = 0
        while pos < len(data):
            count = sock.write(data[pos:])
            if not count: raise OSError('Socket write failed')
            pos += count
    else:
        sock.sendall(data)


def _read_exact(sock, size):
    result = b''
    while len(result) < size:
        block = sock.read(size - len(result))
        if not block:
            raise OSError('Incomplete HTTP response')
        result += block
    return result


def post_https_json(payload):
    # Nho: TLS certificate validation tuy firmware YOLO UNO; can test tren board.
    # Khong dung thu vien HTTP co timeout mac dinh 60s vi servo can an toan.
    url = WORKER_URL.rstrip('/') + '/api/device/sync'
    if not url.startswith('https://'): raise ValueError('CLOUDFLARE_URL phai la HTTPS')
    host_path = url[8:]
    host, path = host_path.split('/', 1)
    if ':' in host or not host or not path: raise ValueError('Worker URL khong hop le')
    body = json.dumps(payload).encode('utf-8')
    if len(body) > 9000: raise ValueError('Du lieu qua lon')
    addr = socket.getaddrinfo(host, 443, 0, socket.SOCK_STREAM)[0]
    sock = socket.socket(addr[0], addr[1], addr[2])
    conn = sock
    try:
        sock.settimeout(HTTP_TIMEOUT)
        sock.connect(addr[-1])
        conn = ssl.wrap_socket(sock, server_hostname=host)
        # SSL on this YOLO UNO firmware does not expose settimeout().
        # Timeout is set on the raw socket before ssl.wrap_socket().
        request = ('POST /{} HTTP/1.0\r\nHost: {}\r\nAccept: application/json\r\n'
                   'Accept-Encoding: identity\r\nContent-Type: application/json\r\n'
                   'X-Device-Key: {}\r\nContent-Length: {}\r\nConnection: close\r\n\r\n').format(
                    path, host, DEVICE_TOKEN, len(body)).encode('utf-8')
        _write_all(conn, request)
        _write_all(conn, body)
        first = conn.readline()
        if not first or len(first.split()) < 2:
            raise OSError('Invalid HTTP response')
        code = int(first.split()[1])
        headers = {}
        for _ in range(50):
            line = conn.readline()
            if not line or line in (b'\r\n', b'\n'): break
            if len(line) > 2048: raise ValueError('HTTP header too long')
            if b':' in line:
                k, v = line.split(b':', 1)
                headers[k.strip().lower()] = v.strip().lower()
        if code != 200:
            raise OSError('Worker HTTP {}'.format(code))
        max_body = 16000
        data = b''
        if b'chunked' in headers.get(b'transfer-encoding', b''):
            # Cloudflare may reply using HTTP/1.1 chunked transfer encoding.
            for _ in range(1024):
                line = conn.readline()
                if not line: raise OSError('Truncated chunk header')
                size = int(line.split(b';', 1)[0].strip(), 16)
                if size == 0:
                    # Trailer lines are not used by this endpoint.
                    break
                if size > max_body - len(data):
                    raise ValueError('Response too large')
                data += _read_exact(conn, size)
                if _read_exact(conn, 2) != b'\r\n':
                    raise OSError('Invalid chunk terminator')
            else:
                raise ValueError('Too many HTTP chunks')
        elif b'content-length' in headers:
            n = int(headers[b'content-length'])
            if n < 0 or n > max_body: raise ValueError('Response too large')
            data = _read_exact(conn, n)
        else:
            # HTTP/1.0 request asks server to close its connection.
            while len(data) < max_body:
                block = conn.read(min(2048, max_body - len(data)))
                if not block: break
                data += block
            if len(data) == max_body: raise ValueError('Response too large')
        return json.loads(data.decode('utf-8'))
    finally:
        try: conn.close()
        except Exception: pass
        if conn is not sock:
            try: sock.close()
            except Exception: pass


def wifi_connected():
    try: return wifi.isconnected()
    except Exception: return False


async def join_wifi():
    if wifi_connected(): return True
    wifi.active(True)
    try: wifi.connect(WIFI_SSID, WIFI_PASSWORD)
    except Exception as exc: print('WiFi connect:', exc)
    for _ in range(30):
        if wifi_connected(): return True
        await asleep_ms(500)
    return wifi_connected()


def valid_command_id(x): return isinstance(x,str) and len(x)==36 and all(c in '0123456789abcdef-' for c in x)


def snapshot():
    rssi = None
    try: rssi = wifi.status('rssi')
    except Exception: pass
    readings = {'wifi_rssi': rssi}
    for k in ('smoke_pct', 'air_pct', 'sound_pct'):
        if state[k] is not None: readings[k] = round(state[k], 1)
    if state['flame'] is not None: readings['flame'] = state['flame']
    tick = time.ticks_ms()
    if recent('long_tick', tick): readings['flame_long'] = True
    level = alarm_level(tick)
    return {'device_id': DEVICE_ID, 'readings': readings,
            'controls': {'buzzer_wired': buzzer is not None, 'buzzer_on': buzzer is not None and level > 0 and not is_muted(tick, level)},
            'acks': pending_acks[:16]}


def handle_sync_result(data, result):
    global SMOKE_THRESHOLD
    if not isinstance(result, dict) or result.get('ok') is not True: raise OSError('Worker did not accept sync')
    lvl = result.get('alarm_level')
    state['server_level'] = lvl if lvl in (1, 2) else 0
    state['server_tick'] = time.ticks_ms()
    cfg = result.get('config')
    s = cfg.get('smoke_threshold') if isinstance(cfg, dict) else None
    if isinstance(s, (int, float)) and not isinstance(s, bool) and 1 <= s <= 100: SMOKE_THRESHOLD = s
    sent = [x['id'] for x in data['acks']]
    pending_acks[:] = [x for x in pending_acks if x['id'] not in sent]
    commands = result.get('commands')
    for cmd in (commands[:8] if isinstance(commands, list) else []):
        cid = cmd.get('id') if isinstance(cmd, dict) else None
        if not valid_command_id(cid): continue
        if cid not in seen_commands:
            try: outcome = apply_command(cmd)
            except Exception as exc:
                print('Command failed:', exc)
                outcome = 'failed'
            seen_commands[cid] = outcome
            seen_order.append(cid)
            if len(seen_order) > 64: del seen_commands[seen_order.pop(0)]
        if not any(x['id'] == cid for x in pending_acks):
            pending_acks.append({'id': cid, 'result': seen_commands[cid]})


def before_blocking():
    # HTTPS chan chuong trinh toi vai giay. Dang chay thi de coi keu lien tuc, khong thi tat de khong ket tieng bip.
    tick = time.ticks_ms()
    level = alarm_level(tick)
    write_buzzer(level >= 2 and not is_muted(tick, level))


async def task_sample():
    n = 0
    while not shutdown:
        try:
            sample_sound()
            if n % 5 == 0: sample(time.ticks_ms())
            if n % 50 == 49: close_sound_second()
        except Exception as exc: print('Sample:', exc)
        n = (n + 1) % 50
        await asleep_ms(SAMPLE_MS // 5)


async def task_buzzer():
    while not shutdown:
        try: buzzer_step(time.ticks_ms())
        except Exception as exc: print('Buzzer:', exc)
        await asleep_ms(50)


async def task_led():
    # Den RGB tren mach: xanh duong = dang lam nong, xanh la = binh thuong, vang = canh bao som, do = chay.
    while not shutdown:
        try:
            level = alarm_level(time.ticks_ms())
            neopix.show(0, hex_to_rgb('#ff0000' if level >= 2 else '#ffaa00' if level else '#00ff00' if warm else '#0000ff'))
        except Exception as exc: print('RGB:', exc)
        await asleep_ms(500)


async def task_print():
    # In so do ra Serial moi 5 giay de kiem tra day va chon nguong.
    while not shutdown:
        print('Khoi:', state['smoke_pct'], 'KK:', state['air_pct'], 'On:', state['sound_pct'], 'Lua:', state['flame'], 'Muc:', alarm_level(time.ticks_ms()))
        await asleep_ms(5000)


async def task_sync():
    while not shutdown:
        if not wifi_connected() and not await join_wifi():
            print('WiFi offline, coi van hoat dong tai cho')
            await asleep_ms(5000)
            continue
        state['sync_now'] = False
        before_blocking()
        try:
            data = snapshot()
            handle_sync_result(data, post_https_json(data))
        except Exception as exc:
            print('HTTPS sync:', exc)
        for _ in range(SYNC_MS // 100):
            if state['sync_now']: break
            await asleep_ms(100)


def deinit():
    global shutdown
    shutdown = True
    try: write_buzzer(False)
    except Exception as exc: print('Shutdown:', exc)


yolo_uno.deinit = deinit


async def main():
    print('SCAI V6 MACH 2: A0 MQ-135, A1 am thanh, D3 lua, D5 coi, MQ-2:' + ('chua co' if SMOKE_PIN is None else 'A2'))
    if buzzer is not None: buzzer.write_digital(0)
    create_task(task_sample())
    create_task(task_buzzer())
    create_task(task_led())
    create_task(task_print())
    if 'NHAP_' not in WIFI_SSID and 'NHAP_' not in DEVICE_TOKEN and WORKER_URL.startswith('https://'):
        create_task(task_sync())
    else:
        print('HTTPS disabled: check WiFi / WORKER_URL / DEVICE_TOKEN')
    while not shutdown:
        await asleep_ms(100)


run_loop(main())
