// Nhắn tin Zalo: liên kết bằng mã, quyền, chống gửi trùng, lỗi Zalo. Chạy: node --experimental-sqlite tests/test_zalo.mjs (máy chủ Zalo giả)
import assert from 'node:assert/strict';
import {readFileSync, readdirSync} from 'node:fs';
import {DatabaseSync} from 'node:sqlite';
import worker from '../worker/src/index.js';
const root=new URL('../',import.meta.url),sql=new DatabaseSync(':memory:');sql.exec('PRAGMA foreign_keys=ON;');
for(const m of readdirSync(new URL('worker/migrations/',root)).filter(f=>f.endsWith('.sql')).sort())sql.exec(readFileSync(new URL(`worker/migrations/${m}`,root),'utf8'));
const DB={prepare(q){const stmt=(args=[])=>({bind:(...a)=>stmt(a),first:async()=>sql.prepare(q).get(...args)||null,all:async()=>({results:sql.prepare(q).all(...args)}),run:async()=>({meta:{changes:sql.prepare(q).run(...args).changes}})});return stmt();}};
const TOKEN='123456:TEST_ONLY_BOT_TOKEN',env={DB,ASSETS:{fetch:async()=>new Response('static')},ADMIN_PASSWORD:'TEST_ONLY_PASSWORD',DEVICE_TOKEN:'TEST_ONLY_TOKEN'};
let n=0,clock=Date.UTC(2026,11,31,12,0,0),sent=[],hook=null,fail=0;const ck=(ok,l)=>{assert.ok(ok,l);n++;};Date.now=()=>clock;
globalThis.fetch=async(u,o)=>{const m=u.split('/').pop(),b=JSON.parse(o.body);assert.ok(u.startsWith('https://bot-api.zaloplatforms.com/bot'+TOKEN+'/'));
  if(fail==='net')throw new Error('lỗi mạng '+u);if(fail)return Response.json({ok:false,error_code:fail,description:'x'},{status:fail});
  if(m==='getMe')return Response.json({ok:true,result:{display_name:'Bot Lớp Học'}});if(m==='setWebhook'){hook=b;return Response.json({ok:true,result:{}});}
  sent.push(b);return Response.json({ok:true,result:{message_id:'m'}});};
const host='https://lhtm.example';
function browser(){const jar={};return async(path,body)=>{const h={};if(body!==undefined){h['content-type']='application/json';h.origin=host;}const c=Object.entries(jar).map(x=>x.join('=')).join('; ');if(c)h.cookie=c;
  const r=await worker.fetch(new Request(host+path,{method:body===undefined?'GET':'POST',headers:h,body:body===undefined?undefined:JSON.stringify(body)}),env);for(const s of r.headers.getSetCookie()){const [,k,v]=/^([^=]+)=([^;]*)/.exec(s);if(v)jar[k]=v;else delete jar[k];}return {status:r.status,...await r.json()};};}
const L='/api/lms/',admin=browser(),gv=browser(),hs=browser(),anon=browser();
const zalo=async(chat,text,{secret=hook?.secret_token,type='PRIVATE'}={})=>(await worker.fetch(new Request(host+'/api/zalo/webhook',{method:'POST',headers:{'x-bot-api-secret-token':secret||''},body:JSON.stringify({ok:true,result:{event_name:'message.text.received',message:{from:{id:chat},chat:{id:chat,chat_type:type},text,message_id:'1',date:clock}}})}),env)).status;
await admin('/api/auth/login',{password:env.ADMIN_PASSWORD});
const p1=await admin(L+'teacher/student-pin',{student_id:'gia_hung'}),t1=await admin(L+'teacher/teacher-account',{action:'create',code:'co.lan',name:'Cô Lan'});
await hs(L+'login',{role:'student',code:p1.code,password:p1.pin});await hs(L+'password',{current:p1.pin,next:'482915'});
await gv(L+'login',{role:'teacher',code:'co.lan',password:t1.pin});await gv(L+'password',{current:t1.pin,next:'mat-khau-moi'});
// chưa cấu hình
let z=await hs(L+'zalo');ck(z.ready===false&&!z.parents,'chưa có token');ck((await hs(L+'zalo/link',{})).status===409,'chưa kết nối bot');ck((await admin(L+'zalo/setup',{})).status===409,'chưa có secret');ck(await zalo('c','x',{secret:'x'})===404,'webhook tắt khi chưa có token');
ck((await admin('/api/admin/safety/alert',{event_id:'evt-000001',label:'bao_luc',confidence:90,duration_ms:2000})).status===200&&!sent.length,'không có bot thì cảnh báo vẫn ghi');
env.ZALO_BOT_TOKEN=TOKEN;
ck((await anon(L+'zalo')).status===401,'khách không xem được');ck((await gv(L+'zalo/setup',{})).status===403,'chỉ quản trị kết nối bot');
fail=401;ck((await admin(L+'zalo/setup',{})).status===502,'token sai');fail=0;
z=await admin(L+'zalo/setup',{});ck(z.status===200&&z.bot==='Bot Lớp Học'&&hook.url===host+'/api/zalo/webhook'&&hook.secret_token.length===64,'đặt webhook');
z=await admin(L+'zalo');ck(z.ready&&z.parents.length===10&&!JSON.stringify(z).includes(TOKEN),'trạng thái không lộ token');
// liên kết
ck(await zalo('chat-gv','abc',{secret:'sai'})===403,'webhook sai khóa');
const c1=(await gv(L+'zalo/link',{})).code;ck(/^[A-Z2-9]{4}-[A-Z2-9]{4}$/.test(c1),'mã liên kết');ck(!JSON.stringify(sql.prepare('SELECT * FROM zalo_links').all()).includes(c1.replace('-','')),'mã không lưu nguyên dạng');
await zalo('nhom',c1,{type:'GROUP'});ck((await gv(L+'zalo')).mine.linked===false,'không liên kết nhóm chat');
clock+=16*60e3;await zalo('chat-gv',c1);ck((await gv(L+'zalo')).mine.linked===false&&sent.at(-1).text.includes('hết hạn'),'mã hết hạn');
const c2=(await gv(L+'zalo/link',{})).code;await zalo('chat-gv','mã của tôi '+c2.toLowerCase());ck((await gv(L+'zalo')).mine.linked,'liên kết giáo viên');
await zalo('ke-la',c2);ck(sql.prepare("SELECT chat_id FROM zalo_links WHERE kind='teacher'").get().chat_id==='chat-gv','mã chỉ dùng một lần');
await zalo('chat-hs',(await hs(L+'zalo/link',{})).code);ck((await hs(L+'zalo')).mine.linked,'liên kết học sinh');
// quyền
for(const a of ['parent-code','parent-unlink','absent'])ck((await hs(L+'zalo/'+a,{student_id:'hao_nam'})).status===403,'học sinh bị chặn '+a);
// cảnh báo
sent=[];const alert=i=>admin('/api/admin/safety/alert',{event_id:'evt-10000'+i,label:'bao_luc',confidence:90,duration_ms:2000});
await alert(1);ck(sent.length===1&&sent[0].chat_id==='chat-gv'&&sent[0].text.includes('19:16'),'báo giáo viên, không báo học sinh');
clock+=60e3;await alert(2);ck(sent.length===1,'không gửi dồn trong 5 phút');clock+=5*60e3;await alert(3);ck(sent.length===2,'sau 5 phút gửi lại');
// bài mới, trả lời
sent=[];await gv(L+'teacher/assignment',{title:'Luyện tập',subject:'Toán',due_at:clock+864e5,essay:true,questions:[]});ck(sent.length===1&&sent[0].chat_id==='chat-hs'&&/Luyện tập.*01\/01/.test(sent[0].text),'nhắc bài mới');
await hs(L+'student/ask',{body:'Câu hỏi riêng tư',visibility:'private'});sent=[];await gv(L+'teacher/reply',{id:1,reply:'Bí mật'});ck(sent.length===1&&sent[0].chat_id==='chat-hs'&&!/Bí mật|riêng tư/.test(sent[0].text),'báo có trả lời, không kèm nội dung');
// phụ huynh
sql.prepare("INSERT INTO attendance_sessions(id,class_date,started_at,ended_at) VALUES('p1','2026-12-30',1,2)").run();sql.prepare("INSERT INTO attendance_presence(session_id,student_id,first_seen,source) VALUES('p1','hao_nam',1,'ai')").run();
const absent=(d='2026-12-30',s='gia_hung')=>gv(L+'zalo/absent',{student_id:s,class_date:d});
ck((await absent()).status===409,'phụ huynh chưa liên kết');const pc=await gv(L+'zalo/parent-code',{student_id:'gia_hung'});clock+=864e5;await zalo('chat-ph',pc.code);
await admin('/api/auth/login',{password:env.ADMIN_PASSWORD});await gv(L+'login',{role:'teacher',code:'co.lan',password:'mat-khau-moi'});await hs(L+'login',{role:'student',code:'HS02',password:'482915'});
let h=await gv(L+'teacher/home');ck(h.absences[0].parent&&!h.absences[0].told,'trang giáo viên biết đã liên kết');
ck((await absent('2026-12-29')).status===400&&(await absent('2026-12-30','hao_nam')).status===400,'không báo nhầm em có mặt');
sent=[];fail=429;ck((await absent()).status===502,'Zalo hết lượt');fail='net';ck((await absent()).status===502,'mất mạng');fail=0;
ck((await absent()).status===200&&sent.length===1&&sent[0].chat_id==='chat-ph'&&sent[0].text.includes('Trần Gia Hưng')&&sent[0].text.includes('30/12'),'gửi lại được sau lỗi');
ck((await absent()).status===409&&sent.length===1,'không gửi trùng');ck((await gv(L+'teacher/home')).absences[0].told,'đánh dấu đã báo');
// lỗi mạng không lộ token, không hỏng việc chính
fail='net';clock+=6*60e3;ck((await alert(4)).status===200,'Zalo lỗi vẫn ghi cảnh báo');ck((await gv(L+'zalo')).mine.last_error==='Không kết nối được Zalo','báo lỗi dễ hiểu');ck(!JSON.stringify(sql.prepare('SELECT * FROM zalo_links').all()).includes(TOKEN),'lỗi không chứa token');fail=0;
ck((await gv(L+'zalo/test',{})).status===200&&(await gv(L+'zalo/test',{})).status===429,'tin thử có giới hạn');
// dừng nhận
await zalo('chat-ph','huy');ck(!(await gv(L+'zalo')).parents.find(p=>p.student_id==='gia_hung').linked,'phụ huynh nhắn HUY');
await admin(L+'teacher/teacher-account',{action:'disable',code:'co.lan'});clock+=6*60e3;sent=[];await alert(5);ck(!sent.length,'tài khoản đã khóa không nhận tin');
await hs(L+'zalo/unlink',{});ck(!(await hs(L+'zalo')).mine.linked,'học sinh hủy liên kết');
console.log(`PASS ${n} Zalo assertions (máy chủ Zalo giả, chưa gửi tin thật)`);
