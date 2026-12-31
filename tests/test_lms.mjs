// Học tại nhà đợt 1: đăng nhập theo vai trò, phân quyền, bài học, bài tập, hỏi đáp, học bù.
// Chạy: node --experimental-sqlite tests/test_lms.mjs   (SQLite giả lập D1)
import assert from 'node:assert/strict';
import {readFileSync, readdirSync} from 'node:fs';
import {DatabaseSync} from 'node:sqlite';
import worker from '../worker/src/index.js';
const root=new URL('../',import.meta.url),sql=new DatabaseSync(':memory:');
sql.exec('PRAGMA foreign_keys=ON;');
for(const m of readdirSync(new URL('worker/migrations/',root)).filter(f=>f.endsWith('.sql')).sort())sql.exec(readFileSync(new URL(`worker/migrations/${m}`,root),'utf8'));
const DB={prepare(q){const stmt=(args=[])=>({bind:(...a)=>stmt(a),first:async()=>sql.prepare(q).get(...args)||null,all:async()=>({results:sql.prepare(q).all(...args)}),run:async()=>({meta:{changes:sql.prepare(q).run(...args).changes}})});return stmt();}};
const env={DB,ASSETS:{fetch:async()=>new Response('static')},ADMIN_PASSWORD:'TEST_ONLY_PASSWORD',DEVICE_TOKEN:'TEST_ONLY_TOKEN'};
const host='https://lhtm.example';let n=0;const ck=(ok,label)=>{assert.ok(ok,label);n++;};
let clock=Date.UTC(2026,11,31,12,0,0);const realNow=Date.now;Date.now=()=>clock;
// Mỗi "trình duyệt" giữ cookie riêng
function browser(){const jar={};const call=async(path,body,opts={})=>{const h={};if(body!==undefined){h['content-type']='application/json';h.origin=opts.origin||host;}const c=Object.entries(jar).map(x=>x.join('=')).join('; ');if(c)h.cookie=c;
  const r=await worker.fetch(new Request(host+path,{method:body===undefined?'GET':'POST',headers:h,body:body===undefined?undefined:JSON.stringify(body)}),env);
  for(const s of r.headers.getSetCookie()){const [,k,v]=/^([^=]+)=([^;]*)/.exec(s);if(v)jar[k]=v;else delete jar[k];}
  return {status:r.status,...await r.json(),raw:r.headers.getSetCookie()};};call.jar=jar;return call;}
const L='/api/lms/';
const admin=browser(),anon=browser(),hs1=browser(),hs2=browser(),gv=browser();

// Chưa đăng nhập
for(const p of ['student/home','teacher/home','teacher/submissions?assignment_id=1'])ck((await anon(L+p)).status===401,'cần đăng nhập '+p);
ck((await anon(L+'me')).me===null,'me rỗng');
ck((await anon(L+'teacher/student-pin',{student_id:'gia_hung'})).status===401,'khách không cấp được PIN');

// Quản trị viên cấp tài khoản
await admin('/api/auth/login',{password:env.ADMIN_PASSWORD});
ck((await admin(L+'me')).me.role==='admin','mật khẩu quản trị cũ dùng được cho trang giáo viên');
const a1=await admin(L+'teacher/student-pin',{student_id:'gia_hung'}),a2=await admin(L+'teacher/student-pin',{student_id:'hao_nam'});
ck(a1.code==='HS02'&&/^\d{6}$/.test(a1.pin)&&a2.code==='HS03','cấp mã và PIN');
ck((await admin(L+'teacher/student-pin',{student_id:'gia_hung'})).status===409,'không ghi đè PIN khi chưa bấm cấp lại');
ck((await admin(L+'teacher/student-pin',{student_id:'nguoi_la'})).status===404,'chỉ cấp cho danh sách lớp');
const ta=await admin(L+'teacher/teacher-account',{action:'create',code:'co.lan',name:'Cô Lan'});ck(ta.status===200,'tạo giáo viên');
for(const code of ['admin','hs01','a','Có Dấu'])ck((await admin(L+'teacher/teacher-account',{action:'create',code,name:'x'})).status===400,'chặn tên '+code);
const dump=JSON.stringify(sql.prepare('SELECT * FROM lms_users').all())+JSON.stringify(sql.prepare('SELECT * FROM action_log').all());
ck(![a1.pin,a2.pin,ta.pin].some(p=>dump.includes(`"${p}"`)),'PIN không lưu nguyên dạng');

// Đăng nhập + bắt buộc đổi PIN
const login=(b,code,password,role='student',o)=>b(L+'login',{role,code,password},o);
ck((await login(hs1,'HS02',a1.pin,'student',{origin:'https://evil.example'})).status===403,'chặn khác nguồn');
ck((await login(hs1,'HS02',a1.pin,'teacher')).status===401,'học sinh không vào được bằng nút Giáo viên');
let r=await login(hs1,'hs02',a1.pin);ck(r.status===200&&r.me.must_change,'đăng nhập, không phân biệt hoa thường');
ck(r.raw.some(c=>c.startsWith('lhtm_user=')&&/HttpOnly/.test(c)&&/Secure/.test(c)&&/SameSite=Strict/.test(c)),'cookie an toàn');
ck((await hs1(L+'student/home')).status===403,'chưa đổi PIN thì chưa dùng được');
for(const next of ['123456','000000','12345','abcdef',a1.pin])ck((await hs1(L+'password',{current:a1.pin,next})).status===400,'PIN mới không hợp lệ '+next.length);
ck((await hs1(L+'password',{current:'999999',next:'482915'})).status===400,'sai PIN hiện tại');
ck((await hs1(L+'password',{current:a1.pin,next:'482915'})).status===200,'đổi PIN');
await login(hs2,'HS03',a2.pin);await hs2(L+'password',{current:a2.pin,next:'739164'});
await login(gv,'co.lan',ta.pin,'teacher');ck((await gv('/api/admin/status')).status===401,'giáo viên chưa đổi mật khẩu chưa có quyền');
ck((await gv(L+'password',{current:ta.pin,next:'ngan'})).status===400,'mật khẩu quá ngắn');
ck((await gv(L+'password',{current:ta.pin,next:'mat-khau-moi-8'})).status===200,'giáo viên đổi mật khẩu');

// Phân quyền
for(const [p,b] of [['teacher/home'],['teacher/submissions?assignment_id=1'],['teacher/lesson',{title:'x'}],['teacher/student-pin',{student_id:'hao_nam',reset:true}],['teacher/teacher-account',{action:'create'}],['teacher/reply',{id:1,reply:'x'}]])ck((await hs1(L+p,b)).status===403,'học sinh bị chặn '+p);
for(const [p,b] of [['/api/admin/status'],['/api/admin/attendance'],['/api/admin/log'],['/api/admin/command',{target:'light',value:true}],['/api/admin/settings',{fan_temp_threshold:28}]])ck((await hs1(p,b)).status===401,'học sinh bị chặn '+p);
ck((await gv(L+'student/home')).status===403,'giáo viên không vào bảng học sinh');
ck((await gv('/api/admin/status')).status===200&&(await gv('/api/auth/session')).authenticated,'giáo viên điều khiển lớp như trước');
ck((await gv(L+'teacher/teacher-account',{action:'create',code:'khac',name:'x'})).status===403,'chỉ quản trị tạo giáo viên');
await gv('/api/admin/command',{target:'light',value:true});ck(sql.prepare("SELECT actor FROM action_log WHERE action LIKE 'Đèn%'").get().actor==='Cô Lan','nhật ký ghi đúng người');
// Máy dùng chung: học sinh đăng nhập sau quản trị viên
const shared=browser();await shared('/api/auth/login',{password:env.ADMIN_PASSWORD});const adminCookie=shared.jar.lhtm_session;await login(shared,'HS02','482915');
ck(!shared.jar.lhtm_session&&(await shared('/api/admin/status')).status===401,'đăng nhập học sinh xóa quyền quản trị');
shared.jar.lhtm_session=adminCookie;ck((await shared('/api/admin/status')).status===401,'phiên quản trị cũ đã bị hủy ở máy chủ');
shared.jar.lhtm_session=admin.jar.lhtm_session;ck((await shared('/api/admin/status')).status===401&&(await shared(L+'teacher/home')).status===403,'cookie quản trị còn sống cũng không nâng quyền học sinh');

// Bài học và bài tập
const date='2026-12-31',due=clock+4*3600e3;
const lesson={title:'Hàm số bậc hai',subject:'Toán',class_date:date,url:'https://example.com/bai',sections:[{h:'Đỉnh',b:'x = −b/(2a)'},{h:'Trục',b:'x = 2'}]};
ck((await gv(L+'teacher/lesson',lesson)).status===200,'đăng bài học');
ck((await gv(L+'teacher/lesson',{...lesson,url:'javascript:alert(1)'})).status===400,'chặn link javascript');
ck((await gv(L+'teacher/lesson',{...lesson,sections:[]})).status===400,'bài học cần nội dung');
const work={title:'Trắc nghiệm',subject:'Toán',class_date:date,due_at:due,essay:true,questions:[{q:'1+1?',options:['1','2'],correct:1,explain:'GIAI_THICH'},{q:'2+2?',options:['4','5','6'],correct:0,explain:''}]};
ck((await gv(L+'teacher/assignment',work)).status===200,'giao bài');
ck((await gv(L+'teacher/assignment',{...work,due_at:clock-1})).status===400,'hạn đã qua');
ck((await gv(L+'teacher/assignment',{...work,questions:[{q:'x',options:['a','b'],correct:2}]})).status===400,'đáp án ngoài danh sách');
r=await hs1(L+'student/home');const l=r.lessons[0],a=r.assignments[0];
ck(l.sections.length===2&&a.questions.length===2,'học sinh thấy bài');
ck(!JSON.stringify(r).includes('GIAI_THICH')&&a.questions.every(q=>!('correct' in q)),'không lộ đáp án trước khi nộp');
ck((await hs1(L+'student/mark',{lesson_id:l.id,pos:1,understood:false})).status===200,'chưa hiểu phần 2');
ck((await hs1(L+'student/mark',{lesson_id:l.id,pos:9,understood:false})).status===400,'phần không có');
await hs1(L+'student/note',{lesson_id:l.id,note:'Em chưa rõ <b>trục</b>'});await hs2(L+'student/mark',{lesson_id:l.id,pos:1,understood:true});
ck((await hs1(L+'student/draft',{assignment_id:a.id,answers:{0:1,5:3},essay:'nháp'})).status===200,'lưu nháp');
r=await hs1(L+'student/home');ck(r.assignments[0].mine.essay==='nháp'&&r.assignments[0].mine.submitted_at===null&&!('5' in r.assignments[0].mine.answers),'nháp còn, câu lạ bị bỏ');
ck((await gv(L+'teacher/home')).assignments[0].submitted===0,'nháp chưa tính là nộp');
ck((await hs1(L+'student/submit',{assignment_id:a.id,answers:{0:1},essay:'x'})).status===400,'thiếu câu');
ck((await hs1(L+'student/submit',{assignment_id:a.id,answers:{0:1,1:1},essay:''})).status===400,'thiếu tự luận');
r=await hs1(L+'student/submit',{assignment_id:a.id,answers:{0:1,1:1},essay:'Bài làm'});ck(r.status===200&&r.score===1,'chấm 1/2');
ck((await hs1(L+'student/submit',{assignment_id:a.id,answers:{0:1,1:0},essay:'x'})).status===409&&(await hs1(L+'student/draft',{assignment_id:a.id,answers:{},essay:''})).status===409,'không sửa bài đã nộp');
ck((await hs1(L+'student/home')).assignments[0].questions[0].explain==='GIAI_THICH','nộp xong mới có lời giải');
ck(!JSON.stringify((await hs2(L+'student/home')).assignments).includes('Bài làm'),'không thấy bài của bạn');
r=await gv(L+'teacher/home');
ck(r.size===2&&r.lessons[0].viewers===2&&r.lessons[0].unclear.join()==='0,1'&&r.lessons[0].notes[0].name==='Trần Gia Hưng','tổng kết bài học');
ck(r.assignments[0].submitted===1&&r.assignments[0].wrong.join()==='0,1'&&r.assignments[0].missing.join()==='Phan Hạo Nam','tổng kết bài tập');
ck((await gv(L+'teacher/submissions?assignment_id='+a.id)).submissions[0].essay==='Bài làm','xem bài tự luận');
clock+=5*3600e3;await login(hs2,'HS03','739164');await hs2(L+'student/submit',{assignment_id:a.id,answers:{0:1,1:0},essay:'muộn'});
await login(gv,'co.lan','mat-khau-moi-8','teacher');ck((await gv(L+'teacher/home')).assignments[0].late===1,'nộp trễ được ghi');

// Hỏi đáp
await login(hs1,'HS02','482915');
await hs1(L+'student/ask',{body:'Câu ẩn tên',visibility:'anon'});await hs1(L+'student/ask',{body:'Câu riêng',visibility:'private'});await hs1(L+'student/ask',{body:'Câu có tên',visibility:'named'});
ck((await hs1(L+'student/ask',{body:'x',visibility:'khac'})).status===400,'kiểu hiển thị lạ');
r=await hs2(L+'student/home');const seen=JSON.stringify(r.asks);
ck(r.asks.length===2&&!seen.includes('Câu riêng'),'câu riêng không hiện với bạn');
ck(r.asks.find(x=>x.body==='Câu ẩn tên').name===null&&!seen.includes('user_id'),'câu ẩn tên không lộ người gửi');
r=await gv(L+'teacher/home');ck(r.asks.length===3&&r.asks.every(x=>x.name==='Trần Gia Hưng'),'giáo viên biết người gửi');
const q=r.asks.find(x=>x.visibility==='anon');await gv(L+'teacher/reply',{id:q.id,reply:'Trả lời'});ck((await hs2(L+'student/home')).asks.find(x=>x.id===q.id).reply==='Trả lời','thấy câu trả lời');
await gv(L+'teacher/hide-ask',{id:q.id});ck((await hs2(L+'student/home')).asks.length===1,'ẩn câu hỏi');
for(let i=0;i<17;i++)await hs1(L+'student/ask',{body:'q'+i,visibility:'private'});ck((await hs1(L+'student/ask',{body:'thêm',visibility:'private'})).status===429,'giới hạn 20 câu một ngày');

// Học bù: buổi 30/12 Hạo Nam có mặt, Gia Hưng vắng; 29/12 phiên thử không ai có mặt
const ses=(id,d,who,end=1)=>{sql.prepare('INSERT INTO attendance_sessions VALUES(?,?,?,?)').run(id,d,1,end?2:null);for(const s of who)sql.prepare("INSERT INTO attendance_presence VALUES(?,?,1,'rfid')").run(id,s);};
ses('s1','2026-12-30',['hao_nam']);ses('s2','2026-12-29',[]);
await gv(L+'teacher/lesson',{...lesson,title:'Bài hôm 30',class_date:'2026-12-30'});
r=await hs1(L+'student/home');ck(r.catchup.length===1&&r.catchup[0].class_date==='2026-12-30'&&!r.catchup[0].done,'gói học bù đúng buổi vắng');
ck((await hs2(L+'student/home')).catchup.length===0,'em có mặt không có gói học bù');
ck((await hs2(L+'student/catchup',{class_date:'2026-12-30'})).status===400,'không đánh dấu buổi không vắng');
await hs1(L+'student/catchup',{class_date:'2026-12-30'});ck((await gv(L+'teacher/home')).absences.find(x=>x.name==='Trần Gia Hưng').done===true,'giáo viên thấy em đã học bù');
ck((await hs2(L+'student/request',{kind:'attendance',ref_date:'2026-12-30'})).status===400,'không báo sai buổi có mặt');
ck((await hs1(L+'student/request',{kind:'attendance',ref_date:'2026-12-30',body:'Em có đi học'})).status===200&&(await hs1(L+'student/request',{kind:'attendance',ref_date:'2026-12-30'})).status===409,'báo sai điểm danh một lần');
const rq=(await gv(L+'teacher/home')).requests[0];await gv(L+'teacher/request',{id:rq.id,status:'accepted',reply:'Đã xem lại'});
ck((await hs1(L+'student/home')).catchup.length===0,'chấp nhận báo sai thì bỏ gói học bù');
ck(sql.prepare("SELECT COUNT(*) n FROM attendance_presence WHERE student_id='gia_hung'").get().n===0,'không tự sửa dữ liệu điểm danh gốc');

// Khóa khi nhập sai, kể cả gửi song song
const thief=browser();const tries=await Promise.all(Array.from({length:12},(_,i)=>login(thief,'HS03',String(200000+i))));
ck(tries.filter(x=>x.status===401).length===5&&tries.filter(x=>x.status===429).length===7,'12 lượt song song chỉ được 5 lượt thử');
ck((await login(thief,'HS03','739164')).status===429,'đang khóa thì PIN đúng cũng chờ');
clock+=16*60e3;ck((await login(thief,'HS03','739164')).status===200,'hết 15 phút mở khóa');
// Cấp lại PIN hủy phiên cũ
await admin('/api/auth/login',{password:env.ADMIN_PASSWORD});
const re=await admin(L+'teacher/student-pin',{student_id:'hao_nam',reset:true});ck((await thief(L+'student/home')).status===401&&(await login(browser(),'HS03',re.pin)).status===200,'cấp lại PIN, đăng xuất máy cũ');
// Hết hạn khi không dùng, gia hạn khi còn dùng
await login(hs1,'HS02','482915');clock+=50*60e3;ck((await hs1(L+'student/home')).status===200,'còn hạn');clock+=50*60e3;ck((await hs1(L+'student/home')).status===200,'đã gia hạn');clock+=61*60e3;ck((await hs1(L+'student/home')).status===401,'60 phút không dùng thì hết phiên');
// Đăng xuất, khóa giáo viên, xóa bài
await login(gv,'co.lan','mat-khau-moi-8','teacher');ck((await gv(L+'teacher/delete-assignment',{id:a.id})).status===200&&sql.prepare('SELECT COUNT(*) n FROM lms_submissions').get().n===0,'xóa bài tập');
await admin('/api/auth/login',{password:env.ADMIN_PASSWORD});await admin(L+'teacher/teacher-account',{action:'disable',code:'co.lan'});ck((await gv('/api/admin/status')).status===401,'khóa giáo viên có hiệu lực ngay');
await admin(L+'logout',{});ck((await admin('/api/admin/status')).status===401,'đăng xuất chung');
ck((await worker.fetch(new Request(host+L+'login',{method:'POST',headers:{origin:host,'content-type':'application/json'},body:'{'}),env)).status===400,'JSON hỏng');
Date.now=realNow;
console.log(`PASS ${n} LMS assertions (SQLite giả lập D1; chưa thử trên Cloudflare thật)`);
