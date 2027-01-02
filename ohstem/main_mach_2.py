# SCAI V6 - MACH YOLO UNO SO 2: lua, khoi, chat luong khong khi, am thanh, coi bao va quat lam MAY LANH.
# Mach so 1 (ohstem/main.py) giu nguyen day va chan. Hai mach chay doc lap, cung gui len mot web Netlify.
# Cam day (module OhStem, day Grove), theo chu in tren mach:
#   cong A1-A0 = MQ-135 (khong khi)   cong A2-A1 = am thanh   cong D4-D3 = cam bien lua   cong D6-D5 = coi bao
#   cong D8-D7 = quat mini lam may lanh (bat/tat theo lenh cua mach 1)
#   cong A3-A2 = de danh cho MQ-2 (khoi/gas), CHUA CO
# Co lua: coi keu LIEN TUC den khi het lua, va mach 1 tu mo cua. Lop on: coi bip lien tuc den khi lop trat tu hon.
# Coi tu keu tai cho, KHONG can Wi-Fi. Mo cua can hai mach cung mang Wi-Fi (khong can Internet). Day la mo hinh hoc tap, khong thay the he thong PCCC dat chuan.
# Khong chia se file da dien mat khau. DEVICE_TOKEN dung CHUNG voi mach so 1.
WIFI_SSID = 'NHAP_WIFI_SSID'
WIFI_PASSWORD = 'NHAP_WIFI_PASSWORD'
WEB_URL = 'https://smartclassai-thpthothiky.netlify.app'
DEVICE_TOKEN = 'NHAP_DEVICE_TOKEN'
DEVICE_ID = 'lhtm-yolo-uno-2'
PEER_ID = 'lhtm-yolo-uno'  # mach 1 (ohstem/main.py), dung CHUNG Wi-Fi va DEVICE_TOKEN
HTTP_TIMEOUT = 4

from pins import *
from yolo_uno import *
import yolo_uno
import machine
import network
import socket
import ssl
import time
import json
import os
import hashlib
try:
    import binascii
except ImportError:
    import ubinascii as binascii

# CHUA LAP cam bien nao thi doi chan do thanh None (vd AIR_PIN = None).
# Chan de trong ma van bat se doc ra so rac va co the bao dong gia.
AIR_PIN = A0_PIN
SOUND_PIN = A1_PIN
SMOKE_PIN = None         # Chua co MQ-2. Khi da cam MQ-2 vao cong A3-A2: doi thanh A2_PIN
FLAME_PIN = D3_PIN
BUZZER_PIN = D5_PIN
AC_PIN = D7_PIN          # quat mini lam may lanh. Chua cam quat thi doi thanh None

FLAME_ON_VALUE = 0       # Mach that 02/01/2027: KHONG co lua ma chan doc 1, nen co lua = 0.
                         # BAT BUOC thu bang lua that: dua lua lai gan ma Serial van in "Lua: False" thi doi thanh 1.
BUZZER_HZ = 2500         # Coi OhStem can tin hieu PWM khoang 2,5 kHz moi keu. Coi chi can bat/tat: doi thanh 0.
SMOKE_THRESHOLD = 40     # %; web gui nguong moi xuong
NOISE_LIMIT = 40         # %; on trung binh 5 giay tu muc nay -> nhac trat tu (web gui nguong moi xuong)
NOISE_ON = True          # nhac trat tu: bat/tat tren web (vd gio ra choi). Tat thi coi bao lua van keu
NOISE_BEEP_MS = 500      # lop on: keu 0,5 giay...
NOISE_CYCLE_MS = 1500    # ...moi 1,5 giay, lap lai den khi lop trat tu hon. Khoang im de nghe lop (micro nghe ca tieng coi)
MQ_WARMUP_MS = 60000     # MQ-2/MQ-135 can nong len; truoc do khong dung so do
SAMPLE_MS = 100
FLAME_SAMPLES = 3        # 3 lan doc lien tiep (0,3 giay) moi tin
FLAME_HOLD_MS = 3000     # lua chap chon: het lua 3 giay thi coi moi im
SMOKE_HOLD_MS = 10000
MUTE_MS = 120000         # tat coi tu web 2 phut (khoi, nhac trat tu). KHONG tat duoc khi dang co lua
TEST_MS = 2000
SYNC_MS = 2000
SYNC_FAST_MS = 600    # vua co nguoi bam nut tren web (30 giay): hoi web gan nhu lien tuc
AC_HOLD_MS = 30000    # mat lien lac voi mach 1 qua 30 giay thi tat may lanh
SYNC_IDLE_MS = 12000  # khong ai xem web: gui thua hon de tiet kiem han muc Netlify; co bao dong van gui ngay
SERVER_FRESH_MS = 15000  # dau hieu nhiet do tang nhanh tu web chi co gia tri trong 15 giay

air_in = Pins(AIR_PIN) if AIR_PIN is not None else None
sound_in = Pins(SOUND_PIN) if SOUND_PIN is not None else None
smoke_in = Pins(SMOKE_PIN) if SMOKE_PIN is not None else None
flame_in = Pins(FLAME_PIN) if FLAME_PIN is not None else None
buzzer = Pins(BUZZER_PIN) if BUZZER_PIN is not None else None
ac_out = Pins(AC_PIN) if AC_PIN is not None else None
tone = None
if buzzer is not None and BUZZER_HZ:
    try: tone = machine.PWM(machine.Pin(BUZZER_PIN), freq=BUZZER_HZ, duty=0)
    except Exception as exc: print('Coi PWM:', exc)   # khong tao duoc thi dung PWM cua thu vien OhStem
wifi = network.WLAN(network.STA_IF)

state = {'air_pct': None, 'sound_pct': None, 'smoke_pct': None, 'flame': None,
         'level': 0, 'flame_tick': None, 'smoke_tick': None, 'rise': False, 'rise_tick': None, 'noise_tick': None, 'sound_ok': False, 'buzz_off': None,
         'mute_until': None, 'mute_level': 0, 'test_until': None, 'buzzer_on': False, 'sync_now': False, 'ac_on': False, 'ac_tick': None}
boot_tick = time.ticks_ms()
warm = False
flame_count = 0
flame_raw = None
sound_peak = None
sound_reads = 0
sound_peaks = []
pending_acks = []
seen_commands = {}
seen_order = []
shutdown = False


def write_buzzer(on):
    on = bool(on)
    if buzzer is None or on == state['buzzer_on']: return
    if tone is not None: tone.duty(512 if on else 0)
    elif BUZZER_HZ: buzzer.write_analog(512 if on else 0)
    else: buzzer.write_digital(1 if on else 0)
    state['buzzer_on'] = on
    if not on: state['buzz_off'] = time.ticks_ms()


def write_ac(on):
    on = bool(on)
    if ac_out is None or on == state['ac_on']: return
    ac_out.write_digital(1 if on else 0)
    state['ac_on'] = on
    print('May lanh:', 'BAT' if on else 'TAT')


def ac_step(tick):
    # Mach 1 co cam bien nhiet do nen quyet dinh bat/tat (tu dong, bam tay, hen gio). Mach nay chi lam theo.
    # Co lua: tat ngay de khong thoi gio vao lua. Mat lien lac ngan thi giu nguyen, qua 30 giay thi tat.
    if state['flame']: return write_ac(False)
    peer = peer_data(tick)
    want = peer.get('ac_on') if peer else None
    if isinstance(want, bool):
        state['ac_tick'] = tick
        write_ac(want)
    elif state['ac_on'] and (state['ac_tick'] is None or time.ticks_diff(tick, state['ac_tick']) >= AC_HOLD_MS): write_ac(False)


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


def recent(key, tick, hold):
    if state[key] is not None and time.ticks_diff(tick, state[key]) >= hold: state[key] = None
    return state[key] is not None


def sample(tick):
    # Goi moi 100 ms.
    global warm, flame_count, flame_raw
    if not warm and time.ticks_diff(tick, boot_tick) >= MQ_WARMUP_MS: warm = True
    if warm:
        state['smoke_pct'] = smooth(state['smoke_pct'], read_pct(smoke_in))
        state['air_pct'] = smooth(state['air_pct'], read_pct(air_in))
    if flame_in is not None:
        try:
            raw = flame_in.read_digital()
            if raw != flame_raw: print('Chan lua D3 doi:', flame_raw, '->', raw)   # de thu cam bien
            flame_raw = raw
            flame_count = min(FLAME_SAMPLES, flame_count + 1) if raw == FLAME_ON_VALUE else 0
            if flame_count >= FLAME_SAMPLES: state['flame_tick'] = tick
            state['flame'] = recent('flame_tick', tick, FLAME_HOLD_MS)
        except Exception as exc:
            flame_count = 0
            state['flame'] = None
            print('Flame:', exc)
    update_level(tick)


def hears_buzzer():
    # Micro nghe ca tieng coi cua chinh mach nay: bo qua luc coi keu va 0,5 giay sau do.
    return state['buzzer_on'] or (state['buzz_off'] is not None and time.ticks_diff(time.ticks_ms(), state['buzz_off']) < 500)


def sample_sound():
    # Tieng on thay doi rat nhanh: lay dinh cao nhat cua moi giay.
    global sound_peak, sound_reads
    if hears_buzzer(): return
    v = read_pct(sound_in)
    state['sound_ok'] = v is not None
    if v is not None: sound_reads += 1
    if v is not None and (sound_peak is None or v > sound_peak): sound_peak = v


def close_sound_second():
    # Trung binh 5 dinh gan nhat = muc on (%), khong phai dB.
    global sound_peak, sound_reads
    if sound_peak is None:
        if state['sound_ok']: return   # coi dang keu nen chua nghe duoc lop: giu so cu
        sound_peaks[:] = []
        state['sound_pct'] = None
        return
    if sound_reads < 10: return         # moi nghe duoc mot thoang giua hai tieng bip: nghe them da
    sound_reads = 0
    sound_peaks.append(sound_peak)
    if len(sound_peaks) > 5: sound_peaks.pop(0)
    state['sound_pct'] = sum(sound_peaks) / len(sound_peaks)
    sound_peak = None


def noise_step(tick):
    # On 5 giay -> bip lien tuc den khi lop trat tu hon. Tra ve True neu dang nhac.
    level = state['sound_pct']
    if not NOISE_ON:
        state['noise_tick'] = None
        return False
    if state['noise_tick'] is None:
        if level is None or len(sound_peaks) < 5 or level < NOISE_LIMIT: return False
        state['noise_tick'] = tick
        sound_peaks[:] = []          # chi tinh tieng lop nghe duoc giua cac tieng bip
    elif level is None or (len(sound_peaks) >= 3 and sum(sound_peaks[-3:]) / 3 < NOISE_LIMIT * 0.9):
        # 3 lan nghe gan nhat thap hon nguong 10 % (hoac mat cam bien) -> thoi keu.
        state['noise_tick'] = None
        return False
    write_buzzer(time.ticks_diff(tick, state['noise_tick']) % NOISE_CYCLE_MS < NOISE_BEEP_MS)
    return True


def update_level(tick):
    # 2 = CHAY: co lua, hoac khoi + nhiet do tang nhanh. 1 = canh bao som. Giong quy tac tren web.
    smoke = state['smoke_pct']
    if smoke is not None and smoke >= SMOKE_THRESHOLD: state['smoke_tick'] = tick
    rise = state['rise'] and time.ticks_diff(tick, state['rise_tick']) < SERVER_FRESH_MS
    signs = (1 if recent('smoke_tick', tick, SMOKE_HOLD_MS) else 0) + (1 if rise else 0)
    level = 2 if state['flame'] else signs
    if level != state['level']: state['sync_now'] = True   # bao len web ngay, khong doi 3,5 giay
    state['level'] = level


def is_muted(tick, level):
    if state['mute_until'] is None: return False
    # Het gio tat, hoac tinh hinh nang hon luc tat -> keu lai.
    if time.ticks_diff(tick, state['mute_until']) >= 0 or level > state['mute_level']:
        state['mute_until'] = None
        return False
    return True


def buzzer_step(tick):
    level = state['level']
    if state['flame']:                                # co lua: keu lien tuc den khi het
        state['test_until'] = state['noise_tick'] = state['mute_until'] = None
        write_buzzer(True)
        return
    if state['test_until'] is not None:
        if time.ticks_diff(tick, state['test_until']) < 0:
            write_buzzer(True)
            return
        state['test_until'] = None
    if is_muted(tick, level):
        state['noise_tick'] = None
        write_buzzer(False)
    elif level:
        state['noise_tick'] = None                    # khoi/nhiet quan trong hon nhac trat tu
        write_buzzer(tick % 600 < 450 if level >= 2 else tick % 3000 < 150)   # 2: keu don dap, 1: bip ngan moi 3 giay
    elif not noise_step(tick): write_buzzer(False)


def apply_command(cmd):
    if cmd.get('target') != 'buzzer' or buzzer is None: return 'rejected'
    tick = time.ticks_ms()
    if state['flame']: return 'rejected'
    if cmd.get('value') == 'mute':
        state['mute_until'] = time.ticks_add(tick, MUTE_MS)
        state['mute_level'] = state['level']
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
    url = WEB_URL.rstrip('/') + '/api/device/sync'
    if not url.startswith('https://'): raise ValueError('WEB_URL phai la HTTPS')
    host_path = url[8:]
    host, path = host_path.split('/', 1)
    if ':' in host or not host or not path: raise ValueError('WEB_URL khong hop le')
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
        request = ('POST /{} HTTP/1.1\r\nHost: {}\r\nAccept: application/json\r\n'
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
            raise OSError('Web HTTP {}'.format(code))
        max_body = 16000
        data = b''
        if b'chunked' in headers.get(b'transfer-encoding', b''):
            # The server may reply using HTTP/1.1 chunked transfer encoding.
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
            # Khong biet do dai: doc tung byte va dung khi du JSON, khong cho may chu dong ket noi.
            # Tren mach that, lan doc luc may chu dong co the bao loi va lam mat ca cau tra loi (ke ca lenh tren web).
            while True:
                if len(data) == max_body: raise ValueError('Response too large')
                block = conn.read(1)
                if not block: break
                data += block
                if block == b'}':
                    try: return json.loads(data.decode('utf-8'))
                    except ValueError: pass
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


# Ma loi cua ESP32 khi khong vao duoc Wi-Fi
WIFI_REASONS = {2: 'sai mat khau?', 15: 'sai mat khau?', 200: 'song yeu', 201: 'KHONG THAY Wi-Fi nay: kiem tra ten, mach chi bat duoc 2.4 GHz',
                202: 'SAI MAT KHAU', 203: 'bo phat tu choi', 204: 'SAI MAT KHAU hoac song yeu', 205: 'ket noi that bai',
                210: 'kieu bao mat khong hop', 211: 'kieu bao mat khong hop', 212: 'song qua yeu'}
wifi_scanned = False


def wifi_list():
    # Liet ke mot lan cac Wi-Fi mach nhin thay. Quet chan chuong trinh vai giay nen bo qua khi dang co lua hoac cua dang mo.
    global wifi_scanned
    if wifi_scanned or state.get('flame') or state.get('fire') or state.get('door_deadline') is not None or state.get('trash_open'): return
    wifi_scanned = True
    try: print('Wi-Fi mach nhin thay:', [x[0].decode('utf-8', 'ignore') if isinstance(x[0], bytes) else x[0] for x in wifi.scan()])
    except Exception as exc: print('WiFi scan:', exc)


async def join_wifi():
    if wifi_connected(): return True
    wifi.active(True)
    # Ngat lan noi cu truoc; goi connect() khi con dang noi se bao "Wifi Internal Error" va che mat loi that.
    try: wifi.disconnect()
    except Exception: pass
    await asleep_ms(300)
    try: wifi.config(reconnects=2)   # thu xong 3 lan thi dung, khi do status() moi cho biet ly do
    except Exception: pass
    try: wifi.connect(WIFI_SSID, WIFI_PASSWORD)
    except Exception as exc:
        print('WiFi connect:', exc)
        try: wifi.active(False)   # tat han de lan sau bat lai tu dau
        except Exception: pass
        return False
    code = None
    for _ in range(30):
        if wifi_connected(): return True
        await asleep_ms(500)
        try: code = wifi.status()
        except Exception: pass
        if code in WIFI_REASONS: break
    if wifi_connected(): return True
    print('WiFi that bai, ten =', repr(WIFI_SSID), '| ma', code, WIFI_REASONS.get(code, 'chua ro ly do'))
    try: wifi.disconnect()
    except Exception: pass
    wifi_list()
    return False


# ===== HAI MACH NOI CHUYEN TRUC TIEP (phan nay GIONG HET nhau o main.py va main_mach_2.py) =====
# Gui qua cung mang Wi-Fi, khong can Internet. Moi goi co chu ky lam tu DEVICE_TOKEN va ma dung trong 10-20 giay,
# nen thiet bi khac trong mang khong gia duoc lenh mo cua. Wi-Fi chan mach-voi-mach thi dung so lieu tu web (cham hon).
LINK_PORT = 50505
LINK_FRESH_MS = 6000     # so lieu nhan truc tiep con dung trong 6 giay
PEER_WEB_FRESH_MS = 15000
LINK_EVERY_MS = 1000
link = {'sock': None, 'idle': False, 'nonce': '', 'old': '', 'nonce_tick': None, 'echo': '', 'ip': None,
        'fast': False, 'data': None, 'tick': None, 'web': None, 'web_tick': None, 'sent': None}


def link_mac(text):
    d = hashlib.sha256((DEVICE_TOKEN + text + DEVICE_TOKEN).encode('utf-8')).digest()
    return binascii.hexlify(d).decode('ascii')[:32]


def link_pack(data, tick):
    if link['nonce_tick'] is None or time.ticks_diff(tick, link['nonce_tick']) >= 10000:
        link['old'] = link['nonce']
        link['nonce'] = binascii.hexlify(os.urandom(8)).decode('ascii')
        link['nonce_tick'] = tick
    text = json.dumps({'from': DEVICE_ID, 'nonce': link['nonce'], 'echo': link['echo'], 'data': data})
    return (link_mac(text) + text).encode('utf-8')


def link_accept(packet, ip, tick):
    try:
        raw = packet.decode('utf-8')
        if len(raw) > 700 or link_mac(raw[32:]) != raw[:32]: return False
        msg = json.loads(raw[32:])
        if msg['from'] != PEER_ID or not isinstance(msg['data'], dict): return False
        link['echo'] = str(msg['nonce'])[:16]
        link['ip'] = ip
        # Goi cu bi phat lai khong mang ma moi nhat cua mach nay -> bo qua.
        if not msg['echo'] or msg['echo'] not in (link['nonce'], link['old']): return False
    except Exception:
        return False
    link['data'] = msg['data']
    link['tick'] = tick
    return True


def link_close():
    try: link['sock'].close()
    except Exception: pass
    link['sock'] = None
    link['ip'] = None


def link_read(tick):
    if link['sock'] is None: return
    for _ in range(20):
        try: packet, addr = link['sock'].recvfrom(800)
        except OSError as exc:
            if not exc.args or exc.args[0] not in (11, 110, 116): link_close()
            return
        link_accept(packet, addr[0], tick)


def link_send(data, tick):
    if not wifi_connected():
        if link['sock'] is not None: link_close()
        return
    try:
        if link['sock'] is None:
            s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
            link['sock'] = s
            try: s.setsockopt(getattr(socket, 'SOL_SOCKET', 0xfff), getattr(socket, 'SO_BROADCAST', 0x20), 1)
            except Exception: pass
            s.bind(('0.0.0.0', LINK_PORT))
            s.setblocking(False)
        ip, mask = wifi.ifconfig()[:2]
        everyone = '.'.join(str(int(a) | (255 - int(b))) for a, b in zip(ip.split('.'), mask.split('.')))
        packet = link_pack(data, tick)
        link['sent'] = tick
        link['sock'].sendto(packet, (everyone, LINK_PORT))
        if link['ip']: link['sock'].sendto(packet, (link['ip'], LINK_PORT))
    except Exception as exc:
        print('Link:', exc)
        link_close()


def link_from_web(result, tick):
    link['web'] = result.get('peer') if isinstance(result.get('peer'), dict) else None
    link['web_tick'] = tick
    link['idle'] = result.get('idle') is True
    link['fast'] = result.get('fast') is True


def sync_wait(tick):
    # Chi gui thua khi web bao khong ai xem VA hai mach dang noi chuyen truc tiep (hoac khong co mach kia).
    # Phai nhan tin lua qua web thi luon gui nhanh.
    # Vua co nguoi bam nut tren web thi hoi web lien tuc de phan hoi nhanh.
    if link['fast']: return SYNC_FAST_MS
    direct = link['tick'] is not None and time.ticks_diff(tick, link['tick']) < LINK_FRESH_MS
    return SYNC_IDLE_MS if link['idle'] and (direct or link['web'] is None) else SYNC_MS


def peer_data(tick):
    # Uu tien so lieu truc tiep; mat thi dung so lieu web gui ve; ca hai deu cu -> None (khong biet).
    if link['tick'] is not None and time.ticks_diff(tick, link['tick']) < LINK_FRESH_MS: return link['data']
    if link['web'] is not None and time.ticks_diff(tick, link['web_tick']) < PEER_WEB_FRESH_MS: return link['web']
    return None
# ===== HET PHAN CHUNG =====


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
    return {'device_id': DEVICE_ID, 'readings': readings,
            'controls': {'ac_wired': ac_out is not None, 'ac_on': state['ac_on'], 'buzzer_wired': buzzer is not None, 'buzzer_on': buzzer is not None and (state['level'] > 0 or state['noise_tick'] is not None) and (state['flame'] is True or not is_muted(tick, state['level']))},
            'acks': pending_acks[:16]}


def handle_sync_result(data, result):
    global SMOKE_THRESHOLD, NOISE_LIMIT, NOISE_ON
    if not isinstance(result, dict) or result.get('ok') is not True: raise OSError('Web did not accept sync')
    tick = time.ticks_ms()
    link_from_web(result, tick)
    state['rise'] = result.get('temp_rise') is True   # nhiet do tang nhanh, web tinh tu mach 1
    state['rise_tick'] = tick
    cfg = result.get('config')
    s = cfg.get('smoke_threshold') if isinstance(cfg, dict) else None
    if isinstance(s, (int, float)) and not isinstance(s, bool) and 1 <= s <= 100: SMOKE_THRESHOLD = s
    n = cfg.get('sound_red') if isinstance(cfg, dict) else None
    if isinstance(n, (int, float)) and not isinstance(n, bool) and 1 <= n <= 100: NOISE_LIMIT = n
    on = cfg.get('noise_buzzer') if isinstance(cfg, dict) else None
    if on in (0, 1): NOISE_ON = bool(on)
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


def link_data():
    return {'flame': state['flame'], 'level': state['level'], 'smoke_pct': state['smoke_pct'], 'air_pct': state['air_pct'], 'sound_pct': state['sound_pct'],
            'ac': state['ac_on'] if ac_out is not None else None}   # None = chua cam quat may lanh


def before_blocking():
    # HTTPS chan chuong trinh toi vai giay: bao mach 1 truoc, roi de coi o trang thai dung.
    # Dang chay thi keu lien tuc, khong thi tat de khong ket tieng bip.
    tick = time.ticks_ms()
    link_send(link_data(), tick)
    write_buzzer(state['flame'] is True or (state['level'] >= 2 and not is_muted(tick, state['level'])))


async def task_link():
    told = None
    while not shutdown:
        tick = time.ticks_ms()
        try:
            link_read(tick)
            ac_step(tick)
            # Lua vua co / vua het: bao mach 1 ngay; binh thuong moi giay mot lan.
            if told != state['flame'] or link['sent'] is None or time.ticks_diff(tick, link['sent']) >= LINK_EVERY_MS:
                told = state['flame']
                link_send(link_data(), tick)
        except Exception as exc: print('Link:', exc)
        await asleep_ms(50)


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
            level = state['level']
            neopix.show(0, hex_to_rgb('#ff0000' if level >= 2 else '#ffaa00' if level else '#00ff00' if warm else '#0000ff'))
        except Exception as exc: print('RGB:', exc)
        await asleep_ms(500)


async def task_print():
    # In so do ra Serial moi 5 giay de kiem tra day va chon nguong.
    while not shutdown:
        print('Khoi:', state['smoke_pct'], 'KK:', state['air_pct'], 'On:', state['sound_pct'], 'Lua:', state['flame'], '(chan D3 = %s)' % flame_raw, 'Coi:', state['buzzer_on'], 'May lanh:', state['ac_on'], 'Muc:', state['level'], 'Mach 1:', peer_data(time.ticks_ms()))
        await asleep_ms(5000)


async def task_sync():
    while not shutdown:
        if not wifi_connected() and not await join_wifi():
            print('WiFi offline, coi van hoat dong tai cho')
            await asleep_ms(5000)
            continue
        while state['noise_tick'] is not None and state['buzzer_on'] and not state['flame']: await asleep_ms(20)   # de tieng bip keu tron
        state['sync_now'] = ok = False
        before_blocking()
        try:
            data = snapshot()
            handle_sync_result(data, post_https_json(data))
            ok = True
        except Exception as exc:
            link['fast'] = False   # loi mang: khong gui don dap
            print('HTTPS sync:', exc)
        for _ in range(sync_wait(time.ticks_ms()) // 100):
            if state['sync_now'] or (ok and pending_acks): break
            await asleep_ms(100)


def deinit():
    global shutdown
    shutdown = True
    try: write_buzzer(False)
    except Exception as exc: print('Shutdown:', exc)
    try: write_ac(False)
    except Exception as exc: print('Shutdown:', exc)


yolo_uno.deinit = deinit


async def main():
    print('SCAI V6 MACH 2: A0 MQ-135, A1 am thanh, D3 lua, D5 coi, D7 may lanh, MQ-2:' + ('chua co' if SMOKE_PIN is None else 'A2'))
    if ac_out is not None: ac_out.write_digital(0)
    state['buzzer_on'] = True
    write_buzzer(False)
    state['test_until'] = time.ticks_add(time.ticks_ms(), 300)   # bip mot tieng khi mo nguon: biet coi con tot
    create_task(task_sample())
    create_task(task_buzzer())
    create_task(task_led())
    create_task(task_print())
    if 'NHAP_' not in WIFI_SSID and 'NHAP_' not in DEVICE_TOKEN and WEB_URL.startswith('https://'):
        create_task(task_link())
        create_task(task_sync())
    else:
        print('HTTPS disabled: check WiFi / WEB_URL / DEVICE_TOKEN')
    while not shutdown:
        await asleep_ms(100)


run_loop(main())
