/* CHỈ DÙNG CHO BẢN DEMO. Giả lập /api/lms/* ngay trong trình duyệt; tên học sinh là tên giả.
   Web thật dùng worker/src/lms.js và cơ sở dữ liệu D1. */
(() => {
  'use strict';
  window.LMS_DEMO = {student: ['HS01', '482915'], teacher: ['co.lan', 'demo-1234']};
  const DAY = 86400e3, KEY = 'scai-demo-lms', now = () => Date.now(), date = ms => new Date(ms + 7 * 3600e3).toISOString().slice(0, 10);
  const NAMES = ['Nguyễn Minh An', 'Trần Bảo Châu', 'Lê Gia Huy', 'Phạm Ngọc Hân', 'Võ Quốc Khánh', 'Đặng Thảo My', 'Bùi Đức Nam', 'Hồ Khánh Linh', 'Ngô Tuấn Kiệt', 'Dương Thanh Trúc'];
  function seed() {
    const t = now(), d0 = date(t), d1 = date(t - DAY), d2 = date(t - 2 * DAY), due = Date.parse(date(t + DAY) + 'T21:00:00+07:00');
    const U = NAMES.map((name, i) => ({id: 's' + (i + 1), code: 'HS' + String(i + 1).padStart(2, '0'), name, account: i < 9, must_change: false}));
    const marks = {}, subs = {};
    [2, 3, 4, 5, 6, 7].forEach(i => { marks['1:s' + i] = {0: 1, 1: i % 3 ? 0 : 1, 2: i === 5 ? 0 : 1}; });
    [[2, [1, 0, 2]], [3, [1, 1, 2]], [4, [0, 1, 2]], [5, [1, 1, 0]], [6, [1, 0, 2]]].forEach(([i, a]) => { subs['1:s' + i] = {answers: {...a}, essay: '', updated_at: t - 3600e3, submitted_at: t - 3600e3, score: a.filter((x, j) => x === [1, 0, 2][j]).length}; });
    return {n: 100, teacherName: 'Cô Lan', teachers: [{code: 'co.lan', name: 'Cô Lan', active: true, must_change: false}], users: U, marks, subs, notes: {'1:s2': 'Em chưa rõ khi nào parabol quay xuống.'}, catchup: {}, absent: {s1: [d2], s4: [d2], s7: [d1]},
      lessons: [
        {id: 1, class_date: d0, subject: 'Toán', title: 'Đồ thị hàm số bậc hai', url: '', sections: [{h: 'Dạng của đồ thị', b: 'Đồ thị hàm số y = ax² + bx + c (a khác 0) là một đường parabol.\nNếu a > 0, parabol quay bề lõm lên trên. Nếu a < 0, bề lõm quay xuống dưới.'}, {h: 'Tìm đỉnh parabol', b: 'Hoành độ đỉnh: x = −b / (2a).\nThay x vừa tìm vào hàm số để có tung độ đỉnh.\nVí dụ: y = x² − 4x + 3 có đỉnh tại x = 2, y = −1.'}, {h: 'Vẽ đồ thị', b: 'Tìm đỉnh, vẽ trục đối xứng, lấy thêm hai điểm mỗi bên rồi nối thành đường cong trơn.'}]},
        {id: 2, class_date: d2, subject: 'Vật lí', title: 'Định luật Ôm cho toàn mạch', url: '', sections: [{h: 'Công thức', b: 'I = E / (R + r), trong đó E là suất điện động, R là điện trở mạch ngoài, r là điện trở trong của nguồn.'}, {h: 'Ví dụ', b: 'E = 6 V, R = 5 Ω, r = 1 Ω thì I = 6 / (5 + 1) = 1 A.'}]}],
      assignments: [
        {id: 1, class_date: d0, subject: 'Toán', title: 'Luyện tập parabol', instructions: 'Làm ra nháp trước khi chọn đáp án.', due_at: due, essay: false, questions: [{q: 'Parabol y = x² − 4x + 3 có đỉnh tại điểm nào?', options: ['(2; 1)', '(2; −1)', '(−2; −1)', '(4; 3)'], correct: 1, explain: 'x = −b/(2a) = 2, thay vào được y = 4 − 8 + 3 = −1.'}, {q: 'Đồ thị y = −x² + 2 quay bề lõm về phía nào?', options: ['Xuống dưới', 'Lên trên', 'Sang phải', 'Sang trái'], correct: 0, explain: 'a = −1 < 0 nên bề lõm quay xuống dưới.'}, {q: 'Trục đối xứng của y = 2x² + 8x là đường nào?', options: ['x = 2', 'x = 4', 'x = −2', 'x = −4'], correct: 2, explain: 'x = −8 / (2·2) = −2.'}]},
        {id: 2, class_date: d2, subject: 'Ngữ văn', title: 'Đoạn văn về mái trường', instructions: 'Viết khoảng 10 câu.', due_at: due + 2 * DAY, essay: true, questions: []}],
      asks: [{id: 2, uid: 's3', visibility: 'anon', body: 'Khi b = 0 thì đỉnh parabol nằm ở đâu ạ?', created_at: t - 7200e3, reply: null}, {id: 1, uid: 's6', visibility: 'named', body: 'Cô cho em hỏi mai có kiểm tra 15 phút không ạ?', created_at: t - DAY, reply: 'Mai chưa kiểm tra em nhé.'}],
      requests: [{id: 1, uid: 's5', kind: 'meet', body: 'Giờ ra chơi mai, em muốn hỏi cách vẽ đồ thị', ref_date: null, created_at: t - 5400e3, status: 'open', reply: ''}]};
  }
  const ss = (k, v) => { try { if (v === undefined) return sessionStorage.getItem(k) || ''; sessionStorage.setItem(k, v); } catch { return ''; } };
  let D; try { D = JSON.parse(localStorage.getItem(KEY)); } catch {} if (!D) D = seed();
  const save = () => { try { localStorage.setItem(KEY, JSON.stringify(D)); } catch {} };
  let role = ss('scai-demo-role');
  const J = (status, body) => new Response(JSON.stringify({ok: status < 400, ...body}), {status, headers: {'content-type': 'application/json'}});
  const E = (status, error) => J(status, {error}), nameOf = id => D.users.find(u => u.id === id)?.name || '';
  const who = () => { if (role.startsWith('s')) { const u = D.users.find(x => x.id === role); return u && {id: u.id, role: 'student', name: u.name, code: u.code, must_change: u.must_change}; } return role === 'gv' ? {id: 'gv', role: 'teacher', name: D.teacherName, code: 'co.lan', must_change: false} : ss('scai-demo-admin') ? {id: 'admin', role: 'admin', name: 'Quản trị viên', code: 'admin', must_change: false} : null; };
  const missed = id => (D.absent[id] || []).filter(d => !D.requests.some(r => r.uid === id && r.kind === 'attendance' && r.ref_date === d && r.status === 'accepted'));
  const pub = r => ({id: r.id, kind: r.kind, body: r.body, ref_date: r.ref_date, created_at: r.created_at, status: r.status, reply: r.reply});
  function studentHome(me) {
    const id = me.id;
    return J(200, {me, today: date(now()), now: now(), lessons: D.lessons.map(l => ({...l, marks: D.marks[l.id + ':' + id] || {}, note: D.notes[l.id + ':' + id] || ''})),
      assignments: D.assignments.map(a => { const m = D.subs[a.id + ':' + id] || null; return {...a, mine: m, questions: a.questions.map(q => m?.submitted_at ? q : {q: q.q, options: q.options})}; }),
      catchup: missed(id).map(d => ({class_date: d, done: !!D.catchup[id + d]})),
      asks: D.asks.filter(a => !a.hidden && (a.uid === id || a.visibility !== 'private')).map(a => ({id: a.id, body: a.body, created_at: a.created_at, reply: a.reply, visibility: a.visibility, mine: a.uid === id, name: a.uid === id || a.visibility === 'named' ? nameOf(a.uid) : null})),
      requests: D.requests.filter(r => r.uid === id).map(pub), materials: []});
  }
  function teacherHome(me) {
    const st = D.users.filter(u => u.account);
    return J(200, {me, today: date(now()), now: now(), size: st.length,
      lessons: D.lessons.map(l => { const m = st.map(u => D.marks[l.id + ':' + u.id]).filter(Boolean); return {...l, viewers: m.length, unclear: l.sections.map((_, i) => m.filter(x => x[i] === 0).length), notes: st.filter(u => D.notes[l.id + ':' + u.id]).map(u => ({name: u.name, note: D.notes[l.id + ':' + u.id]}))}; }),
      assignments: D.assignments.map(a => { const s = st.map(u => ({u, s: D.subs[a.id + ':' + u.id]})), ok = s.filter(x => x.s?.submitted_at); return {...a, submitted: ok.length, late: ok.filter(x => x.s.submitted_at > a.due_at).length, wrong: a.questions.map((q, i) => ok.filter(x => x.s.answers[i] !== q.correct).length), missing: s.filter(x => !x.s?.submitted_at).map(x => x.u.name)}; }),
      asks: D.asks.filter(a => !a.hidden).map(a => ({id: a.id, visibility: a.visibility, body: a.body, created_at: a.created_at, reply: a.reply, name: nameOf(a.uid)})),
      requests: D.requests.map(r => ({...pub(r), name: nameOf(r.uid)})),
      absences: st.flatMap(u => missed(u.id).map(d => ({name: u.name, student_id: u.id, parent: Object.keys(Z().links).some(k => k.endsWith(':parent' + u.id)), told: !!Z().told[u.id + d], class_date: d, done: !!D.catchup[u.id + d]}))),
      roster: D.users.map(u => ({student_id: u.id, name: u.name, account: u.account ? {id: u.id, code: u.code, name: u.name, student_id: u.id, active: true, must_change: u.must_change, locked: false} : null})),
      teachers: me.role === 'admin' ? D.teachers : null});
  }
  // Kênh thông báo giả lập: không gửi tin thật, tự liên kết 6 giây sau khi lấy mã hoặc gửi thư
  const Z = () => D.notify ||= {links: {'zalo:parents4': {at: now() - 5 * DAY}}, wait: {}, told: {}};
  function notify(m, act, b, me) {
    const z = Z(), t = now(), mine = me.role === 'student' ? me.id : 'staff', CH = [['zalo', 'Zalo', 'Bot Smart Class (demo)', null], ['telegram', 'Telegram', 'Smart Class (demo)', null], ['email', 'Email', 'Email', null]];
    for (const [k, w] of Object.entries(z.wait)) if (t > w.at) { z.links[k] = {...w, at: t}; delete z.wait[k]; }
    const shape = k => ({linked: !!z.links[k], last_ok: null, last_error: null});
    if (m === 'GET') return J(200, {channels: CH.map(([id, label, name, username]) => { const l = z.links[id + ':' + mine]; return {id, label, token: true, ready: true, name, username, mine: {...shape(id + ':' + mine), email: l?.email || null, attendance: l?.attendance !== false, alert: l?.alert !== false}}; }),
      ...(me.role === 'student' ? {} : {parents: D.users.map(u => ({student_id: u.id, name: u.name, links: Object.fromEntries(CH.map(([id]) => [id, shape(id + ':parent' + u.id)]))}))})});
    const k = b.channel + ':' + (act.startsWith('parent') ? 'parent' + b.student_id : mine);
    if (act === 'link' || act === 'parent-code') { z.wait[k] = {at: t + 6000, email: b.email}; return J(200, {channel: b.channel, email: b.email, code: 'DEMO-' + Math.random().toString(36).slice(2, 6).toUpperCase().padEnd(4, 'X'), expires: t + 15 * 60e3, url: null}); }
    if (act === 'choose' && z.links[k]) Object.assign(z.links[k], {attendance: b.attendance, alert: b.alert});
    if (act === 'unlink' || act === 'parent-unlink') delete z.links[k];
    if (act === 'absent') z.told[b.student_id + b.class_date] = true;
    return J(200, {});
  }
  function handle(m, path, q, b) {
    if (m === 'POST' && path === 'login') {
      if (b.role === 'teacher') { if (String(b.code).toLowerCase() !== 'co.lan' || b.password !== 'demo-1234') return E(401, 'Bản demo dùng tài khoản co.lan, mật khẩu demo-1234'); role = 'gv'; ss('scai-demo-admin', '1'); }
      else { const u = D.users.find(x => x.account && x.code === String(b.code).toUpperCase()); if (!u || b.password !== (u.pin || '482915')) return E(401, 'Bản demo dùng mã HS01 đến HS09, PIN 482915'); role = u.id; ss('scai-demo-admin', ''); }
      ss('scai-demo-role', role); return J(200, {me: who()});
    }
    if (m === 'POST' && path === 'logout') { role = ''; ss('scai-demo-role', ''); ss('scai-demo-admin', ''); return J(200, {}); }
    const me = who(); if (path === 'me') return J(200, {me: me || null}); if (!me) return E(401, 'Cần đăng nhập');
    const t = now(), hs = me.role === 'student';
    if (path === 'password') { if (!hs) return E(400, 'Bản demo không đổi mật khẩu giáo viên'); const u = D.users.find(x => x.id === me.id); if (b.current !== (u.pin || '482915')) return E(400, 'PIN hiện tại không đúng'); if (!/^\d{6}$/.test(b.next) || /^(\d)\1{5}$/.test(b.next) || '01234567890'.includes(b.next)) return E(400, 'PIN mới phải có 6 chữ số và không dễ đoán như 123456 hay 000000'); u.pin = b.next; u.must_change = false; return J(200, {me: who()}); }
    if (path === 'notify' || path.startsWith('notify/')) return notify(m, path.slice(7), b, me);
    if (path.startsWith('student/') !== hs) return E(403, 'Tài khoản này không có quyền');
    switch (path) {
      case 'student/home': return studentHome(me);
      case 'student/mark': (D.marks[b.lesson_id + ':' + me.id] ||= {})[b.pos] = b.understood ? 1 : 0; return J(200, {});
      case 'student/note': D.notes[b.lesson_id + ':' + me.id] = b.note; return J(200, {});
      case 'student/draft': case 'student/submit': {
        const a = D.assignments.find(x => x.id === b.assignment_id), k = b.assignment_id + ':' + me.id, sub = path.endsWith('submit'); if (!a) return E(404, 'Bài tập không còn nữa'); if (D.subs[k]?.submitted_at) return E(409, 'Bài này đã nộp rồi');
        const left = a.questions.filter((_, i) => b.answers?.[i] == null).length; if (sub && left) return E(400, `Còn ${left} câu chưa chọn`); if (sub && a.essay && !String(b.essay || '').trim()) return E(400, 'Em chưa viết phần tự luận');
        D.subs[k] = {answers: b.answers || {}, essay: b.essay || '', updated_at: t, submitted_at: sub ? t : null, score: sub ? a.questions.filter((x, i) => b.answers[i] === x.correct).length : null}; return J(200, {updated_at: t}); }
      case 'student/ask': if (!b.body) return E(400, 'Em chưa nhập câu hỏi'); D.asks.unshift({id: ++D.n, uid: me.id, visibility: b.visibility, body: b.body, created_at: t, reply: null}); return J(200, {});
      case 'student/request': D.requests.unshift({id: ++D.n, uid: me.id, kind: b.kind, body: b.body || '', ref_date: b.ref_date || null, created_at: t, status: 'open', reply: ''}); return J(200, {});
      case 'student/catchup': D.catchup[me.id + b.class_date] = b.done !== false; return J(200, {});
      case 'teacher/home': return teacherHome(me);
      case 'teacher/submissions': { const id = q.get('assignment_id'); return J(200, {submissions: D.users.map(u => ({name: u.name, ...D.subs[id + ':' + u.id]})).filter(s => s.submitted_at)}); }
      case 'teacher/lesson': D.lessons.unshift({id: ++D.n, class_date: b.class_date, subject: b.subject, title: b.title, url: /^https?:\/\//.test(b.url) ? b.url : '', sections: b.sections}); return J(200, {});
      case 'teacher/assignment': if (!b.questions.length && !b.essay) return E(400, 'Thêm ít nhất một câu trắc nghiệm hoặc phần tự luận'); if (b.questions.some(x => x.options.length < 2)) return E(400, 'Mỗi câu cần ít nhất 2 lựa chọn'); if (!(b.due_at > t)) return E(400, 'Hạn nộp phải ở sau thời điểm hiện tại'); D.assignments.unshift({...b, id: ++D.n}); return J(200, {});
      case 'teacher/delete-lesson': D.lessons = D.lessons.filter(x => x.id !== b.id); return J(200, {});
      case 'teacher/delete-assignment': D.assignments = D.assignments.filter(x => x.id !== b.id); return J(200, {});
      case 'teacher/reply': D.asks.find(x => x.id === b.id).reply = b.reply; return J(200, {});
      case 'teacher/hide-ask': D.asks.find(x => x.id === b.id).hidden = true; return J(200, {});
      case 'teacher/request': Object.assign(D.requests.find(x => x.id === b.id), {status: b.status, reply: b.reply || ''}); return J(200, {});
      case 'teacher/student-pin': { const u = D.users.find(x => x.id === b.student_id); Object.assign(u, {account: true, must_change: true, pin: String(100000 + Math.floor(Math.random() * 899999))}); return J(200, {code: u.code, name: u.name, pin: u.pin}); }
      case 'teacher/teacher-account': return E(400, 'Bản demo chỉ có sẵn một tài khoản giáo viên');
    }
    return E(404, 'Không tìm thấy API');
  }
  const realFetch = window.fetch.bind(window);
  window.fetch = async (input, init = {}) => {
    const url = new URL(typeof input === 'string' ? input : input.url, location.href), i = url.pathname.indexOf('/api/'); if (i < 0) return realFetch(input, init);
    let b = {}; try { b = JSON.parse(init.body || '{}'); } catch {}
    await new Promise(r => setTimeout(r, 80));
    const path = url.pathname.slice(i);
    if (path === '/api/auth/login') { role = ''; ss('scai-demo-role', ''); ss('scai-demo-admin', '1'); return J(200, {}); }
    const res = handle((init.method || 'GET').toUpperCase(), path.slice('/api/lms/'.length), url.searchParams, b); save(); return res;
  };
  document.getElementById('demo-reset')?.addEventListener('click', () => { for (const k of Object.keys(localStorage)) if (k.startsWith('scai-lms-') || k === KEY || k.startsWith('scai-demo-safety')) localStorage.removeItem(k); ss('scai-demo-role', ''); ss('scai-demo-admin', ''); location.href = location.pathname; });
})();
