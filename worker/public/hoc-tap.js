/* Trang Học tập (đợt 1). Dữ liệu thật lấy từ /api/lms/*; bản demo dùng preview/demo-lms.js thay máy chủ. */
(() => {
'use strict';
// Đã qua trang này thì trang lớp không hỏi lại vai trò
try{sessionStorage.setItem('scai-gate','1')}catch{}
const P={home:'M3 11l9-8 9 8v10h-6v-6H9v6H3z',book:'M4 4h7a1 1 0 011 1v15a2 2 0 00-2-2H4zM20 4h-7a1 1 0 00-1 1v15a2 2 0 012-2h6z',pen:'M4 20l1-5L16 4l4 4L9 19zM14 6l4 4',cal:'M4 6h16v14H4zM4 10h16M8 3v4M16 3v4M9 15l2 2 4-4',ask:'M4 5h16v11H10l-5 4v-4H4zM10 9a2 2 0 114 0c0 1-2 1-2 2.500M12 13.500v.1',group:'M8 11a3 3 0 100-6 3 3 0 000 6zM2 20c0-4 3-6 6-6s6 2 6 6M16 5a3 3 0 010 6M17 14c3 0 5 2 5 6',key:'M8 19a4 4 0 100-8 4 4 0 000 8zM11 12l9-9M16 7l3 3',board:'M3 4h18v12H3zM12 16v4M8 20h8M7 12l3-3 2 2 4-4',ok:'M5 12l5 5 9-10'};
const ic=n=>`<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${P[n]}"/></svg>`;
const LOGO=window.SCAI_LOGO||'./icons/favicon-scai-v2.png',HOME=window.SCAI_HOME||'./index.html',DEMO=window.LMS_DEMO||null,SAFE=(DEMO?'./giam-sat.html':'./giam-sat')+'#bao-luc';
const $=s=>document.querySelector(s),esc=s=>String(s??'').replace(/[&<>"']/g,c=>'&#'+c.charCodeAt(0)+';');
const LS={get(k){try{return JSON.parse(localStorage.getItem(k))}catch{return null}},set(k,v){try{localStorage.setItem(k,JSON.stringify(v));return true}catch{return false}},del(k){try{localStorage.removeItem(k)}catch{}},keys(){try{return Object.keys(localStorage)}catch{return []}}};
let me=null,H=null,offline=false,busy=false,pins=[],subs={},confirmDel='',err='';
let tool={pick:'',groups:[],left:0,tick:0};
const blankQ=()=>({q:'',options:['','','',''],correct:null,explain:''});
const today=()=>new Date(Date.now()+7*3600e3).toISOString().slice(0,10);
const newForms=()=>({lesson:{title:'',subject:'Toán',class_date:today(),url:'',sections:[{h:'',b:''}]},work:{title:'',subject:'Toán',class_date:today(),due:'',instructions:'',essay:false,questions:[blankQ()]}});
let F=newForms();
/* ---------- tiện ích ---------- */
let tt=0;const toast=m=>{$('#toast').textContent=m;clearTimeout(tt);tt=setTimeout(()=>$('#toast').textContent='',3200)};
const when=ms=>new Intl.DateTimeFormat('vi-VN',{timeZone:'Asia/Ho_Chi_Minh',weekday:'short',day:'2-digit',month:'2-digit',hour:'2-digit',minute:'2-digit'}).format(new Date(ms));
const day=d=>new Intl.DateTimeFormat('vi-VN',{timeZone:'UTC',weekday:'long',day:'2-digit',month:'2-digit'}).format(new Date(d+'T00:00:00Z'));
async function api(path,body){
  let r;try{r=await fetch('/api/lms/'+path,{credentials:'same-origin',cache:'no-store',...(body===undefined?{}:{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)})})}catch{throw Object.assign(Error('Không có mạng. Thử lại khi có kết nối'),{net:true})}
  let j=null;try{j=await r.json()}catch{}
  if(r.ok&&j)return j;
  if(r.status===401&&me&&path!=='login'){forget();me=null;H=null;go('');toast('Phiên đã hết, em đăng nhập lại nhé')}
  throw Object.assign(Error(j?.error||'Máy chủ chưa sẵn sàng. Thử lại sau'),{status:r.status,net:r.status>=502});
}
// Máy dùng chung: xóa bài đã tải của em khi thoát hoặc hết phiên. Nháp chưa gửi được giữ lại để không mất bài.
const forget=()=>{for(const k of LS.keys())if(k==='scai-lms-me'||k.startsWith('scai-lms-home-')||k.startsWith('scai-lms-draft-')&&LS.get(k)?.saved)LS.del(k)};
const staff=()=>me&&me.role!=='student',cacheKey=()=>'scai-lms-home-'+me.id,draftKey=id=>`scai-lms-draft-${me.id}-${id}`;
async function load(){
  if(!me||me.must_change)return;
  try{H=await api(staff()?'teacher/home':'student/home');offline=false;if(!staff()){LS.set(cacheKey(),H);LS.set('scai-lms-me',me)}}
  catch(e){if(!me)return;if(e.net&&!staff()&&(H||LS.get(cacheKey()))){H=H||LS.get(cacheKey());offline=true}else throw e}
}
/* ---------- khung trang ---------- */
const view=()=>location.hash.slice(1),go=v=>{scrollTo(0,0);if(view()===v)draw();else location.hash=v};
const btn=(a,t,c='',x='')=>`<button type="button" data-a="${esc(a)}" class="${c}" ${x}>${t}</button>`;
const link=(v,t,c='')=>`<button type="button" data-go="${v}" class="${c}">${t}</button>`;
const card=(h,b)=>`<section class="card"><h2>${h}</h2>${b}</section>`;
const hero=(h,p,x='')=>`<div class="hero"><div><h1>${h}</h1><p>${p}</p>${x}</div></div>`;
const page=(h,p,b)=>hero(h,p)+`<main>${offline?'<p class="offline" role="status">Đang mất mạng. Em vẫn xem được bài đã tải và làm nháp trên máy này.</p>':''}${b}</main>`;
const empty=t=>`<p class="mut">${t}</p>`;
const top=()=>`<header class="top"><div><img src="${LOGO}" alt=""><b>SMART CLASS AI<small>${me?esc(me.name):'Học tập'}</small></b><a href="${HOME}#${staff()?'overview':'home'}">${staff()?'Điều khiển lớp':'Trang lớp'}</a>${me?btn('logout','Đăng xuất','g'):''}</div></header>`;
const bar=(l,v,n,hi)=>`<div class="bar ${hi?'hi':''}"><div><span>${l}</span><span>${v}/${n} em</span></div><i><i style="width:${n?v/n*100:0}%"></i></i></div>`;
const row=(b,small,right='',done=false,left='')=>`<div class="${done?'done':''}">${left}<div class="t"><b>${esc(b)}</b><small>${small}</small></div>${right}</div>`;
const errBox=()=>err?`<p class="err" role="alert">${esc(err)}</p>`:'';
const delBtn=(kind,id)=>confirmDel===kind+id?btn(`del:${kind}:${id}`,'Bấm lần nữa để xóa hẳn','del'):btn(`askdel:${kind}:${id}`,'Xóa','del');
/* ---------- dữ liệu học sinh ---------- */
const work=a=>{ // bản nháp mới nhất: trên máy hoặc trên máy chủ
  const l=LS.get(draftKey(a.id)),s=a.mine;if(s?.submitted_at)return s;
  return l&&(!s||l.t>=s.updated_at)?{answers:l.answers,essay:l.essay,local:!l.saved}:s||{answers:{},essay:''};
};
const sent=a=>!!a.mine?.submitted_at,seen=l=>l.sections.every((_,i)=>l.marks[i]!=null);
const todo=()=>{const missed=new Set(H.catchup.map(c=>c.class_date)),recent=new Date(Date.now()-3*864e5+7*3600e3).toISOString().slice(0,10);return [
  ...H.assignments.filter(a=>!sent(a)||a.class_date===H.today||new Date(a.mine.submitted_at+7*3600e3).toISOString().slice(0,10)===H.today).sort((a,b)=>a.due_at-b.due_at).map(a=>({t:a.title,d:`${esc(a.subject)}, ${a.due_at<Date.now()&&!sent(a)?'<span class="err">đã quá hạn</span>':'hạn '+when(a.due_at)}`,v:'bai-tap-'+a.id,done:sent(a)})),
  ...H.lessons.filter(l=>l.class_date>=recent&&!missed.has(l.class_date)).map(l=>({t:'Xem lại: '+l.title,d:`${esc(l.subject)}, học ${day(l.class_date)}`,v:'bai-hoc-'+l.id,done:seen(l)})),
  ...H.catchup.map(c=>({t:'Học bù '+day(c.class_date),d:'Điểm danh ghi em vắng buổi này',v:'hoc-bu',done:c.done}))]};
const lessonRow=l=>row(l.title,`${esc(l.subject)}, ${day(l.class_date)}`,link('bai-hoc-'+l.id,'Mở','p'),seen(l));
const workRow=a=>row(a.title,`${esc(a.subject)}, ${sent(a)?`đã nộp${a.questions.length?`, đúng ${a.mine.score}/${a.questions.length} câu`:''}`:a.due_at<Date.now()?'<span class="err">đã quá hạn, vẫn nộp được</span>':'hạn '+when(a.due_at)}`,link('bai-tap-'+a.id,sent(a)?'Xem':'Làm bài',sent(a)?'':'p'));
/* ---------- màn hình ---------- */
const loginView=role=>{const hs=role==='student',d=DEMO?DEMO[role]:['',''];return top()+hero(hs?'Học sinh đăng nhập':'Giáo viên đăng nhập',DEMO?'Bản demo đã điền sẵn thông tin mẫu. Đừng nhập mật khẩu thật.':hs?'Dùng mã học sinh và PIN do giáo viên cấp.':'Dùng tài khoản được cấp, hoặc tên admin với mật khẩu quản trị.',
`<form class="login" data-form="login:${role}"><label>${hs?'Mã học sinh':'Tên đăng nhập'}<input id="code" value="${esc(d[0])}" required maxlength="40" autocomplete="username" autocapitalize="none" spellcheck="false" ${hs?'placeholder="HS01"':''}></label><label>${hs?'PIN 6 số':'Mật khẩu'}<input id="pass" type="password" value="${esc(d[1])}" required autocomplete="current-password" ${hs?'inputmode="numeric" maxlength="6"':'maxlength="200"'}></label>${errBox()}<button class="p">Đăng nhập</button>${link('','Chọn lại vai trò')}<p class="mut">${hs?'Quên PIN? Nhờ giáo viên cấp lại.':'Quên mật khẩu? Nhờ quản trị viên cấp lại.'}</p></form>`)};
const V={
'':()=>top()+hero('Bạn là ai?','Chọn vai trò để đăng nhập.',`<div class="roles"><button type="button" data-go="vao-hoc-sinh">${ic('book')}<b>Học sinh</b><span>Xem bài, làm bài, hỏi giáo viên</span></button><button type="button" data-go="vao-giao-vien">${ic('board')}<b>Giáo viên</b><span>Giao bài, xem lớp cần giúp gì</span></button></div>`)+`<main><p>Chỉ muốn xem số đo của lớp? <a href="${HOME}#overview">Mở trang lớp học</a></p></main>`,
'vao-hoc-sinh':()=>loginView('student'),'vao-giao-vien':()=>loginView('teacher'),
'doi-ma':()=>{const hs=me.role==='student';return top()+hero(hs?'Đặt PIN của riêng em':'Đặt mật khẩu mới',hs?'PIN mới có 6 số, không dùng 123456 hay các số giống nhau. Đừng cho bạn khác biết.':'Mật khẩu mới có ít nhất 8 ký tự.',`<form class="login" data-form="password"><label>${hs?'PIN':'Mật khẩu'} hiện tại<input id="cur" type="password" required autocomplete="current-password" ${hs?'inputmode="numeric" maxlength="6"':''}></label><label>${hs?'PIN':'Mật khẩu'} mới<input id="n1" type="password" required autocomplete="new-password" ${hs?'inputmode="numeric" maxlength="6"':'minlength="8"'}></label><label>Nhập lại lần nữa<input id="n2" type="password" required autocomplete="new-password" ${hs?'inputmode="numeric" maxlength="6"':''}></label>${errBox()}<button class="p">Lưu</button>${me.must_change?'':link(NAV()[0][0],'Để sau')}</form>`)},
/* học sinh */
'toi-nay':()=>{const L=todo(),n=L.filter(t=>!t.done).length,all=L.length,c=2*Math.PI*42;
  return hero(n?`Tối nay còn ${n} việc`:all?'Em đã xong việc tối nay':'Tối nay chưa có việc nào',`Chào ${esc(me.name)}. ${n?'Làm bài gần hạn trước nhé.':'Khi giáo viên giao bài, việc mới sẽ hiện ở đây.'}`).replace('<div><h1>','<div class="row"><div><h1>').replace('</p></div></div>',`</p></div>${all?`<svg viewBox="0 0 100 100" width="104" height="104" style="flex:none" role="img" aria-label="Xong ${all-n} trên ${all} việc"><circle cx="50" cy="50" r="42" fill="none" stroke="#ffffff33" stroke-width="11"/><circle cx="50" cy="50" r="42" fill="none" stroke="#f0c35a" stroke-width="11" stroke-dasharray="${c*(all-n)/all} ${c}" transform="rotate(-90 50 50)"/><text x="50" y="58" text-anchor="middle" fill="#fff" font-size="24" font-weight="900">${all-n}/${all}</text></svg>`:''}</div></div>`)
  +`<main>${offline?'<p class="offline" role="status">Đang mất mạng. Em vẫn xem được bài đã tải và làm nháp trên máy này.</p>':''}${card('Việc cần làm',L.length?`<div class="tasks">${L.map(t=>row(t.t,t.d,link(t.v,t.done?'Xem':'Mở',t.done?'':'p'),t.done)).join('')}</div>`:empty('Chưa có việc nào.'))}<div class="tiles">${[['bai-hoc','book','Bài học',`${H.lessons.filter(l=>!seen(l)).length} bài chưa xem lại`],['bai-tap','pen','Bài tập',`${H.assignments.filter(a=>!sent(a)).length} bài chưa nộp`],['hoc-bu','cal','Học bù buổi vắng',H.catchup.length?`${H.catchup.filter(c=>!c.done).length} buổi cần học bù`:'Em không vắng buổi nào'],['hoi','ask','Hỏi giáo viên',`${H.asks.filter(a=>a.mine&&a.reply).length} câu đã được trả lời`]].map(x=>`<button type="button" data-go="${x[0]}">${ic(x[1])}<b>${x[2]}</b><span>${x[3]}</span></button>`).join('')}</div><div class="row">${link('doi-ma','Đổi PIN')}</div></main>`},
'bai-hoc':id=>{
  if(!id)return page('Bài học','Xem lại bài và đánh dấu chỗ chưa hiểu để giáo viên giảng lại.',card('Các bài gần đây',H.lessons.length?`<div class="tasks">${H.lessons.map(lessonRow).join('')}</div>`:empty('Giáo viên chưa đăng bài nào.'))+(H.materials.length?card('Học liệu của lớp',H.materials.map(m=>`<div class="item"><b>${esc(m.title)}</b>${m.body?`<p class="pre">${esc(m.body)}</p>`:''}${m.url?`<a href="${esc(m.url)}" target="_blank" rel="noopener noreferrer">Mở tài liệu</a>`:''}</div>`).join('')):''));
  const l=H.lessons.find(x=>x.id===id);if(!l)return page('Không tìm thấy bài','Bài này có thể đã được gỡ.',link('bai-hoc','Về danh sách bài học','p'));
  return page(esc(l.title),`${esc(l.subject)}, ${day(l.class_date)}. Bấm "Chưa hiểu" ở phần còn vướng.`,(l.url?`<p><a href="${esc(l.url)}" target="_blank" rel="noopener noreferrer">Mở tài liệu kèm theo</a></p>`:'')+l.sections.map((s,i)=>card(esc(s.h),`<p class="pre">${esc(s.b)}</p><div class="row">${btn(`mark:${id}:${i}:1`,'Hiểu','',`aria-pressed="${l.marks[i]===1}"`)}${btn(`mark:${id}:${i}:0`,'Chưa hiểu','',`aria-pressed="${l.marks[i]===0}"`)}</div>`)).join('')+card('Điều em còn vướng',`<form data-form="note:${id}"><label>Viết ngắn cho giáo viên, không bắt buộc<textarea id="note" maxlength="500">${esc(l.note)}</textarea></label><button class="p">Gửi cho giáo viên</button></form>`))},
'bai-tap':id=>{
  if(!id){const A=H.assignments,o=A.filter(a=>!sent(a)).sort((a,b)=>a.due_at-b.due_at),d=A.filter(sent);return page('Bài tập','Bài làm được lưu nháp, em có thể làm tiếp sau.',card('Chưa nộp',o.length?`<div class="tasks">${o.map(workRow).join('')}</div>`:empty('Em đã nộp hết bài.'))+(d.length?card('Đã nộp',`<div class="tasks">${d.map(workRow).join('')}</div>`):''))}
  const a=H.assignments.find(x=>x.id===id);if(!a)return page('Không tìm thấy bài','Bài này có thể đã được gỡ.',link('bai-tap','Về danh sách bài tập','p'));
  const w=work(a),done=sent(a),n=a.questions.length;
  return page(done&&n?`Em đúng ${a.mine.score}/${n} câu`:esc(a.title),done?`Đã nộp ${when(a.mine.submitted_at)}${a.mine.submitted_at>a.due_at?', trễ hạn':''}.`:`${esc(a.subject)}. Hạn nộp ${when(a.due_at)}.`,(a.instructions?card('Hướng dẫn',`<p class="pre">${esc(a.instructions)}</p>`):'')+a.questions.map((q,i)=>card(`Câu ${i+1}`,`<p class="pre">${esc(q.q)}</p><div class="opts">${q.options.map((o,j)=>btn(`ans:${id}:${i}:${j}`,'ABCD'[j]+'. '+esc(o)+(done&&j===q.correct?' (đáp án đúng)':done&&w.answers[i]===j?' (em chọn)':''),done?(j===q.correct?'r':w.answers[i]===j?'w':''):'',done?'disabled':`aria-pressed="${w.answers[i]===j}"`)).join('')}</div>${done&&q.explain?`<p class="mut pre">${esc(q.explain)}</p>`:''}`)).join('')+(a.essay?card('Tự luận',done?`<p class="pre">${esc(w.essay)}</p>`:`<label>Bài làm của em<textarea id="essay" data-essay="${id}" maxlength="8000" rows="8">${esc(w.essay)}</textarea></label>`):'')+(done?'':`<section class="card"><p class="status" id="save" role="status">${w.local?'Bản nháp mới chỉ lưu trên máy này':'Bài làm được tự lưu nháp'}</p>${btn('submit:'+id,'Nộp bài','p')}<p class="mut">Nộp rồi thì không sửa được nữa.</p></section>`))},
'hoc-bu':()=>page('Học bù buổi vắng',H.catchup.length?'Gói học bù lấy từ dữ liệu điểm danh 30 ngày gần đây.':'Trong 30 ngày qua, điểm danh không ghi em vắng buổi nào.',H.catchup.map(c=>{const L=H.lessons.filter(l=>l.class_date===c.class_date),A=H.assignments.filter(a=>a.class_date===c.class_date),r=H.requests.find(r=>r.kind==='attendance'&&r.ref_date===c.class_date);
  return card(day(c.class_date)+(c.done?' (đã học bù)':''),`${L.length||A.length?`<div class="tasks">${L.map(lessonRow).join('')}${A.map(workRow).join('')}</div>`:empty('Giáo viên chưa đăng bài của buổi này. Em có thể hỏi giáo viên.')}<div class="row">${btn(`catch:${c.class_date}:${c.done?0:1}`,c.done?'Bỏ đánh dấu':'Em đã học bù xong',c.done?'':'p')}${r?'':btn('wrong:'+c.class_date,'Em có đi học, báo điểm danh sai')}</div>${r?`<p class="mut">${r.status==='open'?'Đã báo điểm danh sai, chờ giáo viên kiểm tra.':'Giáo viên đã kiểm tra và giữ nguyên.'} ${esc(r.reply)}</p>`:''}`)}).join('')),
'hoi':()=>page('Hỏi giáo viên','Giáo viên có thể trả lời vào hôm sau.',card('Đặt câu hỏi',`<form data-form="ask"><label>Câu hỏi của em<textarea id="q" required maxlength="1000"></textarea></label><label>Ai xem được?<select id="vis"><option value="named">Cả lớp, có tên em</option><option value="anon">Cả lớp, ẩn tên em (giáo viên vẫn biết)</option><option value="private">Chỉ giáo viên</option></select></label><button class="p">Gửi câu hỏi</button></form>`)+card('Câu hỏi',H.asks.length?H.asks.map(a=>`<div class="msg"><b>${a.mine?'Em'+({anon:' (ẩn tên với lớp)',private:' (chỉ giáo viên xem)'}[a.visibility]||''):a.name?esc(a.name):'Một bạn ẩn tên'}</b><p class="pre">${esc(a.body)}</p>${a.reply?`<p class="good pre">Giáo viên: ${esc(a.reply)}</p>`:'<p class="mut">Đang chờ trả lời</p>'}</div>`).join(''):empty('Chưa có câu hỏi nào.'))+card('Hẹn gặp giáo viên',`<form data-form="meet"><label>Em muốn gặp lúc nào, về việc gì?<input id="meet" required maxlength="300" placeholder="Giờ ra chơi thứ Tư, hỏi bài hình học"></label><button>Gửi lịch hẹn</button></form>${H.requests.filter(r=>r.kind==='meet').map(r=>`<div class="msg"><p class="pre">${esc(r.body)}</p><p class="${r.status==='accepted'?'good':'mut'}">${{open:'Chờ giáo viên xác nhận',accepted:'Giáo viên đồng ý',rejected:'Giáo viên chưa gặp được lúc này'}[r.status]}${r.reply?': '+esc(r.reply):''}</p></div>`).join('')}`)+`<p class="mut">Khi gặp chuyện khẩn cấp, đừng chờ trả lời ở đây. Em nói ngay với người lớn hoặc gọi <a href="tel:111">111</a>, Tổng đài quốc gia bảo vệ trẻ em.</p>`),
/* giáo viên */
'tong-ket':()=>{const l=H.lessons.find(x=>x.viewers),a=H.assignments[0],m=l?Math.max(...l.unclear):0,w=a?Math.max(0,...a.wrong):0,wait=H.asks.filter(x=>!x.reply).length,open=H.requests.filter(r=>r.status==='open').length;
  return hero(m?`Nên giảng lại: ${esc(l.sections[l.unclear.indexOf(m)].h)}`:l?'Lớp chưa báo chỗ nào khó':'Chưa có tín hiệu từ lớp',m?`${m} trong ${l.viewers} em đã đánh dấu bài "${esc(l.title)}" báo chưa hiểu phần này.`:'Khi học sinh xem bài và làm bài ở nhà, kết quả sẽ hiện ở đây.',`<div class="nums"><div><b>${l?l.viewers:0}/${H.size}</b>đã đánh dấu bài học</div><div><b>${a?a.submitted:0}/${H.size}</b>đã nộp bài mới nhất</div><div><b>${wait+open}</b>việc chờ trả lời</div></div>`)+`<main>${H.size?'':card('Bắt đầu',`<p>Lớp chưa có tài khoản học sinh nào.</p>${link('tai-khoan','Cấp PIN cho học sinh','p')}`)}<div class="two">${card('Phần chưa hiểu',l?`<p class="mut">${esc(l.title)}</p>`+l.sections.map((s,i)=>bar(esc(s.h),l.unclear[i],l.viewers,m&&l.unclear[i]===m)).join('')+l.notes.map(n=>`<div class="msg"><b>${esc(n.name)}</b><p class="pre">${esc(n.note)}</p></div>`).join(''):empty('Chưa có em nào đánh dấu.'))}${card('Câu làm sai',a&&a.submitted?`<p class="mut">${esc(a.title)}</p>`+(a.questions.length?a.questions.map((q,i)=>bar('Câu '+(i+1),a.wrong[i],a.submitted,w&&a.wrong[i]===w)).join('')+(w?`<p class="mut pre">Câu ${a.wrong.indexOf(w)+1}: ${esc(a.questions[a.wrong.indexOf(w)].q)}</p>`:''):empty('Bài này chỉ có tự luận.')):empty('Chưa có bài nộp.'))}${card('Chưa nộp bài',a?(a.missing.length?`<p>${a.missing.map(esc).join(', ')}</p>`:'<p class="good">Cả lớp đã nộp.</p>')+`<p class="mut">${esc(a.title)}, hạn ${when(a.due_at)}${a.late?`, ${a.late} em nộp trễ`:''}. Em không có thiết bị ở nhà có thể nhận phiếu in ở mục Giao bài.</p>`:empty('Chưa giao bài nào.'))}${card('Em vắng đang học bù',H.absences.length?H.absences.slice(0,12).map(x=>`<p>${esc(x.name)}, ${day(x.class_date)}: ${x.done?'<span class="good">đã học bù</span>':'chưa xong'}</p>`).join(''):empty('Không có em nào vắng trong 14 ngày qua.'))}</div></main>`},
'giao-bai':id=>{
  if(id){const a=H.assignments.find(x=>x.id===id);if(!a)return page('Không tìm thấy bài','',link('giao-bai','Quay lại','p'));
    return page(esc(a.title),`${esc(a.subject)}, hạn ${when(a.due_at)}`,`<div class="row noprint">${link('giao-bai','Quay lại')}${DEMO?'':btn('print','In phiếu bài tập','p')}</div>`+card(esc(a.title),`<p>Họ tên: ______________________ Lớp: ________</p>`+a.questions.map((q,i)=>`<div class="item"><p class="pre"><b>Câu ${i+1}.</b> ${esc(q.q)}</p>${q.options.map((o,j)=>`<p>${'ABCD'[j]}. ${esc(o)}</p>`).join('')}</div>`).join('')+(a.essay?'<p><b>Tự luận</b></p>':''))+`<div class="noprint">${card('Bài đã nộp',(subs[id]||[]).length?subs[id].map(s=>`<div class="msg"><b>${esc(s.name)}</b>${a.questions.length?`, ${s.score}/${a.questions.length} câu đúng`:''}, ${when(s.submitted_at)}${s.essay?`<p class="pre">${esc(s.essay)}</p>`:''}</div>`).join(''):empty('Chưa có em nào nộp.'))}</div>`)}
  const L=F.lesson,W=F.work,f=(k,p,v,x='')=>`data-f="${k}.${p}" value="${esc(v)}" ${x}`;
  return page('Giao bài','Bài đăng sẽ hiện ngay trên bảng học tại nhà của học sinh.',`<div class="two"><section class="card"><h2>Bài học để xem lại</h2><form data-form="lesson"><label>Tên bài<input id="lt" ${f('lesson','title',L.title,'required maxlength="120"')}></label><label>Môn<input id="ls" ${f('lesson','subject',L.subject,'required maxlength="40"')}></label><label>Ngày học<input id="ld" type="date" ${f('lesson','class_date',L.class_date,'required')}></label><label>Link tài liệu, không bắt buộc<input id="lu" type="url" ${f('lesson','url',L.url,'maxlength="500" placeholder="https://"')}></label>${L.sections.map((s,i)=>`<div class="item"><label>Phần ${i+1}<input id="lh${i}" ${f('lesson',`sections.${i}.h`,s.h,'required maxlength="120" placeholder="Tên phần"')}></label><label>Nội dung<textarea id="lb${i}" data-f="lesson.sections.${i}.b" required maxlength="3000">${esc(s.b)}</textarea></label>${L.sections.length>1?btn('rmsec:'+i,'Bỏ phần này','del'):''}</div>`).join('')}${L.sections.length<12?btn('addsec','Thêm một phần'):''}<button class="p">Đăng bài học</button></form></section>
<section class="card"><h2>Bài tập</h2><form data-form="work"><label>Tên bài<input id="wt" ${f('work','title',W.title,'required maxlength="120"')}></label><label>Môn<input id="ws" ${f('work','subject',W.subject,'required maxlength="40"')}></label><label>Của buổi học ngày<input id="wd" type="date" ${f('work','class_date',W.class_date,'required')}></label><label>Hạn nộp<input id="wu" type="datetime-local" ${f('work','due',W.due,'required')}></label><label>Hướng dẫn, không bắt buộc<textarea id="wi" data-f="work.instructions" maxlength="2000">${esc(W.instructions)}</textarea></label>${W.questions.map((q,i)=>`<div class="item"><label>Câu ${i+1}<textarea id="q${i}" data-f="work.questions.${i}.q" required maxlength="600">${esc(q.q)}</textarea></label><p class="mut">Chọn nút tròn ở đáp án đúng. Ô để trống sẽ được bỏ qua.</p>${q.options.map((o,j)=>`<div class="opt"><input type="radio" name="c${i}" id="c${i}-${j}" data-correct="${i}:${j}" ${q.correct===j?'checked':''} aria-label="Đáp án đúng là ${'ABCD'[j]}"><input id="o${i}-${j}" ${f('work',`questions.${i}.options.${j}`,o,`maxlength="300" placeholder="Lựa chọn ${'ABCD'[j]}" aria-label="Lựa chọn ${'ABCD'[j]}, câu ${i+1}"`)}></div>`).join('')}<label>Lời giải, hiện sau khi nộp<input id="e${i}" ${f('work',`questions.${i}.explain`,q.explain,'maxlength="600"')}></label>${btn('rmq:'+i,'Bỏ câu này','del')}</div>`).join('')}${W.questions.length<30?btn('addq','Thêm câu trắc nghiệm'):''}<label class="ck"><input type="checkbox" id="wess" data-check="essay" ${W.essay?'checked':''}>Có phần tự luận</label><button class="p">Giao cho lớp</button></form></section></div>`
  +card('Bài tập đã giao',H.assignments.length?`<div class="tasks">${H.assignments.map(a=>row(a.title,`${esc(a.subject)}, ${a.submitted}/${H.size} em đã nộp, hạn ${when(a.due_at)}`,link('giao-bai-'+a.id,'Xem')+delBtn('assignment',a.id))).join('')}</div>`:empty('Chưa giao bài nào.'))+card('Bài học đã đăng',H.lessons.length?`<div class="tasks">${H.lessons.map(l=>row(l.title,`${esc(l.subject)}, ${day(l.class_date)}, ${l.viewers} em đã đánh dấu`,delBtn('lesson',l.id))).join('')}</div>`:empty('Chưa đăng bài nào.')))},
'hoi-dap':()=>page('Hỏi đáp','Bạn thấy tên người gửi. Nếu em chọn ẩn tên, các bạn trong lớp không thấy.',(H.requests.some(r=>r.status==='open')?card('Chờ xác nhận',H.requests.filter(r=>r.status==='open').map(r=>`<form class="item" data-form="request:${r.id}"><p><b>${esc(r.name)}</b> ${r.kind==='meet'?'muốn hẹn gặp':'báo điểm danh sai '+day(r.ref_date)}</p>${r.body?`<p class="pre">${esc(r.body)}</p>`:''}<label>Lời nhắn, không bắt buộc<input id="rq${r.id}" maxlength="500"></label><div class="row"><button class="p" value="accepted">${r.kind==='meet'?'Đồng ý gặp':'Em có đi học'}</button><button value="rejected">${r.kind==='meet'?'Chưa gặp được':'Giữ nguyên vắng'}</button></div>${r.kind==='attendance'?'<p class="mut">Xác nhận sẽ bỏ gói học bù của em, không sửa sổ điểm danh gốc.</p>':''}</form>`).join('')):'')+card('Câu hỏi của học sinh',H.asks.length?H.asks.map(a=>`<div class="item"><p><b>${esc(a.name)}</b>${{anon:' (ẩn tên với lớp)',private:' (hỏi riêng)'}[a.visibility]||''}, ${when(a.created_at)}</p><p class="pre">${esc(a.body)}</p>${a.reply?`<p class="good pre">Đã trả lời: ${esc(a.reply)}</p>`:`<form data-form="reply:${a.id}"><label>Trả lời<textarea id="r${a.id}" required maxlength="1000"></textarea></label><button class="p">Gửi trả lời</button></form>`}<div>${btn('hide:'+a.id,'Ẩn câu hỏi này')}</div></div>`).join(''):empty('Chưa có câu hỏi nào.'))),
'tren-lop':()=>page('Dùng trên lớp','Chạy trên máy giáo viên, học sinh không cần điện thoại.',`<div class="two">${card('Gọi tên ngẫu nhiên',`<div class="big">${esc(tool.pick)||'?'}</div>${btn('pick','Chọn một em','p')}`)}${card('Đồng hồ thảo luận',`<div class="big" id="clock">${clock()}</div><div class="row">${btn('time:180','3 phút','p')}${btn('time:300','5 phút','p')}${btn('time:0','Dừng')}</div>`)}</div>`+card('Giám sát bạo lực học đường',`<p>Camera AI báo khi nghi có xô xát để thầy cô đến kiểm tra.</p><p><a href="${SAFE}">Mở trang giám sát an toàn</a></p>`)+card('Chia nhóm',(tool.groups.length?`<div class="groups">${tool.groups.map((g,i)=>`<div class="msg"><b>Nhóm ${i+1}</b><br>${g.map(esc).join('<br>')}</div>`).join('')}</div>`:empty('Chia ngẫu nhiên danh sách lớp thành các nhóm đều nhau.'))+`<div class="row">${[2,3,4].map(n=>btn('group:'+n,`Chia ${n} nhóm`,'p')).join('')}</div>`)),
'tai-khoan':()=>page('Tài khoản','PIN chỉ hiện một lần. Ghi lại hoặc đưa cho học sinh ngay.',(pins.length?card('PIN vừa cấp',`<div class="groups">${pins.map(p=>`<div class="msg"><b>${esc(p.name)}</b><br>${esc(p.code)}<div class="${p.pin.length===6?'pin':''}"><b>${esc(p.pin)}</b></div></div>`).join('')}</div><div class="row noprint">${DEMO?'':btn('print','In phiếu PIN','p')}${btn('clearpins','Đã ghi lại, ẩn đi')}</div>`):'')+card('Học sinh',`${H.roster.some(r=>!r.account)?btn('allpins','Cấp PIN cho các em chưa có','p',busy?'disabled':''):''}<div class="tasks">${H.roster.map(r=>row(r.name,r.account?`${esc(r.account.code)}, ${r.account.locked?'<span class="err">đang tạm khóa</span>':r.account.must_change?'chưa đổi PIN lần đầu':'đang dùng'}`:'chưa có tài khoản',r.account?(confirmDel==='pin'+r.student_id?btn('pin:'+r.student_id+':1','Bấm lần nữa để cấp lại','del'):btn('askdel:pin:'+r.student_id,'Cấp lại PIN')):btn('pin:'+r.student_id+':0','Cấp PIN','p'))).join('')}</div>`)+(H.teachers?card('Giáo viên',`<div class="tasks">${H.teachers.map(t=>row(t.name,esc(t.code)+(t.active?t.must_change?', chưa đổi mật khẩu':', đang dùng':', đã khóa'),btn('teach:reset:'+t.code,'Cấp lại mật khẩu')+(t.active?btn('teach:disable:'+t.code,'Khóa','del'):''))).join('')||empty('Chưa có tài khoản giáo viên.')}</div><form data-form="teacher"><label>Tên giáo viên<input id="tn" required maxlength="60"></label><label>Tên đăng nhập<input id="tc" required maxlength="30" autocapitalize="none" placeholder="co.lan"></label><button class="p">Tạo tài khoản giáo viên</button></form>`):'')+(me.role==='teacher'?`<div class="row">${link('doi-ma','Đổi mật khẩu của tôi')}</div>`:''))
};
const clock=()=>`${Math.floor(tool.left/60)}:${String(tool.left%60).padStart(2,'0')}`;
const NAVS={student:[['toi-nay','home','Tối nay'],['bai-hoc','book','Bài học'],['bai-tap','pen','Bài tập'],['hoc-bu','cal','Học bù'],['hoi','ask','Hỏi']],teacher:[['tong-ket','board','Tổng kết'],['giao-bai','pen','Giao bài'],['hoi-dap','ask','Hỏi đáp'],['tren-lop','group','Trên lớp'],['tai-khoan','key','Tài khoản']]};
const NAV=()=>NAVS[staff()?'teacher':'student'];
function draw(){
  let [,v,id]=/^(.*?)(?:-(\d+))?$/.exec(view());id=Number(id)||0;
  if(me){const ok=me.must_change?['doi-ma']:[...NAV().map(n=>n[0]),...(me.role==='admin'?[]:['doi-ma'])];if(!ok.includes(v)){location.replace('#'+ok[0]);return}}
  else if(!['','vao-hoc-sinh','vao-giao-vien'].includes(v)){location.replace('#');return}
  if(me&&!me.must_change&&!H){$('#app').innerHTML=top()+page('Chưa tải được dữ liệu',esc(err||'Kiểm tra mạng rồi thử lại.'),btn('reload','Thử lại','p'));return}
  const inside=me&&v!=='doi-ma';
  $('#app').innerHTML=(inside?top():'')+V[v](id)+(inside?`<nav aria-label="Menu chính">${NAV().map(n=>`<button type="button" data-go="${n[0]}" ${n[0]===v?'aria-current="page"':''}>${ic(n[1])}${n[2]}</button>`).join('')}</nav>`:'');
}
const redraw=()=>{const y=scrollY;draw();scrollTo(0,y)};
/* ---------- bản nháp: lưu trên máy ngay, gửi máy chủ sau ---------- */
let saveT=0;const setSave=t=>{const e=$('#save');if(e)e.textContent=t};
function saveDraft(id,ch){const a=H.assignments.find(x=>x.id===id),w=work(a),ok=LS.set(draftKey(id),{answers:w.answers,essay:w.essay,...ch,t:Date.now(),saved:false});if(!ok)a.mine={submitted_at:null,updated_at:Date.now(),answers:w.answers,essay:w.essay,...ch};setSave('Đang lưu nháp…');clearTimeout(saveT);saveT=setTimeout(flush,1200)}
async function flush(){
  if(!me||me.role!=='student'||me.must_change)return true;let all=true;
  const pre=`scai-lms-draft-${me.id}-`;
  for(const k of LS.keys().filter(k=>k.startsWith(pre))){const d=LS.get(k),id=Number(k.slice(pre.length));if(!d||d.saved)continue;
    try{const r=await api('student/draft',{assignment_id:id,answers:d.answers,essay:d.essay}),cur=LS.get(k);if(cur&&cur.t===d.t)LS.set(k,{...d,t:r.updated_at,saved:true});setSave('Đã lưu nháp')}
    catch(e){if(e.status===404||e.status===409)LS.del(k);else{all=false;setSave('Chưa có mạng, bản nháp đang lưu trên máy này')}}
  }return all;
}
addEventListener('online',async()=>{await flush();try{await load();if(!document.activeElement?.matches('input,textarea,select'))redraw()}catch{}});
/* ---------- thao tác ---------- */
async function act(fn,done){if(busy)return;busy=true;err='';try{await fn();await load();if(done)toast(done)}catch(e){if(me)toast(e.message)}finally{busy=false}if(me)redraw()}
const shuf=a=>{a=[...a];for(let i=a.length-1;i>0;i--){const j=Math.floor(Math.random()*(i+1));[a[i],a[j]]=[a[j],a[i]]}return a};
async function pin(sid,reset){const r=await api('teacher/student-pin',{student_id:sid,reset});pins=[...pins.filter(p=>p.code!==r.code),r]}
const A={
  reload:async()=>{try{err='';await load()}catch(e){err=e.message}draw()},
  logout:async()=>{if(!await flush()&&confirmDel!=='logout'){confirmDel='logout';return toast('Còn bài nháp chưa gửi được. Bấm Đăng xuất lần nữa nếu vẫn muốn thoát')}
    try{await api('logout',{})}catch(e){return toast('Chưa đăng xuất được: '+e.message)}
    forget();me=null;H=null;pins=[];subs={};confirmDel='';F=newForms();clearInterval(tool.tick);tool={pick:'',groups:[],left:0,tick:0};go('')},
  mark:(l,i,u)=>act(()=>api('student/mark',{lesson_id:+l,pos:+i,understood:u==='1'})),
  ans:(id,i,j)=>{const w=work(H.assignments.find(x=>x.id===+id));saveDraft(+id,{answers:{...w.answers,[i]:+j}});redraw();setSave('Đang lưu nháp…')},
  submit:id=>{clearTimeout(saveT);const w=work(H.assignments.find(x=>x.id===+id));return act(async()=>{await api('student/submit',{assignment_id:+id,answers:w.answers,essay:w.essay});LS.del(draftKey(id));scrollTo(0,0)},'Đã nộp bài')},
  catch:(d,on)=>act(()=>api('student/catchup',{class_date:d,done:on==='1'})),
  wrong:d=>act(()=>api('student/request',{kind:'attendance',ref_date:d,body:''}),'Đã báo cho giáo viên'),
  addsec:()=>{F.lesson.sections.push({h:'',b:''});redraw()},rmsec:i=>{F.lesson.sections.splice(+i,1);redraw()},
  addq:()=>{F.work.questions.push(blankQ());redraw()},rmq:i=>{F.work.questions.splice(+i,1);redraw()},
  askdel:(k,id)=>{confirmDel=k+id;redraw()},del:(k,id)=>act(async()=>{await api('teacher/delete-'+k,{id:+id});confirmDel=''},'Đã xóa'),
  hide:id=>act(()=>api('teacher/hide-ask',{id:+id}),'Đã ẩn'),print:()=>window.print(),clearpins:()=>{pins=[];redraw()},
  pin:(sid,re)=>act(async()=>{await pin(sid,re==='1');confirmDel='';scrollTo(0,0)},'Đã cấp PIN'),
  allpins:()=>act(async()=>{for(const r of H.roster.filter(r=>!r.account))await pin(r.student_id,false);scrollTo(0,0)},'Đã cấp PIN'),
  teach:(action,code)=>act(async()=>{const r=await api('teacher/teacher-account',{action,code});if(r.pin)pins=[...pins.filter(p=>p.code!==r.code),r];scrollTo(0,0)},action==='reset'?'Đã cấp mật khẩu mới':'Đã khóa'),
  pick:()=>{const L=H.roster.map(r=>r.name).filter(n=>n!==tool.pick);tool.pick=L[Math.floor(Math.random()*L.length)];redraw()},
  group:n=>{const g=Array.from({length:+n},()=>[]);shuf(H.roster.map(r=>r.name)).forEach((x,i)=>g[i%n].push(x));tool.groups=g;redraw()},
  time:s=>{clearInterval(tool.tick);tool.left=+s;const end=Date.now()+s*1000;if(+s)tool.tick=setInterval(()=>{tool.left=Math.max(0,Math.ceil((end-Date.now())/1000));const c=$('#clock');if(c)c.textContent=clock();if(!tool.left){clearInterval(tool.tick);toast('Hết giờ thảo luận')}},500);redraw()}
};
let lastUse=Date.now();for(const e of ['pointerdown','keydown'])addEventListener(e,()=>{lastUse=Date.now()},true);
setInterval(()=>{if(me?.role==='student'&&Date.now()-lastUse>60*60e3){lastUse=Date.now();confirmDel='logout';A.logout()}},60e3);
document.addEventListener('click',e=>{const b=e.target.closest('button');if(!b)return;if(b.dataset.go!=null){err='';confirmDel='';return go(b.dataset.go)}if(!b.dataset.a)return;const [a,...x]=b.dataset.a.split(':'),key=b.dataset.a;
  Promise.resolve(A[a](...x)).then(()=>{const f=[...document.querySelectorAll('[data-a]')].find(n=>n.dataset.a===key);if(f&&document.activeElement===document.body)f.focus({preventScroll:true})})});
document.addEventListener('input',e=>{const t=e.target,d=t.dataset;
  if(d.f){const k=d.f.split('.');let o=F;for(const p of k.slice(0,-1))o=o[p];o[k.at(-1)]=t.value}
  else if(d.correct){const [i,j]=d.correct.split(':').map(Number);F.work.questions[i].correct=j}
  else if(d.check)F.work[d.check]=t.checked;
  else if(d.essay)saveDraft(+d.essay,{essay:t.value})});
document.addEventListener('submit',async e=>{e.preventDefault();if(busy)return;const [f,x]=e.target.dataset.form.split(':'),val=i=>$('#'+i).value.trim(),raw=i=>$('#'+i).value;
  if(f==='login'||f==='password'){
    const b=e.target.querySelector('button.p');busy=true;b.disabled=true;err='';let ok=false;const keep=[...e.target.querySelectorAll('input')].map(i=>[i.id,i.value]);
    try{
      if(f==='password'){if(raw('n1')!==raw('n2'))throw Error('Hai lần nhập chưa giống nhau');me=(await api('password',{current:raw('cur'),next:raw('n1')})).me}
      else if(x==='teacher'&&val('code').toLowerCase()==='admin'){const r=await fetch('/api/auth/login',{method:'POST',credentials:'same-origin',headers:{'content-type':'application/json'},body:JSON.stringify({password:raw('pass')})}),j=await r.json().catch(()=>({}));if(!r.ok)throw Error(j.error||'Chưa đăng nhập được');me=(await api('me')).me}
      else me=(await api('login',{role:x,code:val('code'),password:raw('pass')})).me;
      ok=true;H=null;await load();if(f==='password')toast('Đã lưu');flush();
    }catch(er){err=er.message}
    busy=false;if(ok&&staff()&&!me.must_change){let next='';try{next=sessionStorage.getItem('scai-next');sessionStorage.removeItem('scai-next')}catch{}if(next==='giam-sat'){location.href=SAFE;return}}if(ok)return go(me.must_change?'doi-ma':NAV()[0][0]);
    draw();for(const [i,v] of keep){const n=$('#'+i);if(n&&n.type!=='password')n.value=v}return;
  }
  const S={
    note:()=>act(()=>api('student/note',{lesson_id:+x,note:val('note')}),'Đã gửi cho giáo viên'),
    ask:()=>act(()=>api('student/ask',{body:val('q'),visibility:raw('vis')}),'Đã gửi câu hỏi'),
    meet:()=>act(()=>api('student/request',{kind:'meet',body:val('meet')}),'Đã gửi lịch hẹn'),
    reply:()=>act(()=>api('teacher/reply',{id:+x,reply:val('r'+x)}),'Đã gửi trả lời'),
    request:()=>act(()=>api('teacher/request',{id:+x,status:e.submitter?.value||'accepted',reply:val('rq'+x)}),'Đã gửi'),
    teacher:()=>act(async()=>{const r=await api('teacher/teacher-account',{action:'create',code:val('tc'),name:val('tn')});pins.push(r);scrollTo(0,0)},'Đã tạo tài khoản'),
    lesson:()=>act(async()=>{await api('teacher/lesson',F.lesson);F.lesson=newForms().lesson},'Đã đăng bài học'),
    work:()=>act(async()=>{const w=F.work,questions=w.questions.map((q,i)=>{const keep=q.options.map((o,j)=>[o.trim(),j]).filter(o=>o[0]),correct=keep.findIndex(o=>o[1]===q.correct);if(correct<0)throw Error(`Câu ${i+1}: chưa chọn đáp án đúng, hoặc ô đáp án đó đang trống`);return {...q,options:keep.map(o=>o[0]),correct}});
      await api('teacher/assignment',{title:w.title,subject:w.subject,class_date:w.class_date,instructions:w.instructions,essay:w.essay,questions,due_at:Date.parse(w.due.slice(0,16)+':00+07:00')});F.work=newForms().work},'Đã giao bài cho lớp')};
  S[f]();
});
addEventListener('hashchange',async()=>{$('#toast').textContent='';draw();const m=/^giao-bai-(\d+)$/.exec(view());if(m&&staff())try{subs[m[1]]=(await api('teacher/submissions?assignment_id='+m[1])).submissions;redraw()}catch(e){toast(e.message)}});
// Quay lại trang sau một lúc: lấy dữ liệu mới, trừ khi đang gõ
document.addEventListener('visibilitychange',async()=>{if(!document.hidden&&me&&!me.must_change&&!busy&&!document.activeElement?.matches('input,textarea,select')){try{await load();if(me)redraw()}catch{}}});
(async()=>{
  try{me=(await api('me')).me;if(!me)forget();await load()}catch(e){err=e.message;if(e.net){const old=LS.get('scai-lms-me');if(old?.role==='student'&&LS.get('scai-lms-home-'+old.id)){me=old;H=LS.get(cacheKey());offline=true}}}
  err='';draw();if(me)flush();
})();
})();
