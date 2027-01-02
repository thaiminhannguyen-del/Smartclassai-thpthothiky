// Thông báo Zalo, Telegram, email: liên kết bằng mã, quyền, chống gửi trùng, lỗi Zalo. Chạy: node --experimental-sqlite tests/test_notify.mjs (máy chủ Zalo, Telegram, Apps Script giả)
import assert from 'node:assert/strict';
import {readFileSync, readdirSync} from 'node:fs';
import {DatabaseSync} from 'node:sqlite';
import worker from '../worker/src/index.js';
const root=new URL('../',import.meta.url),sql=new DatabaseSync(':memory:');sql.exec('PRAGMA foreign_keys=ON;');
for(const m of readdirSync(new URL('worker/migrations/',root)).filter(f=>f.endsWith('.sql')).sort())sql.exec(readFileSync(new URL(`worker/migrations/${m}`,root),'utf8'));
const DB={prepare(q){const stmt=(args=[])=>({bind:(...a)=>stmt(a),first:async()=>sql.prepare(q).get(...args)||null,all:async()=>({results:sql.prepare(q).all(...args)}),run:async()=>({meta:{changes:sql.prepare(q).run(...args).changes}})});return stmt();}};
const TOKEN='123456:TEST_ONLY_BOT_TOKEN',env={DB,ASSETS:{fetch:async()=>new Response('static')},ADMIN_PASSWORD:'TEST_ONLY_PASSWORD',DEVICE_TOKEN:'TEST_ONLY_TOKEN'};
let n=0,clock=Date.UTC(2026,11,31,12,0,0),sent=[],hook=null,fail=0;const ck=(ok,l)=>{assert.ok(ok,l);n++;};Date.now=()=>clock;
const TG='987:TEST_ONLY_tele-bot',MAIL='https://script.google.com/macros/s/TEST_ONLY/exec',SECRET='TEST_ONLY_SECRET_'.repeat(3);let tele=[],mails=[],tgHook=null,mailFail='';
globalThis.fetch=async(u,o)=>{if(u.startsWith('https://api.telegram.org/')){const m=u.split('/').pop(),b=JSON.parse(o.body);assert.ok(u.startsWith('https://api.telegram.org/bot'+TG+'/'));if(m==='getMe')return Response.json({ok:true,result:{first_name:'Lớp học',username:'lophoc_bot'}});if(m==='setWebhook')tgHook=b;else tele.push(b);return Response.json({ok:true,result:{}})}
  if(u===MAIL){const b=JSON.parse(o.body);if(mailFail||b.secret!==SECRET)return Response.json({ok:false,error:mailFail||'unauthorized'});if(b.action!=='ping')mails.push(b);return Response.json({ok:true})}
  const m=u.split('/').pop(),b=JSON.parse(o.body);assert.ok(u.startsWith('https://bot-api.zaloplatforms.com/bot'+TOKEN+'/'));
  if(fail==='net')throw new Error('lỗi mạng '+u);if(fail)return Response.json({ok:false,error_code:fail,description:'x'},{status:fail});
  if(m==='getMe')return Response.json({ok:true,result:{display_name:'Bot Lớp Học'}});if(m==='setWebhook'){hook=b;return Response.json({ok:true,result:{}});}
  sent.push(b);return Response.json({ok:true,result:{message_id:'m'}});};
const host='https://lhtm.example';
function browser(){const jar={};return async(path,body)=>{const h={};if(body!==undefined){h['content-type']='application/json';h.origin=host;}const c=Object.entries(jar).map(x=>x.join('=')).join('; ');if(c)h.cookie=c;
  const r=await worker.fetch(new Request(host+path,{method:body===undefined?'GET':'POST',headers:h,body:body===undefined?undefined:JSON.stringify(body)}),env);for(const s of r.headers.getSetCookie()){const [,k,v]=/^([^=]+)=([^;]*)/.exec(s);if(v)jar[k]=v;else delete jar[k];}return {status:r.status,...await r.json()};};}
const ch=(z,c='zalo')=>z.channels.find(x=>x.id===c);
const L='/api/lms/',admin=browser(),gv=browser(),hs=browser(),anon=browser();
const zalo=async(chat,text,{secret=hook?.secret_token,type='PRIVATE'}={})=>(await worker.fetch(new Request(host+'/api/zalo/webhook',{method:'POST',headers:{'x-bot-api-secret-token':secret||''},body:JSON.stringify({ok:true,result:{event_name:'message.text.received',message:{from:{id:chat},chat:{id:chat,chat_type:type},text,message_id:'1',date:clock}}})}),env)).status;
const tgsay=async(id,text,secret=tgHook?.secret_token,type='private')=>(await worker.fetch(new Request(host+'/api/telegram/webhook',{method:'POST',headers:{'x-telegram-bot-api-secret-token':secret||''},body:JSON.stringify({update_id:1,message:{message_id:1,chat:{id,type},text}})}),env)).status;
await admin('/api/auth/login',{password:env.ADMIN_PASSWORD});
const p1=await admin(L+'teacher/student-pin',{student_id:'gia_hung'}),t1=await admin(L+'teacher/teacher-account',{action:'create',code:'co.lan',name:'Cô Lan'});
await hs(L+'login',{role:'student',code:p1.code,password:p1.pin});await hs(L+'password',{current:p1.pin,next:'482915'});
await gv(L+'login',{role:'teacher',code:'co.lan',password:t1.pin});await gv(L+'password',{current:t1.pin,next:'mat-khau-moi'});
// chưa cấu hình
let z=await hs(L+'notify');ck(ch(z).ready===false&&!z.parents,'chưa có token');ck((await hs(L+'notify/link',{channel:'zalo'})).status===409,'chưa kết nối bot');ck((await admin(L+'notify/setup',{channel:'zalo'})).status===409,'chưa có secret');ck(await zalo('c','x',{secret:'x'})===404,'webhook tắt khi chưa có token');
ck((await admin('/api/admin/safety/alert',{event_id:'evt-000001',label:'bao_luc',confidence:90,duration_ms:2000})).status===200&&!sent.length,'không có bot thì cảnh báo vẫn ghi');
env.ZALO_BOT_TOKEN=TOKEN;
ck((await anon(L+'notify')).status===401,'khách không xem được');ck((await gv(L+'notify/setup',{channel:'zalo'})).status===403,'chỉ quản trị kết nối bot');
fail=401;ck((await admin(L+'notify/setup',{channel:'zalo'})).status===502,'token sai');fail=0;
z=await admin(L+'notify/setup',{channel:'zalo'});ck(z.status===200&&z.name==='Bot Lớp Học'&&hook.url===host+'/api/zalo/webhook'&&hook.secret_token.length===64,'đặt webhook');
z=await admin(L+'notify');ck(ch(z).ready&&z.parents.length===10&&!JSON.stringify(z).includes(TOKEN),'trạng thái không lộ token');
// liên kết
ck(await zalo('chat-gv','abc',{secret:'sai'})===403,'webhook sai khóa');
const c1=(await gv(L+'notify/link',{channel:'zalo'})).code;ck(/^[A-Z2-9]{4}-[A-Z2-9]{4}$/.test(c1),'mã liên kết');ck(!JSON.stringify(sql.prepare('SELECT * FROM notify_links').all()).includes(c1.replace('-','')),'mã không lưu nguyên dạng');
await zalo('nhom',c1,{type:'GROUP'});ck(ch(await gv(L+'notify')).mine.linked===false,'không liên kết nhóm chat');
clock+=16*60e3;await zalo('chat-gv',c1);ck(ch(await gv(L+'notify')).mine.linked===false&&sent.at(-1).text.includes('hết hạn'),'mã hết hạn');
const c2=(await gv(L+'notify/link',{channel:'zalo'})).code;await zalo('chat-gv','mã của tôi '+c2.toLowerCase());ck(ch(await gv(L+'notify')).mine.linked,'liên kết giáo viên');
await zalo('ke-la',c2);ck(sql.prepare("SELECT address FROM notify_links WHERE kind='teacher'").get().address==='chat-gv','mã chỉ dùng một lần');
await zalo('chat-hs',(await hs(L+'notify/link',{channel:'zalo'})).code);ck(ch(await hs(L+'notify')).mine.linked,'liên kết học sinh');
// quyền
for(const a of ['parent-code','parent-unlink','absent'])ck((await hs(L+'notify/'+a,{channel:'zalo',student_id:'hao_nam'})).status===403,'học sinh bị chặn '+a);
// cảnh báo
sent=[];const alert=i=>admin('/api/admin/safety/alert',{event_id:'evt-10000'+i,label:'bao_luc',confidence:90,duration_ms:2000});
await alert(1);ck(sent.length===1&&sent[0].chat_id==='chat-gv'&&sent[0].text.includes('19:16'),'báo giáo viên, không báo học sinh');
clock+=60e3;await alert(2);ck(sent.length===1,'không gửi dồn trong 5 phút');clock+=5*60e3;await alert(3);ck(sent.length===2,'sau 5 phút gửi lại');
// bài mới, trả lời
sent=[];await gv(L+'teacher/assignment',{title:'Luyện tập',subject:'Toán',due_at:clock+864e5,essay:true,questions:[]});ck(sent.length===1&&sent[0].chat_id==='chat-hs'&&/Luyện tập.*01\/01/.test(sent[0].text),'nhắc bài mới');
await hs(L+'student/ask',{body:'Câu hỏi riêng tư',visibility:'private'});sent=[];await gv(L+'teacher/reply',{id:1,reply:'Bí mật'});ck(sent.length===1&&sent[0].chat_id==='chat-hs'&&!/Bí mật|riêng tư/.test(sent[0].text),'báo có trả lời, không kèm nội dung');
// phụ huynh
sql.prepare("INSERT INTO attendance_sessions(id,class_date,started_at,ended_at) VALUES('p1','2026-12-30',1,2)").run();sql.prepare("INSERT INTO attendance_presence(session_id,student_id,first_seen,source) VALUES('p1','hao_nam',1,'ai')").run();
const absent=(d='2026-12-30',s='gia_hung')=>gv(L+'notify/absent',{student_id:s,class_date:d});
ck((await absent()).status===409,'phụ huynh chưa liên kết');const pc=await gv(L+'notify/parent-code',{channel:'zalo',student_id:'gia_hung'});clock+=864e5;await zalo('chat-ph',pc.code);
await admin('/api/auth/login',{password:env.ADMIN_PASSWORD});await gv(L+'login',{role:'teacher',code:'co.lan',password:'mat-khau-moi'});await hs(L+'login',{role:'student',code:'HS02',password:'482915'});
let h=await gv(L+'teacher/home');ck(h.absences[0].parent&&!h.absences[0].told,'trang giáo viên biết đã liên kết');
ck((await absent('2026-12-29')).status===400&&(await absent('2026-12-30','hao_nam')).status===400,'không báo nhầm em có mặt');
sent=[];fail=429;ck((await absent()).status===502,'Zalo hết lượt');fail='net';ck((await absent()).status===502,'mất mạng');fail=0;
ck((await absent()).status===200&&sent.length===1&&sent[0].chat_id==='chat-ph'&&sent[0].text.includes('Trần Gia Hưng')&&sent[0].text.includes('30/12'),'gửi lại được sau lỗi');
ck((await absent()).status===409&&sent.length===1,'không gửi trùng');ck((await gv(L+'teacher/home')).absences[0].told,'đánh dấu đã báo');
// lỗi mạng không lộ token, không hỏng việc chính
fail='net';clock+=6*60e3;ck((await alert(4)).status===200,'Zalo lỗi vẫn ghi cảnh báo');ck(ch(await gv(L+'notify')).mine.last_error==='Không kết nối được Zalo','báo lỗi dễ hiểu');ck(!JSON.stringify(sql.prepare('SELECT * FROM notify_links').all()).includes(TOKEN),'lỗi không chứa token');fail=0;
ck((await gv(L+'notify/test',{channel:'zalo'})).status===200&&(await gv(L+'notify/test',{channel:'zalo'})).status===429,'tin thử có giới hạn');
// dừng nhận
await zalo('chat-ph','huy');ck(!(await gv(L+'notify')).parents.find(p=>p.student_id==='gia_hung').links.zalo.linked,'phụ huynh nhắn HUY');
await admin(L+'teacher/teacher-account',{action:'disable',code:'co.lan'});clock+=6*60e3;sent=[];await alert(5);ck(!sent.length,'tài khoản đã khóa không nhận tin');
await hs(L+'notify/unlink',{channel:'zalo'});ck(!ch(await hs(L+'notify')).mine.linked,'học sinh hủy liên kết');

/* ---------- Telegram và email ---------- */
ck(await tgsay('5','x','bat-ky')===404,'webhook Telegram tắt khi chưa có token');
env.TELEGRAM_BOT_TOKEN=TG;env.MAIL_URL=MAIL;env.MAIL_SECRET='x'.repeat(40);
await admin(L+'teacher/teacher-account',{action:'create',code:'co.mai',name:'Cô Mai'}).then(async r=>{await gv(L+'login',{role:'teacher',code:'co.mai',password:r.pin});await gv(L+'password',{current:r.pin,next:'mat-khau-moi'})});
const N=(who,a,b)=>who(L+'notify/'+a,b);
ck((await N(gv,'link',{channel:'telegram'})).status===409,'Telegram chưa kết nối');ck((await N(admin,'setup',{channel:'email'})).error.includes('MAIL_SECRET'),'khóa email sai');env.MAIL_SECRET=SECRET;
ck((await N(admin,'setup',{channel:'__proto__'})).status===400,'kênh lạ');ck((await N(gv,'setup',{channel:'email'})).status===403,'giáo viên không kết nối kênh');
ck((await N(admin,'setup',{channel:'telegram'})).name==='Lớp học'&&tgHook.url===host+'/api/telegram/webhook'&&/^[\w-]{1,256}$/.test(tgHook.secret_token),'kết nối Telegram');ck((await N(admin,'setup',{channel:'email'})).status===200,'kết nối email');
z=await admin(L+'notify');ck(z.channels.every(c=>c.ready)&&![TG,SECRET,MAIL].some(k=>JSON.stringify(z).includes(k)),'trạng thái không lộ khóa');
// Telegram: bấm liên kết sâu
let k=await N(gv,'link',{channel:'telegram'});ck(k.url==='https://t.me/lophoc_bot?start='+k.code.replace('-',''),'liên kết mở bot');
ck(await tgsay('42','/start '+k.code.replace('-',''),'sai')===403,'Telegram sai khóa');await tgsay('-9','/start '+k.code,undefined,'group');ck(!ch(await gv(L+'notify'),'telegram').mine.linked,'không nhận nhóm Telegram');
await zalo('42',k.code);ck(!ch(await gv(L+'notify')).mine.linked,'mã Telegram không dùng được ở Zalo');
await tgsay(42,'/start '+k.code.replace('-',''));ck(ch(await gv(L+'notify'),'telegram').mine.linked,'liên kết Telegram');
// Email: chỉ nhận sau khi người nhận bấm xác nhận
for(const e of ['abc','a@b','a b@c.vn','a@c.vn\r\nBcc: x@y.vn','a@c.vn,b@c.vn',null])ck((await N(gv,'link',{channel:'email',email:e})).status===400,'email sai: '+e);
ck((await N(gv,'link',{channel:'email',email:'Co.Mai@Example.com'})).status===200&&mails.at(-1).to==='co.mai@example.com','gửi thư xác nhận');
ck((await N(gv,'link',{channel:'email',email:'khac@example.com'})).status===429,'không gửi dồn thư');
const urlIn=m=>/https:\S+/.exec(m.body)[0],open=async(u,method='GET')=>{const r=await worker.fetch(new Request(u,{method}),env);return {status:r.status,body:await r.text()}};
let u=urlIn(mails.at(-1));ck(u.startsWith(host+'/api/notify/email?a=confirm&t='),'địa chỉ xác nhận');ck((await open(u)).body.includes('<form')&&!ch(await gv(L+'notify'),'email').mine.linked,'mở liên kết chưa tính là xác nhận');
ck((await open(u.slice(0,-1)+'z','POST')).status===410,'mã sai');ck((await open(u,'POST')).status===200&&ch(await gv(L+'notify'),'email').mine.email==='co.mai@example.com','đã xác nhận');ck((await open(u,'POST')).status===410,'liên kết dùng một lần');
// điểm danh: gửi khi kết thúc phiên, chỉ vào kênh bật loại tin đó
const session=async(id,who)=>{await admin('/api/admin/attendance-session',{action:'start',session_id:id});for(const w of who)sql.prepare("INSERT INTO attendance_presence(session_id,student_id,first_seen,source) VALUES(?,?,?,'ai')").run(id,w,clock);tele=[];mails=[];return admin('/api/admin/attendance-session',{action:'stop',session_id:id})};
const S=i=>`1111111${i}-1111-4111-8111-111111111111`;
ck((await session(S(1),[])).status===200&&!tele.length&&!mails.length,'phiên trống không gửi');
await session(S(2),['hao_nam','chi_kien']);ck(tele.length===1&&tele[0].chat_id==='42'&&/có mặt 2\/10/.test(tele[0].text)&&tele[0].text.includes('Trần Gia Hưng')&&!tele[0].text.includes('Phan Hạo Nam'),'Telegram nhận điểm danh');
ck(mails.length===1&&mails[0].subject.includes('2/10')&&mails[0].body.includes('a=stop'),'email nhận điểm danh');
await admin('/api/admin/attendance-session',{action:'stop',session_id:S(2)});ck(tele.length===1,'kết thúc lần hai không gửi lại');
ck((await N(hs,'choose',{channel:'telegram',attendance:true,alert:true})).status!==200,'học sinh không chọn loại tin');
ck((await N(gv,'choose',{channel:'telegram',attendance:false,alert:true})).status===200&&(await N(gv,'choose',{channel:'email',attendance:true,alert:false})).status===200,'chọn loại tin từng kênh');
clock+=6*60e3;await session(S(3),['hao_nam']);ck(!tele.length&&mails.length===1,'điểm danh chỉ vào email');
mails=[];await alert(6);ck(tele.length===1&&!mails.length&&tele[0].text.includes('xô xát'),'cảnh báo chỉ vào Telegram');
// không khí kém
const air=p=>worker.fetch(new Request(host+'/api/device/sync',{method:'POST',headers:{'content-type':'application/json','x-device-key':env.DEVICE_TOKEN},body:JSON.stringify({device_id:'lhtm-yolo-uno-2',readings:{flame:false,air_pct:p,sound_pct:5},controls:{}})}),env);
tele=[];await air(60);await air(61);ck(tele.length===1&&tele[0].text.includes('không khí'),'không khí kém báo một lần');await air(5);await air(60);ck(tele.length===1,'không báo dồn trong 30 phút');
// phụ huynh: một lần bấm gửi mọi kênh đã đăng ký, một kênh lỗi không chặn kênh kia
await N(gv,'parent-code',{channel:'email',student_id:'the_phat',email:'ph@example.com'});ck(!mails.at(-1).body.includes('Trịnh'),'thư xác nhận không lộ tên học sinh');await open(urlIn(mails.at(-1)),'POST');
await tgsay(77,(await N(gv,'parent-code',{channel:'telegram',student_id:'the_phat'})).code);mails=[];tele=[];mailFail='daily_limit';
const day0=sql.prepare('SELECT class_date FROM attendance_sessions WHERE id=?').get(S(3)).class_date,ab=await N(gv,'absent',{student_id:'the_phat',class_date:day0});mailFail='';
ck(ab.status===200&&ab.via==='Telegram'&&tele[0].chat_id==='77','gửi được qua Telegram dù email lỗi');ck((await gv(L+'notify')).parents.find(p=>p.student_id==='the_phat').links.email.last_error==='Gmail đã hết lượt gửi hôm nay','báo lỗi email');
// dừng nhận
ck((await N(gv,'test',{channel:'email'})).status===200,'thử email');u=/https:\S+a=stop\S+/.exec(mails.at(-1).body)[0];await open(u);ck(ch(await gv(L+'notify'),'email').mine.linked,'mở liên kết dừng chưa dừng');await open(u,'POST');ck(!ch(await gv(L+'notify'),'email').mine.linked&&(await open(u)).status===410,'dừng nhận email');
await tgsay(42,'/stop');ck(!ch(await gv(L+'notify'),'telegram').mine.linked,'dừng Telegram');
// giới hạn 5 thư mỗi ngày
let last;for(let i=0;i<6;i++){clock+=61e3;last=await N(gv,'link',{channel:'email',email:`a${i}@example.com`})}ck(last.status===429,'tối đa 5 thư mỗi ngày');
// nâng cấp từ bảng Zalo cũ: người đã liên kết không phải làm lại
{const old=new DatabaseSync(':memory:'),F=readdirSync(new URL('worker/migrations/',root)).filter(f=>f.endsWith('.sql')).sort(),run=f=>old.exec(readFileSync(new URL('worker/migrations/'+f,root),'utf8'));F.filter(f=>f<'0012').forEach(run);
old.exec("INSERT INTO zalo_links(kind,ref,chat_id,linked_at) VALUES('admin','admin','c1',5),('teacher','x',NULL,NULL);INSERT INTO zalo_sent VALUES('bot:Bot A',3),('absent:a:b',4)");F.filter(f=>f>='0012').forEach(run);
ck(old.prepare('SELECT COUNT(*) AS n FROM notify_links').get().n===1&&old.prepare('SELECT name FROM notify_channels').get().name==='Bot A'&&old.prepare('SELECT COUNT(*) AS n FROM zalo_sent').get().n===1,'chuyển dữ liệu Zalo cũ');}
console.log(`PASS ${n} assertions thông báo (Zalo, Telegram, Apps Script giả, chưa gửi tin thật)`);
