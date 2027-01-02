/* LHTM secure API: runs on Netlify Functions (netlify/), SQLite in Netlify Blobs.
   No students/attendance data on public endpoints, no secrets in static HTML.
   Do not use UID alone as strong authentication for physical access. */
import {notify, botWebhook, emailPage} from './notify.js';
import {runTimers, listTimers, changeTimer} from './timers.js';
import {handleLms, lmsUser, endLmsSession} from './lms.js';
const CLASS = Object.freeze([
  ['chi_kien','Dư Chí Kiên','EB:B2:4B:05'],
  ['gia_hung','Trần Gia Hưng',null],
  ['hao_nam','Phan Hạo Nam',null],
  ['the_phat','Trịnh Thế Phát',null],
  ['hoang_thinh','Nguyễn Hoàng Thịnh',null],
  ['thien_kim','Trương Thiên Kim',null],
  ['kha_uyen','Trần Khả Uyên',null],
  ['thanh_nguyen','Lê Châu Thanh Nguyên',null],
  ['khanh_ngoc','Lý Khánh Ngọc',null],
  ['thanh_tan','Nguyễn Thanh Tân','3D:AB:2A:06'],
]);
const CLASS_NAMES = CLASS.map(s=>s[1]);
const STUDENT_IDS = new Set(CLASS.map(s=>s[0]));
const RFID_IDS = new Map(CLASS.filter(s=>s[2]).map(s=>[s[2],s[0]]));
const AI_CONFIDENCE = 90;
const validSession = x => typeof x==='string' && /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(x);
const normalizeLabel = x => typeof x==='string' && x.length<=48 && /^[A-Za-z_ ]+$/.test(x) ? x.trim().toLowerCase().replace(/ +/g,'_') : '';
const DEVICE_ID = 'lhtm-yolo-uno';
const SAFETY_ID = 'lhtm-yolo-uno-2'; // mạch số 2: lửa, khói, không khí, âm thanh, còi (ohstem/main_mach_2.py)
const SESSION_SECONDS = 8 * 60 * 60;
const DEVICE_ONLINE_MS = 25000;

/* ===== V6: ngưỡng chỉnh trên web [mặc định, nhỏ nhất, lớn nhất] =====
   light_threshold, fan_temp_threshold, ac_temp_threshold được gửi xuống YOLO UNO (mặc định giống firmware).
   Máy lạnh: bật khi nhiệt độ ≥ ac_temp_threshold (luôn cao hơn ngưỡng quạt); khi máy lạnh chạy thì quạt tắt. */
const SETTINGS = Object.freeze({
  light_threshold:[30,5,95], fan_temp_threshold:[30,20,40], ac_temp_threshold:[33,22,40],
  co2_warn:[1000,400,5000], noise_yellow:[55,30,120], noise_red:[70,30,130],
  air_warn:[35,1,100], sound_yellow:[20,1,100], sound_red:[40,1,100], noise_buzzer:[1,0,1], // % của MQ-135 và module âm thanh, không phải ppm/dB
  trash_cm:[10,3,40], smoke_threshold:[40,1,100], temp_rise:[2,0.5,10],
  temp_good_min:[25,10,35], temp_good_max:[30,15,40], light_good:[40,1,100],
  w_temp:[25,0,100], w_light:[25,0,100], w_co2:[25,0,100], w_noise:[25,0,100],
  light_watts:[160,0,5000], fan_watts:[120,0,5000], ac_watts:[1000,0,10000], price:[2000,0,20000], session_hours:[8,1,16]
});
const ADMIN_NAME = 'Quản trị viên';
const HISTORY_METRICS = Object.freeze({temperature:'temperature',humidity:'humidity',light_pct:'light_pct',co2_ppm:'co2_ppm',noise_db:'noise_db',smoke_pct:'smoke_pct',air_pct:'air_pct',sound_pct:'sound_pct'});
const READING_EVERY_MS = 60000, READING_KEEP_MS = 35 * 86400e3;
async function readSettings(env) {
  const row = await env.DB.prepare('SELECT json FROM settings WHERE id=1').first();
  let saved = {};
  try { saved = JSON.parse(row?.json || '{}'); } catch {}
  const out = {};
  for (const [k,[d,lo,hi]] of Object.entries(SETTINGS)) out[k] = num(saved[k], lo, hi) ?? d;
  return out;
}
function fireLevel(r, cfg) {
  const reasons = [];
  if (r.smoke_pct != null && r.smoke_pct >= cfg.smoke_threshold) reasons.push('Khói/gas vượt ngưỡng');
  if (r.flame === 1) reasons.push('Cảm biến lửa phát hiện lửa');
  if (r.temp_rise != null && r.temp_rise >= cfg.temp_rise) reasons.push('Nhiệt độ tăng nhanh');
  // Có lửa là CHÁY ngay (còi kêu, mở cửa). Khói hoặc nhiệt tăng nhanh: riêng lẻ là cảnh báo sớm, cùng lúc là cháy.
  return { level: r.flame === 1 ? 2 : Math.min(2, reasons.length), reasons };
}
async function logAction(env, action, commandId = null, result = null, actor = env.ACTOR || ADMIN_NAME) {
  await env.DB.prepare('INSERT INTO action_log(ts,actor,action,command_id,result) VALUES(?,?,?,?,?)').bind(now(), actor, String(action).slice(0,200), commandId, result).run();
}
const TARGET_TEXT = {master:'Hệ thống', light:'Đèn D3', light_mode:'Chế độ đèn', fan_mode:'Chế độ quạt', fan:'Quạt D7', ac_mode:'Chế độ máy lạnh', ac:'Máy lạnh', door:'Cửa D13', lcd:'Màn hình LCD', buzzer:'Còi báo D5'};
function commandText(target, value) {
  if (target === 'master') return `${TARGET_TEXT.master}: ${value ? 'Bật' : 'Tắt'}`;
  if (target === 'light') return `${TARGET_TEXT.light}: ${value ? 'Bật' : 'Tắt'}`;
  if (target === 'ac') return `${TARGET_TEXT.ac}: ${value ? 'Bật' : 'Tắt'}`;
  if (target === 'door') return `${TARGET_TEXT.door}: ${value ? 'Mở 5 giây' : 'Đóng'}`;
  if (target === 'fan') return `${TARGET_TEXT.fan}: ${value}%`;
  if (target === 'buzzer') return `${TARGET_TEXT.buzzer}: ${value === 'mute' ? 'Tắt 2 phút' : 'Kêu thử 2 giây'}`;
  if (target === 'lcd') return `${TARGET_TEXT.lcd}: “${value}”`;
  return `${TARGET_TEXT[target] || target}: ${value === 'auto' ? 'Tự động' : 'Thủ công'}`;
}

const MAX_JSON_BYTES = 12000;
const headers = { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' };

function respond(obj, status = 200, extra = {}) {
  return new Response(JSON.stringify(obj), { status, headers: { ...headers, ...extra } });
}
function error(status, message) { return respond({ ok: false, error: message }, status); }
function now() { return Date.now(); }
function today(ms = now()) { return new Date(ms + 7 * 3600e3).toISOString().slice(0, 10); }
function bool(x) { return Boolean(x) ? 1 : 0; }
function num(x, min, max) { return typeof x === 'number' && Number.isFinite(x) && x >= min && x <= max ? x : null; }
function sameOrigin(request) {
  const o = request.headers.get('origin');
  return o != null && o === new URL(request.url).origin;
}
async function parseBody(request) {
  if (!(request.headers.get('content-type') || '').toLowerCase().startsWith('application/json')) throw new Error('JSON_REQUIRED');
  const len = Number(request.headers.get('content-length') || '0');
  if (len > MAX_JSON_BYTES) throw new Error('BODY_TOO_LARGE');
  const raw = await request.text();
  if (raw.length > MAX_JSON_BYTES) throw new Error('BODY_TOO_LARGE');
  const body = JSON.parse(raw);
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw new Error('INVALID_OBJECT');
  return body;
}
async function sha(text) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map(x => x.toString(16).padStart(2, '0')).join('');
}
async function matches(a, b) {
  if (!a || !b) return false;
  // Compare fixed-size digest, avoiding an early exit on differing input length.
  const [aa, bb] = await Promise.all([sha(String(a)), sha(String(b))]);
  let diff = 0; for (let i = 0; i < aa.length; i++) diff |= aa.charCodeAt(i) ^ bb.charCodeAt(i);
  return diff === 0;
}
function cookie(request) {
  const source = request.headers.get('cookie') || '';
  const result = /(?:^|;\s*)lhtm_session=([0-9a-f]{64})(?:;|$)/.exec(source);
  return result ? result[1] : null;
}
async function authorized(request, env) {
  const token = cookie(request);
  if (!token) return false;
  const record = await env.DB.prepare('SELECT expires_at FROM sessions WHERE token_hash = ?').bind(await sha(token)).first();
  return Boolean(record && record.expires_at > now());
}
async function endAdminSession(request, env) {
  const token = cookie(request);
  if (!token) return null;
  await env.DB.prepare('DELETE FROM sessions WHERE token_hash=?').bind(await sha(token)).run();
  return 'lhtm_session=; HttpOnly; Secure; SameSite=Strict; Path=/; Max-Age=0';
}
/* Ai được dùng khu quản trị: tài khoản giáo viên (đã đổi mật khẩu lần đầu) hoặc mật khẩu quản trị cũ.
   Học sinh đang đăng nhập không bao giờ có quyền này, dù trình duyệt còn cookie quản trị. */
async function staffName(request, env) {
  const user = await lmsUser(request, env, LMS);
  if (user) return user.role === 'teacher' && !user.must_change ? user.name : null;
  return await authorized(request, env) ? ADMIN_NAME : null;
}
function requireEnv(env) { return env && env.DB && env.ASSETS && env.ADMIN_PASSWORD && env.DEVICE_TOKEN; }
async function readTelemetry(env, id = DEVICE_ID) {
  return env.DB.prepare('SELECT * FROM telemetry WHERE device_id = ?').bind(id).first();
}
const isFresh = (t, at = now()) => Boolean(t && at - t.received_at < DEVICE_ONLINE_MS);
// Cảm biến an toàn có thể nằm ở mạch 2 hoặc mạch 1: ưu tiên mạch 2, chỉ lấy số đo còn mới.
function safetyReadings(t, s, at = now()) {
  const a = isFresh(s, at) ? s : null, b = isFresh(t, at) ? t : null, out = {};
  for (const k of ['co2_ppm','noise_db','smoke_pct','flame','air_pct','sound_pct']) out[k] = a?.[k] ?? b?.[k] ?? null;
  return out;
}
function publicTelemetry(t, s = null) {
  const online = isFresh(t), online2 = isFresh(s), x = safetyReadings(t, s), alarm = online2 ? s : online ? t : null;
  // Old values never masquerade as live readings.
  return {
    online, updated_at: t?.received_at || null,
    temperature: online ? t.temperature : null,
    humidity: online ? t.humidity : null,
    light_pct: online ? t.light_pct : null,
    // V6: cảm biến bổ sung; null = chưa lắp hoặc thiết bị ngoại tuyến
    ...x, flame: x.flame == null ? null : !!x.flame,
    temp_rise: online ? t.temp_rise ?? null : null,
    // Báo cháy vẫn hiện khi chỉ còn một trong hai mạch hoạt động
    alarm_level: alarm?.alarm_level || 0,
    alarm_reasons: alarm?.alarm_level ? String(alarm.alarm_reasons || '') : '',
    safety_seen: !!s, safety_online: online2, // mạch số 2
    air_bad: online2 && !!s.air_bad,
    buzzer_on: online2 && s.buzzer_wired ? !!s.buzzer_on : null,
    // V6: máy lạnh (null = firmware chưa hỗ trợ / ngoại tuyến)
    ac_mode: online ? t.ac_mode ?? null : null,
    ac_on: online && t.ac_mode ? !!t.ac_on : null,
    ac_wired: online && t.ac_mode ? !!t.ac_wired : null
  };
}
async function login(request, env) {
  if (!sameOrigin(request)) return error(403, 'Nguồn gửi không hợp lệ');
  const body = await parseBody(request);
  if (typeof body.password !== 'string' || body.password.length > 512 || !body.password.length) return error(400, 'Mật khẩu không hợp lệ');
  const ip = request.headers.get('cf-connecting-ip') || 'unknown';
  const key = await sha(`${env.ADMIN_PASSWORD}:lhtm:rate:${ip}`);
  const t = now();
  let attempt = await env.DB.prepare('SELECT count, window_start FROM login_attempts WHERE client_key=?').bind(key).first();
  if (!attempt || t - attempt.window_start > 15 * 60 * 1000) attempt = { count: 0, window_start: t };
  if (attempt.count >= 8) return error(429, 'Thử lại sau 15 phút');
  const ok = await matches(body.password, env.ADMIN_PASSWORD);
  if (!ok) {
    await env.DB.prepare('INSERT INTO login_attempts (client_key,count,window_start) VALUES (?,?,?) ON CONFLICT(client_key) DO UPDATE SET count=excluded.count,window_start=excluded.window_start').bind(key, attempt.count + 1, attempt.window_start).run();
    return error(401, 'Mật khẩu không đúng');
  }
  await env.DB.prepare('DELETE FROM login_attempts WHERE client_key=?').bind(key).run();
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  const token = [...bytes].map(x => x.toString(16).padStart(2, '0')).join('');
  await env.DB.prepare('INSERT INTO sessions (token_hash,created_at,expires_at) VALUES (?,?,?)').bind(await sha(token), t, t + SESSION_SECONDS * 1000).run();
  const res = respond({ ok: true }, 200, { 'set-cookie': `lhtm_session=${token}; HttpOnly; Secure; SameSite=Strict; Path=/; Max-Age=${SESSION_SECONDS}` });
  const ended = await endLmsSession(request, env, LMS);
  if (ended) res.headers.append('set-cookie', ended);
  return res;
}
async function logout(request, env) {
  if (!sameOrigin(request)) return error(403, 'Nguồn gửi không hợp lệ');
  await endAdminSession(request, env);
  const res = respond({ ok: true }, 200, { 'set-cookie': 'lhtm_session=; HttpOnly; Secure; SameSite=Strict; Path=/; Max-Age=0' });
  const ended = await endLmsSession(request, env, LMS);
  if (ended) res.headers.append('set-cookie', ended);
  return res;
}
function validateCommand(target, value) {
  if (target === 'master' || target === 'light' || target === 'door' || target === 'ac') return typeof value === 'boolean' ? value : null;
  if (target === 'light_mode' || target === 'fan_mode' || target === 'ac_mode') return ['auto','manual'].includes(value) ? value : null;
  if (target === 'buzzer') return ['mute','test'].includes(value) ? value : null;
  if (target === 'fan') return Number.isInteger(value) && value >= 0 && value <= 100 ? value : null;
  // V6: dòng chữ cho LCD 1602 (ASCII không dấu, tối đa 32 ký tự = 2 dòng)
  if (target === 'lcd') return typeof value === 'string' && /^[ -~]{1,32}$/.test(value) ? value : null;
  return null;
}
async function command(request, env) {
  if (!sameOrigin(request)) return error(403, 'Nguồn gửi không hợp lệ');
  const body = await parseBody(request);
  if (typeof body.target !== 'string') return error(400, 'Thiếu thiết bị');
  const value = validateCommand(body.target, body.value);
  if (value === null) return error(400, 'Lệnh không hợp lệ');
  return respond({ ok: true, id: await queueCommand(env, body.target, value, now()), status: 'queued' }, 202);
}
async function queueCommand(env, target, value, t, actor) {
  const id = crypto.randomUUID();
  // Mạch đang nghỉ có thể 12 giây mới hỏi web một lần, nên lệnh mở cửa phải sống lâu hơn thế một chút
  const ttl = target === 'door' ? 16000 : target === 'buzzer' ? 30000 : 60000;
  await env.DB.prepare('INSERT INTO commands (id,device_id,target,value,created_at,expires_at) VALUES (?,?,?,?,?,?)').bind(id, target === 'buzzer' ? SAFETY_ID : DEVICE_ID, target, JSON.stringify(value), t, t + ttl).run();
  await logAction(env, commandText(target, value), id, null, actor);
  return id;
}
// Việc tới giờ: lệnh cho mạch đi đúng đường như khi bấm tay, nên vẫn bị từ chối khi hệ thống đang tắt
const TIMER_ACTOR = 'Hẹn giờ tự động';
async function doTimer(env, target, value, i) {
  const t = now() + i;
  if (target === 'attendance') {
    const open = await openSession(env);
    if (value === 'start' && !open) {
      await env.DB.prepare('INSERT OR IGNORE INTO attendance_sessions(id,class_date,started_at) VALUES(?,?,?)').bind(crypto.randomUUID(), today(t), t).run();
      await logAction(env, 'Bắt đầu phiên điểm danh', null, 'Đã mở', TIMER_ACTOR);
    } else if (value === 'stop' && open) {
      await env.DB.prepare('UPDATE attendance_sessions SET ended_at=MAX(started_at,?) WHERE id=?').bind(t, open.id).run();
      await logAction(env, 'Kết thúc phiên điểm danh', null, 'Đã đóng', TIMER_ACTOR);
      await notifyAttendance(env, open.id);
    }
  } else if (target === 'noise') {
    await env.DB.prepare('UPDATE settings SET json=?,updated_at=? WHERE id=1').bind(JSON.stringify({...await readSettings(env), noise_buzzer: value ? 1 : 0}), t).run();
    await logAction(env, `Còi nhắc trật tự: ${value ? 'Bật' : 'Tắt'}`, null, 'Đã lưu, mạch 2 nhận ở lần đồng bộ kế tiếp', TIMER_ACTOR);
  } else await queueCommand(env, value === 'auto' ? target + '_mode' : target, value, t, TIMER_ACTOR);
}
async function timersSave(request, env) {
  if (!sameOrigin(request)) return error(403, 'Nguồn gửi không hợp lệ');
  const b = await parseBody(request), bad = await changeTimer(env, b, now());
  if (bad) return error(400, bad);
  await logAction(env, b.action === 'add' ? `Thêm hẹn giờ ${b.time}` : b.action === 'delete' ? 'Xóa hẹn giờ' : b.enabled ? 'Bật lại hẹn giờ' : 'Tạm dừng hẹn giờ', null, 'Đã lưu');
  return respond({ok: true, timers: await listTimers(env, now())});
}
// Vừa có lệnh trong 30 giây: bảo mạch hỏi web liên tục để phản hồi nhanh
const isBusy = async (env, deviceId) => !!await env.DB.prepare('SELECT 1 AS x FROM commands WHERE device_id=? AND created_at>? LIMIT 1').bind(deviceId, now() - 30000).first();
async function status(env) {
  const t = await readTelemetry(env);
  const count = await env.DB.prepare('SELECT count(*) AS n FROM commands WHERE device_id IN (?,?) AND ack_at IS NULL AND expires_at>?').bind(DEVICE_ID, SAFETY_ID, now()).first();
  return respond({ ok: true, device: publicTelemetry(t, await readTelemetry(env, SAFETY_ID)), controls: t ? {
    system_active: !!t.system_active, light_mode: t.light_mode, light_on: !!t.light_on,
    fan_mode: t.fan_mode, fan_pct: t.fan_pct, door_open: !!t.door_open,
    ac_mode: t.ac_mode ?? null, ac_on: !!t.ac_on, ac_wired: !!t.ac_wired,
    trash_open: !!t.trash_open, lcd_text: t.lcd_text ?? null, wifi_rssi: t.wifi_rssi ?? null,
    camera_receiving: !!t.camera_receiving, attendance_session_id: t.attendance_session_id ?? null
  } : null, pending: count?.n || 0,
  // Lệnh gần đây để web biết chắc mạch đã làm, từ chối hay không trả lời
  commands: ((await env.DB.prepare('SELECT id,result,expires_at FROM commands WHERE created_at>? ORDER BY created_at DESC LIMIT 20').bind(now() - 90000).all()).results || []).map(c => ({id: c.id, result: c.result ?? (c.expires_at <= now() ? 'expired' : null)})), safety_open: (await env.DB.prepare('SELECT COUNT(*) AS n FROM safety_alerts WHERE ack_at IS NULL').first().catch(()=>null))?.n || 0 });
}
async function openSession(env) {
  return env.DB.prepare('SELECT * FROM attendance_sessions WHERE ended_at IS NULL').first();
}
// Kết thúc phiên: gửi kết quả cho giáo viên và quản trị. Phiên không có ai là phiên thử, không gửi.
async function notifyAttendance(env,id) {
  const s=await env.DB.prepare('SELECT class_date FROM attendance_sessions WHERE id=?').bind(id).first();
  const here=new Set(((await env.DB.prepare('SELECT student_id FROM attendance_presence WHERE session_id=?').bind(id).all()).results||[]).map(r=>r.student_id));
  const missing=CLASS.filter(c=>!here.has(c[0])).map(c=>c[1]), day=s.class_date.split('-').reverse().slice(0,2).join('/');
  if(missing.length===CLASS.length)return;
  await notify(env,'staff',`Smart Class AI: điểm danh ngày ${day}, có mặt ${CLASS.length-missing.length}/${CLASS.length}. ${missing.length?`Chưa ghi nhận: ${missing.join(', ')}. Hệ thống có thể bỏ sót, thầy cô kiểm tra lại trước khi báo phụ huynh.`:'Cả lớp có mặt.'}`,{key:'attendance:'+id,now:now(),topic:'attendance',subject:`Điểm danh ngày ${day}: có mặt ${CLASS.length-missing.length}/${CLASS.length}`});
}
async function changeSession(request,env) {
  if (!sameOrigin(request)) return error(403,'Nguồn gửi không hợp lệ');
  const b=await parseBody(request);
  if (!validSession(b.session_id) || !['start','stop'].includes(b.action)) return error(400,'Phiên không hợp lệ');
  if (b.action==='start') {
    const t=now();
    await env.DB.prepare('INSERT OR IGNORE INTO attendance_sessions(id,class_date,started_at) VALUES(?,?,?)').bind(b.session_id,today(t),t).run();
    const current=await openSession(env);
    if (current?.id!==b.session_id) return error(409,'Đã có phiên khác hoặc yêu cầu này đã kết thúc');
    await logAction(env,'Bắt đầu phiên điểm danh',null,'Đã mở');
  } else {
    const r=await env.DB.prepare('UPDATE attendance_sessions SET ended_at=MAX(started_at,?) WHERE id=? AND ended_at IS NULL').bind(now(),b.session_id).run();
    if (r?.meta?.changes ?? r?.changes) { await logAction(env,'Kết thúc phiên điểm danh',null,'Đã đóng'); await notifyAttendance(env,b.session_id); }
  }
  return respond({ok:true,active:await openSession(env)});
}
function validDate(s) { return typeof s==='string' && /^20\d\d-\d\d-\d\d$/.test(s) && !Number.isNaN(Date.parse(s)) && new Date(s).toISOString().slice(0,10)===s; }
const LMS = Object.freeze({CLASS, ADMIN_NAME, respond, error, sameOrigin, sha, now, today, validDate, logAction, endAdminSession, isAdmin: authorized});
async function attendance(env,url) {
  const dateParam=url.searchParams.get('date'), sid=url.searchParams.get('session_id');
  const date=validDate(dateParam)?dateParam:today();
  const active=await openSession(env);
  let selected=null;
  const legacy=url.searchParams.get('legacy')==='1';
  if (sid!==null) {
    if(!validSession(sid))return error(400,'Phiên không hợp lệ');
    selected=await env.DB.prepare('SELECT * FROM attendance_sessions WHERE id=?').bind(sid).first();
    if(!selected)return error(404,'Không tìm thấy phiên');
  } else if(!legacy) {
    selected=(date===today() && active) || await env.DB.prepare('SELECT * FROM attendance_sessions WHERE class_date=? ORDER BY started_at DESC,id DESC LIMIT 1').bind(date).first();
  }
  let rows=[], scans=[];
  if(selected){
    rows=(await env.DB.prepare('SELECT student_id,first_seen,source FROM attendance_presence WHERE session_id=?').bind(selected.id).all()).results||[];
    scans=(await env.DB.prepare('SELECT student_id,source,received_at AS scanned_at,eligible FROM attendance_events WHERE session_id=? AND eligible=1 ORDER BY received_at DESC LIMIT 100').bind(selected.id).all()).results||[];
  }else if(legacy || date!==today()){
    const old=(await env.DB.prepare('SELECT uid,first_seen FROM attendance WHERE class_date=?').bind(date).all()).results||[];
    rows=old.map(r=>({student_id:RFID_IDS.get(r.uid),first_seen:r.first_seen,source:'rfid'}));
    scans=(await env.DB.prepare('SELECT uid,scanned_at,recognized FROM scans WHERE class_date=? ORDER BY scanned_at DESC LIMIT 100').bind(date).all()).results||[];
    scans=scans.map(r=>({...r,source:'rfid',student_id:RFID_IDS.get(r.uid)||null,eligible:r.recognized}));
  }
  const seen=new Map(rows.map(r=>[r.student_id,r]));
  const students=CLASS.map(([id,name,uid])=>({id,name,uid,present:seen.has(id),first_seen:seen.get(id)?.first_seen??null,source:seen.get(id)?.source??null}));
  const present=students.filter(s=>s.present).length;
  const telemetry=await readTelemetry(env), online=publicTelemetry(telemetry).online;
  const device_ready=!!(active&&online&&telemetry.attendance_session_id===active.id);
  return respond({ok:true,date:selected?.class_date||date,total:students.length,present,absent:students.length-present,students,scans,session:selected,active,device_ready,camera_receiving:!!(online&&telemetry.camera_receiving),legacy:!selected&&(legacy||date!==today())});
}
async function history(env) {
  const sessions=(await env.DB.prepare('SELECT s.id,s.class_date,s.started_at,s.ended_at,COUNT(p.student_id) AS present FROM attendance_sessions s LEFT JOIN attendance_presence p ON p.session_id=s.id GROUP BY s.id ORDER BY s.started_at DESC LIMIT 50').all()).results||[];
  const days=(await env.DB.prepare('SELECT class_date,COUNT(*) AS present FROM attendance WHERE uid IN (?,?) GROUP BY class_date ORDER BY class_date DESC LIMIT 30').bind('EB:B2:4B:05','3D:AB:2A:06').all()).results||[];
  return respond({ok:true,sessions,days});
}
/* ===================== V6: chức năng mới ===================== */
async function openDrill(env){return env.DB.prepare('SELECT * FROM evac_drills WHERE ended_at IS NULL').first();}
async function publicHistory(env,url){
  const metric=HISTORY_METRICS[url.searchParams.get('metric')];
  if(!metric)return error(400,'Chỉ số không hợp lệ');
  const hours=Math.min(720,Math.max(1,Number(url.searchParams.get('hours'))||24));
  const bucket=hours<=24?300000:hours<=168?1800000:7200000;
  const rows=(await env.DB.prepare(`SELECT (ts/${bucket})*${bucket} AS t, AVG(${metric}) AS v FROM readings WHERE ts>? AND ${metric} IS NOT NULL GROUP BY ts/${bucket} ORDER BY t`).bind(now()-hours*3600e3).all()).results||[];
  return respond({ok:true,metric,hours,points:rows.map(r=>({t:r.t,v:Math.round(r.v*10)/10}))});
}
async function publicEnergy(env,url){
  const days=Math.min(60,Math.max(1,Number(url.searchParams.get('days'))||7));
  const from=today(now()-(days-1)*86400e3);
  const rows=(await env.DB.prepare('SELECT class_date,device,seconds FROM device_time WHERE class_date>=?').bind(from).all()).results||[];
  const out=[];
  for(let i=days-1;i>=0;i--){const d=today(now()-i*86400e3);const o={date:d,online:0,light:0,fan:0,ac:0};rows.filter(r=>r.class_date===d).forEach(r=>{o[r.device]=Math.round(r.seconds)});out.push(o);}
  return respond({ok:true,days:out,settings:await readSettings(env)});
}
async function saveSettings(request,env){
  if(!sameOrigin(request))return error(403,'Nguồn gửi không hợp lệ');
  const b=await parseBody(request), cur=await readSettings(env), next={...cur}, bad=[];
  for(const [k,[,lo,hi]] of Object.entries(SETTINGS)){if(b[k]===undefined)continue;const v=num(typeof b[k]==='string'?Number(b[k]):b[k],lo,hi);if(v===null)bad.push(k);else next[k]=v;}
  if(bad.length)return error(400,'Giá trị ngoài giới hạn: '+bad.join(', '));
  if(next.noise_yellow>=next.noise_red||next.sound_yellow>=next.sound_red||next.temp_good_min>=next.temp_good_max)return error(400,'Ngưỡng dưới phải nhỏ hơn ngưỡng trên');
  if(next.ac_temp_threshold<=next.fan_temp_threshold)return error(400,'Ngưỡng bật máy lạnh phải cao hơn ngưỡng bật quạt');
  await env.DB.prepare('UPDATE settings SET json=?,updated_at=? WHERE id=1').bind(JSON.stringify(next),now()).run();
  const changed=Object.keys(next).filter(k=>next[k]!==cur[k]);
  if(changed.length===1&&changed[0]==='noise_buzzer')await logAction(env,`Còi nhắc trật tự: ${next.noise_buzzer?'Bật':'Tắt'}`,null,'Đã lưu, mạch 2 nhận ở lần đồng bộ kế tiếp');
  else if(changed.length)await logAction(env,'Lưu cài đặt: '+changed.map(k=>`${k} ${cur[k]} → ${next[k]}`).join(', ').slice(0,180),null,changed.some(k=>k==='light_threshold'||k==='fan_temp_threshold'||k==='ac_temp_threshold'||k==='trash_cm')?'Đã lưu, YOLO UNO nhận ở lần đồng bộ kế tiếp':'Đã lưu');
  return respond({ok:true,settings:next});
}
async function adminLog(env){
  const logs=(await env.DB.prepare(`SELECT l.id,l.ts,l.actor,l.action,CASE WHEN l.result IS NULL AND c.expires_at<? THEN 'Hết hạn: thiết bị không xác nhận' ELSE COALESCE(l.result,'Đang chờ thiết bị') END AS result FROM action_log l LEFT JOIN commands c ON c.id=l.command_id ORDER BY l.id DESC LIMIT 200`).bind(now()).all()).results||[];
  const alarms=(await env.DB.prepare('SELECT ts,level,reasons FROM alarms ORDER BY id DESC LIMIT 50').all()).results||[];
  return respond({ok:true,logs,alarms});
}

/* ---------- V6: Trợ lý AI (chat) ----------
   Chỉ dùng dữ liệu CÔNG KHAI (số đo, ngưỡng, học liệu). Không gửi tên học sinh, UID thẻ hay dữ liệu quản trị cho AI.
   Có binding Workers AI (env.AI) thì dùng mô hình ngôn ngữ; không có thì trả lời theo luật cố định. */
const CHAT_MODEL = '@cf/meta/llama-3.1-8b-instruct';
const chatFmt = (v, d = 0) => v == null ? null : Number(v).toFixed(d);
function chatContext(t, cfg, mats, lang) {
  const en = lang === 'en', L = [];
  L.push(en ? `Device YOLO UNO: ${t.online ? 'online' : 'OFFLINE (no live readings)'}` : `Thiết bị YOLO UNO: ${t.online ? 'trực tuyến' : 'NGOẠI TUYẾN (không có số đo trực tiếp)'}`);
  if (t.online) {
    if (t.temperature != null) L.push(`${en ? 'Temperature' : 'Nhiệt độ'}: ${chatFmt(t.temperature, 1)} °C`);
    if (t.humidity != null) L.push(`${en ? 'Humidity' : 'Độ ẩm'}: ${chatFmt(t.humidity)} %`);
    if (t.light_pct != null) L.push(`${en ? 'Light' : 'Ánh sáng'}: ${chatFmt(t.light_pct)} %`);
    L.push(`${en ? 'Air pollution level (MQ-135, %)' : 'Mức ô nhiễm không khí (MQ-135, %)'}: ${t.air_pct != null ? chatFmt(t.air_pct) + ' %' : (en ? 'no reading' : 'chưa có số đo')}`);
    L.push(`CO2: ${t.co2_ppm != null ? chatFmt(t.co2_ppm) + ' ppm' : (en ? 'sensor not installed' : 'chưa lắp cảm biến')}`);
    L.push(`${en ? 'Noise' : 'Tiếng ồn'}: ${t.sound_pct != null ? chatFmt(t.sound_pct) + ' %' : t.noise_db != null ? chatFmt(t.noise_db) + ' dB' : (en ? 'sensor not installed' : 'chưa lắp cảm biến')}`);
    if (t.ac_mode) L.push(`${en ? 'Air conditioner' : 'Máy lạnh'}: ${!t.ac_wired ? (en ? 'not wired yet' : 'chưa nối dây') : t.ac_on ? (en ? 'on' : 'đang bật') : (en ? 'off' : 'tắt')}`);
    L.push(`${en ? 'Fire alarm level' : 'Mức báo cháy'}: ${t.alarm_level === 2 ? (en ? 'FIRE' : 'CHÁY') : t.alarm_level === 1 ? (en ? 'early warning' : 'cảnh báo sớm') : (en ? 'normal' : 'bình thường')}`);
  }
  else if (t.alarm_level) L.push(en ? `Safety board still reports a fire alarm, level ${t.alarm_level} of 2` : `Mạch an toàn vẫn báo cháy, mức ${t.alarm_level}/2`);
  L.push(`${en ? 'Thresholds' : 'Ngưỡng'}: ${en ? 'light on below' : 'đèn bật khi ánh sáng dưới'} ${cfg.light_threshold}%, ${en ? 'fan on above' : 'quạt bật khi trên'} ${cfg.fan_temp_threshold} °C, ${en ? 'air conditioner on from' : 'máy lạnh bật từ'} ${cfg.ac_temp_threshold} °C (${en ? 'fan off while AC runs' : 'máy lạnh chạy thì tắt quạt'}), CO2 ${cfg.co2_warn} ppm, ${en ? 'noise yellow/red' : 'ồn vàng/đỏ'} ${cfg.noise_yellow}/${cfg.noise_red} dB (${cfg.sound_yellow}/${cfg.sound_red} %), MQ-135 ${cfg.air_warn} %, ${en ? 'comfortable' : 'nhiệt độ dễ chịu'} ${cfg.temp_good_min}–${cfg.temp_good_max} °C`);
  if (mats.length) L.push((en ? 'Latest materials: ' : 'Học liệu mới: ') + mats.map(m => `${m.title}${m.subject ? ' (' + m.subject + ')' : ''}${m.due_date ? (en ? ', due ' : ', hạn ') + m.due_date : ''}`).join('; '));
  return L.join('\n');
}
function chatRules(q, t, cfg, mats, lang) {
  const en = lang === 'en', s = String(q).toLowerCase();
  const f = (v, d = 0) => { const x = chatFmt(v, d); return en || x == null ? x : x.replace('.', ','); };
  const has = (...k) => k.some(x => s.includes(x));
  if (!t.online && !t.alarm_level) return en ? 'YOLO UNO is offline right now, so I have no live readings. Please check the board’s power and Wi-Fi.' : 'Hiện YOLO UNO đang ngoại tuyến nên mình chưa có số đo trực tiếp. Bạn kiểm tra nguồn điện và Wi-Fi của mạch nhé.';
  const temp = t.temperature, hum = t.humidity, light = t.light_pct;
  if (!t.online || has('cháy', 'chay', 'fire', 'khói', 'smoke', 'an toàn', 'safe')) return t.alarm_level === 2 ? (en ? 'FIRE ALARM: leave by the main door now and scan your card at the assembly point.' : 'ĐANG BÁO CHÁY: ra ngoài theo cửa chính ngay và quẹt thẻ ở điểm tập trung.') : t.alarm_level === 1 ? (en ? 'Early warning: one fire sign detected. The teacher should check the room.' : 'Cảnh báo sớm: có 1 dấu hiệu bất thường. Giáo viên nên kiểm tra phòng.') : t.smoke_pct != null || t.flame != null ? (en ? 'No fire warning right now. The smoke and flame sensors are working.' : 'Hiện không có cảnh báo cháy. Cảm biến khói và lửa đang hoạt động.') : (en ? 'No fire warning right now. There are no smoke or flame readings; only the rapid temperature rise check is active.' : 'Hiện không có cảnh báo cháy. Chưa có số đo khói và lửa; hiện chỉ có kiểm tra nhiệt độ tăng nhanh.');
  if (has('học liệu', 'bài tập', 'tài liệu', 'material', 'homework')) return mats.length ? (en ? 'Latest materials: ' : 'Học liệu mới nhất: ') + mats.map(m => m.title + (m.due_date ? (en ? ' (due ' : ' (hạn ') + m.due_date + ')' : '')).join('; ') + '.' : (en ? 'No materials have been posted yet.' : 'Chưa có học liệu nào được đăng.');
  if (has('nóng', 'nhiệt', 'temp', 'hot', 'lạnh', 'cold', 'quạt', 'fan', 'điều hòa', 'air con', ' ac')) {
    if (temp == null) return en ? 'No temperature reading yet.' : 'Chưa có số đo nhiệt độ.';
    const acT = cfg.ac_temp_threshold, fanT = cfg.fan_temp_threshold;
    const tier = temp >= acT ? 'ac' : temp > fanT ? 'fan' : temp < cfg.temp_good_min ? 'cool' : 'ok';
    const wire = t.ac_mode && !t.ac_wired ? (en ? ' (The model AC is not connected right now, so the fan keeps running.)' : ' (Mô hình chưa nối được quạt máy lạnh nên quạt thường vẫn chạy.)') : '';
    if (en) return `It is ${f(temp, 1)} °C. ` + (tier === 'ac' ? `That is at or above ${acT} °C, so in auto mode the air conditioner turns on and the fan turns off.${wire}` : tier === 'fan' ? `That is above ${fanT} °C but below ${acT} °C, so in auto mode only the fan runs.` : tier === 'cool' ? 'It is a bit cool; neither the fan nor the AC is needed.' : 'That is comfortable.');
    return `Lớp đang ${f(temp, 1)} °C. ` + (tier === 'ac' ? `Từ ${acT} °C trở lên nên ở chế độ tự động máy lạnh bật, quạt tắt.${wire}` : tier === 'fan' ? `Cao hơn ngưỡng quạt ${fanT} °C nhưng chưa tới ${acT} °C nên chỉ bật quạt.` : tier === 'cool' ? 'Hơi mát, chưa cần quạt hay máy lạnh.' : 'Nhiệt độ đang dễ chịu.');
  }
  if (has('sáng', 'tối', 'đèn', 'light', 'dark', 'lamp')) {
    if (light == null) return en ? 'No light reading yet.' : 'Chưa có số đo ánh sáng.';
    const dark = light < cfg.light_threshold;
    return en ? `Light is ${f(light)} %. ${dark ? `Below ${cfg.light_threshold} %, so the light turns on in auto mode.` : 'Bright enough; the light can stay off.'}` : `Ánh sáng đang ${f(light)} %. ${dark ? `Dưới ngưỡng ${cfg.light_threshold} % nên ở chế độ tự động đèn sẽ bật.` : 'Đủ sáng, có thể tắt đèn để tiết kiệm điện.'}`;
  }
  if (has('ẩm', 'humid')) return hum == null ? (en ? 'No humidity reading yet.' : 'Chưa có số đo độ ẩm.') : en ? `Humidity is ${f(hum)} %. ${hum > 80 ? 'Quite humid; opening windows or running the fan helps.' : 'That is fine.'}` : `Độ ẩm đang ${f(hum)} %. ${hum > 80 ? 'Khá ẩm, nên mở cửa sổ hoặc bật quạt cho thoáng.' : 'Mức này ổn.'}`;
  if (has('co2', 'ngột', 'stuffy', 'ồn', 'noise', 'không khí', 'air')) {
    const c = t.co2_ppm, pct = t.sound_pct != null, n = pct ? t.sound_pct : t.noise_db, u = pct ? '%' : 'dB', p = t.air_pct, red = pct ? cfg.sound_red : cfg.noise_red, yellow = pct ? cfg.sound_yellow : cfg.noise_yellow;
    if (c == null && n == null && p == null) return en ? 'There are no air quality or noise readings right now.' : 'Hiện chưa có số đo không khí và tiếng ồn.';
    const a = [];
    if (p != null) a.push(en ? `the air sensor reads ${f(p)} %${p >= cfg.air_warn ? ' – open the windows' : ' – fine'}` : `cảm biến không khí đang ${f(p)} %${p >= cfg.air_warn ? ', nên mở cửa sổ' : ', ổn'}`);
    if (c != null) a.push(en ? `CO2 is ${f(c)} ppm${c >= cfg.co2_warn ? ' – open the windows' : ' – fine'}` : `CO2 đang ${f(c)} ppm${c >= cfg.co2_warn ? ', nên mở cửa sổ' : ', ổn'}`);
    if (n != null) a.push(en ? `noise is ${f(n)} ${u}${n >= red ? ' – too loud' : n >= yellow ? ' – a bit loud' : ' – quiet'}` : `tiếng ồn ${f(n)} ${u}${n >= red ? ', quá ồn' : n >= yellow ? ', hơi ồn' : ', yên tĩnh'}`);
    return a.join('; ') + '.';
  }
  const parts = [temp != null && (en ? `${f(temp, 1)} °C` : `${f(temp, 1)} °C`), hum != null && `${f(hum)} %${en ? ' humidity' : ' độ ẩm'}`, light != null && `${f(light)} %${en ? ' light' : ' ánh sáng'}`].filter(Boolean).join(', ');
  return en ? `Right now the classroom is ${parts}. Ask me about temperature, light, fire safety or materials.` : `Lớp học lúc này: ${parts}. Bạn có thể hỏi mình về nhiệt độ, ánh sáng, an toàn cháy nổ hoặc học liệu.`;
}
async function publicChat(request, env) {
  if (!sameOrigin(request)) return error(403, 'Nguồn gửi không hợp lệ');
  const b = await parseBody(request);
  const q = String(b.message || '').trim().slice(0, 500);
  const lang = b.lang === 'en' ? 'en' : 'vi';
  if (!q) return error(400, 'Thiếu câu hỏi');
  const hist = Array.isArray(b.history) ? b.history.slice(-6).filter(m => m && (m.role === 'user' || m.role === 'assistant')).map(m => ({role: m.role, content: String(m.content || '').slice(0, 500)})) : [];
  const t = publicTelemetry(await readTelemetry(env), await readTelemetry(env, SAFETY_ID)), cfg = await readSettings(env);
  const mats = ((await env.DB.prepare('SELECT title,subject,due_date FROM materials ORDER BY created_at DESC LIMIT 5').all()).results) || [];
  if (env.AI && typeof env.AI.run === 'function') {
    const sys = (lang === 'en'
      ? 'You are "SCAI Assistant", a friendly helper for a smart classroom science project (Smart Class AI, Ho Thi Ky High School, Ca Mau, Vietnam). Answer in English, in at most 4 short sentences. Use ONLY the live data below for numbers; never invent readings. If the device is offline, say there are no live readings. You cannot control devices; tell admins to use the Room map page. Never reveal or guess student names. For emergencies tell people to follow the teacher and evacuate.'
      : 'Bạn là "Trợ lý SCAI", trợ lý thân thiện của dự án lớp học thông minh Smart Class AI (THPT Hồ Thị Kỷ, Cà Mau). Trả lời bằng tiếng Việt, tối đa 4 câu ngắn. Chỉ dùng số liệu trực tiếp bên dưới, không bao giờ bịa số đo. Nếu thiết bị ngoại tuyến thì nói là chưa có số đo. Bạn không điều khiển được thiết bị; quản trị viên dùng trang Sơ đồ lớp. Không nêu hay đoán tên học sinh. Khi có sự cố, hướng dẫn nghe theo giáo viên và sơ tán.')
      + '\n\n' + (lang === 'en' ? 'LIVE DATA:\n' : 'DỮ LIỆU TRỰC TIẾP:\n') + chatContext(t, cfg, mats, lang);
    try {
      const r = await env.AI.run(env.AI_MODEL || CHAT_MODEL, {messages: [{role: 'system', content: sys}, ...hist, {role: 'user', content: q}], max_tokens: 300});
      const reply = String(r?.response ?? r?.choices?.[0]?.message?.content ?? '').trim();
      if (reply) return respond({ok: true, reply: reply.slice(0, 1500), source: 'ai'});
    } catch (e) { /* rơi về trả lời theo luật */ }
  }
  return respond({ok: true, reply: chatRules(q, t, cfg, mats, lang), source: 'rules'});
}
async function publicMaterials(env){
  const rows=(await env.DB.prepare('SELECT id,created_at,title,subject,kind,url,body,due_date FROM materials ORDER BY created_at DESC LIMIT 100').all()).results||[];
  return respond({ok:true,materials:rows});
}
async function saveMaterial(request,env){
  if(!sameOrigin(request))return error(403,'Nguồn gửi không hợp lệ');
  const b=await parseBody(request);
  if(b.action==='delete'){const id=Number(b.id);if(!Number.isInteger(id))return error(400,'Thiếu mã học liệu');await env.DB.prepare('DELETE FROM materials WHERE id=?').bind(id).run();await logAction(env,'Xóa học liệu #'+id,null,'Đã xóa');return respond({ok:true});}
  const title=typeof b.title==='string'?b.title.trim().slice(0,120):'';
  if(!title)return error(400,'Thiếu tiêu đề');
  const kind=b.kind==='text'?'text':'link';
  let url='';
  if(typeof b.url==='string'&&b.url.trim()){try{const u=new URL(b.url.trim());if(!['http:','https:'].includes(u.protocol)||u.username||u.password)throw 0;url=u.href;}catch{return error(400,'Đường link phải là http(s) và không chứa mật khẩu');}}
  if(kind==='link'&&!url)return error(400,'Học liệu dạng link cần đường link');
  const due=typeof b.due_date==='string'&&validDate(b.due_date)?b.due_date:null;
  await env.DB.prepare('INSERT INTO materials(created_at,title,subject,kind,url,body,due_date) VALUES(?,?,?,?,?,?,?)').bind(now(),title,typeof b.subject==='string'?b.subject.trim().slice(0,40):'',kind,url,typeof b.body==='string'?b.body.slice(0,4000):'',due).run();
  await logAction(env,'Gửi học liệu: '+title,null,'Đã đăng cho lớp');
  return respond({ok:true});
}
async function evacStatus(env){
  const drill=await openDrill(env)||await env.DB.prepare('SELECT * FROM evac_drills ORDER BY started_at DESC LIMIT 1').first();
  if(!drill)return respond({ok:true,drill:null,students:CLASS.map(([id,name])=>({id,name}))});
  const safe=(await env.DB.prepare('SELECT student_id,ts,source FROM evac_safe WHERE drill_id=?').bind(drill.id).all()).results||[];
  return respond({ok:true,drill:{id:drill.id,started_at:drill.started_at,ended_at:drill.ended_at,active:!drill.ended_at,expected:JSON.parse(drill.expected_json)},safe,students:CLASS.map(([id,name,uid])=>({id,name,rfid:!!uid}))});
}
async function evacChange(request,env){
  if(!sameOrigin(request))return error(403,'Nguồn gửi không hợp lệ');
  const b=await parseBody(request), t=now();
  if(b.action==='start'){
    if(await openDrill(env))return error(409,'Đang có một lần sơ tán chưa kết thúc');
    // Danh sách cần xác nhận: học sinh có mặt trong phiên điểm danh gần nhất hôm nay; nếu chưa có phiên thì cả lớp.
    const ses=await env.DB.prepare('SELECT id FROM attendance_sessions WHERE class_date=? ORDER BY started_at DESC LIMIT 1').bind(today(t)).first();
    let expected=ses?((await env.DB.prepare('SELECT student_id FROM attendance_presence WHERE session_id=?').bind(ses.id).all()).results||[]).map(r=>r.student_id):[];
    const basis=expected.length?'phiên điểm danh hôm nay':'cả lớp (chưa có điểm danh hôm nay)';
    if(!expected.length)expected=CLASS.map(s=>s[0]);
    const id=crypto.randomUUID();
    await env.DB.prepare('INSERT INTO evac_drills(id,started_at,expected_json) VALUES(?,?,?)').bind(id,t,JSON.stringify(expected)).run();
    await logAction(env,'Bật điểm danh sơ tán',null,`${expected.length} học sinh cần xác nhận (${basis})`);
  }else if(b.action==='stop'){
    const d=await openDrill(env);if(!d)return error(409,'Không có lần sơ tán đang mở');
    await env.DB.prepare('UPDATE evac_drills SET ended_at=? WHERE id=?').bind(t,d.id).run();
    await logAction(env,'Kết thúc điểm danh sơ tán',null,'Đã kết thúc');
  }else if(b.action==='mark'){
    const d=await openDrill(env);if(!d)return error(409,'Không có lần sơ tán đang mở');
    if(!STUDENT_IDS.has(b.student_id))return error(400,'Học sinh không hợp lệ');
    await env.DB.prepare('INSERT OR IGNORE INTO evac_safe(drill_id,student_id,ts,source) VALUES(?,?,?,?)').bind(d.id,b.student_id,t,'manual').run();
  }else return error(400,'Thao tác không hợp lệ');
  return evacStatus(env);
}

/* ===================== AI: điểm danh khuôn mặt trên trình duyệt + cảnh báo bạo lực ===================== */
// Trang /giam-sat.html chạy mô hình (Teachable Machine / Colab) NGAY TRÊN TRÌNH DUYỆT.
// Máy chủ chỉ nhận nhãn + độ tin cậy; không nhận, không lưu ảnh hay video.
const EVENT_ID_RE = /^[A-Za-z0-9:_-]{6,100}$/;
async function aiAttendance(request,env){
  if(!sameOrigin(request))return error(403,'Nguồn gửi không hợp lệ');
  const b=await parseBody(request);
  if(typeof b.event_id!=='string'||!EVENT_ID_RE.test(b.event_id))return error(400,'Mã sự kiện không hợp lệ');
  const label=normalizeLabel(b.label), confidence=num(b.confidence,0,100);
  if(!label||confidence===null)return error(400,'Nhãn hoặc độ tin cậy không hợp lệ');
  const active=await openSession(env);
  if(!active)return error(409,'Chưa mở phiên điểm danh');
  const student=STUDENT_IDS.has(label)&&confidence>=AI_CONFIDENCE?label:null;
  const eventId='web-'+b.event_id, t=now();
  // Cùng một câu lệnh với đường YOLO UNO: trigger attendance_event_mark ghi có mặt, không bao giờ đếm trùng.
  await env.DB.prepare(`INSERT OR IGNORE INTO attendance_events(event_id,session_id,source,identity,student_id,confidence,received_at,eligible)
    VALUES(?,?,?,?,?,?,?,CASE WHEN ? IS NOT NULL AND EXISTS(SELECT 1 FROM attendance_sessions WHERE id=? AND ended_at IS NULL) THEN 1 ELSE 0 END)`)
    .bind(eventId,active.id,'ai',label,student,confidence,t,student,active.id).run();
  if(student){const drill=await openDrill(env);if(drill&&JSON.parse(drill.expected_json).includes(student))await env.DB.prepare('INSERT OR IGNORE INTO evac_safe(drill_id,student_id,ts,source) VALUES(?,?,?,?)').bind(drill.id,student,t,'ai').run();}
  const present=await env.DB.prepare('SELECT COUNT(*) AS n FROM attendance_presence WHERE session_id=?').bind(active.id).first();
  return respond({ok:true,accepted:!!student,student_id:student,present:present?.n||0,total:CLASS.length});
}
const SAFETY_COOLDOWN_MS = 30000;
async function safetyAlert(request,env){
  if(!sameOrigin(request))return error(403,'Nguồn gửi không hợp lệ');
  const b=await parseBody(request);
  if(typeof b.event_id!=='string'||!EVENT_ID_RE.test(b.event_id))return error(400,'Mã sự kiện không hợp lệ');
  const label=normalizeLabel(b.label), confidence=num(b.confidence,0,100), duration=num(b.duration_ms,0,600000);
  if(!label||confidence===null)return error(400,'Nhãn hoặc độ tin cậy không hợp lệ');
  return respond({ok:true,...await recordSafetyAlert(env,b.event_id,label,confidence,duration,'web')});
}
// Dùng chung cho trang Giám sát AI (web) và Camera AI OhStem qua YOLO UNO (camera).
async function recordSafetyAlert(env,eventId,label,confidence,duration,source){
  const t=now();
  const dup=await env.DB.prepare('SELECT id FROM safety_alerts WHERE event_id=?').bind(eventId).first();
  if(dup)return {id:dup.id,merged:false};
  // Chống "bão" cảnh báo: trong 30 giây chỉ ghi một cảnh báo chưa xử lý.
  const recent=await env.DB.prepare('SELECT id FROM safety_alerts WHERE ack_at IS NULL AND ts>? ORDER BY ts DESC LIMIT 1').bind(t-SAFETY_COOLDOWN_MS).first();
  if(recent)return {id:recent.id,merged:true};
  const r=await env.DB.prepare('INSERT OR IGNORE INTO safety_alerts(event_id,ts,label,confidence,duration_ms,source) VALUES(?,?,?,?,?,?)').bind(eventId,t,label,confidence,Math.round(duration||0),source).run();
  if(r?.meta?.changes ?? r?.changes)await logAction(env,`Cảnh báo AI: ${label} (${Math.round(confidence)}%)`,null,'Chờ giáo viên kiểm tra',source==='camera'?'Camera AI OhStem':'Camera AI (web)');
  await notify(env,'staff',`⚠ Smart Class AI: camera trong lớp nghi có xô xát lúc ${new Date(t+7*3600e3).toISOString().slice(11,16)}. Thầy cô đến kiểm tra ngay, AI có thể báo nhầm.`,{key:'violence',windowMs:5*60e3,now:t,topic:'alert',subject:'Cảnh báo: camera nghi có xô xát'});
  const row=await env.DB.prepare('SELECT id FROM safety_alerts WHERE event_id=?').bind(eventId).first();
  return {id:row?.id??null,merged:false};
}
async function safetyList(env){
  const alerts=(await env.DB.prepare('SELECT id,ts,label,confidence,duration_ms,source,ack_at,note FROM safety_alerts ORDER BY ts DESC LIMIT 50').all()).results||[];
  const open=await env.DB.prepare('SELECT COUNT(*) AS n FROM safety_alerts WHERE ack_at IS NULL').first();
  const cam=await env.DB.prepare('SELECT last_seen,working,violence,fps,peak,config_at FROM safety_camera WHERE id=1').first();
  return respond({ok:true,alerts,open:open?.n||0,now:now(),camera:cam?{last_seen:cam.last_seen,working:!!cam.working,violence:!!cam.violence,fps:cam.fps,peak:cam.peak,config_at:cam.config_at}:null,config:await readSafetyConfig(env)});
}
// Cấu hình phát hiện bạo lực: chỉnh trên trang Giám sát, chương trình camera IP và webcam trên web dùng chung
const SAFETY_CONFIG = {threshold:75,hold_s:1.5,ratio:0.5,fps:5,cooldown_s:30,wide:true};
const SAFETY_RANGE = {threshold:[50,99],hold_s:[0.5,10],ratio:[0.3,1],fps:[1,15],cooldown_s:[30,600]};
async function readSafetyConfig(env){
  const row=await env.DB.prepare('SELECT updated_at,config_json FROM safety_config WHERE id=1').first();
  return {...SAFETY_CONFIG,...(row?JSON.parse(row.config_json):{}),updated_at:row?.updated_at??0};
}
async function safetyConfigSave(request,env){
  if(!sameOrigin(request))return error(403,'Nguồn gửi không hợp lệ');
  const b=await parseBody(request), c={};
  for(const [k,[lo,hi]] of Object.entries(SAFETY_RANGE)){c[k]=num(b[k],lo,hi);if(c[k]===null)return error(400,`Cấu hình không hợp lệ: ${k} phải từ ${lo} đến ${hi}`);}
  if(typeof b.wide!=='boolean')return error(400,'Cấu hình không hợp lệ: wide');
  c.wide=b.wide;
  await env.DB.prepare('INSERT INTO safety_config(id,updated_at,config_json) VALUES(1,?,?) ON CONFLICT(id) DO UPDATE SET updated_at=excluded.updated_at,config_json=excluded.config_json').bind(now(),JSON.stringify(c)).run();
  await logAction(env,`Đổi cấu hình phát hiện bạo lực: ${c.threshold}%, ${c.hold_s} giây, ${c.fps} khung/giây`,null,'Đã lưu');
  return respond({ok:true,config:await readSafetyConfig(env)});
}
// Chương trình camera IP báo mỗi 30 giây là còn chạy, để web không im lặng khi camera đã hỏng; nhận lại cấu hình mới nhất
async function safetyHeartbeat(request,env){
  if(!sameOrigin(request))return error(403,'Nguồn gửi không hợp lệ');
  const b=await parseBody(request);
  if(typeof b.working!=='boolean'||typeof b.violence!=='boolean')return error(400,'Trạng thái không hợp lệ');
  await env.DB.prepare('INSERT INTO safety_camera(id,last_seen,working,violence,fps,peak,config_at) VALUES(1,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET last_seen=excluded.last_seen,working=excluded.working,violence=excluded.violence,fps=excluded.fps,peak=excluded.peak,config_at=excluded.config_at').bind(now(),b.working?1:0,b.violence?1:0,num(b.fps,0,120),num(b.peak,0,100),num(b.config_at,0,Number.MAX_SAFE_INTEGER)).run();
  return respond({ok:true,config:await readSafetyConfig(env)});
}
// Camera trong lớp: ô nào có người ngồi. Đối chiếu với nhận diện ở cửa (Camera AI OhStem/RFID) của phiên đang mở.
async function seatsSave(request,env){
  if(!sameOrigin(request))return error(403,'Nguồn gửi không hợp lệ');
  const b=await parseBody(request), seen=new Set(), seats=[];
  if(!Array.isArray(b.seats)||!b.seats.length||b.seats.length>60)return error(400,'Danh sách chỗ ngồi không hợp lệ');
  for(const s of b.seats){
    const label=normalizeLabel(s?.label), box=Array.isArray(s?.box)&&s.box.length===4?s.box.map(v=>num(v,0,1)):[];
    if(!STUDENT_IDS.has(label)||seen.has(label)||box.length!==4||box.includes(null)||box[0]>=box[2]||box[1]>=box[3]||typeof s.taken!=='boolean')return error(400,'Chỗ ngồi không hợp lệ: '+(label||'?'));
    seen.add(label); seats.push({label,box:box.map(v=>Math.round(v*1000)/1000),taken:s.taken});
  }
  await env.DB.prepare('INSERT INTO seat_state(id,updated_at,seats_json) VALUES(1,?,?) ON CONFLICT(id) DO UPDATE SET updated_at=excluded.updated_at,seats_json=excluded.seats_json').bind(now(),JSON.stringify(seats)).run();
  return respond({ok:true});
}
async function seatsGet(env){
  const row=await env.DB.prepare('SELECT updated_at,seats_json FROM seat_state WHERE id=1').first(), active=await openSession(env);
  // Điểm danh do chính camera chỗ ngồi gửi (web-seat-…) không được tính là đã qua cửa
  const door=active?new Set(((await env.DB.prepare("SELECT DISTINCT student_id FROM attendance_events WHERE session_id=? AND eligible=1 AND event_id NOT LIKE 'web-seat-%'").bind(active.id).all()).results||[]).map(r=>r.student_id)):new Set();
  const seats=new Map(row?JSON.parse(row.seats_json).map(s=>[s.label,s]):[]);
  return respond({ok:true,now:now(),updated_at:row?.updated_at??null,session:!!active,students:CLASS.map(([id,name])=>({id,name,door:door.has(id),box:seats.get(id)?.box??null,taken:seats.get(id)?.taken??null}))});
}
async function safetyAck(request,env){
  if(!sameOrigin(request))return error(403,'Nguồn gửi không hợp lệ');
  const b=await parseBody(request);
  if(!Number.isInteger(b.id)||b.id<1)return error(400,'Cảnh báo không hợp lệ');
  const verdict=['dung','nham'].includes(b.verdict)?b.verdict:'dung';
  const note=verdict==='nham'?'Báo nhầm':'Đã xử lý';
  const r=await env.DB.prepare('UPDATE safety_alerts SET ack_at=?,note=? WHERE id=? AND ack_at IS NULL').bind(now(),note,b.id).run();
  if(r?.meta?.changes ?? r?.changes)await logAction(env,`Xác nhận cảnh báo AI #${b.id}`,null,note);
  return safetyList(env);
}

/* ---------- phần chung của hai mạch ---------- */
// Gộp dấu hiệu cháy của cả hai mạch, ghi lịch sử mỗi phút, lưu và báo khi mức cảnh báo tăng.
async function updateSafety(env, cfg, t, prevLevel) {
  const main = await readTelemetry(env), second = await readTelemetry(env, SAFETY_ID);
  const x = safetyReadings(main, second, t), m = isFresh(main, t) ? main : null;
  const fireNow = fireLevel({smoke_pct: x.smoke_pct, flame: x.flame, temp_rise: m?.temp_rise ?? null}, cfg);
  await env.DB.prepare('UPDATE telemetry SET alarm_level=?,alarm_reasons=? WHERE device_id IN (?,?)').bind(fireNow.level, fireNow.reasons.join(', '), DEVICE_ID, SAFETY_ID).run();
  // Lịch sử: mỗi phút một dòng, giữ 35 ngày
  const lastReading = await env.DB.prepare('SELECT MAX(ts) AS ts FROM readings').first();
  if (!lastReading?.ts || t - lastReading.ts >= READING_EVERY_MS) {
    await env.DB.prepare('INSERT OR IGNORE INTO readings(ts,temperature,humidity,light_pct,co2_ppm,noise_db,smoke_pct,flame,air_pct,sound_pct) VALUES(?,?,?,?,?,?,?,?,?,?)').bind(t,m?.temperature ?? null,m?.humidity ?? null,m?.light_pct ?? null,x.co2_ppm,x.noise_db,x.smoke_pct,x.flame,x.air_pct,x.sound_pct).run();
    await env.DB.prepare('DELETE FROM readings WHERE ts<?').bind(t - READING_KEEP_MS).run();
  }
  if (fireNow.level > prevLevel) {
    await env.DB.prepare('INSERT INTO alarms(ts,level,reasons) VALUES(?,?,?)').bind(t, fireNow.level, fireNow.reasons.join(', ')).run();
    await notify(env, 'staff', `${fireNow.level === 2 ? '🔥 BÁO CHÁY' : '⚠ Cảnh báo sớm nguy cơ cháy'} trong lớp: ${fireNow.reasons.join(', ')}. Kiểm tra và đưa học sinh ra ngoài nếu cần.`, {key: 'fire' + fireNow.level, windowMs: 5 * 60e3, now: t, topic: 'alert', subject: fireNow.level === 2 ? 'BÁO CHÁY trong lớp' : 'Cảnh báo sớm nguy cơ cháy'});
  }
  // Không khí kém: báo lên web một lần mỗi đợt, hết báo khi xuống dưới ngưỡng 5 %
  const bad = x.air_pct != null && x.air_pct >= cfg.air_warn - (second?.air_bad ? 5 : 0);
  if (second && bad !== !!second.air_bad) {
    await env.DB.prepare('UPDATE telemetry SET air_bad=? WHERE device_id=?').bind(bool(bad), SAFETY_ID).run();
    if (bad) {
      await env.DB.prepare('INSERT INTO alarms(ts,level,reasons) VALUES(?,0,?)').bind(t, `Không khí kém (${Math.round(x.air_pct)}%), nên mở cửa sổ`).run();
      await notify(env, 'staff', `⚠ Smart Class AI: không khí trong lớp kém (cảm biến ${Math.round(x.air_pct)}%, ngưỡng ${cfg.air_warn}%). Nên mở cửa sổ.`, {key: 'air', windowMs: 30 * 60e3, now: t, topic: 'alert', subject: 'Không khí trong lớp kém'});
    }
  }
  // Số liệu gửi cho mạch kia khi hai mạch không nói chuyện trực tiếp được; null = không biết
  return {level: fireNow.level, rise: m?.temp_rise != null && m.temp_rise >= cfg.temp_rise,
    main: m && {temperature: m.temperature, humidity: m.humidity, light_pct: m.light_pct, door_open: !!m.door_open, ac_on: m.ac_on == null ? null : !!m.ac_on},
    second: isFresh(second, t) ? {flame: second.flame == null ? null : !!second.flame, smoke_pct: second.smoke_pct, air_pct: second.air_pct, sound_pct: second.sound_pct, ac: second.ac_wired ? !!second.ac_on : null} : null};
}
async function applyAcks(env, payload, deviceId, t) {
  const acks = (Array.isArray(payload.acks) ? payload.acks.slice(0,16) : []).filter(a => a && typeof a.id === 'string' && /^[a-f0-9-]{36}$/.test(a.id) && ['ok','failed','rejected'].includes(a.result));
  for (const ack of acks) {
    await env.DB.prepare('UPDATE commands SET ack_at=?,result=? WHERE id=? AND device_id=? AND ack_at IS NULL').bind(t, ack.result, ack.id, deviceId).run();
    await env.DB.prepare('UPDATE action_log SET result=? WHERE command_id=? AND result IS NULL').bind(ack.result === 'ok' ? 'Thiết bị đã xác nhận' : ack.result === 'rejected' ? deviceId === SAFETY_ID ? 'Mạch an toàn từ chối (đang có lửa)' : 'Thiết bị từ chối (hệ thống đang tắt hoặc đang có lửa)' : 'Thiết bị báo lỗi', ack.id).run();
  }
  return acks.map(a => a.id);
}
async function pendingCommands(env, deviceId) {
  const cmd = await env.DB.prepare('SELECT id,target,value FROM commands WHERE device_id=? AND ack_at IS NULL AND expires_at>? ORDER BY created_at ASC LIMIT 8').bind(deviceId, now()).all();
  return (cmd.results || []).map(c => ({id: c.id, target: c.target, value: JSON.parse(c.value)}));
}
const alarmBefore = async env => (await env.DB.prepare('SELECT MAX(alarm_level) AS n FROM telemetry WHERE device_id IN (?,?)').bind(DEVICE_ID, SAFETY_ID).first())?.n || 0;

// Mạch số 2: chỉ gửi cảm biến an toàn và trạng thái còi, không có đèn/quạt/cửa/điểm danh.
async function syncSafetyBoard(payload, env) {
  const r = payload.readings, control = payload.controls || {}, t = now();
  if (!r || typeof r !== 'object' || Array.isArray(r)) return error(400, 'Thiếu dữ liệu cảm biến');
  await runTimers(env, t, ['noise'], (...a) => doTimer(env, ...a));
  const cfg = await readSettings(env), before = await alarmBefore(env);
  await env.DB.prepare(`INSERT INTO telemetry(device_id,received_at,wifi_rssi,smoke_pct,flame,air_pct,sound_pct,buzzer_wired,buzzer_on,ac_wired,ac_on) VALUES(?,?,?,?,?,?,?,?,?,?,?)
    ON CONFLICT(device_id) DO UPDATE SET received_at=excluded.received_at,wifi_rssi=excluded.wifi_rssi,smoke_pct=excluded.smoke_pct,flame=excluded.flame,
    air_pct=excluded.air_pct,sound_pct=excluded.sound_pct,buzzer_wired=excluded.buzzer_wired,buzzer_on=excluded.buzzer_on,ac_wired=excluded.ac_wired,ac_on=excluded.ac_on`).bind(
    SAFETY_ID, t, num(r.wifi_rssi, -120, 0), num(r.smoke_pct, 0, 100), typeof r.flame === 'boolean' ? bool(r.flame) : null, num(r.air_pct, 0, 100), num(r.sound_pct, 0, 100), bool(control.buzzer_wired === true), bool(control.buzzer_on === true), bool(control.ac_wired === true), bool(control.ac_on === true)).run();
  const safety = await updateSafety(env, cfg, t, before);
  const acked = await applyAcks(env, payload, SAFETY_ID, t);
  return respond({ok: true, accepted_acks: acked, commands: await pendingCommands(env, SAFETY_ID), config: {smoke_threshold: cfg.smoke_threshold, sound_red: cfg.sound_red, noise_buzzer: cfg.noise_buzzer ? 1 : 0}, alarm_level: safety.level, temp_rise: safety.rise, peer: safety.main, fast: await isBusy(env, SAFETY_ID)});
}

export async function syncPayload(payload, env) {
  if (payload.device_id === SAFETY_ID) return syncSafetyBoard(payload, env);
  if (payload.device_id !== DEVICE_ID) return error(400, 'Thiết bị không đúng');
  const t = now();
  const r = payload.readings || {};
  const control = payload.controls || {};
  const temperature = num(r.temperature, -30, 90);
  const humidity = num(r.humidity, 0, 100);
  const light = num(r.light_pct, 0, 100);
  const lightA1 = num(r.light_a1_pct, 0, 100);
  const fan = num(control.fan_pct, 0, 100);
  const rssi = num(r.wifi_rssi, -120, 0);
  if (!payload.readings || typeof payload.readings!=='object' || Array.isArray(payload.readings)) return error(400,'Thiếu dữ liệu cảm biến');
  if (!['auto','manual'].includes(control.light_mode) || !['auto','manual'].includes(control.fan_mode)) return error(400, 'Trạng thái thiết bị không hợp lệ');
  await runTimers(env, t, ['master','light','fan','ac','attendance'], (...a) => doTimer(env, ...a));
  // V6: thông số bổ sung (không bắt buộc, bỏ trống khi chưa lắp cảm biến)
  const cfg = await readSettings(env);
  const prev = await readTelemetry(env);
  const co2 = num(r.co2_ppm, 0, 10000), noise = num(r.noise_db, 0, 150), smoke = num(r.smoke_pct, 0, 100);
  const flame = typeof r.flame === 'boolean' ? bool(r.flame) : null;
  // V6: máy lạnh (firmware cũ không gửi → để trống)
  const acMode = ['auto','manual'].includes(control.ac_mode) ? control.ac_mode : null;
  const lcdText = typeof payload.lcd_text === 'string' && /^[ -~]{0,32}$/.test(payload.lcd_text) ? payload.lcd_text : null;
  let tempRise = num(r.temp_rise, -50, 50);
  if (tempRise === null && temperature !== null) {
    const ref = await env.DB.prepare('SELECT ts,temperature FROM readings WHERE ts BETWEEN ? AND ? AND temperature IS NOT NULL ORDER BY ts ASC LIMIT 1').bind(t - 300000, t - 50000).first();
    if (ref) tempRise = Math.round((temperature - ref.temperature) / ((t - ref.ts) / 60000) * 10) / 10;
  }
  const before = await alarmBefore(env);
  await env.DB.prepare(`INSERT INTO telemetry (device_id,received_at,temperature,humidity,light_pct,light_a1_pct,system_active,light_mode,light_on,fan_mode,fan_pct,door_open,wifi_rssi)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(device_id) DO UPDATE SET
     received_at=excluded.received_at,temperature=excluded.temperature,humidity=excluded.humidity,light_pct=excluded.light_pct,
     light_a1_pct=excluded.light_a1_pct,system_active=excluded.system_active,light_mode=excluded.light_mode,
     light_on=excluded.light_on,fan_mode=excluded.fan_mode,fan_pct=excluded.fan_pct,door_open=excluded.door_open,wifi_rssi=excluded.wifi_rssi`).bind(
       DEVICE_ID,t,temperature,humidity,light,lightA1,bool(control.system_active),control.light_mode,bool(control.light_on),control.fan_mode,fan === null ? 0 : fan,bool(control.door_open),rssi).run();
  await env.DB.prepare('UPDATE telemetry SET co2_ppm=?,noise_db=?,smoke_pct=?,flame=?,trash_open=?,lcd_text=?,temp_rise=?,ac_mode=?,ac_on=?,ac_wired=? WHERE device_id=?').bind(
       co2,noise,smoke,flame,bool(control.trash_open),lcdText,tempRise,acMode,acMode ? bool(control.ac_on === true) : null,acMode ? bool(control.ac_wired === true) : null,DEVICE_ID).run();
  // Thống kê điện năng: cộng thời gian theo trạng thái lần gửi trước (bỏ qua khoảng mất kết nối > 2 phút)
  if (prev && prev.received_at && t - prev.received_at > 0 && t - prev.received_at <= 120000) {
    const dt = (t - prev.received_at) / 1000, day = today(prev.received_at);
    const add = async (device, sec) => { if (sec > 0) await env.DB.prepare('INSERT INTO device_time(class_date,device,seconds) VALUES(?,?,?) ON CONFLICT(class_date,device) DO UPDATE SET seconds=seconds+excluded.seconds').bind(day, device, sec).run(); };
    await add('online', dt);
    if (prev.light_on) await add('light', dt);
    if (prev.fan_pct > 0) await add('fan', dt * prev.fan_pct / 100);
    if (prev.ac_on && prev.ac_wired) await add('ac', dt);
  }
  const safety = await updateSafety(env, cfg, t, before);
  const acked = await applyAcks(env, payload, DEVICE_ID, t);
  await env.DB.prepare('UPDATE telemetry SET attendance_session_id=?,camera_receiving=? WHERE device_id=?').bind(validSession(payload.attendance_session_id)?payload.attendance_session_id:null,bool(payload.camera_receiving===true),DEVICE_ID).run();
  const events=Array.isArray(payload.scans)?payload.scans.slice(0,16):[];
  const acceptedIds=[];
  for(const scan of events){
    if(!scan || typeof scan.event_id!=='string' || !/^[A-Za-z0-9:_-]{6,100}$/.test(scan.event_id))continue;
    const source=scan.source===undefined?'rfid':scan.source;
    const sid=validSession(scan.session_id)?scan.session_id:null;
    let identity='',student=null,confidence=null;
    if(source==='rfid'){
      if(typeof scan.uid!=='string'||!/^[A-Fa-f0-9:]{8,24}$/.test(scan.uid))continue;
      identity=scan.uid.toUpperCase();student=RFID_IDS.get(identity)||null;
    }else if(source==='ai'){
      identity=normalizeLabel(scan.label); if(!identity)continue;
      confidence=num(scan.confidence,0,100);
      student=STUDENT_IDS.has(identity)&&confidence!==null&&confidence>=AI_CONFIDENCE?identity:null;
    }else continue;
    // Idempotency includes event ID across sessions and source; old RFID event IDs
    // already in the legacy table cannot be replayed as new attendance.
    const tEvent=now();
    await env.DB.prepare(`INSERT OR IGNORE INTO attendance_events(event_id,session_id,source,identity,student_id,confidence,received_at,eligible)
      VALUES(?,?,?,?,?,?,?,CASE WHEN ? IS NOT NULL AND EXISTS(SELECT 1 FROM attendance_sessions WHERE id=? AND ended_at IS NULL)
      AND NOT EXISTS(SELECT 1 FROM scans WHERE event_id=?) THEN 1 ELSE 0 END)`).bind(scan.event_id,sid,source,identity,student,confidence,tEvent,student,sid,scan.event_id).run();
    // Keep the old RFID scan log for access auditing, but don't write daily attendance.
    if(source==='rfid') await env.DB.prepare('INSERT OR IGNORE INTO scans(event_id,uid,scanned_at,class_date,recognized) VALUES(?,?,?,?,?)').bind(scan.event_id,identity,tEvent,today(tEvent),student?1:0).run();
    // V6: khi đang sơ tán, lượt RFID/AI hợp lệ = học sinh đã ra điểm tập trung an toàn
    if(student){const drill=await openDrill(env);if(drill&&JSON.parse(drill.expected_json).includes(student))await env.DB.prepare('INSERT OR IGNORE INTO evac_safe(drill_id,student_id,ts,source) VALUES(?,?,?,?)').bind(drill.id,student,tEvent,source).run();}
    acceptedIds.push(scan.event_id);
  }
  // Camera AI OhStem: lớp 'bao_luc' trong cùng mô hình điểm danh → cảnh báo bạo lực
  const acceptedAlerts=[];
  for(const a of (Array.isArray(payload.safety_alerts)?payload.safety_alerts.slice(0,4):[])){
    if(!a||typeof a.event_id!=='string'||!EVENT_ID_RE.test(a.event_id))continue;
    const label=normalizeLabel(a.label),conf=num(a.confidence,0,100),dur=num(a.duration_ms,0,600000);
    if(!label||conf===null)continue;
    try{await recordSafetyAlert(env,a.event_id,label,conf,dur,'camera');acceptedAlerts.push(a.event_id);}catch(e){console.error('safety alert',e);}
  }
  const active=await openSession(env);
  return respond({ok:true,accepted_scan_ids:acceptedIds,accepted_alert_ids:acceptedAlerts,accepted_acks:acked,attendance_session:active?.id||null,commands:await pendingCommands(env,DEVICE_ID),config:{light_threshold:cfg.light_threshold,fan_temp_threshold:cfg.fan_temp_threshold,ac_temp_threshold:cfg.ac_temp_threshold,trash_cm:cfg.trash_cm},alarm_level:safety.level,peer:safety.second,fast:await isBusy(env,DEVICE_ID)});
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    if (!url.pathname.startsWith('/api/')) return env.ASSETS.fetch(request);
    if (!requireEnv(env)) return error(503, 'Chưa cấu hình cơ sở dữ liệu và khóa');
    env = {...env, ORIGIN: url.origin, ...(ctx?.waitUntil && {WAIT: p => ctx.waitUntil(p)})};
    try {
      const method = request.method;
      const hook = method === 'POST' && /^\/api\/(zalo|telegram)\/webhook$/.exec(url.pathname);
      if (hook) return await botWebhook(hook[1], request, env, LMS);
      if (['GET', 'POST'].includes(method) && url.pathname === '/api/notify/email') return await emailPage(request, env, url, LMS);
      if (method === 'GET' && url.pathname === '/api/public/status') {
        return respond({ ok:true, ...publicTelemetry(await readTelemetry(env), await readTelemetry(env, SAFETY_ID)) });
      }
      if (method === 'GET' && url.pathname === '/api/public/camera') {
        let cameraUrl = '';
        try {
          const u = new URL(String(env.CAMERA_PUBLIC_URL || ''));
          if (['http:', 'https:'].includes(u.protocol) && !u.username && !u.password) cameraUrl = u.href;
        } catch {}
        return respond({ ok: true, url: cameraUrl, ai_enabled: false });
      }
      if (method === 'GET' && url.pathname === '/api/public/settings') return respond({ ok: true, settings: await readSettings(env) });
      if (method === 'GET' && url.pathname === '/api/public/history') return await publicHistory(env, url);
      if (method === 'GET' && url.pathname === '/api/public/energy') return await publicEnergy(env, url);
      if (method === 'GET' && url.pathname === '/api/public/materials') return await publicMaterials(env);
      if (method === 'POST' && url.pathname === '/api/public/chat') return await publicChat(request, env);
      if (method === 'POST' && url.pathname === '/api/auth/login') return await login(request, env);
      if (method === 'GET' && url.pathname === '/api/auth/session') return respond({ ok: true, authenticated: await staffName(request, env) !== null });
      if (method === 'POST' && url.pathname === '/api/auth/logout') return await logout(request, env);
      if (url.pathname === '/api/device/sync' && method === 'POST') {
        if (!await matches(request.headers.get('x-device-key'),env.DEVICE_TOKEN)) return error(401,'Thiết bị chưa xác thực');
        return await syncPayload(await parseBody(request),env);
      }
      if (url.pathname.startsWith('/api/lms/')) return await handleLms(request, env, url, LMS);
      const staff = await staffName(request, env);
      if (staff === null) return error(401, 'Cần đăng nhập');
      env = {...env, ACTOR: staff}; // nhật ký ghi đúng người thao tác
      if (method === 'GET' && url.pathname === '/api/admin/status') return await status(env);
      // Private roster; the camera sends labels, not image data.
      if (method === 'GET' && url.pathname === '/api/admin/camera-roster') {
        return respond({ ok: true, expected_total: 10, names: CLASS_NAMES, rfid_configured: 2 });
      }
      if (method === 'POST' && url.pathname === '/api/admin/attendance-session') return await changeSession(request,env);
      if (method === 'GET' && url.pathname === '/api/admin/attendance') return await attendance(env, url);
      if (method === 'GET' && url.pathname === '/api/admin/history') return await history(env);
      if (method === 'POST' && url.pathname === '/api/admin/settings') return await saveSettings(request, env);
      if (method === 'GET' && url.pathname === '/api/admin/timers') return respond({ok: true, timers: await listTimers(env, now())});
      if (method === 'POST' && url.pathname === '/api/admin/timers') return await timersSave(request, env);
      if (method === 'GET' && url.pathname === '/api/admin/log') return await adminLog(env);
      if (method === 'POST' && url.pathname === '/api/admin/materials') return await saveMaterial(request, env);
      if (method === 'GET' && url.pathname === '/api/admin/evac') return await evacStatus(env);
      if (method === 'POST' && url.pathname === '/api/admin/evac') return await evacChange(request, env);
      if (method === 'POST' && url.pathname === '/api/admin/ai-attendance') return await aiAttendance(request, env);
      if (method === 'GET' && url.pathname === '/api/admin/safety') return await safetyList(env);
      if (method === 'POST' && url.pathname === '/api/admin/safety/alert') return await safetyAlert(request, env);
      if (method === 'GET' && url.pathname === '/api/admin/seats') return await seatsGet(env);
      if (method === 'POST' && url.pathname === '/api/admin/seats') return await seatsSave(request, env);
      if (method === 'POST' && url.pathname === '/api/admin/safety/heartbeat') return await safetyHeartbeat(request, env);
      if (method === 'POST' && url.pathname === '/api/admin/safety/config') return await safetyConfigSave(request, env);
      if (method === 'POST' && url.pathname === '/api/admin/safety/ack') return await safetyAck(request, env);
      if (method === 'POST' && url.pathname === '/api/admin/command') {
        return await command(request,env);
      }
      return error(404, 'Không tìm thấy API');
    } catch (ex) {
      if (ex instanceof SyntaxError || ex?.message === 'BODY_TOO_LARGE' || ex?.message === 'JSON_REQUIRED' || ex?.message === 'INVALID_OBJECT') return error(400, 'Nội dung yêu cầu không hợp lệ');
      console.error('LHTM API error:', ex);
      return error(500, 'Lỗi máy chủ. Kiểm tra nhật ký Functions trên Netlify');
    }
  }
};
