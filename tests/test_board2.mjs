// Mạch số 2 (lửa, khói, không khí, âm thanh, còi) với máy chủ thật + SQLite giả lập D1. Chưa thử trên mạch/Cloudflare thật.
// Chạy: node --experimental-sqlite tests/test_board2.mjs
import assert from 'node:assert/strict';
import {readFileSync, readdirSync} from 'node:fs';
import {DatabaseSync} from 'node:sqlite';
import worker from '../worker/src/index.js';
const root = new URL('../', import.meta.url), sql = new DatabaseSync(':memory:');
for (const m of readdirSync(new URL('worker/migrations/', root)).filter(f => f.endsWith('.sql')).sort()) sql.exec(readFileSync(new URL(`worker/migrations/${m}`, root), 'utf8'));
const stmt = (q, a = []) => ({bind: (...b) => stmt(q, b), first: async () => sql.prepare(q).get(...a) || null, all: async () => ({results: sql.prepare(q).all(...a)}), run: async () => ({meta: {changes: sql.prepare(q).run(...a).changes}})});
const env = {DB: {prepare: q => stmt(q)}, ASSETS: {fetch: async () => new Response('')}, ADMIN_PASSWORD: 'TEST_ONLY_PASSWORD', DEVICE_TOKEN: 'TEST_ONLY_TOKEN'};
const host = 'https://lhtm.example'; let cookie = '', n = 0, clock = Date.UTC(2027, 0, 2, 1); Date.now = () => clock;
const ck = (ok, l) => { assert.ok(ok, l); n++; };
async function api(path, body = null, key = null) {
  const h = {cookie}; if (body) { h['content-type'] = 'application/json'; h.origin = host; } if (key) h['x-device-key'] = key;
  const r = await worker.fetch(new Request(host + path, {method: body ? 'POST' : 'GET', headers: h, body: body ? JSON.stringify(body) : undefined}), env);
  return {status: r.status, body: await r.json(), cookie: r.headers.get('set-cookie')};
}
const b1 = (readings = {}, extra = {}) => api('/api/device/sync', {device_id: 'lhtm-yolo-uno', readings: {temperature: 28, humidity: 70, light_pct: 50, ...readings}, controls: {system_active: true, light_mode: 'auto', fan_mode: 'auto', fan_pct: 0}, ...extra}, env.DEVICE_TOKEN);
const b2 = (readings = {}, extra = {}) => api('/api/device/sync', {device_id: 'lhtm-yolo-uno-2', readings: {smoke_pct: 10, air_pct: 22.5, sound_pct: 15, flame: false, wifi_rssi: -60, ...readings}, controls: {buzzer_wired: true, buzzer_on: false}, acks: [], ...extra}, env.DEVICE_TOKEN);
const pub = async () => (await api('/api/public/status')).body, alarms = () => sql.prepare('SELECT level FROM alarms ORDER BY id').all().map(a => a.level).join();

await b1(); let s = await pub();
ck(s.online && !s.safety_seen && s.smoke_pct === null && s.air_pct === null && s.buzzer_on === null, 'chưa có mạch 2: để trống, như cũ');
ck((await api('/api/device/sync', {device_id: 'lhtm-yolo-uno-2', readings: {}}, 'WRONG')).status === 401, 'mạch 2 cũng cần khóa');
ck((await api('/api/device/sync', {device_id: 'lhtm-yolo-uno-3', readings: {}}, env.DEVICE_TOKEN)).status === 400, 'mã mạch lạ');
ck((await api('/api/device/sync', {device_id: 'lhtm-yolo-uno-2'}, env.DEVICE_TOKEN)).status === 400, 'thiếu số đo');
let r = await b2(); ck(r.status === 200 && r.body.alarm_level === 0 && r.body.config.smoke_threshold === 40 && r.body.config.sound_red === 40 && !r.body.commands.length, 'mạch 2 đồng bộ');
s = await pub(); ck(s.temperature === 28 && s.smoke_pct === 10 && s.air_pct === 22.5 && s.sound_pct === 15 && s.flame === false && s.safety_online && s.buzzer_on === false, 'web gộp số đo hai mạch');
await b1(); s = await pub(); ck(s.smoke_pct === 10 && s.flame === false, 'mạch 1 gửi không xóa số của mạch 2');
await b2({smoke_pct: 400, air_pct: 'x', sound_pct: -1, flame: 1}); s = await pub(); ck(s.smoke_pct === null && s.air_pct === null && s.sound_pct === null && s.flame === null, 'số sai thành trống');

// Báo cháy gộp từ hai mạch
r = await b2({smoke_pct: 75}); ck(r.body.alarm_level === 1 && alarms() === '1', 'chỉ khói = cảnh báo sớm');
r = await b1(); ck(r.body.alarm_level === 1 && alarms() === '1', 'mạch 1 gửi xen kẽ: không mất mức báo, không ghi trùng');
r = await b2({flame: true}); ck(r.body.alarm_level === 2 && alarms() === '1,2' && (await pub()).flame === true, 'có lửa = cháy ngay');
r = await b1(); ck(r.body.alarm_level === 2 && r.body.peer.flame === true, 'web chuyển tin có lửa cho mạch 1 để mở cửa');
await b2({flame: true}); ck(alarms() === '1,2', 'cháy kéo dài ghi một lần');
r = await b2(); ck(r.body.alarm_level === 0 && (await pub()).alarm_level === 0 && (await b1()).body.peer.flame === false, 'hết lửa: báo cả mạch 1');
await b2({flame: null}); ck((await b1()).body.peer.flame === null, 'chưa có số đo lửa thì nói không biết, không nói hết lửa');
r = await b1({temp_rise: 3}); ck(r.body.alarm_level === 1, 'chỉ nhiệt tăng nhanh = cảnh báo sớm');
await b1({temp_rise: 3}); r = await b2({smoke_pct: 60}); ck(r.body.alarm_level === 2 && r.body.temp_rise === true && r.body.peer.temperature === 28 && /Khói/.test((await pub()).alarm_reasons) && /Nhiệt độ/.test((await pub()).alarm_reasons), 'nhiệt tăng (mạch 1) + khói (mạch 2) = cháy, còi mạch 2 nhận mức 2');
await b1(); await b2();

// Không khí kém báo lên web một lần mỗi đợt
const airs = () => sql.prepare('SELECT reasons FROM alarms WHERE level=0').all().map(a => a.reasons);
ck(!airs().length && (await pub()).air_bad === false, 'không khí bình thường');
await b2({air_pct: 41}); await b1(); await b2({air_pct: 44}); await b2({air_pct: 33}); s = await pub();
ck(airs().length === 1 && /41%/.test(airs()[0]) && s.air_bad === true && s.alarm_level === 0, 'vượt ngưỡng 35%: báo web, không báo lại khi dao động');
await b2({air_pct: 29}); ck((await pub()).air_bad === false, 'dưới 30%: hết báo'); await b2({air_pct: 50}); ck(airs().length === 2, 'đợt mới: báo lại');
await b2();

// Một mạch mất kết nối
clock += 30000; r = await b2({flame: true, smoke_pct: 75}); s = await pub(); ck(!s.online && s.safety_online && s.alarm_level === 2 && s.temperature === null, 'mạch 1 mất mạng: vẫn báo cháy');
ck(/BÁO CHÁY/.test((await api('/api/public/chat', {message: 'chào'})).body.reply), 'trợ lý vẫn báo cháy');
clock += 30000; r = await b1(); s = await pub(); ck(s.online && !s.safety_online && s.safety_seen && s.smoke_pct === null && s.alarm_level === 0 && r.body.peer === null, 'mạch 2 mất mạng: không hiện số cũ, mạch 1 biết là mất tin');
clock += 30000; ck((await pub()).alarm_level === 0, 'cả hai mất mạng: không hiện mức cũ');

// Còi
ck((await api('/api/admin/command', {target: 'buzzer', value: 'mute'})).status === 401, 'tắt còi cần đăng nhập');
cookie = (await api('/api/auth/login', {password: 'TEST_ONLY_PASSWORD'})).cookie.split(';')[0];
ck((await api('/api/admin/command', {target: 'buzzer', value: 'off'})).status === 400, 'lệnh còi lạ');
const id = (await api('/api/admin/command', {target: 'buzzer', value: 'mute'})).body.id, lamp = (await api('/api/admin/command', {target: 'light', value: true})).body.id;
r = await b1(); ck(r.body.commands.length === 1 && r.body.commands[0].id === lamp, 'lệnh đèn chỉ tới mạch 1');
r = await b2(); ck(r.body.commands.length === 1 && r.body.commands[0].id === id && r.body.commands[0].value === 'mute', 'lệnh còi chỉ tới mạch 2');
await b1({}, {acks: [{id, result: 'ok'}]}); ck((await b2()).body.commands.length === 1, 'mạch 1 không xác nhận thay mạch 2');
await b2({}, {acks: [{id, result: 'ok'}]}); ck(!(await b2()).body.commands.length, 'mạch 2 xác nhận');
ck((await api('/api/admin/log')).body.logs.some(l => l.action === 'Còi báo D5: Tắt 2 phút' && l.result === 'Thiết bị đã xác nhận'), 'nhật ký còi');

// Ngưỡng, lịch sử, trợ lý
ck((await api('/api/admin/settings', {smoke_threshold: 30})).status === 200 && (await b2()).body.config.smoke_threshold === 30, 'đổi ngưỡng khói');
ck((await api('/api/admin/settings', {sound_yellow: 50})).status === 400, 'vàng phải dưới đỏ');
clock += 61000; await b2(); await b1();
for (const m of ['air_pct', 'sound_pct', 'smoke_pct']) ck((await api('/api/public/history?metric=' + m)).body.points.length > 0, 'lịch sử ' + m);
await b1(); ck(/không khí đang 2[23] %.*15 %/.test((await api('/api/public/chat', {message: 'lớp có ồn không'})).body.reply), 'trợ lý đọc số của mạch 2');
console.log(`PASS ${n} board 2 assertions (SQLite giả lập D1; chưa thử trên Cloudflare thật/mạch thật)`);
