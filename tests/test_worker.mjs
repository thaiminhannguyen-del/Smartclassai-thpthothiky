// Offline integration: actual Worker handlers with SQLite D1-compatible shim.
// No Cloudflare deployment, board, camera or physical actions.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {DatabaseSync} from 'node:sqlite';
import worker from '../worker/src/index.js';
const root=new URL('../',import.meta.url),sql=new DatabaseSync(':memory:');
sql.exec('PRAGMA foreign_keys=ON;');
const migration=n=>sql.exec(readFileSync(new URL(`worker/migrations/${n}`,root),'utf8'));
migration('0001_lhtm.sql');
sql.exec("INSERT INTO attendance VALUES('2026-11-19','C7:E8:C6:06',123); INSERT INTO scans VALUES('legacy_scan_1','C7:E8:C6:06',123,'2026-11-19',1);");
migration('0002_mqtt_config.sql');migration('0003_attendance_sessions.sql');migration('0004_v6_classroom.sql');migration('0005_v6_ac.sql');migration('0010_board2_safety.sql');migration('0013_timers.sql');
const DB={prepare(q){function stmt(args=[]){return {bind(...a){return stmt(a)},async first(){return sql.prepare(q).get(...args)||null},async all(){return {results:sql.prepare(q).all(...args)}},async run(){return sql.prepare(q).run(...args)}};}return stmt();}};
const env={DB,ASSETS:{fetch:async()=>new Response('static')},ADMIN_PASSWORD:'TEST_ONLY_PASSWORD',DEVICE_TOKEN:'TEST_ONLY_TOKEN',CAMERA_PUBLIC_URL:'https://example.com/camera'};
const host='https://lhtm.example';let cookie='',checks=0,submitted=0,eventNumber=0;
function ck(ok,label){assert.ok(ok,label);checks++;}
async function api(path,method='GET',body=null,opts={}){
 const headers={};if(body!==null)headers['content-type']='application/json';if(method==='POST')headers.origin=opts.origin||host;if(opts.admin&&cookie)headers.cookie=cookie;if(opts.key)headers['x-device-key']=opts.key;
 const r=await worker.fetch(new Request(host+path,{method,headers,body:body===null?undefined:JSON.stringify(body)}),env);return {status:r.status,result:await r.json(),cookie:r.headers.get('set-cookie')};
}
const labels=['Chi_Kien','Gia_Hung','Hao_Nam','The_Phat','Hoang_Thinh','Thien_Kim','Kha_Uyen','Thanh_Nguyen','Khanh_Ngoc','Thanh_Tan'];
const ids=labels.map(l=>l.toLowerCase());
const uidMap={'EB:B2:4B:05':'chi_kien','3D:AB:2A:06':'thanh_tan'};
const initial={device_id:'lhtm-yolo-uno',readings:{temperature:29.5,humidity:68.2,light_pct:41,light_a1_pct:41,wifi_rssi:-60},controls:{system_active:true,light_mode:'auto',light_on:false,fan_mode:'auto',fan_pct:0,door_open:false},scans:[],acks:[]};
const attendance=(params='')=>api('/api/admin/attendance'+params,'GET',null,{admin:true});
const session=(action,session_id)=>api('/api/admin/attendance-session','POST',{action,session_id},{admin:true});
async function send(events=[],extra={}){submitted+=events.length;const r=await api('/api/device/sync','POST',{...initial,...extra,scans:events},{key:env.DEVICE_TOKEN});ck(r.status===200,`sync HTTP ${r.status}`);return r.result;}
function e(source,identity,sid,confidence=100,id=`event_${++eventNumber}`){return {event_id:id,source,session_id:sid,...(source==='ai'?{label:identity,confidence}:{uid:identity})};}
async function expect(sid,wanted){const r=await attendance(sid?`?session_id=${sid}`:'');const a=r.result;ck(r.status===200&&a.total===10&&a.present===wanted.size&&a.absent===10-wanted.size,'counts match independent set');ck(a.students.map(s=>s.id).join(',')===ids.join(','),'exact roster order');ck(a.students.every(s=>s.present===wanted.has(s.id)),'each identity correct');ck(a.students.filter(s=>s.uid!==null).length===2&&a.students.every(s=>!s.uid||uidMap[s.uid]===s.id),'only two exact RFID UIDs');return a;}
ck((await api('/api/public/status')).result.online===false,'initial offline');
ck((await api('/api/admin/attendance')).status===401,'private roster');
ck((await api('/api/admin/attendance-session','POST',{action:'start',session_id:crypto.randomUUID()})).status===401,'private session controls');
ck((await api('/api/device/sync','POST',initial)).status===401,'device auth required');
ck((await api('/api/device/sync','POST',initial,{key:'wrong'})).status===401,'wrong key rejected');
ck((await api('/api/auth/login','POST',{password:'wrong'})).status===401,'wrong password');
ck((await api('/api/auth/login','POST',{password:env.ADMIN_PASSWORD},{origin:'https://evil.example'})).status===403,'CSRF login');
const logged=await api('/api/auth/login','POST',{password:env.ADMIN_PASSWORD});ck(logged.status===200&&logged.cookie,'login');cookie=logged.cookie.split(';')[0];
const old=await attendance('?date=2026-11-19&legacy=1');ck(old.result.total===10&&old.result.present===1&&old.result.students.find(s=>s.id==='thanh_tan').present,'historical migration retained');
ck(old.result.scans[0].uid==='C7:E8:C6:06','legacy raw UID retained');
const roster=await api('/api/admin/camera-roster','GET',null,{admin:true});ck(roster.result.names.length===10&&roster.result.rfid_configured===2,'camera roster');
const outside=e('ai','Chi_Kien',null);await send([outside,e('rfid','3D:AB:2A:06',null)]);await expect(null,new Set());
const sid=crypto.randomUUID(),sid2=crypto.randomUUID();ck((await session('start',sid)).status===200,'open session');ck((await session('start',sid)).status===200,'idempotent start');ck((await session('start',sid2)).status===409,'cannot open two');
ck((await api('/api/admin/attendance-session','POST',{action:'stop',session_id:sid},{admin:true,origin:'https://evil.example'})).status===403,'CSRF stop');
ck((await send()).attendance_session===sid,'board receives session ID');
await send([],{attendance_session_id:sid,camera_receiving:true});ck((await expect(sid,new Set())).device_ready,'board sync confirmation');
const bad=[e('ai','Chi_Kien',sid,89.999),e('ai','Unknown',sid),e('ai','Chi_Kien2',sid),e('ai','Chi_Kien',null),e('ai','Chi_Kien',sid2),e('rfid','C7:E8:C6:06',sid),e('rfid','99:9F:F1:05',sid),e('rfid','FF:FF:FF:FF',sid),{...outside,session_id:sid},e('rfid','3D:AB:2A:06',sid,100,'legacy_scan_1')];
await send(bad);await expect(sid,new Set());
const first=e('rfid','EB:B2:4B:05',sid),samePerson=e('ai','CHI KIEN',sid,90);
await Promise.all([send([first]),send([samePerson])]);await expect(sid,new Set(['chi_kien']));
// 10,000 replay submissions, mix repeated event IDs and unique IDs for same identity.
for(let i=0;i<10000;i+=16){let batch=[];for(let j=i;j<Math.min(i+16,10000);j++)batch.push(j%2?first:e('ai','Chi_Kien',sid));await send(batch);}
await expect(sid,new Set(['chi_kien']));
await send(labels.map(l=>e('ai',l,sid,99)));await send([e('rfid','3D:AB:2A:06',sid)]);await expect(sid,new Set(ids));
ck((await session('stop',sid)).status===200,'stop');ck((await session('stop',sid)).status===200,'idempotent stop');ck((await session('start',sid)).status===409,'closed UUID cannot reopen');
ck((await session('start',sid2)).status===200,'second session');await send([e('ai','Hao_Nam',sid),e('rfid','3D:AB:2A:06',sid),{...first,session_id:sid2}]);await expect(sid2,new Set());await expect(sid,new Set(ids));
// Deterministic directed fuzz against independent set oracle across two sources.
let seed=0x752ed48a;const rand=()=>{seed=(Math.imul(seed,1664525)+1013904223)>>>0;return seed;};let wanted=new Set();
for(let i=0;i<512;i++){
 const which=rand()%16, goodSid=(rand()>>>8)%3!==0, high=(rand()>>>16)%4!==0, source=(rand()>>>24)%2?'ai':'rfid';const chosen=goodSid?sid2:sid;let scan;
 if(source==='ai'){const label=labels[which]||'Unknown';scan=e('ai',label,chosen,high?90:89);if(goodSid&&high&&which<10)wanted.add(ids[which]);}
 else{const uid=which===0?'EB:B2:4B:05':which===1?'3D:AB:2A:06':'FF:FF:FF:FF';scan=e('rfid',uid,chosen);if(goodSid&&uidMap[uid])wanted.add(uidMap[uid]);}
 await send([scan]);await expect(sid2,wanted);
}
// Closing one session and delayed events cannot affect either session.
const before=new Set(wanted);await session('stop',sid2);await send(labels.map(l=>e('ai',l,sid2)));await expect(sid2,before);
const history=await api('/api/admin/history','GET',null,{admin:true});ck(history.result.sessions.length===2&&history.result.days.length===1,'history both new and legacy');
const cmd=await api('/api/admin/command','POST',{target:'fan',value:35},{admin:true});ck(cmd.status===202,'fan command queued');const delivery=await send();ck(delivery.commands.some(c=>c.id===cmd.result.id&&c.value===35),'HTTPS command delivery');
const ack=await send([],{acks:[{id:cmd.result.id,result:'ok'}]});ck(!ack.commands.some(c=>c.id===cmd.result.id),'ACK removes command');
ck((await api('/api/admin/command','POST',{target:'fan',value:101},{admin:true})).status===400,'invalid fan');
const pub=await api('/api/public/status');ck(pub.result.online&&pub.result.temperature===29.5&&!('students' in pub.result),'telemetry no private data');
ck((await api('/api/public/camera')).result.url===env.CAMERA_PUBLIC_URL,'camera URL retained');
await api('/api/auth/logout','POST',{}, {admin:true});ck((await attendance()).status===401,'logout invalidates session');
console.log(`PASS ${checks} assertions; ${submitted} event submissions; directed fuzz seed 0x752ed48a; SQLite only, no hardware/cloud.`);
