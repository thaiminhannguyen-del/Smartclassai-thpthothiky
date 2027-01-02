/* Học tại nhà, đợt 1: tài khoản học sinh/giáo viên và API /api/lms/*.
   Quyền luôn kiểm tra ở máy chủ. Học sinh chỉ nhận dữ liệu của mình và nội dung chung của lớp;
   đáp án chỉ gửi xuống sau khi em đã nộp bài. */
import {handleNotify, notify, parentLinks, sentAbsences} from './notify.js';
const COOKIE = 'lhtm_user';
const TTL = {student: 60 * 60e3, teacher: 8 * 3600e3};   // tự đăng xuất khi không dùng
const LOCK_AFTER = 5, LOCK_MS = 15 * 60e3, IP_FAILS = 40, DAY = 86400e3;
// Mỗi lượt gọi tốn hạn mức máy chủ, nên số vòng băm vừa phải; chống dò PIN dựa vào khóa tài khoản.
const ITERATIONS = 15000, MAX_BYTES = 40000;
const hex = b => [...new Uint8Array(b)].map(x => x.toString(16).padStart(2, '0')).join('');
const unhex = s => Uint8Array.from(s.match(/../g) || [], x => parseInt(x, 16));
const text = (x, max) => typeof x === 'string' ? x.trim().slice(0, max) : '';
const rows = async s => (await s.all()).results || [];
const changes = r => r?.meta?.changes ?? r?.changes ?? 0;
const intId = x => Number.isInteger(x) && x > 0 ? x : null;

async function derive(secret, salt, iterations) {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), 'PBKDF2', false, ['deriveBits']);
  return hex(await crypto.subtle.deriveBits({name: 'PBKDF2', hash: 'SHA-256', salt, iterations}, key, 256));
}
async function hashSecret(secret) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  return `pbkdf2$${ITERATIONS}$${hex(salt)}$${await derive(secret, salt, ITERATIONS)}`;
}
async function verifySecret(secret, stored) {
  const [, it, salt, want] = String(stored).split('$');
  const got = await derive(secret, unhex(salt), Number(it));
  let diff = got.length ^ want.length;
  for (let i = 0; i < got.length; i++) diff |= got.charCodeAt(i) ^ want.charCodeAt(i);
  return diff === 0;
}
const DUMMY = `pbkdf2$${ITERATIONS}$${'00'.repeat(16)}$${'00'.repeat(32)}`;
const weakPin = p => /^(\d)\1{5}$/.test(p) || '01234567890'.includes(p) || '09876543210'.includes(p);
function randomPin() {
  for (;;) {
    const n = crypto.getRandomValues(new Uint32Array(1))[0];
    if (n >= 4294000000) continue; // bỏ phần dư để mọi PIN có xác suất như nhau
    const pin = String(n % 1000000).padStart(6, '0');
    if (!weakPin(pin)) return pin;
  }
}
const clearCookie = name => `${name}=; HttpOnly; Secure; SameSite=Strict; Path=/; Max-Age=0`;
const userToken = request => (/(?:^|;\s*)lhtm_user=([0-9a-f]{64})(?:;|$)/.exec(request.headers.get('cookie') || '') || [])[1] || null;

/* ctx = hàm dùng chung từ index.js: CLASS, respond, error, sameOrigin, sha, now, today, validDate, logAction */
export async function lmsUser(request, env, ctx) {
  const token = userToken(request);
  if (!token) return null;
  const hash = await ctx.sha(token), t = ctx.now();
  const u = await env.DB.prepare(`SELECT u.id,u.role,u.code,u.name,u.student_id,u.must_change,s.expires_at FROM lms_sessions s
    JOIN lms_users u ON u.id=s.user_id WHERE s.token_hash=? AND s.expires_at>? AND u.active=1`).bind(hash, t).first();
  if (!u) return null;
  // Gia hạn khi còn dùng; mỗi 5 phút ghi một lần để tiết kiệm lượt ghi D1
  if (u.expires_at - t < TTL[u.role] - 5 * 60e3) await env.DB.prepare('UPDATE lms_sessions SET expires_at=? WHERE token_hash=?').bind(t + TTL[u.role], hash).run();
  return u;
}
export async function endLmsSession(request, env, ctx) {
  const token = userToken(request);
  if (!token) return null;
  await env.DB.prepare('DELETE FROM lms_sessions WHERE token_hash=?').bind(await ctx.sha(token)).run();
  return clearCookie(COOKIE);
}
async function readBody(request) {
  if (!(request.headers.get('content-type') || '').toLowerCase().startsWith('application/json')) throw new Error('JSON_REQUIRED');
  if (Number(request.headers.get('content-length') || 0) > MAX_BYTES) throw new Error('BODY_TOO_LARGE');
  const raw = await request.text();
  if (new TextEncoder().encode(raw).length > MAX_BYTES) throw new Error('BODY_TOO_LARGE');
  const b = JSON.parse(raw);
  if (!b || typeof b !== 'object' || Array.isArray(b)) throw new Error('INVALID_OBJECT');
  return b;
}

async function login(request, env, ctx, b) {
  const {error, now} = ctx, t = now(), role = b.role === 'teacher' ? 'teacher' : 'student';
  const code = text(b.code, 40), secret = typeof b.password === 'string' ? b.password : '';
  if (!code || !secret || secret.length > 200) return error(400, 'Nhập đủ mã và PIN hoặc mật khẩu');
  const ipKey = await ctx.sha('lms:ip:' + (request.headers.get('cf-connecting-ip') || 'unknown'));
  const ip = await env.DB.prepare('SELECT count,window_start FROM login_attempts WHERE client_key=?').bind(ipKey).first();
  const fresh = !ip || t - ip.window_start > LOCK_MS;
  if (!fresh && ip.count >= IP_FAILS) return error(429, 'Có quá nhiều lần đăng nhập sai. Thử lại sau 15 phút');
  const wrong = async () => {
    await env.DB.prepare(`INSERT INTO login_attempts(client_key,count,window_start) VALUES(?,1,?) ON CONFLICT(client_key) DO UPDATE SET
      count=CASE WHEN ?-window_start>? THEN 1 ELSE count+1 END, window_start=CASE WHEN ?-window_start>? THEN ? ELSE window_start END`).bind(ipKey, t, t, LOCK_MS, t, LOCK_MS, t).run();
    return error(401, role === 'student' ? 'Mã học sinh hoặc PIN không đúng' : 'Tên đăng nhập hoặc mật khẩu không đúng');
  };
  const u = await env.DB.prepare('SELECT * FROM lms_users WHERE code=? AND role=? AND active=1').bind(code, role).first();
  if (!u) { await verifySecret(secret, DUMMY); return wrong(); }
  await env.DB.prepare('UPDATE lms_users SET fails=0,locked_until=0 WHERE id=? AND locked_until>0 AND locked_until<=?').bind(u.id, t).run();
  // Giữ chỗ lượt thử TRƯỚC khi so khớp, để nhiều yêu cầu gửi cùng lúc cũng không vượt quá 5 lần
  const slot = await env.DB.prepare('UPDATE lms_users SET fails=fails+1,locked_until=CASE WHEN fails+1>=? THEN ? ELSE 0 END WHERE id=? AND fails<?').bind(LOCK_AFTER, t + LOCK_MS, u.id, LOCK_AFTER).run();
  if (!changes(slot)) return error(429, 'Tài khoản tạm khóa 15 phút vì nhập sai 5 lần. Giáo viên có thể cấp lại PIN');
  if (!await verifySecret(secret, u.pass_hash)) return wrong();
  await env.DB.prepare('UPDATE lms_users SET fails=0,locked_until=0 WHERE id=?').bind(u.id).run();
  await env.DB.prepare('DELETE FROM lms_sessions WHERE expires_at<=?').bind(t).run();
  const token = hex(crypto.getRandomValues(new Uint8Array(32)));
  await env.DB.prepare('INSERT INTO lms_sessions(token_hash,user_id,expires_at) VALUES(?,?,?)').bind(await ctx.sha(token), u.id, t + TTL[role]).run();
  const res = ctx.respond({ok: true, me: publicMe(u)});
  // Cookie phiên trình duyệt: đóng trình duyệt là hết. Máy dùng chung không giữ lại quyền quản trị cũ.
  res.headers.append('set-cookie', `${COOKIE}=${token}; HttpOnly; Secure; SameSite=Strict; Path=/`);
  const oldAdmin = await ctx.endAdminSession(request, env);
  if (oldAdmin) res.headers.append('set-cookie', oldAdmin);
  return res;
}
const publicMe = u => ({id: u.id, role: u.role, name: u.name, code: u.code, must_change: !!u.must_change});

async function changePassword(env, ctx, u, b, request) {
  const next = typeof b.next === 'string' ? b.next : '';
  if (u.role === 'student' && (!/^\d{6}$/.test(next) || weakPin(next))) return ctx.error(400, 'PIN mới phải có 6 chữ số và không dễ đoán như 123456 hay 000000');
  if (u.role === 'teacher' && (next.length < 8 || next.length > 200)) return ctx.error(400, 'Mật khẩu mới phải có ít nhất 8 ký tự');
  const row = await env.DB.prepare('SELECT pass_hash FROM lms_users WHERE id=?').bind(u.id).first();
  if (typeof b.current !== 'string' || b.current.length > 200 || !await verifySecret(b.current, row.pass_hash)) return ctx.error(400, 'PIN hoặc mật khẩu hiện tại không đúng');
  if (next === b.current) return ctx.error(400, 'Mã mới phải khác mã hiện tại');
  await env.DB.prepare('UPDATE lms_users SET pass_hash=?,must_change=0 WHERE id=?').bind(await hashSecret(next), u.id).run();
  await env.DB.prepare('DELETE FROM lms_sessions WHERE user_id=? AND token_hash<>?').bind(u.id, await ctx.sha(userToken(request))).run();
  return ctx.respond({ok: true, me: publicMe({...u, must_change: 0})});
}

/* ---------- Buổi vắng: lấy từ phiên điểm danh AI/RFID đã kết thúc ---------- */
async function absences(env, ctx, days) {
  const from = ctx.today(ctx.now() - days * DAY);
  const presence = await rows(env.DB.prepare(`SELECT DISTINCT s.class_date,p.student_id FROM attendance_sessions s
    JOIN attendance_presence p ON p.session_id=s.id WHERE s.ended_at IS NOT NULL AND s.class_date>=?`).bind(from));
  // Ngày không có ai được điểm danh là phiên thử, không tính vắng cả lớp
  const byDate = new Map();
  for (const r of presence) (byDate.get(r.class_date) || byDate.set(r.class_date, new Set()).get(r.class_date)).add(r.student_id);
  const excused = new Set((await rows(env.DB.prepare("SELECT user_id,ref_date FROM lms_requests WHERE kind='attendance' AND status='accepted' AND ref_date>=?").bind(from))).map(r => r.user_id + r.ref_date));
  return u => ctx.CLASS.some(s => s[0] === u.student_id) ? [...byDate].filter(([d, set]) => !set.has(u.student_id) && !excused.has(u.id + d)).map(([d]) => d).sort().reverse() : [];
}
const lessonOut = r => ({id: r.id, class_date: r.class_date, subject: r.subject, title: r.title, url: r.url, sections: JSON.parse(r.sections_json)});

async function studentHome(env, ctx, u) {
  const missed = (await absences(env, ctx, 30))(u), oldest = missed.at(-1) || '9999';
  const lessons = await rows(env.DB.prepare('SELECT * FROM lms_lessons WHERE class_date<=? AND (class_date>=? OR id IN (SELECT id FROM lms_lessons ORDER BY class_date DESC,id DESC LIMIT 20)) ORDER BY class_date DESC,id DESC LIMIT 80').bind(ctx.today(), oldest));
  const marks = await rows(env.DB.prepare('SELECT lesson_id,pos,understood FROM lms_marks WHERE user_id=?').bind(u.id));
  const notes = new Map((await rows(env.DB.prepare('SELECT lesson_id,note FROM lms_notes WHERE user_id=?').bind(u.id))).map(r => [r.lesson_id, r.note]));
  const assignments = await rows(env.DB.prepare('SELECT * FROM lms_assignments WHERE class_date>=? OR id IN (SELECT id FROM lms_assignments ORDER BY id DESC LIMIT 30) ORDER BY due_at DESC LIMIT 80').bind(oldest));
  const subs = new Map((await rows(env.DB.prepare('SELECT * FROM lms_submissions WHERE user_id=?').bind(u.id))).map(r => [r.assignment_id, r]));
  const done = new Set((await rows(env.DB.prepare('SELECT class_date FROM lms_catchup WHERE user_id=?').bind(u.id))).map(r => r.class_date));
  const asks = await rows(env.DB.prepare(`SELECT a.id,a.user_id,a.visibility,a.body,a.created_at,a.reply,u.name FROM lms_asks a JOIN lms_users u ON u.id=a.user_id
    WHERE a.hidden=0 AND (a.user_id=? OR a.visibility<>'private') ORDER BY a.id DESC LIMIT 50`).bind(u.id));
  const requests = await rows(env.DB.prepare('SELECT id,kind,body,ref_date,created_at,status,reply FROM lms_requests WHERE user_id=? ORDER BY id DESC LIMIT 20').bind(u.id));
  const materials = await rows(env.DB.prepare('SELECT title,subject,kind,url,body FROM materials ORDER BY created_at DESC LIMIT 10'));
  return ctx.respond({ok: true, me: publicMe(u), today: ctx.today(), now: ctx.now(),
    lessons: lessons.map(l => ({...lessonOut(l), marks: Object.fromEntries(marks.filter(m => m.lesson_id === l.id).map(m => [m.pos, m.understood])), note: notes.get(l.id) || ''})),
    assignments: assignments.map(a => {
      const s = subs.get(a.id), sent = !!s?.submitted_at;
      return {id: a.id, class_date: a.class_date, subject: a.subject, title: a.title, instructions: a.instructions, due_at: a.due_at, essay: !!a.essay,
        questions: JSON.parse(a.questions_json).map(q => sent ? q : {q: q.q, options: q.options}),
        mine: s ? {answers: JSON.parse(s.answers_json), essay: s.essay, updated_at: s.updated_at, submitted_at: s.submitted_at, score: s.score} : null};
    }),
    catchup: missed.map(d => ({class_date: d, done: done.has(d)})),
    // Câu hỏi ẩn tên: các bạn không nhận được tên người gửi, kể cả trong dữ liệu API
    asks: asks.map(a => ({id: a.id, body: a.body, created_at: a.created_at, reply: a.reply, visibility: a.visibility, mine: a.user_id === u.id, name: a.user_id === u.id ? u.name : a.visibility === 'named' ? a.name : null})),
    requests, materials});
}
function cleanAnswers(input, questions) {
  const out = {};
  if (input && typeof input === 'object') questions.forEach((q, i) => { const v = input[i]; if (Number.isInteger(v) && v >= 0 && v < q.options.length) out[i] = v; });
  return out;
}
async function saveWork(env, ctx, u, b, submit) {
  const id = intId(b.assignment_id), a = id && await env.DB.prepare('SELECT * FROM lms_assignments WHERE id=?').bind(id).first();
  if (!a) return ctx.error(404, 'Bài tập không còn nữa');
  const qs = JSON.parse(a.questions_json), ans = cleanAnswers(b.answers, qs), essay = a.essay ? String(typeof b.essay === 'string' ? b.essay : '').slice(0, 8000) : '', t = ctx.now();
  if (submit && Object.keys(ans).length < qs.length) return ctx.error(400, `Còn ${qs.length - Object.keys(ans).length} câu chưa chọn`);
  if (submit && a.essay && !essay.trim()) return ctx.error(400, 'Em chưa viết phần tự luận');
  const score = submit ? qs.filter((q, i) => ans[i] === q.correct).length : null;
  const r = await env.DB.prepare(`INSERT INTO lms_submissions(assignment_id,user_id,answers_json,essay,updated_at,submitted_at,score) VALUES(?,?,?,?,?,?,?)
    ON CONFLICT(assignment_id,user_id) DO UPDATE SET answers_json=excluded.answers_json,essay=excluded.essay,updated_at=excluded.updated_at,submitted_at=excluded.submitted_at,score=excluded.score
    WHERE lms_submissions.submitted_at IS NULL`).bind(id, u.id, JSON.stringify(ans), essay, t, submit ? t : null, score).run();
  if (!changes(r)) return ctx.error(409, 'Bài này đã nộp rồi');
  return ctx.respond({ok: true, updated_at: t, score});
}
async function studentPost(path, env, ctx, u, b) {
  const {respond, error, now} = ctx, t = now();
  if (path === 'mark' || path === 'note') {
    const id = intId(b.lesson_id), l = id && await env.DB.prepare('SELECT sections_json FROM lms_lessons WHERE id=?').bind(id).first();
    if (!l) return error(404, 'Bài học không còn nữa');
    if (path === 'note') {
      const note = text(b.note, 500);
      if (note) await env.DB.prepare('INSERT INTO lms_notes(lesson_id,user_id,note,ts) VALUES(?,?,?,?) ON CONFLICT(lesson_id,user_id) DO UPDATE SET note=excluded.note,ts=excluded.ts').bind(id, u.id, note, t).run();
      else await env.DB.prepare('DELETE FROM lms_notes WHERE lesson_id=? AND user_id=?').bind(id, u.id).run();
      return respond({ok: true});
    }
    if (!Number.isInteger(b.pos) || b.pos < 0 || b.pos >= JSON.parse(l.sections_json).length || typeof b.understood !== 'boolean') return error(400, 'Phần bài học không hợp lệ');
    await env.DB.prepare('INSERT INTO lms_marks(lesson_id,user_id,pos,understood,ts) VALUES(?,?,?,?,?) ON CONFLICT(lesson_id,user_id,pos) DO UPDATE SET understood=excluded.understood,ts=excluded.ts').bind(id, u.id, b.pos, b.understood ? 1 : 0, t).run();
    return respond({ok: true});
  }
  if (path === 'draft') return saveWork(env, ctx, u, b, false);
  if (path === 'submit') return saveWork(env, ctx, u, b, true);
  if (path === 'ask' || path === 'request') {
    const table = path === 'ask' ? 'lms_asks' : 'lms_requests';
    const n = await env.DB.prepare(`SELECT COUNT(*) AS n FROM ${table} WHERE user_id=? AND created_at>?`).bind(u.id, t - DAY).first();
    if (n.n >= 20) return error(429, 'Hôm nay em đã gửi đủ 20 lần, mai gửi tiếp nhé');
    const body = text(b.body, 1000);
    if (path === 'ask') {
      if (!body || !['named', 'anon', 'private'].includes(b.visibility)) return error(400, 'Em chưa nhập câu hỏi');
      await env.DB.prepare('INSERT INTO lms_asks(user_id,visibility,body,created_at) VALUES(?,?,?,?)').bind(u.id, b.visibility, body, t).run();
      return respond({ok: true});
    }
    if (!['meet', 'attendance'].includes(b.kind)) return error(400, 'Yêu cầu không hợp lệ');
    if (b.kind === 'meet' && !body) return error(400, 'Em ghi thời gian và nội dung muốn gặp nhé');
    if (b.kind === 'attendance') {
      if (!(await absences(env, ctx, 30))(u).includes(b.ref_date)) return error(400, 'Buổi này không ghi em vắng');
      if (await env.DB.prepare("SELECT 1 AS x FROM lms_requests WHERE user_id=? AND kind='attendance' AND ref_date=?").bind(u.id, b.ref_date).first()) return error(409, 'Em đã báo buổi này rồi');
    }
    await env.DB.prepare('INSERT INTO lms_requests(user_id,kind,body,ref_date,created_at) VALUES(?,?,?,?,?)').bind(u.id, b.kind, body, b.kind === 'attendance' ? b.ref_date : null, t).run();
    return respond({ok: true});
  }
  if (path === 'catchup') {
    if (!(await absences(env, ctx, 30))(u).includes(b.class_date)) return error(400, 'Buổi này không ghi em vắng');
    if (b.done === false) await env.DB.prepare('DELETE FROM lms_catchup WHERE user_id=? AND class_date=?').bind(u.id, b.class_date).run();
    else await env.DB.prepare('INSERT OR IGNORE INTO lms_catchup(user_id,class_date,done_at) VALUES(?,?,?)').bind(u.id, b.class_date, t).run();
    return respond({ok: true});
  }
  return error(404, 'Không tìm thấy API');
}

/* ---------- Giáo viên ---------- */
async function teacherHome(env, ctx, who) {
  const users = await rows(env.DB.prepare('SELECT id,role,code,name,student_id,active,must_change,locked_until FROM lms_users ORDER BY code'));
  const students = users.filter(u => u.role === 'student' && u.active), nameOf = new Map(users.map(u => [u.id, u.name]));
  const active = new Set(students.map(s => s.id));
  const lessons = await rows(env.DB.prepare('SELECT * FROM lms_lessons ORDER BY class_date DESC,id DESC LIMIT 15'));
  const marks = await rows(env.DB.prepare('SELECT lesson_id,user_id,pos,understood FROM lms_marks WHERE lesson_id IN (SELECT id FROM lms_lessons ORDER BY class_date DESC,id DESC LIMIT 15)'));
  const notes = await rows(env.DB.prepare('SELECT lesson_id,user_id,note FROM lms_notes WHERE lesson_id IN (SELECT id FROM lms_lessons ORDER BY class_date DESC,id DESC LIMIT 15)'));
  const assignments = await rows(env.DB.prepare('SELECT * FROM lms_assignments ORDER BY id DESC LIMIT 15'));
  const subs = await rows(env.DB.prepare('SELECT assignment_id,user_id,answers_json,submitted_at,score FROM lms_submissions WHERE submitted_at IS NOT NULL AND assignment_id IN (SELECT id FROM lms_assignments ORDER BY id DESC LIMIT 15)'));
  const asks = await rows(env.DB.prepare('SELECT id,user_id,visibility,body,created_at,reply FROM lms_asks WHERE hidden=0 ORDER BY (reply IS NOT NULL),id DESC LIMIT 60'));
  const requests = await rows(env.DB.prepare("SELECT id,user_id,kind,body,ref_date,created_at,status,reply FROM lms_requests ORDER BY (status<>'open'),id DESC LIMIT 60"));
  const done = new Set((await rows(env.DB.prepare('SELECT user_id,class_date FROM lms_catchup'))).map(r => r.user_id + r.class_date));
  const missed = await absences(env, ctx, 14), parents = await parentLinks(env), told = await sentAbsences(env);
  const account = u => ({id: u.id, code: u.code, name: u.name, student_id: u.student_id, active: !!u.active, must_change: !!u.must_change, locked: u.locked_until > ctx.now()});
  return ctx.respond({ok: true, me: who, today: ctx.today(), now: ctx.now(), size: students.length,
    lessons: lessons.map(l => {
      const m = marks.filter(x => x.lesson_id === l.id && active.has(x.user_id)), out = lessonOut(l);
      return {...out, viewers: new Set(m.map(x => x.user_id)).size, unclear: out.sections.map((_, i) => m.filter(x => x.pos === i && !x.understood).length),
        notes: notes.filter(x => x.lesson_id === l.id).map(x => ({name: nameOf.get(x.user_id) || '', note: x.note}))};
    }),
    assignments: assignments.map(a => {
      const qs = JSON.parse(a.questions_json), s = subs.filter(x => x.assignment_id === a.id && active.has(x.user_id)), sent = new Set(s.map(x => x.user_id)), ans = s.map(x => JSON.parse(x.answers_json));
      return {id: a.id, class_date: a.class_date, subject: a.subject, title: a.title, due_at: a.due_at, essay: !!a.essay, questions: qs, submitted: s.length, late: s.filter(x => x.submitted_at > a.due_at).length,
        wrong: qs.map((q, i) => ans.filter(x => x[i] !== q.correct).length), missing: students.filter(x => !sent.has(x.id)).map(x => x.name)};
    }),
    asks: asks.map(a => ({id: a.id, visibility: a.visibility, body: a.body, created_at: a.created_at, reply: a.reply, name: nameOf.get(a.user_id) || ''})),
    requests: requests.map(({user_id, ...r}) => ({...r, name: nameOf.get(user_id) || ''})),
    absences: students.flatMap(u => missed(u).map(d => ({name: u.name, student_id: u.student_id, class_date: d, done: done.has(u.id + d), parent: parents.has(u.student_id), told: told.has(`absent:${u.student_id}:${d}`)}))).sort((a, b) => b.class_date.localeCompare(a.class_date)),
    roster: ctx.CLASS.map(([sid, name]) => { const u = users.find(x => x.student_id === sid); return {student_id: sid, name, account: u ? account(u) : null}; }),
    teachers: who.role === 'admin' ? users.filter(u => u.role === 'teacher').map(account) : null});
}
async function teacherPost(path, env, ctx, who, b) {
  const {respond, error, now, today, validDate, logAction} = ctx, t = now(), by = who.name;
  if (path === 'lesson' || path === 'assignment') {
    const title = text(b.title, 120), subject = text(b.subject, 40), date = b.class_date === undefined ? today() : b.class_date;
    if (!title || !subject) return error(400, 'Nhập đủ tên bài và môn học');
    if (!validDate(date)) return error(400, 'Ngày học không hợp lệ');
    if (path === 'lesson') {
      const sections = (Array.isArray(b.sections) ? b.sections : []).slice(0, 12).map(s => ({h: text(s?.h, 120), b: text(s?.b, 3000)}));
      if (!sections.length || sections.some(s => !s.h || !s.b)) return error(400, 'Mỗi phần bài học cần có tiêu đề và nội dung');
      let url = '';
      if (text(b.url, 500)) { try { const x = new URL(b.url.trim()); if (!['http:', 'https:'].includes(x.protocol) || x.username || x.password) throw 0; url = x.href; } catch { return error(400, 'Đường link phải bắt đầu bằng http hoặc https'); } }
      await env.DB.prepare('INSERT INTO lms_lessons(class_date,subject,title,url,sections_json,created_by,created_at) VALUES(?,?,?,?,?,?,?)').bind(date, subject, title, url, JSON.stringify(sections), by, t).run();
    } else {
      const qs = (Array.isArray(b.questions) ? b.questions : []).slice(0, 30).map(q => ({q: text(q?.q, 600), options: (Array.isArray(q?.options) ? q.options : []).slice(0, 4).map(o => text(o, 300)), correct: q?.correct, explain: text(q?.explain, 600)}));
      if (qs.some(q => !q.q || q.options.length < 2 || q.options.some(o => !o) || !Number.isInteger(q.correct) || q.correct < 0 || q.correct >= q.options.length)) return error(400, 'Mỗi câu cần có nội dung, ít nhất 2 lựa chọn và đáp án đúng');
      if (!qs.length && b.essay !== true) return error(400, 'Thêm ít nhất một câu trắc nghiệm hoặc phần tự luận');
      if (!Number.isInteger(b.due_at) || b.due_at < t || b.due_at > t + 366 * DAY) return error(400, 'Hạn nộp phải ở sau thời điểm hiện tại');
      await env.DB.prepare('INSERT INTO lms_assignments(class_date,subject,title,instructions,due_at,questions_json,essay,created_by,created_at) VALUES(?,?,?,?,?,?,?,?,?)').bind(date, subject, title, text(b.instructions, 2000), b.due_at, JSON.stringify(qs), b.essay === true ? 1 : 0, by, t).run();
      const vn = new Date(b.due_at + 7 * 3600e3).toISOString();
      await notify(env, 'students', `Smart Class AI: có bài tập mới, ${subject}: ${title}. Hạn nộp ${vn.slice(11, 16)} ngày ${vn.slice(8, 10)}/${vn.slice(5, 7)}. Mở web để làm bài.`, {now: t, subject: `Bài tập mới: ${title}`});
    }
    await logAction(env, `${path === 'lesson' ? 'Đăng bài học' : 'Giao bài tập'}: ${title}`, null, 'Đã đăng cho lớp', by);
    return respond({ok: true});
  }
  if (path === 'delete-lesson' || path === 'delete-assignment') {
    const id = intId(b.id), lesson = path === 'delete-lesson';
    if (!id) return error(400, 'Thiếu mã bài');
    for (const q of lesson ? ['DELETE FROM lms_marks WHERE lesson_id=?', 'DELETE FROM lms_notes WHERE lesson_id=?', 'DELETE FROM lms_lessons WHERE id=?'] : ['DELETE FROM lms_submissions WHERE assignment_id=?', 'DELETE FROM lms_assignments WHERE id=?']) await env.DB.prepare(q).bind(id).run();
    await logAction(env, `${lesson ? 'Xóa bài học' : 'Xóa bài tập'} #${id}`, null, 'Đã xóa', by);
    return respond({ok: true});
  }
  if (path === 'reply' || path === 'hide-ask') {
    const id = intId(b.id), reply = text(b.reply, 1000);
    if (!id || (path === 'reply' && !reply)) return error(400, 'Chưa nhập câu trả lời');
    const r = path === 'reply' ? await env.DB.prepare('UPDATE lms_asks SET reply=?,replied_at=? WHERE id=?').bind(reply, t, id).run() : await env.DB.prepare('UPDATE lms_asks SET hidden=1 WHERE id=?').bind(id).run();
    if (!changes(r)) return error(404, 'Không tìm thấy câu hỏi');
    if (path === 'reply') await notify(env, {student: (await env.DB.prepare('SELECT user_id FROM lms_asks WHERE id=?').bind(id).first()).user_id}, 'Smart Class AI: giáo viên đã trả lời câu hỏi của em. Mở web, mục Hỏi, để xem.', {now: t, subject: 'Giáo viên đã trả lời câu hỏi của em'});
    return respond({ok: true});
  }
  if (path === 'request') {
    if (!intId(b.id) || !['accepted', 'rejected'].includes(b.status)) return error(400, 'Yêu cầu không hợp lệ');
    const r = await env.DB.prepare('UPDATE lms_requests SET status=?,reply=? WHERE id=?').bind(b.status, text(b.reply, 500), b.id).run();
    return changes(r) ? respond({ok: true}) : error(404, 'Không tìm thấy yêu cầu');
  }
  if (path === 'student-pin') {
    // Mỗi lượt một em: băm PIN tốn CPU, và PIN chỉ hiện đúng một lần
    const i = ctx.CLASS.findIndex(s => s[0] === b.student_id);
    if (i < 0) return error(404, 'Không có học sinh này trong danh sách lớp');
    const [sid, name] = ctx.CLASS[i], code = 'HS' + String(i + 1).padStart(2, '0'), pin = randomPin();
    const old = await env.DB.prepare('SELECT id FROM lms_users WHERE student_id=?').bind(sid).first();
    if (old && b.reset !== true) return error(409, 'Em này đã có tài khoản');
    await setAccount(env, ctx, old?.id, {role: 'student', code, name, sid, secret: pin});
    await logAction(env, `${old ? 'Cấp lại' : 'Cấp'} PIN cho ${code}`, null, 'Đã cấp', by);
    return respond({ok: true, code, name, pin});
  }
  if (path === 'teacher-account') {
    if (who.role !== 'admin') return error(403, 'Chỉ quản trị viên được quản lý tài khoản giáo viên');
    const code = text(b.code, 30).toLowerCase(), name = text(b.name, 60), old = await env.DB.prepare('SELECT id,role,name FROM lms_users WHERE code=?').bind(code).first();
    if (b.action === 'disable') {
      if (old?.role !== 'teacher') return error(404, 'Không tìm thấy tài khoản');
      await env.DB.prepare('UPDATE lms_users SET active=0 WHERE id=?').bind(old.id).run();
      await env.DB.prepare('DELETE FROM lms_sessions WHERE user_id=?').bind(old.id).run();
      await logAction(env, `Khóa tài khoản giáo viên ${code}`, null, 'Đã khóa', by);
      return respond({ok: true});
    }
    if (!/^[a-z0-9._-]{3,30}$/.test(code) || code === 'admin' || /^hs\d+$/.test(code)) return error(400, 'Tên đăng nhập gồm 3 đến 30 chữ thường không dấu hoặc số, khác admin và mã học sinh');
    if (b.action === 'create' ? old : old?.role !== 'teacher') return error(409, b.action === 'create' ? 'Tên đăng nhập đã có' : 'Không tìm thấy tài khoản');
    if (!old && !name) return error(400, 'Nhập tên giáo viên');
    const password = hex(crypto.getRandomValues(new Uint8Array(6)));
    await setAccount(env, ctx, old?.id, {role: 'teacher', code, name: old?.name || name, sid: null, secret: password});
    await logAction(env, `${old ? 'Cấp lại mật khẩu' : 'Tạo tài khoản'} giáo viên ${code}`, null, 'Đã cấp', by);
    return respond({ok: true, code, name: old?.name || name, pin: password});
  }
  return error(404, 'Không tìm thấy API');
}
async function setAccount(env, ctx, id, {role, code, name, sid, secret}) {
  const hash = await hashSecret(secret);
  if (id) {
    await env.DB.prepare('UPDATE lms_users SET pass_hash=?,must_change=1,active=1,fails=0,locked_until=0 WHERE id=?').bind(hash, id).run();
    await env.DB.prepare('DELETE FROM lms_sessions WHERE user_id=?').bind(id).run();
  } else await env.DB.prepare('INSERT INTO lms_users(id,role,code,name,student_id,pass_hash,created_at) VALUES(?,?,?,?,?,?,?)').bind(crypto.randomUUID(), role, code, name, sid, hash, ctx.now()).run();
}
async function submissions(env, ctx, id) {
  const list = await rows(env.DB.prepare('SELECT u.name,s.essay,s.score,s.submitted_at FROM lms_submissions s JOIN lms_users u ON u.id=s.user_id WHERE s.assignment_id=? AND s.submitted_at IS NOT NULL ORDER BY u.code').bind(id));
  return ctx.respond({ok: true, submissions: list});
}

export async function handleLms(request, env, url, ctx) {
  const {respond, error} = ctx, method = request.method, path = url.pathname.slice('/api/lms/'.length);
  if (method !== 'GET' && method !== 'POST') return error(405, 'Phương thức không hợp lệ');
  if (method === 'POST' && !ctx.sameOrigin(request)) return error(403, 'Nguồn gửi không hợp lệ');
  if (method === 'POST' && path === 'login') return login(request, env, ctx, await readBody(request));
  if (method === 'POST' && path === 'logout') {
    const res = respond({ok: true});
    for (const c of [await endLmsSession(request, env, ctx), await ctx.endAdminSession(request, env)]) if (c) res.headers.append('set-cookie', c);
    return res;
  }
  // Tài khoản học sinh luôn chỉ có quyền học sinh, kể cả khi trình duyệt còn cookie quản trị cũ
  const u = await lmsUser(request, env, ctx);
  const who = u ? publicMe(u) : await ctx.isAdmin(request, env) ? {id: 'admin', role: 'admin', name: ctx.ADMIN_NAME, code: 'admin', must_change: false} : null;
  if (method === 'GET' && path === 'me') return respond({ok: true, me: who});
  if (!who) return error(401, 'Cần đăng nhập');
  if (method === 'POST' && path === 'password') return u ? changePassword(env, ctx, u, await readBody(request), request) : error(400, 'Mật khẩu quản trị đổi ở biến ADMIN_PASSWORD trên Netlify');
  if (who.must_change) return error(403, 'Cần đổi PIN hoặc mật khẩu trước khi dùng');
  const [area, action] = path.split('/');
  if (area === 'notify') {
    const missedOf = async sid => (await absences(env, ctx, 14))(await env.DB.prepare('SELECT id,student_id FROM lms_users WHERE student_id=?').bind(sid).first() || {id: '', student_id: sid});
    return handleNotify(action, method, env, ctx, who, url, method === 'POST' ? await readBody(request) : {}, missedOf);
  }
  if (area === 'student') {
    if (who.role !== 'student') return error(403, 'Mục này dành cho học sinh');
    if (method === 'GET') return action === 'home' ? studentHome(env, ctx, u) : error(404, 'Không tìm thấy API');
    return studentPost(action, env, ctx, u, await readBody(request));
  }
  if (area === 'teacher') {
    if (who.role === 'student') return error(403, 'Mục này dành cho giáo viên');
    if (method === 'GET') return action === 'home' ? teacherHome(env, ctx, who) : action === 'submissions' ? submissions(env, ctx, Number(url.searchParams.get('assignment_id')) || 0) : error(404, 'Không tìm thấy API');
    return teacherPost(action, env, ctx, who, await readBody(request));
  }
  return error(404, 'Không tìm thấy API');
}
