// Hẹn giờ tự động: đúng giờ, đúng ngày, làm bù, không chạy lặp. Chạy: node --experimental-sqlite tests/test_timers.mjs
import assert from 'node:assert/strict';
import {readFileSync, readdirSync} from 'node:fs';
import {DatabaseSync} from 'node:sqlite';
import worker from '../worker/src/index.js';
const root = new URL('../', import.meta.url), sql = new DatabaseSync(':memory:');
for (const m of readdirSync(new URL('worker/migrations/', root)).filter(f => f.endsWith('.sql')).sort()) sql.exec(readFileSync(new URL('worker/migrations/' + m, root), 'utf8'));
const stmt = (q, a = []) => ({bind: (...b) => stmt(q, b), first: async () => sql.prepare(q).get(...a) || null, all: async () => ({results: sql.prepare(q).all(...a)}), run: async () => ({meta: {changes: sql.prepare(q).run(...a).changes}})});
const env = {DB: {prepare: q => stmt(q)}, ASSETS: {}, ADMIN_PASSWORD: 'TEST_ONLY_PASSWORD', DEVICE_TOKEN: 'TEST_ONLY_TOKEN'}, host = 'https://x.example';
let n = 0, cookie = ''; const ck = (x, m) => { assert.ok(x, m); n++; };
const MIN = 60e3, H = 60 * MIN, D = 24 * H, vn = (day, h, m = 0) => Date.UTC(2027, 0, day, h - 7, m);   // 04/01/2027 là thứ Hai
let clock = vn(4, 6, 50); Date.now = () => clock;
const api = async (p, body, key) => { const r = await worker.fetch(new Request(host + p, {method: body ? 'POST' : 'GET', headers: {cookie, origin: host, ...(body && {'content-type': 'application/json'}), ...(key && {'x-device-key': key})}, body: body && JSON.stringify(body)}), env); if (r.headers.get('set-cookie')) cookie = r.headers.get('set-cookie').split(';')[0]; return {status: r.status, ...await r.json()}; };
let acks = [];
const one = async () => { const r = await api('/api/device/sync', {device_id: 'lhtm-yolo-uno', readings: {temperature: 28}, controls: {system_active: true, light_mode: 'auto', fan_mode: 'auto'}, acks}, 'TEST_ONLY_TOKEN'); assert.equal(r.status, 200, r.error); acks = r.commands.map(c => ({id: c.id, result: 'ok'})); return r.commands.map(c => `${c.target}=${c.value}`).join(); };
const two = async () => (await api('/api/device/sync', {device_id: 'lhtm-yolo-uno-2', readings: {}, controls: {}}, 'TEST_ONLY_TOKEN')).config.noise_buzzer;
ck((await api('/api/admin/timers')).status === 401, 'cần đăng nhập');
await api('/api/auth/login', {password: 'TEST_ONLY_PASSWORD'});
const add = async (time, target, value, days = [1, 2, 3, 4, 5]) => { const r = await api('/api/admin/timers', {action: 'add', time, target, value, days}); assert.equal(r.status, 200, r.error); return r.timers; };
await add('07:00', 'light', true); await add('11:00', 'light', 'auto'); await add('07:00', 'attendance', 'start'); await add('07:15', 'attendance', 'stop');
await add('09:00', 'noise', false); await add('09:20', 'noise', true); await add('23:59', 'ac', false, [1]); const l = await add('06:30', 'fan', 30);
ck(l.find(t => t.target === 'light' && t.value === true).next === vn(4, 7), 'lần tới: hôm nay 7 giờ'); ck(l.find(t => t.target === 'fan').next === vn(5, 6, 30), 'đã qua 6:30 hôm nay thì để sang mai');
ck(await one() === '', 'chưa tới giờ, và 6:30 đặt sau giờ đó nên không chạy');
clock = vn(4, 7); ck(await one() === 'light=true', 'đúng 7 giờ: bật đèn'); ck((await api('/api/admin/status')).controls && sql.prepare('SELECT COUNT(*) n FROM attendance_sessions WHERE ended_at IS NULL').get().n === 1, 'mở phiên điểm danh');
clock += 3000; ck(await one() === '', 'chỉ chạy một lần');
clock = vn(4, 7, 15); await one(); ck(sql.prepare('SELECT COUNT(*) n FROM attendance_sessions WHERE ended_at IS NULL').get().n === 0, 'kết thúc phiên điểm danh');
clock = vn(4, 9, 1); ck(await two() === 0, 'giờ ra chơi: tắt nhắc ồn'); clock = vn(4, 9, 20); ck(await two() === 1, 'hết giờ ra chơi: bật lại');
clock = vn(4, 11, 25); ck(await one() === 'light_mode=auto', 'mạch mất mạng 25 phút: làm bù');
clock = vn(5, 0, 0) + 2000; ck(await one() === 'ac=false', '23:59 qua nửa đêm vẫn chạy');
clock = vn(5, 7, 31); ck(await one() === '', 'trễ quá 30 phút: bỏ qua, 6:30 cũng bỏ');
clock = vn(9, 7); acks = []; ck(await one() === '', 'thứ Bảy không chạy lịch thứ 2–6'); clock = vn(11, 7); ck(await one() === 'fan=30,light=true', 'thứ Hai tuần sau chạy lại; 6:30 vừa đủ 30 phút nên làm bù, xếp trước');
// Một lần
clock = vn(12, 20); await api('/api/auth/login', {password: 'TEST_ONLY_PASSWORD'}); const o = await add('05:00', 'fan', 100, []); ck(o.find(t => !t.days.length).next === vn(13, 5), 'một lần: giờ gần nhất sắp tới');
acks = []; clock = vn(13, 5); ck(await one() === 'fan=100', 'một lần: chạy'); ck(sql.prepare('SELECT enabled FROM timers WHERE days=0').get().enabled === 0, 'chạy xong tự tắt');
await api('/api/auth/login', {password: 'TEST_ONLY_PASSWORD'}); const log = (await api('/api/admin/log')).logs; ck(log.some(x => x.actor === 'Hẹn giờ tự động' && x.action === 'Quạt D7: 100%'), 'nhật ký ghi là hẹn giờ');
ck(log.some(x => x.actor === 'Hẹn giờ tự động' && /nhắc trật tự: Tắt/.test(x.action)), 'nhật ký nhắc trật tự');
console.log(`PASS ${n} timer assertions (SQLite; đồng hồ giả lập)`);
