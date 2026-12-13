# LHTM 2.0 MQTT - YOLO UNO / OhStem, one file.
# Hardware is taken from the user's working MQTT program (2026-12-01).
# D3 light, D7 fan, D13 RFID door, D12 trash lid, A3/A2 ultrasonic,
# A0 RGB (4), A1 light sensor, D9 OFF, D10 ON; DHT20/RFID/LCD I2C.
# Fill locally only. DEVICE_TOKEN is the same secret configured on the Worker.
WIFI_SSID = 'NHAP_TEN_WIFI_2_4G'
WIFI_PASSWORD = 'NHAP_MAT_KHAU_WIFI'
MQTT_USERNAME = 'lophocthongminh7a10'
MQTT_PASSWORD = ''
DEVICE_TOKEN = 'NHAP_DEVICE_TOKEN_CLOUDFLARE'
DEVICE_ID = 'lhtm-yolo-uno'
SENSOR_TEST_ONLY = True  # True: read DHT20/A1 only; reject all actuator commands

from pins import *
from yolo_uno import *
from lcd1602 import *
from dht20 import *
from rfid import *
from abutton import *
from ultrasonic import *
from mqtt_as import MQTTClient, config
import yolo_uno
import machine
import network
import time
import json
import os
try:
    import ntptime
except ImportError:
    ntptime = None
try:
    import hashlib
except ImportError:
    import uhashlib as hashlib
try:
    import binascii
except ImportError:
    import ubinascii as binascii
try:
    import cryptolib as aeslib
except ImportError:
    try:
        import ucryptolib as aeslib
    except ImportError:
        aeslib = None

STUDENTS = {'3D:AB:2A:06':'THANH TAN', 'EB:B2:4B:05':'CHI KIEN'}
QUEUE_PATH = 'lhtm_events.json'
MAX_EVENTS = 30
LIGHT_THRESHOLD = 30
FAN_TEMP_THRESHOLD = 30
DOOR_OPEN_MS = 5000
TRASH_CLOSE_MS = 3000
TRASH_DISTANCE_CM = 10
MAX_ENVELOPE = 16384
MAX_JSON = 6500

light_A1 = Pins(A1_PIN)
if not SENSOR_TEST_ONLY:
    led_D3 = Pins(D3_PIN)
    fan_D7 = Pins(D7_PIN)
    servo_D13 = Pins(D13_PIN)
    servo_D12 = Pins(D12_PIN)
    trash_sensor = Ultrasonic(A3_PIN, A2_PIN)
    rgb_A0 = RGBLed(A0_PIN, 4)
    btn_D9 = aButton(D9_PIN)
    btn_D10 = aButton(D10_PIN)
else:
    led_D3=fan_D7=servo_D13=servo_D12=trash_sensor=rgb_A0=btn_D9=btn_D10=None
lcd = LCD1602()
sensor = DHT20()

state = {'system_active':not SENSOR_TEST_ONLY, 'light_mode':'auto', 'light_manual':False,
         'light_on':False, 'fan_mode':'auto', 'fan_manual_pct':0, 'fan_pct':0,
         'door_open':False, 'door_deadline':None, 'trash_open':False,
         'trash_last_near':None, 'temperature':None, 'humidity':None,
         'light_pct':None, 'rfid_display':False, 'time_synced':False}
pending_scans = []
pending_acks = []
seen_commands = {}
seen_order = []
last_uid = None
last_scan_tick = 0
seq = 0
client = None
shutdown = False
inbox = []
polls = {}
keys = None


def clamp(x, lo, hi):
    return max(lo, min(hi, x))


def set_rgb(color):
    try: rgb_A0.show(0, hex_to_rgb(color))
    except Exception as exc: print('RGB:', exc)


def close_door():
    servo_D13.servo_write(90)
    state['door_open'] = False
    state['door_deadline'] = None


def open_door_five_seconds():
    servo_D13.servo_write(180)
    state['door_open'] = True
    state['door_deadline'] = time.ticks_add(time.ticks_ms(), DOOR_OPEN_MS)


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
    led_D3.write_digital(1 if on else 0)
    state['light_on'] = bool(on)


def write_fan(pct):
    pct = int(clamp(int(pct),0,100))
    fan_D7.write_analog(int(round(pct*1023/100)))
    state['fan_pct'] = pct


def apply_outputs():
    if not state['system_active']:
        light, fan = False, 0
    else:
        a = state['light_pct']
        t = state['temperature']
        light = (a is not None and a < LIGHT_THRESHOLD) if state['light_mode']=='auto' else state['light_manual']
        fan = (100 if t is not None and t > FAN_TEMP_THRESHOLD else 0) if state['fan_mode']=='auto' else state['fan_manual_pct']
    if bool(light) != state['light_on']: write_light(light)
    if int(fan) != state['fan_pct']: write_fan(fan)


def local_enable():
    state['system_active'] = True
    set_rgb('#ffffff')
    apply_outputs()


def local_disable():
    state['system_active'] = False
    state['light_manual'] = False
    state['fan_manual_pct'] = 0
    write_light(False)
    write_fan(0)
    close_door()
    close_trash()
    set_rgb('#000000')


async def on_button_D9(): local_disable()
async def on_button_D10(): local_enable()


def apply_command(cmd):
    if SENSOR_TEST_ONLY: return 'rejected'
    target, value = cmd.get('target'), cmd.get('value')
    if target == 'master' and type(value) is bool:
        if value: local_enable()
        else: local_disable()
    elif target == 'light_mode' and value in ('auto','manual'):
        state['light_mode'] = value
        apply_outputs()
    elif target == 'fan_mode' and value in ('auto','manual'):
        state['fan_mode'] = value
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
        if value and not state['system_active']: return 'rejected'
        if value: open_door_five_seconds()
        else: close_door()
    else:
        return 'rejected'
    return 'ok'


def load_scans():
    global pending_scans
    for path in (QUEUE_PATH, QUEUE_PATH+'.bak'):
        try:
            with open(path,'r') as f: raw=json.load(f)
            if isinstance(raw,list):
                pending_scans=[e for e in raw if isinstance(e,dict) and isinstance(e.get('event_id'),str) and isinstance(e.get('uid'),str)][-MAX_EVENTS:]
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
    # Valid and invalid card attempts are only sent inside the encrypted envelope.
    pending_scans.append({'event_id':make_event_id(),'uid':uid})
    if len(pending_scans)>MAX_EVENTS: pending_scans.pop(0)
    save_scans()


def sha(value): return hashlib.sha256(value).digest()


def hmac256(key, data):
    if len(key)>64: key=sha(key)
    key=key+b'\0'*(64-len(key))
    return sha(bytes([x^0x5c for x in key])+sha(bytes([x^0x36 for x in key])+data))


def same_bytes(a,b):
    if len(a)!=len(b): return False
    diff=0
    for i in range(len(a)): diff |= a[i]^b[i]
    return diff==0


def prepare_keys(secret):
    if aeslib is None: raise RuntimeError('Missing cryptolib/ucryptolib; MQTT locked')
    if len(secret)<32 or 'NHAP_' in secret or 'DAN_CUNG_' in secret:
        raise ValueError('DEVICE_TOKEN must match Worker secret (32+ characters)')
    return sha(('LHTM2|aes|'+secret).encode()),sha(('LHTM2|hmac|'+secret).encode())


def seal(kind,payload,iv=None,keypair=None):
    k=keypair if keypair is not None else keys
    if kind not in ('poll','snapshot','commit') or k is None: raise ValueError('MQTT kind/key')
    raw=json.dumps(payload).encode('utf-8')
    if len(raw)>MAX_JSON: raise ValueError('MQTT payload too large')
    iv=os.urandom(16) if iv is None else iv
    if len(iv)!=16: raise ValueError('MQTT IV')
    n=16-len(raw)%16
    encrypted=aeslib.aes(k[0],2,iv).encrypt(raw+bytes([n])*n)
    head='LHTM2.'+kind+'.'+hex_bytes(iv)+'.'+binascii.b2a_base64(encrypted).decode('ascii').strip()
    return head+'.'+hex_bytes(hmac256(k[1],head.encode('utf-8')))


def unseal(kind,wire,keypair=None):
    k=keypair if keypair is not None else keys
    if k is None or not isinstance(wire,str) or len(wire)>MAX_ENVELOPE: raise ValueError('MQTT envelope')
    p=wire.split('.')
    if len(p)!=5 or p[0]!='LHTM2' or p[1]!=kind or len(p[2])!=32 or len(p[4])!=64: raise ValueError('MQTT format')
    head='.'.join(p[:4]).encode('utf-8')
    tag=binascii.unhexlify(p[4])
    if not same_bytes(tag,hmac256(k[1],head)): raise ValueError('MQTT authentication')
    raw=aeslib.aes(k[0],2,binascii.unhexlify(p[2])).decrypt(binascii.a2b_base64(p[3]))
    if not raw or len(raw)>MAX_JSON+16: raise ValueError('MQTT size')
    n=raw[-1]
    if not 1<=n<=16 or raw[-n:]!=bytes([n])*n: raise ValueError('MQTT padding')
    payload=json.loads(raw[:-n].decode('utf-8'))
    if not isinstance(payload,dict): raise ValueError('MQTT payload')
    return payload


def valid_nonce(x): return isinstance(x,str) and len(x)==32 and all(c in '0123456789abcdef' for c in x)


def valid_command_id(x): return isinstance(x,str) and len(x)==36 and all(c in '0123456789abcdef-' for c in x)


def snapshot():
    rssi=None
    try: rssi=network.WLAN(network.STA_IF).status('rssi')
    except Exception: pass
    return {'device_id':DEVICE_ID,
            'readings':{'temperature':state['temperature'],'humidity':state['humidity'],
                        'light_pct':state['light_pct'],'light_a1_pct':state['light_pct'],'wifi_rssi':rssi},
            'controls':{'system_active':state['system_active'],'light_mode':state['light_mode'],
                        'light_on':state['light_on'],'fan_mode':state['fan_mode'],
                        'fan_pct':state['fan_pct'],'door_open':state['door_open']},
            'scans':pending_scans[:4],'acks':pending_acks[:8]}


def expire_polls():
    tick=time.ticks_ms()
    for req in list(polls):
        if time.ticks_diff(tick,polls[req]['deadline'])>=0: del polls[req]


def make_snapshot(poll):
    req=poll.get('request')
    if not valid_nonce(req): return None
    expire_polls()
    if req in polls: return None
    if len(polls)>=4: return None
    ch=random_id()
    data=snapshot()
    polls[req]={'challenge':ch,'deadline':time.ticks_add(time.ticks_ms(),12000),
                'scans':[e['event_id'] for e in data['scans']],
                'acks':[a['id'] for a in data['acks']]}
    return {'request':req,'challenge':ch,'data':data}


def queue_ack(cid,outcome):
    if not any(x['id']==cid for x in pending_acks):
        pending_acks.append({'id':cid,'result':outcome})
    if len(pending_acks)>40: pending_acks.pop(0)


def apply_commit(payload):
    req=payload.get('request')
    if not valid_nonce(req): return False
    expire_polls()
    entry=polls.get(req)
    if entry is None or payload.get('challenge')!=entry['challenge'] or payload.get('ok') is not True: return False
    del polls[req]  # Every device challenge is single use, including duplicates.
    scan_ids=payload.get('accepted_scan_ids',[])
    ack_ids=payload.get('accepted_acks',[])
    if isinstance(scan_ids,list):
        confirmed=[x for x in entry['scans'] if x in scan_ids]
        if confirmed:
            pending_scans[:]=[e for e in pending_scans if e['event_id'] not in confirmed]
            save_scans()
    if isinstance(ack_ids,list):
        confirmed=[x for x in entry['acks'] if x in ack_ids]
        pending_acks[:]=[e for e in pending_acks if e['id'] not in confirmed]
    commands=payload.get('commands',[])
    if isinstance(commands,list):
        for cmd in commands[:8]:
            if not isinstance(cmd,dict): continue
            cid=cmd.get('id')
            if not valid_command_id(cid): continue
            if cid not in seen_commands:
                try: outcome=apply_command(cmd)
                except Exception as exc:
                    print('Command failed:',exc)
                    outcome='failed'
                seen_commands[cid]=outcome
                seen_order.append(cid)
                if len(seen_order)>64: del seen_commands[seen_order.pop(0)]
            queue_ack(cid,seen_commands[cid])
    return True


async def on_mqtt_message(topic,msg):
    # Native mqtt_as callback signature used by OhStem YOLO UNO.
    # No direct raw V3/V4/door command is accepted from the public broker.
    try:
        channel=(topic.decode('utf-8') if isinstance(topic,bytes) else str(topic)).split('/')[-1]
        if channel not in ('V6','V8'): return
        wire=msg.decode('utf-8') if isinstance(msg,bytes) else str(msg)
        if len(wire)>MAX_ENVELOPE or not wire.startswith('LHTM2.'): return
        if len(inbox)<8: inbox.append((channel,wire))
    except Exception as exc: print('MQTT callback:',exc)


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
            if not SENSOR_TEST_ONLY: apply_outputs()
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
    while not shutdown:
        if not state['rfid_display']:
            try:
                day,clock=local_time_parts()
                t=state['temperature']; a=state['light_pct']
                lcd.clear()
                lcd.show((day+'  '+clock)[:16],0,0)
                lcd.show(('T:%sC AS:%s%%' % (round(t) if t is not None else '--',round(a) if a is not None else '--'))[:16],1,0)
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
                lcd.show('Chao',0,0); lcd.show(name,1,0)
                # RFID remains locally usable when master is OFF, as in new code.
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


async def task_network():
    global client, keys
    try:
        if WIFI_SSID.startswith('NHAP_'): raise ValueError('Fill Wi-Fi settings')
        keys=prepare_keys(DEVICE_TOKEN)
    except Exception as exc:
        print('MQTT disabled:',exc)
        return
    cfg=config.copy()
    cfg['topics']=list(cfg.get('topics',[]))
    cfg['ssid'],cfg['wifi_pw']=WIFI_SSID,WIFI_PASSWORD
    cfg['server'],cfg['port']='mqtt.ohstem.vn',1883
    cfg['user'],cfg['password']=MQTT_USERNAME,MQTT_PASSWORD
    cfg['topics'].append(('V6',on_mqtt_message))
    cfg['topics'].append(('V8',on_mqtt_message))
    ntp_attempted=False
    while not shutdown:
        try:
            client=MQTTClient(cfg)
            await client.connect()
            print('LHTM MQTT connected:',MQTT_USERNAME)
            neopix.show(0,hex_to_rgb('#00ff00'))
            index=0; last_raw=time.ticks_ms()
            while not shutdown:
                expire_polls()
                if inbox:
                    channel,wire=inbox.pop(0)
                    try:
                        if channel=='V6':
                            payload=unseal('poll',wire)
                            response=make_snapshot(payload)
                            if response is not None: await client.publish('V7',seal('snapshot',response))
                        elif apply_commit(unseal('commit',wire)):
                            print('LHTM MQTT sync OK')
                    except Exception as exc: print('MQTT message rejected:',exc)
                elif ntptime is not None and not state['time_synced'] and not ntp_attempted and not state['door_open'] and not state['trash_open'] and not polls:
                    # Do not block an already-open door/lid for NTP.
                    ntp_attempted=True
                    try:
                        ntptime.host='time.google.com'; ntptime.timeout=2
                        ntptime.settime()
                        state['time_synced']=True
                    except Exception as exc: print('NTP pending:',exc)
                elif time.ticks_diff(time.ticks_ms(),last_raw)>=1000:
                    # Legacy public sensor/status channels; secure commands use V6/V8.
                    raw=[('V1',state['temperature']),('V2',state['humidity']),
                         ('V3',int(state['system_active'])),('V4',state['fan_pct']),('V5',state['light_pct'])]
                    channel,value=raw[index]
                    index=(index+1)%len(raw); last_raw=time.ticks_ms()
                    if value is not None: await client.publish(channel,str(value))
                await asleep_ms(75)
        except Exception as exc:
            print('MQTT connection:',exc)
            inbox[:]=[]; polls.clear()
            try: client.close()
            except Exception: pass
            try: neopix.show(0,hex_to_rgb('#ff0000'))
            except Exception: pass
            await asleep_ms(3000)


def deinit():
    global shutdown
    shutdown=True
    if not SENSOR_TEST_ONLY:
        try: local_disable()
        except Exception as exc: print('Shutdown:',exc)
        try: btn_D9.deinit(); btn_D10.deinit()
        except Exception: pass
    try: client.close()
    except Exception: pass


yolo_uno.deinit=deinit

async def main():
    print('LHTM MQTT: D3 LED D7 FAN D13 RFID D12 TRASH A3/A2 A1 A0 D9/D10')
    if not SENSOR_TEST_ONLY:
        load_scans()
        write_light(False); write_fan(0); close_door(); close_trash()
        local_enable()  # The working MQTT code starts with master ON.
    else:
        print('SENSOR TEST ONLY: no actuator writes')
    try:
        neopix.show(0,hex_to_rgb('#ff0000'))
        lcd.clear(); lcd.show('LHTM starting...',0,0)
    except Exception: pass
    if not SENSOR_TEST_ONLY:
        btn_D9.pressed(on_button_D9); btn_D10.pressed(on_button_D10)
        create_task(task_actuators()); create_task(task_trash()); create_task(task_rfid())
    create_task(task_sensor()); create_task(task_lcd()); create_task(task_network())
    while not shutdown: await asleep_ms(100)

run_loop(main())
