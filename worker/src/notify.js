/* Gửi thông báo qua Zalo Bot, Telegram Bot và email (Google Apps Script, mail/Code.gs).
   Khóa chỉ nằm trong biến môi trường Netlify. Người nhận phải tự xác nhận: nhắn mã dùng một lần cho bot,
   hoặc mở thư và bấm xác nhận. Ai bật kênh nào thì nhận ở kênh đó, và chọn loại tin cho từng kênh. */
const WEEK = 7 * 86400e3, DAY = 86400e3, MAILS_PER_DAY = 5;
const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // 32 ký tự, bỏ I O 0 1 cho dễ đọc
const EMAIL = /^[a-z0-9.!#$%&'*+/=?^_`{|}~-]{1,64}@(?=.{4,190}$)[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+$/;
export const FOREVER = 1e15;
const changes = r => r?.meta?.changes ?? r?.changes ?? 0;
const str = x => typeof x === 'string' ? x : '';

async function post(env, url, body, label, timeout = 8000) {
  // Lưu dữ liệu trước khi nhắn ra ngoài: nếu phải chạy lại yêu cầu thì chưa có tin nào được gửi
  if (env.COMMIT) await env.COMMIT();
  try {
    const r = await fetch(url, {method: 'POST', headers: {'content-type': 'application/json'}, body: JSON.stringify(body || {}), signal: AbortSignal.timeout(timeout)});
    return {status: r.status, ok: r.ok, j: await r.json()};
  } catch { throw new Error(`Không kết nối được ${label}`); } // không ghi lỗi gốc vì địa chỉ có chứa khóa
}
const bot = (base, token, label) => async (env, method, body) => {
  const {status, ok, j} = await post(env, base + token(env) + '/' + method, body, label);
  if (ok && j?.ok) return j.result;
  const code = j?.error_code || status;
  throw new Error(code === 429 ? `Bot đã hết lượt gửi của ${label}` : code === 401 || code === 404 && method === 'getMe' ? 'Token của bot không đúng' : code === 403 ? `Người nhận đã chặn bot ${label}` : `${label} từ chối (mã ${Number(code) || 0})`);
};
const CHANNELS = {
  zalo: {
    label: 'Zalo', secretHeader: 'x-bot-api-secret-token', ready: env => str(env.ZALO_BOT_TOKEN).includes(':'), token: env => env.ZALO_BOT_TOKEN,
    call: bot('https://bot-api.zaloplatforms.com/bot', env => env.ZALO_BOT_TOKEN, 'Zalo'),
    deliver: (env, l, text) => CHANNELS.zalo.call(env, 'sendMessage', {chat_id: l.address, text: text.slice(0, 2000)}),
    // Chỉ nhận chat riêng: tin về học sinh không được vào nhóm chung
    read: b => { const m = (b?.result || b)?.message, type = m?.chat?.chat_type; return !type || type === 'PRIVATE' ? [m?.chat?.id, m?.text] : []; }
  },
  telegram: {
    label: 'Telegram', secretHeader: 'x-telegram-bot-api-secret-token', ready: env => /^\d+:[\w-]+$/.test(str(env.TELEGRAM_BOT_TOKEN)), token: env => env.TELEGRAM_BOT_TOKEN,
    call: bot('https://api.telegram.org/bot', env => env.TELEGRAM_BOT_TOKEN, 'Telegram'),
    deliver: (env, l, text) => CHANNELS.telegram.call(env, 'sendMessage', {chat_id: l.address, text: text.slice(0, 4000)}),
    read: b => { const m = b?.message; return m?.chat?.type === 'private' ? [String(m.chat.id), m.text] : []; }
  },
  email: {
    label: 'Email', ready: env => /^https:\/\/script\.google\.com\/macros\/s\/[\w-]+\/exec$/.test(str(env.MAIL_URL)) && str(env.MAIL_SECRET).length >= 32,
    async call(env, body) {
      const {j} = await post(env, env.MAIL_URL, {secret: env.MAIL_SECRET, ...body}, 'dịch vụ gửi email', 20000);
      if (j?.ok) return j;
      throw new Error({unauthorized: 'MAIL_SECRET không khớp với Apps Script', daily_limit: 'Gmail đã hết lượt gửi hôm nay'}[j?.error] || 'Gmail chưa gửi được');
    },
    deliver: (env, l, text, subject) => CHANNELS.email.call(env, {to: l.address, subject: subject || 'Thông báo từ Smart Class AI',
      body: text + (l.stop_token && env.ORIGIN ? `\n\n--\nDừng nhận email: ${env.ORIGIN}/api/notify/email?a=stop&t=${l.stop_token}` : '')})
  }
};
const anyReady = env => Object.values(CHANNELS).some(c => c.ready(env));
const where = ' WHERE channel=? AND kind=? AND ref=?';
const linkOf = (env, channel, kind, ref) => env.DB.prepare('SELECT * FROM notify_links' + where).bind(channel, kind, ref).first();

async function send(env, l, text, subject, t) {
  try {
    await CHANNELS[l.channel].deliver(env, l, text, subject);
    await env.DB.prepare('UPDATE notify_links SET last_ok=?,last_error=NULL' + where).bind(t, l.channel, l.kind, l.ref).run();
    return true;
  } catch (e) {
    await env.DB.prepare('UPDATE notify_links SET last_error=?' + where).bind(e.message, l.channel, l.kind, l.ref).run();
    return false;
  }
}
async function claim(env, key, windowMs, t) {
  return changes(await env.DB.prepare('INSERT INTO zalo_sent(key,ts) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET ts=excluded.ts WHERE zalo_sent.ts<=?').bind(key, t, t - windowMs).run()) > 0;
}
/* Gửi cho một nhóm người nhận: 'staff' (quản trị + giáo viên), 'students', {student: id tài khoản}. Trả về số tin đã gửi.
   topic: 'attendance' | 'alert' = chỉ gửi vào kênh mà người đó bật loại tin này.
   Lỗi gửi tin không bao giờ được làm hỏng việc chính (ghi cảnh báo, giao bài…). */
export async function notify(env, to, text, {key = null, windowMs = FOREVER, now = Date.now(), topic = null, subject = ''} = {}) {
  if (!anyReady(env)) return 0;
  const job = (async () => {
    try {
      if (key && !await claim(env, key, windowMs, now)) return 0;
      const base = 'SELECT n.channel,n.kind,n.ref,n.address,n.stop_token FROM notify_links n LEFT JOIN lms_users u ON u.id=n.ref WHERE n.address IS NOT NULL AND '
        + ({attendance: 'n.want_attendance=1 AND ', alert: 'n.want_alert=1 AND '}[topic] || '');
      const q = to === 'staff' ? env.DB.prepare(base + "(n.kind='admin' OR (n.kind='teacher' AND u.active=1))")
        : to === 'students' ? env.DB.prepare(base + "n.kind='student' AND u.active=1") : env.DB.prepare(base + "n.kind='student' AND u.active=1 AND n.ref=?").bind(to.student);
      const sent = new Set(), todo = ((await q.all()).results || []).filter(l => { const k = l.channel + ':' + l.address; return CHANNELS[l.channel].ready(env) && !sent.has(k) && sent.add(k); });
      return (await Promise.all(todo.map(l => send(env, l, text, subject, now)))).filter(Boolean).length;
    } catch (e) { console.error('notify', e.message); return 0; }
  })();
  if (env.WAIT) { env.WAIT(job); return 0; }
  return job;
}

/* ---------- Webhook: Zalo và Telegram gọi vào khi có người nhắn bot ---------- */
const hookSecret = (env, channel, sha) => sha(`scai-${channel}-webhook:` + CHANNELS[channel].token(env));
const WELCOME = {parent: 'Đã liên kết. Quý phụ huynh sẽ nhận tin khi giáo viên báo con vắng mặt.', student: 'Đã liên kết. Em sẽ nhận tin khi có bài mới hoặc giáo viên trả lời.'};
const welcome = kind => WELCOME[kind] || 'Đã liên kết. Thầy cô sẽ nhận kết quả điểm danh và cảnh báo bất thường của lớp.';
export async function botWebhook(channel, request, env, ctx) {
  const ch = CHANNELS[channel];
  if (!ch.ready(env)) return ctx.error(404, 'Không tìm thấy API');
  const got = await ctx.sha(request.headers.get(ch.secretHeader) || ''), want = await ctx.sha(await hookSecret(env, channel, ctx.sha));
  if (got !== want) return ctx.error(403, 'Nguồn gửi không hợp lệ');
  const raw = await request.text(); if (raw.length > 20000) return ctx.error(413, 'Dữ liệu quá lớn');
  let b; try { b = JSON.parse(raw); } catch { return ctx.error(400, 'JSON không hợp lệ'); }
  const [chat, message] = ch.read(b), t = ctx.now();
  if (typeof chat !== 'string' || !chat || chat.length > 200 || typeof message !== 'string') return ctx.respond({ok: true});
  const text = message.trim().toUpperCase(), say = async s => { try { await ch.call(env, 'sendMessage', {chat_id: chat, text: s}); } catch (e) { console.error(channel, e.message); } };
  if (['HUY', 'HỦY', '/STOP'].includes(text.normalize('NFC'))) {
    const n = changes(await env.DB.prepare('UPDATE notify_links SET address=NULL,linked_at=NULL WHERE channel=? AND address=?').bind(channel, chat).run());
    await say(n ? 'Đã hủy nhận tin từ Smart Class AI.' : 'Bạn chưa nhận tin từ Smart Class AI.');
    return ctx.respond({ok: true});
  }
  const code = (/\b[A-HJ-NP-Z2-9]{4}-?[A-HJ-NP-Z2-9]{4}\b/.exec(text) || [''])[0].replace('-', '');
  const link = code && await env.DB.prepare('SELECT kind,ref FROM notify_links WHERE channel=? AND code_hash=? AND code_expires>?').bind(channel, await ctx.sha(channel + ':' + code), t).first();
  if (link) {
    await env.DB.prepare('UPDATE notify_links SET address=?,linked_at=?,code_hash=NULL,code_expires=NULL,last_error=NULL' + where).bind(chat, t, channel, link.kind, link.ref).run();
    await say(welcome(link.kind) + ' Nhắn HUY để dừng.');
  } else await say('Mã chưa đúng hoặc đã hết hạn. Lấy mã mới trên web Smart Class AI, hoặc nhắn HUY để dừng nhận tin.');
  return ctx.respond({ok: true});
}

/* ---------- Trang xác nhận / dừng nhận email. Phải bấm nút, vì hộp thư có thể tự mở liên kết để quét ---------- */
const html = (title, text, button = '', status = 200) => new Response(`<!doctype html><html lang="vi"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>${title} | SMART CLASS AI</title>
<style>body{margin:0;background:#0a1433;color:#0b1b3a;font:17px/1.55 system-ui,sans-serif;display:grid;place-items:center;min-height:100vh}main{background:#fff;border-radius:20px;padding:28px;margin:16px;max-width:420px}h1{margin:0 0 10px;font-size:26px;line-height:1.2}button{font:inherit;font-weight:800;min-height:48px;width:100%;border:1.5px solid #d6a43e;border-radius:12px;background:#f0c35a;color:#0b1b3a;cursor:pointer}</style>
<main><h1>${title}</h1><p>${text}</p>${button ? `<form method="post"><button>${button}</button></form>` : ''}</main></html>`,
  {status, headers: {'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'referrer-policy': 'no-referrer', 'x-content-type-options': 'nosniff', 'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'"}});
export async function emailPage(request, env, url, ctx) {
  const stop = url.searchParams.get('a') === 'stop', token = url.searchParams.get('t') || '', t = ctx.now();
  const bad = () => html('Liên kết không còn dùng được', stop ? 'Email này đã dừng nhận tin trước đó.' : 'Liên kết đã hết hạn hoặc đã dùng. Hãy gửi lại thư xác nhận từ web.', '', 410);
  if (!/^[0-9a-f]{64}$/.test(token)) return bad();
  const l = stop ? await env.DB.prepare("SELECT kind,ref FROM notify_links WHERE channel='email' AND stop_token=? AND address IS NOT NULL").bind(token).first()
    : await env.DB.prepare("SELECT kind,ref FROM notify_links WHERE channel='email' AND pending IS NOT NULL AND code_hash=? AND code_expires>?").bind(await ctx.sha('email:' + token), t).first();
  if (!l) return bad();
  if (request.method !== 'POST') return stop ? html('Dừng nhận email?', 'Email này sẽ không nhận tin từ Smart Class AI nữa.', 'Dừng nhận') : html('Nhận tin qua email', 'Bấm nút để xác nhận nhận tin của Smart Class AI ở email này.', 'Xác nhận');
  if (stop) {
    await env.DB.prepare('UPDATE notify_links SET address=NULL,linked_at=NULL,stop_token=NULL' + where).bind('email', l.kind, l.ref).run();
    return html('Đã dừng', 'Email này không nhận tin nữa. Muốn nhận lại thì đăng ký trên web.');
  }
  await env.DB.prepare('UPDATE notify_links SET address=pending,pending=NULL,linked_at=?,stop_token=?,code_hash=NULL,code_expires=NULL,last_error=NULL' + where).bind(t, randomToken(), 'email', l.kind, l.ref).run();
  return html('Đã xác nhận', welcome(l.kind).replace('Đã liên kết. ', '') + ' Cuối mỗi thư có liên kết để dừng nhận.');
}

/* ---------- API cho người đã đăng nhập ---------- */
const refOf = who => who.role === 'admin' ? 'admin' : who.id;
const randomToken = () => [...crypto.getRandomValues(new Uint8Array(32))].map(x => x.toString(16).padStart(2, '0')).join('');
async function startLink(env, ctx, channel, kind, ref, b) {
  const t = ctx.now(), expires = t + (kind === 'parent' ? WEEK : channel === 'email' ? DAY : 15 * 60e3);
  const save = (hash, pending) => env.DB.prepare('INSERT INTO notify_links(channel,kind,ref,code_hash,code_expires,pending) VALUES(?,?,?,?,?,?) ON CONFLICT(channel,kind,ref) DO UPDATE SET code_hash=excluded.code_hash,code_expires=excluded.code_expires,pending=excluded.pending').bind(channel, kind, ref, hash, expires, pending).run();
  if (channel === 'email') {
    const to = str(b.email).trim().toLowerCase(), key = `mail:${kind}:${ref}:`;
    if (!EMAIL.test(to)) return ctx.error(400, 'Địa chỉ email chưa đúng');
    // Chống dùng web để gửi thư làm phiền người lạ
    await env.DB.prepare("DELETE FROM zalo_sent WHERE key LIKE 'mail:%' AND ts<=?").bind(t - DAY).run();
    const past = await env.DB.prepare('SELECT COUNT(*) AS n,MAX(ts) AS last FROM zalo_sent WHERE substr(key,1,?)=?').bind(key.length, key).first();
    if (past.n >= MAILS_PER_DAY) return ctx.error(429, 'Hôm nay đã gửi đủ 5 thư xác nhận, mai thử lại');
    if (past.last > t - 60e3) return ctx.error(429, 'Chờ một phút rồi gửi lại thư');
    const token = randomToken();
    await claim(env, key + t, FOREVER, t);
    await save(await ctx.sha('email:' + token), to);
    try {
      await CHANNELS.email.deliver(env, {address: to}, `Có người dùng địa chỉ này để nhận tin của Smart Class AI${kind === 'parent' ? ' về việc đi học của con' : ''}.\n\nNếu đúng là bạn, mở liên kết và bấm Xác nhận:\n${env.ORIGIN}/api/notify/email?a=confirm&t=${token}\n\nNếu không phải, bạn bỏ qua thư này.`, 'Xác nhận nhận tin từ Smart Class AI');
    } catch (e) { return ctx.error(502, e.message); }
    return ctx.respond({ok: true, channel, email: to, expires});
  }
  const code = [...crypto.getRandomValues(new Uint8Array(8))].map(x => ALPHABET[x % 32]).join('');
  await save(await ctx.sha(channel + ':' + code), null);
  const u = channel === 'telegram' && (await env.DB.prepare("SELECT username FROM notify_channels WHERE channel='telegram'").first())?.username;
  return ctx.respond({ok: true, channel, code: code.slice(0, 4) + '-' + code.slice(4), expires, url: u ? `https://t.me/${u}?start=${code}` : null});
}
const shape = r => ({linked: !!r?.address, last_ok: r?.last_ok ?? null, last_error: r?.last_error ?? null});
export async function parentLinks(env) {
  return new Set(((await env.DB.prepare("SELECT channel,ref FROM notify_links WHERE kind='parent' AND address IS NOT NULL").all()).results || []).filter(r => CHANNELS[r.channel].ready(env)).map(r => r.ref));
}
export async function sentAbsences(env) {
  return new Set(((await env.DB.prepare("SELECT key FROM zalo_sent WHERE key LIKE 'absent:%'").all()).results || []).map(r => r.key));
}
async function setup(env, ctx, channel, url) {
  const ch = CHANNELS[channel]; let name = 'Email', username = null;
  if (channel === 'email') await ch.call(env, {action: 'ping'});
  else {
    const me = await ch.call(env, 'getMe');
    name = str(me?.display_name || me?.account_name || me?.first_name).slice(0, 80) || ch.label + ' Bot';
    username = /^\w{3,64}$/.test(str(me?.username)) ? me.username : null;
    await ch.call(env, 'setWebhook', {url: `${url.origin}/api/${channel}/webhook`, secret_token: await hookSecret(env, channel, ctx.sha), ...(channel === 'telegram' && {allowed_updates: ['message']})});
  }
  await env.DB.prepare('INSERT INTO notify_channels(channel,name,username,ready_at) VALUES(?,?,?,?) ON CONFLICT(channel) DO UPDATE SET name=excluded.name,username=excluded.username,ready_at=excluded.ready_at').bind(channel, name, username, ctx.now()).run();
  return name;
}
export async function handleNotify(action, method, env, ctx, who, url, b, missedOf) {
  const {respond, error} = ctx, staff = who.role !== 'student', ref = refOf(who);
  const ready = new Map(((await env.DB.prepare('SELECT * FROM notify_channels').all()).results || []).filter(c => CHANNELS[c.channel].ready(env)).map(c => [c.channel, c]));
  if (method === 'GET') {
    if (action) return error(404, 'Không tìm thấy API');
    const mine = new Map(((await env.DB.prepare('SELECT * FROM notify_links WHERE kind=? AND ref=?').bind(who.role, ref).all()).results || []).map(r => [r.channel, r]));
    const out = {ok: true, channels: Object.entries(CHANNELS).map(([id, c]) => {
      const m = mine.get(id), r = ready.get(id);
      return {id, label: c.label, token: c.ready(env), ready: !!r, name: r?.name ?? null, username: r?.username ?? null,
        mine: {...shape(m), email: id === 'email' ? m?.address ?? null : null, attendance: m?.want_attendance !== 0, alert: m?.want_alert !== 0}};
    })};
    if (staff) {
      const p = new Map(((await env.DB.prepare("SELECT * FROM notify_links WHERE kind='parent'").all()).results || []).map(r => [r.channel + ':' + r.ref, r]));
      out.parents = ctx.CLASS.map(([id, name]) => ({student_id: id, name, links: Object.fromEntries(Object.keys(CHANNELS).map(c => [c, shape(p.get(c + ':' + id))]))}));
    }
    return respond(out);
  }
  if (action === 'absent') {
    if (!staff) return error(403, 'Mục này dành cho giáo viên');
    const student = ctx.CLASS.find(s => s[0] === b.student_id);
    if (!student) return error(404, 'Không có học sinh này trong danh sách lớp');
    // Điểm danh AI có thể sai nên chỉ gửi khi giáo viên bấm, và chỉ cho buổi hệ thống đang ghi vắng
    if (!(await missedOf(student[0])).includes(b.class_date)) return error(400, 'Buổi này không ghi em vắng');
    const links = ((await env.DB.prepare("SELECT * FROM notify_links WHERE kind='parent' AND ref=? AND address IS NOT NULL").bind(student[0]).all()).results || []).filter(l => CHANNELS[l.channel].ready(env));
    if (!links.length) return error(409, 'Phụ huynh em này chưa đăng ký nhận tin');
    const key = `absent:${student[0]}:${b.class_date}`, [, mm, dd] = b.class_date.split('-');
    if (!await claim(env, key, FOREVER, ctx.now())) return error(409, 'Đã báo phụ huynh buổi này rồi');
    const text = `Smart Class AI: hệ thống điểm danh không ghi nhận em ${student[1]} có mặt ngày ${dd}/${mm}. Phụ huynh vui lòng liên hệ giáo viên chủ nhiệm để xác nhận.`;
    const done = await Promise.all(links.map(l => send(env, l, text, `Điểm danh ngày ${dd}/${mm}`, ctx.now()))), via = links.filter((_, i) => done[i]).map(l => CHANNELS[l.channel].label).join(', ');
    if (!via) {
      await env.DB.prepare('DELETE FROM zalo_sent WHERE key=?').bind(key).run();
      return error(502, 'Chưa gửi được tin, thử lại sau');
    }
    await ctx.logAction(env, `Báo phụ huynh qua ${via}: ${student[1]}, vắng ${dd}/${mm}`, null, 'Đã gửi', who.name);
    return respond({ok: true, via});
  }
  const channel = str(b.channel), ch = Object.hasOwn(CHANNELS, channel) ? CHANNELS[channel] : null;
  if (!ch) return error(400, 'Kênh nhận tin không hợp lệ');
  if (action === 'setup') {
    if (who.role !== 'admin') return error(403, 'Chỉ quản trị viên được kết nối kênh gửi tin');
    if (!ch.ready(env)) return error(409, 'Netlify chưa có khóa của kênh này');
    try {
      const name = await setup(env, ctx, channel, url);
      await ctx.logAction(env, `Kết nối kênh ${ch.label}`, null, name, who.name);
      return respond({ok: true, name});
    } catch (e) { return error(502, e.message); }
  }
  if (action === 'unlink') { await env.DB.prepare('DELETE FROM notify_links' + where).bind(channel, who.role, ref).run(); return respond({ok: true}); }
  if (action === 'parent-unlink') {
    if (!staff) return error(403, 'Mục này dành cho giáo viên');
    await env.DB.prepare('DELETE FROM notify_links' + where).bind(channel, 'parent', str(b.student_id)).run(); return respond({ok: true});
  }
  if (!ready.has(channel)) return error(409, `Web chưa kết nối ${ch.label}`);
  if (action === 'link') return startLink(env, ctx, channel, who.role, ref, b);
  if (action === 'choose') {
    if (!staff) return error(403, 'Mục này dành cho giáo viên');
    if (typeof b.attendance !== 'boolean' || typeof b.alert !== 'boolean') return error(400, 'Lựa chọn không hợp lệ');
    const r = await env.DB.prepare('UPDATE notify_links SET want_attendance=?,want_alert=?' + where + ' AND address IS NOT NULL').bind(b.attendance ? 1 : 0, b.alert ? 1 : 0, channel, who.role, ref).run();
    return changes(r) ? respond({ok: true}) : error(409, `Chưa liên kết ${ch.label}`);
  }
  if (action === 'test') {
    const me = await linkOf(env, channel, who.role, ref);
    if (!me?.address) return error(409, `Chưa liên kết ${ch.label}`);
    if (!await claim(env, `test:${channel}:${who.role}:${ref}`, 60e3, ctx.now())) return error(429, 'Chờ một phút rồi thử lại');
    if (await send(env, me, 'Tin thử từ Smart Class AI. Bạn đã nhận tin được.', 'Tin thử từ Smart Class AI', ctx.now())) return respond({ok: true});
    return error(502, (await linkOf(env, channel, who.role, ref))?.last_error || 'Chưa gửi được');
  }
  if (action === 'parent-code') {
    if (!staff) return error(403, 'Mục này dành cho giáo viên');
    const student = ctx.CLASS.find(s => s[0] === b.student_id);
    return student ? startLink(env, ctx, channel, 'parent', student[0], b) : error(404, 'Không có học sinh này trong danh sách lớp');
  }
  return error(404, 'Không tìm thấy API');
}
