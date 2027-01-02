// AI: điểm danh khuôn mặt trên trình duyệt + cảnh báo bạo lực. Chạy: node --experimental-sqlite tests/test_ai.mjs
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {DatabaseSync} from 'node:sqlite';
import worker from '../worker/src/index.js';
await import('../worker/public/giam-sat-logic.js');
const AI=globalThis.ScaiAI;
const root=new URL('../',import.meta.url),sql=new DatabaseSync(':memory:');
sql.exec('PRAGMA foreign_keys=ON;');
for(const m of ['0001_lhtm.sql','0002_mqtt_config.sql','0003_attendance_sessions.sql','0004_v6_classroom.sql','0005_v6_ac.sql','0006_ai_safety.sql','0008_safety_camera.sql','0010_board2_safety.sql','0011_safety_config.sql','0013_timers.sql'])sql.exec(readFileSync(new URL(`worker/migrations/${m}`,root),'utf8'));
const DB={prepare(q){function stmt(args=[]){return {bind(...a){return stmt(a)},async first(){return sql.prepare(q).get(...args)||null},async all(){return {results:sql.prepare(q).all(...args)}},async run(){const r=sql.prepare(q).run(...args);return {meta:{changes:r.changes}}}};}return stmt();}};
const env={DB,ASSETS:{fetch:async()=>new Response('static')},ADMIN_PASSWORD:'TEST_ONLY_PASSWORD',DEVICE_TOKEN:'TEST_ONLY_TOKEN'};
const host='https://lhtm.example';let cookie='',n=0;
const ck=(ok,label)=>{assert.ok(ok,label);n++;};
let clock=Date.UTC(2026,11,14,1,0,0);Date.now=()=>clock;
async function api(path,method='GET',body=null,opts={}){
  const h={};if(body!==null)h['content-type']='application/json';if(method==='POST')h.origin=opts.origin||host;if(cookie)h.cookie=cookie;
  const r=await worker.fetch(new Request(host+path,{method,headers:h,body:body===null?undefined:JSON.stringify(body)}),env);return {status:r.status,body:await r.json(),cookie:r.headers.get('set-cookie')};
}
// ---- quyền truy cập
ck((await api('/api/admin/ai-attendance','POST',{event_id:'abcdef1',label:'chi_kien',confidence:99})).status===401,'điểm danh AI cần đăng nhập');
ck((await api('/api/admin/safety/alert','POST',{event_id:'abcdef1',label:'bao_luc',confidence:99})).status===401,'cảnh báo cần đăng nhập');
ck((await api('/api/admin/safety')).status===401,'xem cảnh báo cần đăng nhập');
let r=await api('/api/auth/login','POST',{password:'TEST_ONLY_PASSWORD'});cookie=r.cookie.split(';')[0];ck(r.status===200,'đăng nhập');
ck((await api('/api/admin/ai-attendance','POST',{event_id:'abcdef1',label:'chi_kien',confidence:99},{origin:'https://evil.example'})).status===403,'chặn gửi từ trang lạ (CSRF)');
// ---- trạng thái camera IP
ck((await api('/api/admin/safety')).body.camera===null,'chưa có camera IP');
ck((await api('/api/admin/safety/heartbeat','POST',{working:'x'})).status===400,'trạng thái sai');
ck((await api('/api/admin/safety/heartbeat','POST',{working:true,violence:true},{origin:'https://evil.example'})).status===403,'chặn trang lạ');
ck((await api('/api/admin/safety/heartbeat','POST',{working:true,violence:true})).status===200,'camera IP báo còn chạy');
{const s=(await api('/api/admin/safety')).body;ck(s.camera.working===true&&s.camera.violence===true&&s.camera.last_seen===clock&&s.now===clock,'đọc trạng thái');}
await api('/api/admin/safety/heartbeat','POST',{working:false,violence:false});ck((await api('/api/admin/safety')).body.camera.working===false,'mất tín hiệu camera');
// ---- cấu hình phát hiện bạo lực
{const C={threshold:70,hold_s:2,ratio:.6,fps:3,cooldown_s:60,wide:false},post=(b,o)=>api('/api/admin/safety/config','POST',b,o);
const d0=(await api('/api/admin/safety')).body.config;ck(d0.threshold===75&&d0.hold_s===1.5&&d0.ratio===.5&&d0.fps===5&&d0.wide===true&&d0.updated_at===0,'cấu hình mặc định');
ck((await post(C,{origin:'https://evil.example'})).status===403,'cấu hình: chặn trang lạ');
for(const bad of [{threshold:10},{threshold:'70'},{fps:0},{fps:60},{hold_s:0},{ratio:1.2},{cooldown_s:5},{wide:1}])ck((await post({...C,...bad})).status===400,'cấu hình sai');
ck((await api('/api/admin/safety')).body.config.updated_at===0,'cấu hình sai không được lưu');
clock+=1000;ck((await post(C)).body.config.threshold===70,'lưu cấu hình');
const h=(await api('/api/admin/safety/heartbeat','POST',{working:true,violence:true,fps:2.9,peak:41.5,config_at:0})).body;ck(h.config.fps===3&&h.config.updated_at===clock,'chương trình nhận cấu hình mới');
const s=(await api('/api/admin/safety')).body.camera;ck(s.fps===2.9&&s.peak===41.5&&s.config_at===0,'web thấy tốc độ và cấu hình đang dùng');
await api('/api/admin/safety/heartbeat','POST',{working:true,violence:true});ck((await api('/api/admin/safety')).body.camera.config_at===null,'bản chương trình cũ: chưa nhận cấu hình');
const keep=cookie;cookie='';ck((await post(C)).status===401,'cấu hình cần đăng nhập');cookie=keep;}
// ---- điểm danh
ck((await api('/api/admin/ai-attendance','POST',{event_id:'abcdef1',label:'chi_kien',confidence:99})).status===409,'chưa mở phiên → 409');
const sid='11111111-2222-4333-8444-555555555555';
ck((await api('/api/admin/attendance-session','POST',{session_id:sid,action:'start'})).status===200,'mở phiên');
r=await api('/api/admin/ai-attendance','POST',{event_id:'evt-0001',label:'chi_kien',confidence:96.5});
// ---- sơ đồ chỗ ngồi, đối chiếu cửa với chỗ ngồi
{const seat=(label,taken,box=[0,0,.2,.2])=>({label,box,taken}),post=(b,o)=>api('/api/admin/seats','POST',b,o);
ck((await api('/api/admin/seats')).body.updated_at===null,'chưa có sơ đồ');
ck((await post({seats:[seat('chi_kien',true)]},{origin:'https://evil.example'})).status===403,'chỗ ngồi: chặn trang lạ');
for(const b of [{},{seats:[]},{seats:[seat('nguoi_la',true)]},{seats:[seat('chi_kien',true),seat('chi_kien',true)]},{seats:[seat('chi_kien',true,[.5,0,.2,.2])]},{seats:[seat('chi_kien',true,[0,0,2,1])]},{seats:[seat('chi_kien','co')]}])ck((await post(b)).status===400,'chỗ ngồi sai dữ liệu');
ck((await post({seats:[seat('chi_kien',true),seat('hao_nam',true),seat('the_phat',false)]})).status===200,'lưu sơ đồ');
const g=(await api('/api/admin/seats')).body,by=id=>g.students.find(x=>x.id===id);
ck(g.session&&g.students.length===10&&by('chi_kien').door&&by('chi_kien').taken,'qua cửa và đang ngồi');
ck(!by('hao_nam').door&&by('hao_nam').taken&&by('the_phat').taken===false&&by('gia_hung').box===null,'chưa qua cửa, chỗ trống, chưa vẽ ô');}
ck(r.status===200&&r.body.accepted&&r.body.present===1,'ghi có mặt chi_kien');
r=await api('/api/admin/ai-attendance','POST',{event_id:'evt-0002',label:'chi_kien',confidence:97});
ck(r.body.present===1,'không đếm trùng');
r=await api('/api/admin/ai-attendance','POST',{event_id:'evt-0003',label:'gia_hung',confidence:80});
ck(r.status===200&&!r.body.accepted&&r.body.present===1,'dưới 90% không ghi nhận');
r=await api('/api/admin/ai-attendance','POST',{event_id:'evt-0004',label:'nguoi_la',confidence:99});
ck(!r.body.accepted,'nhãn lạ (người lạ/nền) không ghi nhận');
ck((await api('/api/admin/ai-attendance','POST',{event_id:'evt-0005',label:'<script>',confidence:99})).status===400,'chặn nhãn lạ ký tự');
ck((await api('/api/admin/ai-attendance','POST',{event_id:'x',label:'gia_hung',confidence:99})).status===400,'chặn mã sự kiện xấu');
ck((await api('/api/admin/ai-attendance','POST',{event_id:'evt-0006',label:'gia_hung',confidence:120})).status===400,'chặn độ tin cậy > 100');
r=await api('/api/admin/attendance');ck(r.body.present===1&&r.body.students.find(s=>s.id==='chi_kien').source==='ai','trang sĩ số thấy học sinh nguồn AI');
await api('/api/admin/attendance-session','POST',{session_id:sid,action:'stop'});
ck((await api('/api/admin/ai-attendance','POST',{event_id:'evt-0007',label:'gia_hung',confidence:99})).status===409,'phiên đã đóng → không nhận');
// ---- cảnh báo bạo lực
r=await api('/api/admin/status');ck(r.body.safety_open===0,'chưa có cảnh báo');
r=await api('/api/admin/safety/alert','POST',{event_id:'alert-001',label:'bao_luc',confidence:91.2,duration_ms:2300});
ck(r.status===200&&!r.body.merged&&r.body.id,'ghi cảnh báo');const aid=r.body.id;
r=await api('/api/admin/safety/alert','POST',{event_id:'alert-002',label:'bao_luc',confidence:93});ck(r.body.merged&&r.body.id===aid,'gộp cảnh báo trong 30 giây');
r=await api('/api/admin/status');ck(r.body.safety_open===1,'trang chính thấy 1 cảnh báo mở');
r=await api('/api/admin/log');ck(r.body.logs.some(l=>l.action.includes('Cảnh báo AI')),'nhật ký có cảnh báo AI');
r=await api('/api/admin/safety/ack','POST',{id:aid,verdict:'nham'});ck(r.body.open===0&&r.body.alerts[0].note==='Báo nhầm','đánh dấu báo nhầm');
clock+=5000;r=await api('/api/admin/safety/alert','POST',{event_id:'alert-003',label:'bao_luc',confidence:88});ck(!r.body.merged,'sau khi xử lý thì cảnh báo mới được ghi');
ck((await api('/api/admin/safety/alert','POST',{event_id:'alert-004',label:'bao luc!',confidence:88})).status===400,'chặn nhãn xấu');
ck(sql.prepare("SELECT COUNT(*) n FROM pragma_table_info('safety_alerts') WHERE name LIKE '%image%' OR name LIKE '%photo%'").get().n===0,'không có cột ảnh');
// ---- Camera AI OhStem gửi cảnh báo qua YOLO UNO
await api('/api/admin/safety/ack','POST',{id:sql.prepare('SELECT MAX(id) m FROM safety_alerts').get().m,verdict:'dung'});
const dev=async extra=>{const r=await worker.fetch(new Request(host+'/api/device/sync',{method:'POST',headers:{'content-type':'application/json','x-device-key':'TEST_ONLY_TOKEN'},body:JSON.stringify({device_id:'lhtm-yolo-uno',readings:{temperature:28,humidity:70,light_pct:50,light_a1_pct:50,wifi_rssi:-60},controls:{system_active:true,light_mode:'auto',light_on:true,fan_mode:'auto',fan_pct:50,door_open:false,trash_open:false},scans:[],acks:[],...extra})}),env);return r.json();};
r=await dev({safety_alerts:[{event_id:'cam_alert_1',label:'bao_luc',confidence:86,duration_ms:1800},{event_id:'x',label:'bao_luc',confidence:90},{event_id:'cam_alert_2',label:'bao luc!',confidence:90}]});
ck(r.ok&&r.accepted_alert_ids.length===1&&r.accepted_alert_ids[0]==='cam_alert_1','YOLO UNO gửi cảnh báo, bỏ mục sai');
ck(sql.prepare("SELECT source FROM safety_alerts WHERE event_id='cam_alert_1'").get().source==='camera','nguồn = camera');
r=await dev({safety_alerts:[{event_id:'cam_alert_1',label:'bao_luc',confidence:86}]});
ck(r.accepted_alert_ids[0]==='cam_alert_1'&&sql.prepare("SELECT COUNT(*) n FROM safety_alerts WHERE event_id='cam_alert_1'").get().n===1,'gửi lại không tạo trùng');
r=await dev({});ck(r.ok&&Array.isArray(r.accepted_alert_ids),'firmware cũ (không có safety_alerts) vẫn chạy');
// ---- logic trình duyệt
const P=(a,b)=>[{label:'chi_kien',p:a},{label:'nguoi_la',p:b}];
let tr=AI.makeAttendanceTracker({threshold:90,holdMs:1500,allowed:new Set(['chi_kien'])}),hit=null,t=0;
for(;t<=1400;t+=200){hit=tr.update(P(.95,.05),t);ck(hit===null,'chưa đủ 1,5 giây');}
hit=tr.update(P(.95,.05),1600);ck(hit&&hit.label==='chi_kien'&&hit.confidence===95,'đủ 1,5 giây ổn định → điểm danh');
tr.markSent('chi_kien');ck(tr.update(P(.95,.05),1800)===null,'không gửi lại');
tr=AI.makeAttendanceTracker({threshold:90,holdMs:1000});
for(t=0;t<3000;t+=200)ck(tr.update(t%400?P(.95,.05):P(.5,.5),t)===null,'nhấp nháy không đủ ổn định');
tr=AI.makeAttendanceTracker({threshold:90,holdMs:600,allowed:new Set(['chi_kien'])});
for(t=0;t<2000;t+=200)ck(tr.update(P(.02,.98),t)===null,'lớp người lạ không bao giờ điểm danh');
const V=p=>[{label:'binh_thuong',p:1-p},{label:'Bao luc',p}];
let d=AI.makeViolenceDetector({threshold:80,holdMs:2000,minRatio:.7,alertLabels:['bao_luc']}),alerts=[];
for(t=0;t<=10000;t+=200){const a=d.update(V(t===3000?.99:.1),t);if(a)alerts.push(a);}
ck(alerts.length===0,'một khung nhiễu không gây cảnh báo');
for(t=10000;t<=13000;t+=200){const a=d.update(V(.92),t);if(a)alerts.push(a);}
ck(alerts.length===1&&alerts[0].label==='bao_luc'&&alerts[0].confidence>=80,'2 giây liên tục ≥ 80% → cảnh báo');
for(t=13200;t<=30000;t+=200){const a=d.update(V(.95),t);if(a)alerts.push(a);}
ck(alerts.length===1,'chờ 30 giây giữa 2 cảnh báo');
for(t=30200;t<=46000;t+=200){const a=d.update(V(.95),t);if(a)alerts.push(a);}
ck(alerts.length===2,'sau 30 giây cảnh báo lại nếu vẫn tiếp diễn');
for(const step of [200,510,900]){d=AI.makeViolenceDetector();let k=0;for(t=0;t<=6000;t+=step)if(d.update(V(.9),t))k++;ck(k===1,'mặc định 75%/1,5 giây, máy chậm '+step+' ms mỗi khung vẫn cảnh báo');}
ck(AI.resolveModelUrls('https://teachablemachine.withgoogle.com/models/AbC123/').model==='https://teachablemachine.withgoogle.com/models/AbC123/model.json','link Teachable Machine');
ck(AI.resolveModelUrls('https://x.example/models/bao-luc/model.json').metadata==='https://x.example/models/bao-luc/metadata.json','link model.json');
assert.throws(()=>AI.resolveModelUrls('javascript:alert(1)'));n++;
assert.throws(()=>AI.resolveModelUrls('https://u:p@x.example/m/'));n++;
console.log(`PASS ${n} assertions (AI attendance + violence alerts; SQLite, no camera/cloud)`);
