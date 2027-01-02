# SCAI V6 HTTPS - YOLO UNO / OhStem - current hardware (den va quat: xem LIGHT_PINS, FAN_PIN)
# V6: nhan nguong tu web, hien chu tu web len LCD. Lua, khong khi, do on, coi nam o MACH 2 (main_mach_2.py);
# hai mach trao doi qua cung Wi-Fi: mach 2 thay lua thi mach nay mo cua D13 va giu mo.
# D4+D3 light (cong D4-D3), D8 fan (cong D8-D7), D13 RFID door, D12 trash lid, A3/A2 ultrasonic.
# A0 RGB (4), A1 light, D9 OFF, D10 ON; LCD1602, RFID, DHT20 I2C.
# Do not share this configured file. DEVICE_TOKEN must match the one set on Netlify.
WIFI_SSID = 'NHAP_WIFI_SSID'
WIFI_PASSWORD = 'NHAP_WIFI_PASSWORD'
WEB_URL = 'https://smartclassai-thpthothiky.netlify.app'
DEVICE_TOKEN = 'NHAP_DEVICE_TOKEN'
DEVICE_ID = 'lhtm-yolo-uno'
PEER_ID = 'lhtm-yolo-uno-2'  # mach an toan (ohstem/main_mach_2.py), dung CHUNG Wi-Fi va DEVICE_TOKEN
HTTP_TIMEOUT = 4
SYNC_MS = 2000        # co nguoi xem web hoac co canh bao: nghi 2 giay giua hai lan gui
SYNC_FAST_MS = 600    # vua co nguoi bam nut tren web (30 giay): hoi web gan nhu lien tuc
SYNC_IDLE_MS = 12000  # khong ai xem web: gui thua hon de tiet kiem han muc Netlify
# uart = ONLY if camera is already connected to D5/D6. off = safe default.
# app = ONLY if already using the OhStem App USB/BT recognition stream.
CAMERA_MODE = 'off'  # Enable only the already-existing camera connection; no rewiring.
AI_CONFIDENCE = 90
AI_STABLE_SAMPLES = 2
ENABLE_NTP = True  # One best-effort attempt only after the first successful HTTPS sync.

from pins import *
from yolo_uno import *
from lcd1602 import *
from dht20 import *
from rfid import *
from abutton import *
from ultrasonic import *
import yolo_uno
import machine
import network
import socket
import ssl
import time
import json
import os
import hashlib
import gc
try:
    import ntptime
except ImportError:
    ntptime = None
try:
    import binascii
except ImportError:
    import ubinascii as binascii

# CHAN DEN VA QUAT: muon doi chan chi sua 3 dong nay roi nap lai.
# Den cam cong D4-D3. Xuat cung tin hieu ra ca hai chan, vi module LED OhStem chi noi mot trong hai day tin hieu.
LIGHT_PINS = (D4_PIN, D3_PIN)
# Quat cam cong D8-D7. Quat mini OhStem co hai day: mot day quay xuoi, mot day quay nguoc; day con lai phai giu o 0.
# Gio thoi nguoc chieu thi doi cho hai chan: FAN_PIN = D7_PIN va FAN_REST_PIN = D8_PIN.
FAN_PIN = D8_PIN
FAN_REST_PIN = D7_PIN

STUDENTS = {'3D:AB:2A:06': 'THANH TAN', 'EB:B2:4B:05': 'CHI KIEN'}
QUEUE_PATH = 'lhtm_events.json'
MAX_EVENTS = 30
LIGHT_THRESHOLD = 30
FAN_TEMP_THRESHOLD = 30
# V6 may lanh: nong den FAN_TEMP_THRESHOLD -> bat quat; nong den AC_TEMP_THRESHOLD -> bat may lanh (tat quat).
AC_TEMP_THRESHOLD = 33
AC_HYSTERESIS = 1.0      # tat may lanh khi nhiet do xuong duoi (nguong - 1 do) de khong bat/tat lien tuc
# May lanh mo phong = quat mini cam o MACH 2, cong D8-D7. Mach nay do nhiet do va quyet dinh, mach 2 bat/tat theo.
# Giu None. Chi dat chan o day neu muon cam may lanh thang vao mach 1. KHONG dau truc tiep 220V vao mo hinh.
AC_PIN = None
DOOR_OPEN_MS = 5000
FIRE_CLEAR_MS = 30000     # het lua 30 giay moi dong cua lai
TRASH_CLOSE_MS = 3000
TRASH_DISTANCE_CM = 10

light_A1 = Pins(A1_PIN)
light_outs = [Pins(p) for p in LIGHT_PINS]
fan_rest = Pins(FAN_REST_PIN)
fan_out = Pins(FAN_PIN)
ac_out = Pins(AC_PIN) if AC_PIN is not None else None
servo_D13 = Pins(D13_PIN)
servo_D12 = Pins(D12_PIN)
trash_sensor = Ultrasonic(A3_PIN, A2_PIN)
rgb_A0 = RGBLed(A0_PIN, 4)
btn_D9 = aButton(D9_PIN)
btn_D10 = aButton(D10_PIN)
lcd = LCD1602()
sensor = DHT20()
wifi = network.WLAN(network.STA_IF)

state = {'system_active': True, 'light_mode': 'auto', 'light_manual': False,
         'light_on': False, 'fan_mode': 'auto', 'fan_manual_pct': 0, 'fan_pct': 0,
         'ac_mode': 'auto', 'ac_manual': False, 'ac_on': False,
         'door_open': False, 'door_deadline': None, 'trash_open': False,
         'trash_last_near': None, 'temperature': None, 'humidity': None,
         'light_pct': None, 'rfid_display': False, 'time_synced': False,
         'lcd_msg': None, 'lcd_until': None, 'fire': False, 'fire_clear_tick': None}
LCD_MSG_MS = 30000


def extra_readings():
    # Cho lap them cam bien vao CHINH mach nay. Lua, khong khi, do on da o mach 2: khong khai bao lai o day.
    return {}
pending_scans = []
attendance_session = None
camera_receiving_tick = None
camera_candidate = None
camera_samples = 0
camera_last_tick = None
camera_skip_sample = True
camera_seen = set()
CAMERA_LABELS = ('chi_kien','gia_hung','hao_nam','the_phat','hoang_thinh','thien_kim','kha_uyen','thanh_nguyen','khanh_ngoc','thanh_tan')

pending_acks = []
seen_commands = {}
seen_order = []
last_uid = None
last_scan_tick = 0
seq = 0
shutdown = False


def clamp(x, lo, hi):
    return max(lo, min(hi, x))


def set_rgb(color):
    try: rgb_A0.show(0, hex_to_rgb(color))
    except Exception as exc: print('RGB:', exc)


def close_door():
    if state['fire']: return   # dang co lua: khong gi duoc dong cua
    servo_D13.servo_write(90)
    state['door_open'] = False
    state['door_deadline'] = None


def open_door_five_seconds():
    if state['fire']: return   # cua dang mo khan cap, khong hen gio dong
    servo_D13.servo_write(180)
    state['door_open'] = True
    state['door_deadline'] = time.ticks_add(time.ticks_ms(), DOOR_OPEN_MS)


def fire_step(tick):
    # Mach 2 bao co lua -> mo cua ngay va GIU MO, ke ca khi he thong dang tat.
    # Chi dong khi biet chac da het lua 30 giay. Mat lien lac giua chung thi cua van mo.
    peer = peer_data(tick)
    flame = peer.get('flame') if peer else None
    if flame is True:
        state['fire_clear_tick'] = None
        if not state['fire']:
            servo_D13.servo_write(180)   # loi servo thi 0,1 giay sau thu lai
            state['fire'] = True
            state['door_open'] = True
            state['door_deadline'] = None
            print('CO LUA: mo cua khan cap')
    elif state['fire']:
        if flame is not False: state['fire_clear_tick'] = None
        elif state['fire_clear_tick'] is None: state['fire_clear_tick'] = tick
        elif time.ticks_diff(tick, state['fire_clear_tick']) >= FIRE_CLEAR_MS:
            state['fire'] = False
            state['fire_clear_tick'] = None
            close_door()
            print('Het lua: dong cua')


def close_trash():
    servo_D12.servo_write(0)
    state['trash_open'] = False
    state['trash_last_near'] = None


def trash_step(distance, tick):
    # Independent from master ON/OFF, as in the working MQTT program.
    # Non-blocking 3-second delay after the last valid near reading.
    near = distance is not None and 0 < distance < TRASH_DISTANCE_CM
    if near:
        state['trash_last_near'] = tick
        if not state['trash_open']:
            servo_D12.servo_write(90)
            state['trash_open'] = True
    elif state['trash_open'] and state['trash_last_near'] is not None:
        if time.ticks_diff(tick, state['trash_last_near']) >= TRASH_CLOSE_MS:
            close_trash()


def write_light(on):
    for out in light_outs: out.write_digital(1 if on else 0)
    state['light_on'] = bool(on)


def write_fan(pct):
    pct = int(clamp(int(pct),0,100))
    fan_rest.write_digital(0)   # ca hai day cung co dien thi quat bi ham
    fan_out.write_analog(int(round(pct*1023/100)))
    state['fan_pct'] = pct


def write_ac(on):
    if ac_out is not None: ac_out.write_digital(1 if on else 0)
    state['ac_on'] = bool(on)


def ac_threshold():
    # nguong may lanh luon cao hon nguong quat it nhat 1 do
    return max(AC_TEMP_THRESHOLD, FAN_TEMP_THRESHOLD + 1)


def ac_ready():
    # Co may lanh that de chay khong: cam o mach nay, hoac mach 2 bao co quat may lanh.
    if ac_out is not None: return True
    peer = peer_data(time.ticks_ms())
    return bool(peer) and isinstance(peer.get('ac'), bool)


def auto_ac(t):
    if t is None: return state['ac_on']
    if state['ac_on']: return t >= ac_threshold() - AC_HYSTERESIS
    return t >= ac_threshold()


def apply_outputs():
    if not state['system_active']:
        light, fan, ac = False, 0, False
    else:
        a = state['light_pct']
        t = state['temperature']
        light = (a is not None and a < LIGHT_THRESHOLD) if state['light_mode']=='auto' else state['light_manual']
        ac = auto_ac(t) if state['ac_mode']=='auto' else state['ac_manual']
        if state['fan_mode']=='auto':
            # Muc 1: nong vua -> quat 100%. Muc 2: may lanh chay that -> tat quat. Khong co may lanh thi quat van chay.
            fan = 0 if ac and ac_ready() else (100 if t is not None and t > FAN_TEMP_THRESHOLD else 0)
        else:
            fan = state['fan_manual_pct']
    if bool(light) != state['light_on']: write_light(light)
    if bool(ac) != state['ac_on']: write_ac(ac)
    if int(fan) != state['fan_pct']: write_fan(fan)


def local_enable():
    state['system_active'] = True
    set_rgb('#ffffff')
    apply_outputs()


def local_disable():
    state['system_active'] = False
    state['light_manual'] = False
    state['fan_manual_pct'] = 0
    state['ac_manual'] = False
    write_light(False)
    write_fan(0)
    write_ac(False)
    close_door()
    close_trash()
    set_rgb('#000000')


async def on_button_D9(): local_disable()


async def on_button_D10(): local_enable()


def apply_command(cmd):
    target, value = cmd.get('target'), cmd.get('value')
    if target == 'master' and type(value) is bool:
        if value: local_enable()
        else: local_disable()
    elif target == 'light_mode' and value in ('auto','manual'):
        if value == 'manual' and state['light_mode'] != 'manual': state['light_manual'] = state['light_on']   # giu nguyen den dang sang/tat
        state['light_mode'] = value
        apply_outputs()
    elif target == 'fan_mode' and value in ('auto','manual'):
        if value == 'manual' and state['fan_mode'] != 'manual': state['fan_manual_pct'] = state['fan_pct']
        state['fan_mode'] = value
        apply_outputs()
    elif target == 'ac_mode' and value in ('auto','manual'):
        if value == 'manual' and state['ac_mode'] != 'manual': state['ac_manual'] = state['ac_on']
        state['ac_mode'] = value
        apply_outputs()
    elif target == 'ac' and type(value) is bool:
        if value and not state['system_active']: return 'rejected'
        state['ac_mode'] = 'manual'
        state['ac_manual'] = value
        apply_outputs()
    elif target == 'light' and type(value) is bool:
        if not state['system_active']: return 'rejected'
        state['light_mode'] = 'manual'
        state['light_manual'] = value
        apply_outputs()
    elif target == 'fan' and type(value) is int and 0 <= value <= 100:
        if not state['system_active']: return 'rejected'
        state['fan_mode'] = 'manual'
        state['fan_manual_pct'] = value
        apply_outputs()
    elif target == 'door' and type(value) is bool:
        if state['fire']: return 'ok' if value else 'rejected'
        if value and not state['system_active']: return 'rejected'
        if value: open_door_five_seconds()
        else: close_door()
    elif target == 'lcd' and isinstance(value, str) and 0 < len(value) <= 32 and all(32 <= ord(c) <= 126 for c in value):
        # V6: hien dong chu giao vien gui tu web trong 30 giay
        state['lcd_msg'] = value
        state['lcd_until'] = time.ticks_add(time.ticks_ms(), LCD_MSG_MS)
    else:
        return 'rejected'
    return 'ok'


def load_scans():
    global pending_scans
    for path in (QUEUE_PATH, QUEUE_PATH+'.bak'):
        try:
            with open(path,'r') as f: raw=json.load(f)
            if isinstance(raw,list):
                pending_scans=[e for e in raw if isinstance(e,dict) and isinstance(e.get('event_id'),str) and (isinstance(e.get('uid'),str) or (e.get('source')=='ai' and isinstance(e.get('label'),str)))][-MAX_EVENTS:]
                return
        except Exception: pass


def save_scans():
    try:
        with open(QUEUE_PATH+'.tmp','w') as f: json.dump(pending_scans,f)
        try: os.remove(QUEUE_PATH+'.bak')
        except OSError: pass
        try: os.rename(QUEUE_PATH,QUEUE_PATH+'.bak')
        except OSError: pass
        os.rename(QUEUE_PATH+'.tmp',QUEUE_PATH)
        return True
    except Exception as exc:
        print('RFID queue:',exc)
        return False


def hex_bytes(value): return binascii.hexlify(value).decode('ascii')


def random_id(): return hex_bytes(os.urandom(16))


def make_event_id():
    global seq
    seq+=1
    try: return '%s_%s_%d' % (hex_bytes(machine.unique_id())[-8:],random_id(),seq)
    except Exception: return '%s_%s_%d' % (hex_bytes(machine.unique_id())[-8:],str(time.ticks_us()),seq)


def queue_scan(uid):
    # Access audit events must not evict a pending unique valid attendance scan.
    sid=attendance_session
    if sid and uid in STUDENTS and any(e.get('session_id')==sid and e.get('source')=='rfid' and e.get('uid')==uid for e in pending_scans):
        return
    event={'event_id':make_event_id(),'source':'rfid','uid':uid,'session_id':sid}
    if len(pending_scans)>=MAX_EVENTS:
        drop=next((i for i,e in enumerate(pending_scans) if e.get('session_id')!=sid or not sid or (e.get('source')=='rfid' and e.get('uid') not in STUDENTS)),None)
        if drop is None: return
        pending_scans.pop(drop)
    pending_scans.append(event)
    save_scans()


def normalize_label(label):
    if not isinstance(label,str) or len(label)>48: return ''
    if not all(c in 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz_ ' for c in label): return ''
    return '_'.join(label.strip().lower().split())


def set_attendance_session(sid):
    global attendance_session,camera_candidate,camera_samples,camera_skip_sample,camera_last_tick
    if not isinstance(sid,str) or not valid_command_id(sid): sid=None
    if sid==attendance_session: return
    attendance_session=sid
    camera_seen.clear()
    camera_candidate=None
    camera_samples=0
    camera_last_tick=None
    camera_skip_sample=True
    # Do not retag queued events on session change. The server rejects old sessions.


def camera_sample(label,confidence,tick):
    global camera_candidate,camera_samples,camera_receiving_tick,camera_skip_sample,camera_last_tick
    label=normalize_label(label)
    if label and isinstance(confidence,(int,float)) and 0<=confidence<=100:
        camera_receiving_tick=tick
    if not label:
        # Official driver returns an empty label when no new UART packet arrived.
        if camera_last_tick is not None and time.ticks_diff(tick,camera_last_tick)>1500:
            camera_candidate=None; camera_samples=0; camera_last_tick=None
        return False
    if camera_skip_sample:
        camera_skip_sample=False
        return False
    if (not attendance_session or label not in CAMERA_LABELS or not isinstance(confidence,(int,float)) or not AI_CONFIDENCE<=confidence<=100):
        camera_candidate=None; camera_samples=0; camera_last_tick=None
        return False
    if camera_candidate!=label or camera_last_tick is None or time.ticks_diff(tick,camera_last_tick)>1500:
        camera_candidate=label; camera_samples=0
    camera_last_tick=tick
    camera_samples+=1
    if camera_samples<AI_STABLE_SAMPLES or label in camera_seen: return False
    # Reuse already persisted events after reboot if still in this session.
    if any(e.get('source')=='ai' and e.get('session_id')==attendance_session and e.get('label')==label for e in pending_scans):
        camera_seen.add(label); return False
    if len(pending_scans)>=MAX_EVENTS:
        drop=next((i for i,e in enumerate(pending_scans) if e.get('session_id')!=attendance_session or (e.get('source')=='rfid' and e.get('uid') not in STUDENTS)),None)
        if drop is None: return False
        pending_scans.pop(drop)
    event={'event_id':make_event_id(),'source':'ai','label':label,'confidence':confidence,'session_id':attendance_session}
    pending_scans.append(event)
    if not save_scans():
        pending_scans.pop(); return False
    camera_seen.add(label)
    print('AI attendance queued')
    return True


async def task_camera():
    if CAMERA_MODE=='off': return
    try:
        from camera_ai import AI_CAMERA
        camera=AI_CAMERA(D5_PIN,D6_PIN) if CAMERA_MODE=='uart' else AI_CAMERA() if CAMERA_MODE=='app' else None
        if camera is None: return
    except Exception as exc:
        print('AI Camera unavailable:',exc); return
    while not shutdown:
        try:
            camera.update()
            camera_sample(camera.get_classname(),camera.get_prediction(),time.ticks_ms())
        except Exception as exc:
            print('AI Camera:',exc)
        await asleep_ms(100)


def valid_command_id(x): return isinstance(x,str) and len(x)==36 and all(c in '0123456789abcdef-' for c in x)


def queue_ack(cid,outcome):
    if not any(x['id']==cid for x in pending_acks):
        pending_acks.append({'id':cid,'result':outcome})
    if len(pending_acks)>40: pending_acks.pop(0)


async def task_sensor():
    while not shutdown:
        try:
            t=float(await sensor.atemperature())
            state['temperature']=t if -30<=t<=90 else None
        except Exception as exc:
            state['temperature']=None; print('DHT T:',exc)
        try:
            h=float(await sensor.ahumidity())
            state['humidity']=h if 0<=h<=100 else None
        except Exception as exc:
            state['humidity']=None; print('DHT H:',exc)
        try:
            a=float(light_A1.read_analog_percent())
            state['light_pct']=a if 0<=a<=100 else None
        except Exception as exc:
            state['light_pct']=None; print('A1:',exc)
        try:
            apply_outputs()
        except Exception as exc: print('Outputs:',exc)
        await asleep_ms(5000)


async def task_actuators():
    while not shutdown:
        tick=time.ticks_ms()
        deadline=state['door_deadline']
        if deadline is not None and time.ticks_diff(tick,deadline)>=0:
            try: close_door()
            except Exception as exc: print('Door close:',exc)
        await asleep_ms(50)


async def task_trash():
    while not shutdown:
        try: distance=trash_sensor.distance_cm()
        except Exception: distance=None
        try: trash_step(distance,time.ticks_ms())
        except Exception as exc: print('Trash servo:',exc)
        await asleep_ms(75)


def local_time_parts():
    if not state['time_synced']: return '--/--','--:--'
    try:
        tt=time.localtime(time.time()+7*3600)
        return '%02d/%02d' % (tt[2],tt[1]),'%02d:%02d' % (tt[3],tt[4])
    except Exception: return '--/--','--:--'


async def task_lcd():
    show_peer = False   # luan phien: so do mach 1, roi khong khi + do on cua mach 2
    while not shutdown:
        msg = state['lcd_msg']
        if msg is not None and (state['lcd_until'] is None or time.ticks_diff(time.ticks_ms(), state['lcd_until']) >= 0):
            state['lcd_msg'] = None; state['lcd_until'] = None; msg = None
        if msg is not None and not state['rfid_display']:
            try:
                lcd.clear()
                lcd.show(msg[:16], 0, 0)
                if len(msg) > 16: lcd.show(msg[16:32], 1, 0)
            except Exception as exc: print('LCD:', exc)
            await asleep_ms(1000)
            continue
        if state['fire'] and not state['rfid_display']:
            try:
                lcd.clear()
                lcd.show('!!! CO CHAY !!!', 0, 0)
                lcd.show('RA CUA NGAY', 1, 0)
            except Exception as exc: print('LCD:', exc)
            await asleep_ms(1000)
            continue
        if not state['rfid_display']:
            try:
                day,clock=local_time_parts()
                t=state['temperature']; a=state['light_pct']
                lcd.clear()
                lcd.show((day+'  '+clock)[:16],0,0)
                peer=peer_data(time.ticks_ms()); show_peer=not show_peer and bool(peer)
                if show_peer: lcd.show(('KK:%s%% On:%s%%' % tuple(round(v) if isinstance(v,(int,float)) else '--' for v in (peer.get('air_pct'),peer.get('sound_pct'))))[:16],1,0)
                else: lcd.show(('T:%sC AS:%s%%' % (round(t) if t is not None else '--',round(a) if a is not None else '--'))[:16],1,0)
            except Exception as exc: print('LCD:',exc)
        await asleep_ms(5000)


async def task_rfid():
    global last_uid,last_scan_tick
    while not shutdown:
        await asleep_ms(300)
        if state['rfid_display']: continue
        try: uid=str(rfid.scan_card() or '').strip().upper()
        except Exception as exc:
            print('RFID read:',exc); continue
        if not uid or uid=='NONE' or len(uid)>24 or not all(c in '0123456789ABCDEF:' for c in uid): continue
        tick=time.ticks_ms()
        if uid==last_uid and time.ticks_diff(tick,last_scan_tick)<8000: continue
        last_uid,last_scan_tick=uid,tick
        state['rfid_display']=True
        try:
            queue_scan(uid)
            name=STUDENTS.get(uid)
            lcd.clear()
            if name:
                print('RFID OK:', name)
                lcd.show('Chao',0,0); lcd.show(name,1,0)
                # RFID remains locally usable when master is OFF, as in the current hardware program.
                open_door_five_seconds()
                await asleep_ms(5000)
            else:
                lcd.show('The khong',0,0); lcd.show('Hop le!',1,0)
                await asleep_ms(3000)
        except Exception as exc: print('RFID:',exc)
        finally:
            try: lcd.clear()
            except Exception: pass
            state['rfid_display']=False
        await asleep_ms(2000)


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


def snapshot():
    rssi = None
    try:
        rssi = wifi.status('rssi')
    except Exception:
        pass
    readings = {'temperature': state['temperature'], 'humidity': state['humidity'],
                'light_pct': state['light_pct'], 'light_a1_pct': state['light_pct'],
                'wifi_rssi': rssi}
    try:
        for k, v in extra_readings().items():
            if k in ('co2_ppm', 'noise_db', 'smoke_pct', 'flame') and v is not None: readings[k] = v
    except Exception as exc:
        print('Extra sensors:', exc)
    return {
        'device_id': DEVICE_ID,
        'readings': readings,
        'controls': {'system_active': state['system_active'], 'light_mode': state['light_mode'],
                     'light_on': state['light_on'], 'fan_mode': state['fan_mode'],
                     'fan_pct': state['fan_pct'], 'door_open': state['door_open'],
                     'trash_open': state['trash_open'], 'ac_mode': state['ac_mode'],
                     'ac_on': state['ac_on'], 'ac_wired': ac_ready()},
        'lcd_text': state['lcd_msg'] or '',
        'attendance_session_id': attendance_session,
        'camera_receiving': camera_receiving_tick is not None and 0<=time.ticks_diff(time.ticks_ms(),camera_receiving_tick)<5000,
        'scans': pending_scans[:16], 'acks': pending_acks[:16]
    }


def apply_web_config(cfg):
    # V6: nguong chinh tren web; gia tri sai/ngoai gioi han thi giu nguyen nguong cu.
    global LIGHT_THRESHOLD, FAN_TEMP_THRESHOLD, AC_TEMP_THRESHOLD, TRASH_DISTANCE_CM
    if not isinstance(cfg, dict): return
    lt, ft, at = cfg.get('light_threshold'), cfg.get('fan_temp_threshold'), cfg.get('ac_temp_threshold')
    if isinstance(at, (int, float)) and not isinstance(at, bool) and 22 <= at <= 40: AC_TEMP_THRESHOLD = at
    if isinstance(lt, (int, float)) and not isinstance(lt, bool) and 5 <= lt <= 95: LIGHT_THRESHOLD = lt
    if isinstance(ft, (int, float)) and not isinstance(ft, bool) and 20 <= ft <= 40: FAN_TEMP_THRESHOLD = ft
    tr = cfg.get('trash_cm')
    if isinstance(tr, (int, float)) and not isinstance(tr, bool) and 3 <= tr <= 40: TRASH_DISTANCE_CM = tr
    apply_outputs()   # nguong moi co tac dung ngay, khong doi lan do ke tiep


def handle_sync_result(data, result):
    if not isinstance(result, dict) or result.get('ok') is not True:
        raise OSError('Web did not accept sync')
    link_from_web(result, time.ticks_ms())
    set_attendance_session(result.get('attendance_session'))
    apply_web_config(result.get('config'))
    accepted = result.get('accepted_scan_ids', [])
    if isinstance(accepted, list):
        sent_ids = [x['event_id'] for x in data['scans']]
        confirmed = [x for x in sent_ids if x in accepted]
        if confirmed:
            pending_scans[:] = [x for x in pending_scans if x['event_id'] not in confirmed]
            save_scans()
    # V1 HTTPS API confirms all valid submitted ACKs with ok=true.
    sent_acks = [x['id'] for x in data['acks']]
    pending_acks[:] = [x for x in pending_acks if x['id'] not in sent_acks]
    commands = result.get('commands', [])
    if not isinstance(commands, list):
        return
    for cmd in commands[:8]:
        if not isinstance(cmd, dict):
            continue
        cid = cmd.get('id')
        if not valid_command_id(cid):
            continue
        if cid not in seen_commands:
            try:
                outcome = apply_command(cmd)
            except Exception as exc:
                print('Command failed:', exc)
                outcome = 'failed'
            seen_commands[cid] = outcome
            seen_order.append(cid)
            if len(seen_order) > 64:
                del seen_commands[seen_order.pop(0)]
        queue_ack(cid, seen_commands[cid])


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


def link_data():
    return {'temperature': state['temperature'], 'humidity': state['humidity'], 'light_pct': state['light_pct'], 'door_open': state['door_open'], 'ac_on': state['ac_on']}


async def task_link():
    told = None
    while not shutdown:
        tick = time.ticks_ms()
        try:
            link_read(tick)
            fire_step(tick)
            # May lanh vua doi: bao mach 2 ngay; binh thuong moi giay mot lan.
            if told != state['ac_on'] or link['sent'] is None or time.ticks_diff(tick, link['sent']) >= LINK_EVERY_MS:
                told = state['ac_on']
                link_send(link_data(), tick)
        except Exception as exc: print('Link:', exc)
        await asleep_ms(100)


async def task_sync():
    ntp_attempted = False
    synced_once = False
    sync_ok = False
    wifi_announced = False
    while not shutdown:
        # Keep blocking TLS/NTP calls away from active servo close deadlines.
        if state['door_deadline'] is not None or state['trash_open']:
            await asleep_ms(250)
            continue
        if not wifi_connected():
            wifi_announced = False
            try:
                ok = await join_wifi()
            except Exception as exc:
                print('WiFi:', exc)
                ok = False
            if not ok:
                print('WiFi offline, dang thu lai')
                await asleep_ms(5000)
                continue
        if not wifi_announced:
            print('WiFi connected')
            wifi_announced = True
        # join_wifi yields: recheck both servos before blocking network calls.
        if state['door_deadline'] is not None or state['trash_open']:
            await asleep_ms(250)
            continue
        try:
            gc.collect()
            data = snapshot()
            result = post_https_json(data)
            handle_sync_result(data, result)
            synced_once = sync_ok = True
            print('HTTPS sync OK')
            try:
                neopix.show(0, hex_to_rgb('#00ff00'))
            except Exception:
                pass
        except Exception as exc:
            sync_ok = link['fast'] = False   # loi mang: khong gui don dap
            print('HTTPS sync:', exc)
            try:
                neopix.show(0, hex_to_rgb('#ff0000'))
            except Exception:
                pass
        if (ENABLE_NTP and ntptime is not None and synced_once
                and not ntp_attempted and not state['door_deadline'] is not None and not state['trash_open']):
            ntp_attempted = True
            try:
                ntptime.host = 'time.google.com'
                ntptime.timeout = 2
                ntptime.settime()
                state['time_synced'] = True
            except Exception as exc:
                print('NTP skipped:', exc)
        # Dang nghi dai ma co the quet, lenh can xac nhan hoac co lua thi gui luon.
        for i in range(sync_wait(time.ticks_ms()) // 100):
            if sync_ok and pending_acks and i >= 2: break   # vua lam xong lenh: bao web ngay
            if i * 100 >= SYNC_MS and (pending_scans or state['fire']): break
            await asleep_ms(100)


def deinit():
    global shutdown
    shutdown = True
    try:
        local_disable()
    except Exception as exc:
        print('Shutdown:', exc)
    try:
        btn_D9.deinit()
        btn_D10.deinit()
    except Exception:
        pass


yolo_uno.deinit = deinit


async def main():
    print('SCAI V6 HTTPS: D4+D3 LED D8 FAN D13 RFID D12 TRASH A3/A2 A1 A0 D9/D10 AC:' + ('mach 2' if AC_PIN is None else 'mach 1'))
    load_scans()
    write_light(False)
    write_fan(0)
    write_ac(False)
    close_door()
    close_trash()
    local_enable()
    try:
        neopix.show(0, hex_to_rgb('#ff0000'))
        lcd.clear()
        lcd.show('LHTM starting...', 0, 0)
    except Exception:
        pass
    btn_D9.pressed(on_button_D9)
    btn_D10.pressed(on_button_D10)
    create_task(task_sensor())
    create_task(task_actuators())
    create_task(task_trash())
    create_task(task_rfid())
    create_task(task_camera())
    create_task(task_lcd())
    if (WIFI_SSID and DEVICE_TOKEN and 'NHAP_' not in WIFI_SSID
            and 'NHAP_' not in DEVICE_TOKEN and WEB_URL.startswith('https://')):
        create_task(task_link())
        create_task(task_sync())
    else:
        print('HTTPS disabled: check WiFi / WEB_URL / DEVICE_TOKEN')
    while not shutdown:
        await asleep_ms(100)


run_loop(main())
