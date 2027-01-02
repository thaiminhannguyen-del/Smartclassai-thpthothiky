/* Nhắn tin Zalo bằng Zalo Bot chính thức (bot.zaloplatforms.com).
   Token chỉ nằm trong biến môi trường ZALO_BOT_TOKEN của Netlify. Người nhận tự liên kết bằng mã dùng một lần:
   web cấp mã, người đó nhắn mã cho bot, bot gọi webhook và máy chủ mới biết chat_id. */
const API = 'https://bot-api.zaloplatforms.com/bot';
const WEEK = 7 * 86400e3, CODE_TTL = {admin: 15 * 60e3, teacher: 15 * 60e3, student: 15 * 60e3, parent: WEEK};
const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // 32 ký tự, bỏ I O 0 1 cho dễ đọc
export const FOREVER = 1e15;
const ready = env => typeof env.ZALO_BOT_TOKEN === 'string' && env.ZALO_BOT_TOKEN.includes(':');
const changes = r => r?.meta?.changes ?? r?.changes ?? 0;
const hookSecret = (env, sha) => sha('scai-zalo-webhook:' + env.ZALO_BOT_TOKEN);

async function call(env, method, body) {
  let r, j = null;
  // Lưu dữ liệu trước khi nhắn ra ngoài: nếu phải chạy lại yêu cầu thì chưa có tin nào được gửi
  if (env.COMMIT) await env.COMMIT();
  try { r = await fetch(API + env.ZALO_BOT_TOKEN + '/' + method, {method: 'POST', headers: {'content-type': 'application/json'}, body: JSON.stringify(body || {}), signal: AbortSignal.timeout(8000)}); j = await r.json(); }
  catch { throw new Error('Không kết nối được Zalo'); } // không ghi lỗi gốc vì địa chỉ có chứa token
  if (r.ok && j?.ok) return j.result;
  const code = j?.error_code || r.status;
  throw new Error(code === 429 ? 'Bot đã hết lượt gửi của Zalo' : code === 401 ? 'Token của bot không đúng' : `Zalo từ chối (mã ${Number(code) || 0})`);
}
async function send(env, link, text, t) {
  try {
    await call(env, 'sendMessage', {chat_id: link.chat_id, text: text.slice(0, 2000)});
    await env.DB.prepare('UPDATE zalo_links SET last_ok=?,last_error=NULL WHERE kind=? AND ref=?').bind(t, link.kind, link.ref).run();
    return true;
  } catch (e) {
    await env.DB.prepare('UPDATE zalo_links SET last_error=? WHERE kind=? AND ref=?').bind(e.message, link.kind, link.ref).run();
    return false;
  }
}
async function claim(env, key, windowMs, t) {
  return changes(await env.DB.prepare('INSERT INTO zalo_sent(key,ts) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET ts=excluded.ts WHERE zalo_sent.ts<=?').bind(key, t, t - windowMs).run()) > 0;
}
/* Gửi cho một nhóm người nhận: 'staff' (quản trị + giáo viên), 'students', {student: id tài khoản}. Trả về số tin đã gửi.
   Lỗi Zalo không bao giờ được làm hỏng việc chính (ghi cảnh báo, giao bài…). */
export async function notify(env, to, text, {key = null, windowMs = FOREVER, now = Date.now()} = {}) {
  if (!ready(env)) return 0;
  const job = (async () => {
    try {
      if (key && !await claim(env, key, windowMs, now)) return 0;
      const base = 'SELECT z.kind,z.ref,z.chat_id FROM zalo_links z LEFT JOIN lms_users u ON u.id=z.ref WHERE z.chat_id IS NOT NULL AND ';
      const q = to === 'staff' ? env.DB.prepare(base + "(z.kind='admin' OR (z.kind='teacher' AND u.active=1))")
        : to === 'students' ? env.DB.prepare(base + "z.kind='student' AND u.active=1") : env.DB.prepare(base + "z.kind='student' AND u.active=1 AND z.ref=?").bind(to.student);
      const links = (await q.all()).results || [], sent = new Set();
      const todo = links.filter(l => !sent.has(l.chat_id) && sent.add(l.chat_id));
      return (await Promise.all(todo.map(l => send(env, l, text, now)))).filter(Boolean).length;
    } catch (e) { console.error('zalo', e.message); return 0; }
  })();
  if (env.WAIT) { env.WAIT(job); return 0; }
  return job;
}

/* ---------- Webhook: Zalo gọi vào khi có người nhắn bot ---------- */
export async function zaloWebhook(request, env, ctx) {
  if (!ready(env)) return ctx.error(404, 'Không tìm thấy API');
  const got = await ctx.sha(request.headers.get('x-bot-api-secret-token') || ''), want = await ctx.sha(await hookSecret(env, ctx.sha));
  if (got !== want) return ctx.error(403, 'Nguồn gửi không hợp lệ');
  const raw = await request.text(); if (raw.length > 20000) return ctx.error(413, 'Dữ liệu quá lớn');
  let b; try { b = JSON.parse(raw); } catch { return ctx.error(400, 'JSON không hợp lệ'); }
  const m = (b?.result || b)?.message, chat = m?.chat?.id, type = m?.chat?.chat_type, t = ctx.now();
  // Chỉ nhận chat riêng: tin về học sinh không được vào nhóm chung
  if (typeof chat !== 'string' || !chat || chat.length > 200 || typeof m.text !== 'string' || (type && type !== 'PRIVATE')) return ctx.respond({ok: true});
  const text = m.text.trim().toUpperCase(), say = async s => { try { await call(env, 'sendMessage', {chat_id: chat, text: s}); } catch (e) { console.error('zalo', e.message); } };
  if (text === 'HUY' || text === 'HỦY') {
    const n = changes(await env.DB.prepare('UPDATE zalo_links SET chat_id=NULL,linked_at=NULL WHERE chat_id=?').bind(chat).run());
    await say(n ? 'Đã hủy nhận tin từ Smart Class AI.' : 'Bạn chưa nhận tin từ Smart Class AI.');
    return ctx.respond({ok: true});
  }
  const code = (/\b[A-HJ-NP-Z2-9]{4}-?[A-HJ-NP-Z2-9]{4}\b/.exec(text) || [''])[0].replace('-', '');
  const link = code && await env.DB.prepare('SELECT kind,ref FROM zalo_links WHERE code_hash=? AND code_expires>?').bind(await ctx.sha('zalo:' + code), t).first();
  if (link) {
    await env.DB.prepare('UPDATE zalo_links SET chat_id=?,linked_at=?,code_hash=NULL,code_expires=NULL,last_error=NULL WHERE kind=? AND ref=?').bind(chat, t, link.kind, link.ref).run();
    await say({parent: 'Đã liên kết. Quý phụ huynh sẽ nhận tin khi giáo viên báo con vắng mặt. Nhắn HUY để dừng.', student: 'Đã liên kết. Em sẽ nhận tin khi có bài mới hoặc giáo viên trả lời. Nhắn HUY để dừng.'}[link.kind] || 'Đã liên kết. Thầy cô sẽ nhận cảnh báo an toàn của lớp. Nhắn HUY để dừng.');
  } else await say('Mã chưa đúng hoặc đã hết hạn. Lấy mã mới trên web Smart Class AI, hoặc nhắn HUY để dừng nhận tin.');
  return ctx.respond({ok: true});
}

/* ---------- API cho người đã đăng nhập ---------- */
const refOf = who => who.role === 'admin' ? 'admin' : who.id;
async function makeCode(env, ctx, kind, ref) {
  const code = [...crypto.getRandomValues(new Uint8Array(8))].map(x => ALPHABET[x % 32]).join(''), expires = ctx.now() + CODE_TTL[kind];
  await env.DB.prepare('INSERT INTO zalo_links(kind,ref,code_hash,code_expires) VALUES(?,?,?,?) ON CONFLICT(kind,ref) DO UPDATE SET code_hash=excluded.code_hash,code_expires=excluded.code_expires').bind(kind, ref, await ctx.sha('zalo:' + code), expires).run();
  return ctx.respond({ok: true, code: code.slice(0, 4) + '-' + code.slice(4), expires});
}
const shape = r => ({linked: !!r?.chat_id, last_ok: r?.last_ok ?? null, last_error: r?.last_error ?? null});
export async function parentLinks(env) {
  return new Set(((await env.DB.prepare("SELECT ref FROM zalo_links WHERE kind='parent' AND chat_id IS NOT NULL").all()).results || []).map(r => r.ref));
}
export async function sentAbsences(env) {
  return new Set(((await env.DB.prepare("SELECT key FROM zalo_sent WHERE key LIKE 'absent:%'").all()).results || []).map(r => r.key));
}
export async function handleZalo(action, method, env, ctx, who, url, b, missedOf) {
  const {respond, error} = ctx, me = await env.DB.prepare('SELECT * FROM zalo_links WHERE kind=? AND ref=?').bind(who.role, refOf(who)).first(), staff = who.role !== 'student';
  if (method === 'GET') {
    if (action) return error(404, 'Không tìm thấy API');
    const bot = await env.DB.prepare("SELECT key FROM zalo_sent WHERE key LIKE 'bot:%'").first();
    const out = {ok: true, ready: ready(env) && !!bot, token: ready(env), bot: bot ? bot.key.slice(4) : null, mine: shape(me)};
    if (staff) {
      const p = new Map(((await env.DB.prepare("SELECT * FROM zalo_links WHERE kind='parent'").all()).results || []).map(r => [r.ref, r]));
      out.parents = ctx.CLASS.map(([id, name]) => ({student_id: id, name, ...shape(p.get(id))}));
    }
    return respond(out);
  }
  if (action === 'setup') {
    if (who.role !== 'admin') return error(403, 'Chỉ quản trị viên được kết nối bot');
    if (!ready(env)) return error(409, 'Chưa có token của bot trên Netlify');
    try {
      const bot = await call(env, 'getMe'), name = String(bot?.display_name || bot?.account_name || 'Zalo Bot').slice(0, 80);
      await call(env, 'setWebhook', {url: url.origin + '/api/zalo/webhook', secret_token: await hookSecret(env, ctx.sha)});
      await env.DB.prepare("DELETE FROM zalo_sent WHERE key LIKE 'bot:%'").run();
      await env.DB.prepare('INSERT INTO zalo_sent(key,ts) VALUES(?,?)').bind('bot:' + name, ctx.now()).run();
      await ctx.logAction(env, 'Kết nối Zalo Bot', null, name, who.name);
      return respond({ok: true, bot: name});
    } catch (e) { return error(502, e.message); }
  }
  if (!ready(env)) return error(409, 'Web chưa kết nối Zalo Bot');
  if (action === 'link') return makeCode(env, ctx, who.role, refOf(who));
  if (action === 'unlink') { await env.DB.prepare('DELETE FROM zalo_links WHERE kind=? AND ref=?').bind(who.role, refOf(who)).run(); return respond({ok: true}); }
  if (action === 'test') {
    if (!me?.chat_id) return error(409, 'Chưa liên kết Zalo');
    if (!await claim(env, 'test:' + who.role + ':' + refOf(who), 60e3, ctx.now())) return error(429, 'Chờ một phút rồi thử lại');
    if (await send(env, me, 'Tin thử từ Smart Class AI. Bạn đã nhận tin được.', ctx.now())) return respond({ok: true});
    return error(502, (await env.DB.prepare('SELECT last_error FROM zalo_links WHERE kind=? AND ref=?').bind(me.kind, me.ref).first())?.last_error || 'Chưa gửi được');
  }
  if (!staff) return error(403, 'Mục này dành cho giáo viên');
  const student = ctx.CLASS.find(s => s[0] === b.student_id);
  if (!student) return error(404, 'Không có học sinh này trong danh sách lớp');
  if (action === 'parent-code') return makeCode(env, ctx, 'parent', student[0]);
  if (action === 'parent-unlink') { await env.DB.prepare("DELETE FROM zalo_links WHERE kind='parent' AND ref=?").bind(student[0]).run(); return respond({ok: true}); }
  if (action === 'absent') {
    // Điểm danh AI có thể sai nên chỉ gửi khi giáo viên bấm, và chỉ cho buổi hệ thống đang ghi vắng
    if (!(await missedOf(student[0])).includes(b.class_date)) return error(400, 'Buổi này không ghi em vắng');
    const link = await env.DB.prepare("SELECT * FROM zalo_links WHERE kind='parent' AND ref=? AND chat_id IS NOT NULL").bind(student[0]).first();
    if (!link) return error(409, 'Phụ huynh em này chưa liên kết Zalo');
    const key = `absent:${student[0]}:${b.class_date}`, [, mm, dd] = b.class_date.split('-');
    if (!await claim(env, key, FOREVER, ctx.now())) return error(409, 'Đã báo phụ huynh buổi này rồi');
    if (!await send(env, link, `Smart Class AI: hệ thống điểm danh không ghi nhận em ${student[1]} có mặt ngày ${dd}/${mm}. Phụ huynh vui lòng liên hệ giáo viên chủ nhiệm để xác nhận.`, ctx.now())) {
      await env.DB.prepare('DELETE FROM zalo_sent WHERE key=?').bind(key).run();
      return error(502, 'Chưa gửi được qua Zalo, thử lại sau');
    }
    await ctx.logAction(env, `Báo phụ huynh qua Zalo: ${student[1]}, vắng ${dd}/${mm}`, null, 'Đã gửi', who.name);
    return respond({ok: true});
  }
  return error(404, 'Không tìm thấy API');
}
