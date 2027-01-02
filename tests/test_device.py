"""Logic and protocol regression with mocked OhStem hardware. Not a physical test."""
import sys, types, time, json, tempfile, os, asyncio
from pathlib import Path
ROOT=Path(__file__).resolve().parents[1]
checks=0
def ck(value, label):
    global checks
    assert value, label
    checks+=1

def module(name, **values):
    m=types.ModuleType(name)
    for k,v in values.items(): setattr(m,k,v)
    sys.modules[name]=m
    return m

class Pin:
    def __init__(self,pin): self.pin=pin;self.digital=None;self.analog=None;self.angle=None;self.writes=[]
    def read_analog_percent(self): return 25
    def write_digital(self,v): self.digital=v;self.writes.append(v)
    def write_analog(self,v): self.analog=v;self.writes.append(v)
    def servo_write(self,v): self.angle=v;self.writes.append(v)
class Led:
    def __init__(self,*args): self.args=args;self.last=None
    def show(self,i,v): self.last=(i,v)
class Button:
    def __init__(self,pin): self.pin=pin
    def pressed(self,f): self.handler=f
    def deinit(self): pass
class Display:
    def __init__(self): self.lines=[]
    def clear(self): self.lines=[]
    def show(self,v,*args): self.lines.append((v,args))
class Dht:
    async def atemperature(self): return 31
    async def ahumidity(self): return 60
class Ultrasonic:
    def __init__(self,*args): self.args=args
    def distance_cm(self): return 15
class WLAN:
    def __init__(self,*args): pass
    def status(self,*args): return -50
def run_loop(coro): coro.close()
pins=module('pins',**{f'{p}_PIN':i for i,p in enumerate(['A0','A1','A2','A3','D3','D4','D5','D6','D7','D8','D9','D10','D12','D13'])})
pins.Pins=Pin;pins.RGBLed=Led;pins.hex_to_rgb=lambda c:c
module('yolo_uno',run_loop=run_loop,neopix=Led(),asleep_ms=asyncio.sleep,create_task=lambda c:c.close())
module('lcd1602',LCD1602=Display);module('dht20',DHT20=Dht);module('abutton',aButton=Button)
module('ultrasonic',Ultrasonic=Ultrasonic);module('rfid',rfid=types.SimpleNamespace(scan_card=lambda:'3D:AB:2A:06'))
module('network',STA_IF=0,WLAN=WLAN);module('machine',unique_id=lambda:b'12345678')
module('mqtt_as',MQTTClient=object,config={'topics':[]});module('ntptime',settime=lambda:None)
clock=[1000]
time.ticks_ms=lambda:clock[0];time.ticks_us=lambda:clock[0]*1000
time.ticks_add=lambda a,b:a+b;time.ticks_diff=lambda a,b:a-b

def load(path):
    m={'__name__':'lhtm_test'}
    exec(compile(path.read_text(),str(path),'exec'),m)
    return m
m=load(ROOT/'ohstem/main.py');s=m['state']
with tempfile.TemporaryDirectory() as tmp:
    m['QUEUE_PATH']=str(Path(tmp)/'queue.json')
    ck(s['system_active'] is True,'master default ON')
    ck([x.pin for x in m['light_outs']]==[pins.D4_PIN,pins.D3_PIN] and m['fan_out'].pin==pins.D8_PIN and m['fan_rest'].pin==pins.D7_PIN,'light D4+D3, fan D8')
    m['write_light'](True);ck(all(x.digital==1 for x in m['light_outs']),'light on both wires')
    m['write_light'](False);ck(all(x.digital==0 for x in m['light_outs']),'light off both wires')
    m['write_fan'](60);ck(m['fan_out'].analog==614 and m['fan_rest'].digital==0,'fan PWM on D8, D7 held low');m['write_fan'](0);ck(m['fan_out'].analog==0,'fan off')
    used=[pins.D3_PIN,pins.D4_PIN,pins.D7_PIN,pins.D8_PIN,pins.D13_PIN,pins.D12_PIN,pins.D9_PIN,pins.D10_PIN,pins.A0_PIN,pins.A1_PIN,pins.A2_PIN,pins.A3_PIN];ck(len(set(used))==12,'no pin used twice')
    ck(m['servo_D13'].pin==pins.D13_PIN and m['servo_D12'].pin==pins.D12_PIN,'new servo pins')
    ck(m['trash_sensor'].args==(pins.A3_PIN,pins.A2_PIN),'ultrasonic pins')
    ck(m['light_A1'].pin==pins.A1_PIN and m['rgb_A0'].args==(pins.A0_PIN,4),'light/RGB pins')
    ck(m['btn_D9'].pin==pins.D9_PIN and m['btn_D10'].pin==pins.D10_PIN,'new button pins')
    ck(m['STUDENTS']=={'3D:AB:2A:06':'THANH TAN','EB:B2:4B:05':'CHI KIEN'},'exact new UIDs')
    m['close_door']();m['close_trash']()
    ck(m['servo_D13'].angle==90 and m['servo_D12'].angle==0,'rest angles')
    s['temperature']=31;s['light_pct']=29;m['apply_outputs']()
    ck(s['fan_pct']==100 and s['light_on'],'auto conditions')
    s['temperature']=30;s['light_pct']=30;m['apply_outputs']()
    ck(s['fan_pct']==0 and not s['light_on'],'strict thresholds')
    ck(m['apply_command']({'target':'fan','value':35})=='ok','fan web command')
    s['temperature']=40;m['apply_outputs']();ck(s['fan_pct']==35,'manual fan preserved')
    ck(m['apply_command']({'target':'light','value':True})=='ok' and s['light_on'],'manual light')
    s['light_pct']=80;m['apply_outputs']();ck(s['light_on'],'manual light preserved')
    ck(m['apply_command']({'target':'light_mode','value':'auto'})=='ok' and not s['light_on'],'restore auto light')
    m['link'].update(data={'ac':False},tick=clock[0])   # mach 2 bao co quat may lanh
    ck(m['apply_command']({'target':'fan_mode','value':'auto'})=='ok' and s['fan_pct']==0 and s['ac_on'],'restore auto fan: 40C -> may lanh bat, quat tat (V6)')
    ck(m['apply_command']({'target':'door','value':True})=='ok' and m['servo_D13'].angle==180 and s['door_deadline']==6000,'door 180 for 5s')
    m['close_door']();ck(m['servo_D13'].angle==90,'door close 90')
    m['trash_step'](5,1000);ck(s['trash_open'] and m['servo_D12'].angle==90,'trash opens under 10cm')
    m['trash_step'](12,3999);ck(s['trash_open'],'trash waits 3s')
    m['trash_step'](5,4000);m['trash_step'](12,6999);ck(s['trash_open'],'near reading resets deadline')
    m['trash_step'](12,7000);ck(not s['trash_open'] and m['servo_D12'].angle==0,'trash closes after 3s')
    m['trash_step'](0,7100);ck(not s['trash_open'],'zero invalid echo does not open')
    m['apply_command']({'target':'master','value':False});ck(not s['system_active'] and not s['light_on'] and s['fan_pct']==0,'master OFF')
    ck(m['apply_command']({'target':'fan','value':50})=='rejected','no remote fan while off')
    ck(m['apply_command']({'target':'door','value':True})=='rejected','no remote door opening while off')
    m['trash_step'](5,8000);ck(s['trash_open'],'trash independent while master OFF')
    m['close_trash']();m['open_door_five_seconds']();ck(s['door_open'],'local RFID independent')
    m['close_door']();m['local_enable']()
    ck(m['apply_command']({'target':'fan','value':101})=='rejected','invalid speed rejected')
    m['queue_scan']('3D:AB:2A:06');m['queue_scan']('FF:FF:FF:FF');ck(len(m['pending_scans'])==2,'RFID queued and persisted')
    m['pending_scans'].clear();m['load_scans']();ck(len(m['pending_scans'])==2,'offline queue recovered')
    sid='11111111-1111-4111-8111-111111111111'; sid2='22222222-2222-4222-8222-222222222222'
    labels=['Chi_Kien','Gia_Hung','Hao_Nam','The_Phat','Hoang_Thinh','Thien_Kim','Kha_Uyen','Thanh_Nguyen','Khanh_Ngoc','Thanh_Tan']
    ck(m['CAMERA_MODE']=='off','default does not allocate new camera UART pins')
    ck(tuple(x.lower() for x in labels)==m['CAMERA_LABELS'],'exact ten camera labels')
    ck(m['normalize_label'](' CHI KIEN ')=='chi_kien','case and spacing')
    ck(not m['normalize_label']('Chi_Kien2'),'reject fuzzy match')
    m['pending_scans'].clear();m['save_scans']()
    ck(not m['camera_sample']('Chi_Kien',99,1000),'outside session ignored')
    m['set_attendance_session'](sid)
    ck(not m['camera_sample']('Chi_Kien',99,1100),'discard first packet at session transition')
    ck(not m['camera_sample']('Chi_Kien',99,1200),'first stable sample')
    ck(not m['camera_sample']('',0,1300),'idle driver packet does not count')
    ck(m['camera_sample']('CHI KIEN',90,2100),'two distinct camera packets across idle intervals')
    for i in range(10000):
        ck(not m['camera_sample']('Chi_Kien',100,2200+i),'duplicate camera never requeued')
    ck(len(m['pending_scans'])==1,'10k repeat scans -> 1 queued AI event')
    tick=13000
    for label in labels[1:]:
        tick+=100;ck(not m['camera_sample'](label,89,tick),'below threshold')
        tick+=100;ck(not m['camera_sample'](label,90,tick),'first accepted sample')
        tick+=100;ck(m['camera_sample'](label,90,tick),'second accepted sample')
    ck(len(m['pending_scans'])==10,'all ten camera events')
    # RFID card and AI label map server-side to same ID; firmware preserves both sources.
    m['queue_scan']('EB:B2:4B:05');m['queue_scan']('3D:AB:2A:06')
    m['queue_scan']('EB:B2:4B:05');ck(len(m['pending_scans'])==12,'two valid RFID events, duplicate pending ignored')
    for i in range(100): m['queue_scan']('FF:FF:FF:FF')
    ck(len(m['pending_scans'])==30 and sum(x.get('source')=='ai' for x in m['pending_scans'])==10,'unknown RFID flood cannot evict current AI events')
    m['pending_scans'].clear();m['load_scans']()
    ck(len(m['pending_scans'])==30,'queue survives reboot')
    m['set_attendance_session'](sid2)
    ck(all(x['session_id']==sid for x in m['pending_scans']),'old events not re-tagged')
    ck(not m['camera_sample']('Gia_Hung',99,20000),'new session discards first packet')
    ck(not m['camera_sample']('Gia_Hung',99,20100),'first fresh sample')
    ck(m['camera_sample']('Gia_Hung',99,20200),'new session accepted despite full previous queue')
    ck(sum(x.get('session_id')==sid2 for x in m['pending_scans'])==1,'new session queue retains exact tag')
    m['set_attendance_session'](None)
    for i in range(4): ck(not m['camera_sample']('Hao_Nam',100,21000+i*100),'closed session no new AI')
    before=len(m['pending_scans']); snap=m['snapshot'](); cid='12345678-1234-1234-1234-123456789012'
    accepted=snap['scans'][0]['event_id'];m['handle_sync_result'](snap,{'ok':True,'attendance_session':sid2,'accepted_scan_ids':[accepted],'commands':[{'id':cid,'target':'fan','value':57}]})
    ck(len(m['pending_scans'])==before-1 and s['fan_pct']==57,'HTTPS confirms only acknowledged event and applies command')
    s['fan_pct']=22;m['handle_sync_result'](m['snapshot'](),{'ok':True,'attendance_session':sid2,'accepted_scan_ids':[],'commands':[{'id':cid,'target':'fan','value':57}]})
    ck(s['fan_pct']==22,'duplicate command does not actuate twice')
    ck(m['attendance_session']==sid2,'session synchronized from Worker response')
    ck(m['snapshot']()['attendance_session_id']==sid2,'snapshot echoes received session')
print('PASS',checks,'firmware mock assertions; 10000 repeated camera inputs; real board not tested')
