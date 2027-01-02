// Bấm thử Điều khiển thiết bị trên Chromium: mã máy chủ thật + mạch 1, mạch 2 giả lập (gửi theo đúng nhịp của firmware).
// Chạy: node --experimental-sqlite tests/test_control_browser.mjs [thư mục ảnh]
import assert from 'node:assert/strict';
import http from 'node:http';
import {createRequire} from 'node:module';
import {readFileSync, readdirSync, existsSync, mkdirSync} from 'node:fs';
import {DatabaseSync} from 'node:sqlite';
import worker from '../worker/src/index.js';
const {chromium} = createRequire(import.meta.url)('playwright');
const root = new URL('../', import.meta.url), shots = process.argv[2]; if (shots) mkdirSync(shots, {recursive: true});
const sql = new DatabaseSync(':memory:');
for (const m of readdirSync(new URL('worker/migrations/', root)).filter(f => f.endsWith('.sql')).sort()) sql.exec(readFileSync(new URL('worker/migrations/' + m, root), 'utf8'));
const stmt = (q, a = []) => ({bind: (...b) => stmt(q, b), first: async () => sql.prepare(q).get(...a) || null, all: async () => ({results: sql.prepare(q).all(...a)}), run: async () => ({meta: {changes: sql.prepare(q).run(...a).changes}})});
const TYPES = {html: 'text/html; charset=utf-8', js: 'text/javascript', css: 'text/css', png: 'image/png'};
const assets = dir => async r => { let p = new URL(r.url).pathname; if (p === '/') p = '/index.html'; const f = new URL(dir + p, root); return existsSync(f) ? new Response(readFileSync(f), {headers: {'content-type': TYPES[p.split('.').pop()] || 'application/octet-stream'}}) : new Response('', {status: 404}); };
const env = {DB: {prepare: q => stmt(q)}, ASSETS: {fetch: assets('worker/public')}, ADMIN_PASSWORD: 'TEST_ONLY_PASSWORD', DEVICE_TOKEN: 'TEST_ONLY_TOKEN'};
const listen = h => new Promise(ok => { const s = http.createServer(async (q, a) => { const b = []; for await (const c of q) b.push(c); const r = await h(new Request(`http://${q.headers.host}${q.url}`, {method: q.method, headers: q.headers, body: b.length ? Buffer.concat(b) : undefined})); const o = Object.fromEntries(r.headers); delete o['set-cookie']; const c = r.headers.getSetCookie(); if (c.length) o['set-cookie'] = c; a.writeHead(r.status, o); a.end(Buffer.from(await r.arrayBuffer())); }).listen(0, () => ok([s, s.address().port])); });
const [s1, port] = await listen(r => worker.fetch(r, env)), URL1 = `http://localhost:${port}`, [s2, p2] = await listen(assets('preview'));
let n = 0; const ck = (x, m) => { assert.ok(x, m); n++; }, sleep = ms => new Promise(r => setTimeout(r, ms));
// Mạch giả lập: mỗi lần gửi mất khoảng 1 giây, rồi nghỉ 2 giây (0,6 giây khi web báo đang bận)
const c1 = {system_active: true, light_mode: 'auto', light_on: false, fan_mode: 'auto', fan_pct: 100, ac_mode: 'auto', ac_on: false, ac_wired: true, door_open: false, trash_open: false};
let run = true, refuse = false;
const post = async body => (await fetch(URL1 + '/api/device/sync', {method: 'POST', headers: {'content-type': 'application/json', 'x-device-key': 'TEST_ONLY_TOKEN'}, body: JSON.stringify(body)})).json();
async function board() {
  let acks = [];
  while (run) {
    await sleep(500); const r = await post({device_id: 'lhtm-yolo-uno', readings: {temperature: 30.7, humidity: 65, light_pct: 60}, controls: c1, acks}); await sleep(500);
    acks = (r.commands || []).map(c => { if (refuse) return {id: c.id, result: 'rejected'}; const v = c.value; if (c.target === 'light') Object.assign(c1, {light_mode: 'manual', light_on: v}); else if (c.target === 'fan') Object.assign(c1, {fan_mode: 'manual', fan_pct: v}); else if (c.target === 'ac') Object.assign(c1, {ac_mode: 'manual', ac_on: v}); else c1[c.target] = v; return {id: c.id, result: 'ok'}; });
    await sleep(acks.length ? 200 : r.fast ? 600 : 2000);
  }
}
const loop = board();
await post({device_id: 'lhtm-yolo-uno-2', readings: {air_pct: 13, sound_pct: 12, flame: false}, controls: {ac_wired: true, ac_on: false}});
await sleep(800);
const browser = await chromium.launch(), errors = [];
const p = await (await browser.newContext({viewport: {width: 1280, height: 900}, serviceWorkers: 'block'})).newPage(); p.setDefaultTimeout(12000); p.on('pageerror', e => errors.push(String(e)));
await p.addInitScript(() => sessionStorage.setItem('scai-gate', '1'));
await p.goto(URL1 + '/#overview'); await p.click('#auth-toggle'); await p.fill('#admin-password', 'TEST_ONLY_PASSWORD'); await p.click('#auth-form button[type=submit]');
const text = (sel, t) => p.waitForFunction(([s, x]) => document.querySelector(s)?.textContent.includes(x), [sel, t]);
await text('#fan-status', '100% · Tự động'); await p.waitForFunction(() => !document.querySelector('#cmd-light').disabled);
// Đèn: hiện ngay điều vừa bấm, rồi mạch xác nhận
let t = Date.now(); await p.click('#cmd-light');
ck(await p.textContent('#light-status') === 'Đang gửi tới mạch…' && await p.textContent('#cmd-light') === 'Tắt đèn' && await p.inputValue('#light-mode') === 'manual', 'bấm là đổi ngay, ghi rõ đang gửi');
await text('#light-status', 'Đang sáng · Thủ công'); const took = Date.now() - t; ck(c1.light_on && took < 9000, 'mạch xác nhận sau ' + took);
await p.selectOption('#light-mode', 'auto'); await sleep(1500); ck(await p.inputValue('#light-mode') === 'auto', 'ô chế độ không nhảy về giá trị cũ'); await text('#light-status', 'Tự động');
// Quạt: kéo thanh tới 60, trong lúc kéo web có cập nhật cũng không nhảy
const set = (sel, v, done = true) => p.$eval(sel, (e, [v, done]) => { e.value = v; e.dispatchEvent(new Event('input', {bubbles: true})); if (done) e.dispatchEvent(new Event('change', {bubbles: true})); }, [v, done]);
await set('#fan-speed', 60, false); await sleep(5500); ck(await p.inputValue('#fan-speed') === '60', 'thanh tốc độ giữ nguyên khi đang chọn');
await set('#fan-speed', 60); await text('#fan-status', 'Đang gửi'); await text('#fan-status', '60% · Thủ công'); ck(c1.fan_pct === 60, 'quạt chạy 60%');
await p.click('#cmd-fan'); await text('#fan-status', '0% · Thủ công'); ck(c1.fan_pct === 0, 'tắt quạt');
await p.click('#v6-ac-body button:has-text("Bật")'); await text('#v6-ac-body', 'Đang gửi'); await text('#v6-ac-body', 'Đang bật · Thủ công'); ck(c1.ac_on, 'máy lạnh');
// Mạch từ chối: quay về trạng thái thật
refuse = true; await p.click('#cmd-light'); await text('#toast', 'Mạch từ chối'); await text('#light-status', 'Đang sáng · Tự động'); refuse = false;
// Ngưỡng ngay tại thiết bị
const saved = () => JSON.parse(sql.prepare('SELECT json FROM settings').get().json);
for (const [k, v] of [['light_threshold', 45], ['fan_temp_threshold', 28.5], ['ac_temp_threshold', 31.5], ['trash_cm', 15], ['air_warn', 50], ['smoke_threshold', 55], ['temp_rise', 3]]) {
  await set(`[data-th] [data-v6-set=${k}]`, v); await p.waitForFunction(([k, v]) => { const e = document.querySelector(`[data-th] [data-v6-set=${k}]`); return Number(e.value) === v && document.querySelector('#toast').textContent.includes('Đã lưu ngưỡng'); }, [k, v]);
  await sleep(250); ck(saved()[k] === v, 'lưu ' + k);
}
await set('[data-th] [data-v6-set=ac_temp_threshold]', 25); await text('#toast', 'phải cao hơn'); await p.waitForFunction(() => document.querySelector('[data-th] [data-v6-set=ac_temp_threshold]').value === '31.5'); ck(saved().ac_temp_threshold === 31.5, 'không cho thấp hơn ngưỡng quạt');
// Hẹn giờ
await p.selectOption('#v6-timer-form [name=target]', 'fan'); await p.selectOption('#v6-timer-form [name=value]', '60'); await p.fill('#v6-timer-form [name=time]', '07:30'); await p.click('#v6-timer-form button[type=submit]');
await text('#v6-timer-list', 'Quạt: Bật 60%'); ck((await p.textContent('#v6-timer-list')).includes('T2 T3 T4 T5 T6'), 'hẹn giờ từ thứ Hai đến thứ Sáu');
await p.selectOption('#v6-timer-form [name=target]', 'noise'); await p.selectOption('#v6-timer-form [name=value]', 'false'); await p.fill('#v6-timer-form [name=time]', '09:00'); await p.click('#v6-timer-form button[type=submit]'); await text('#v6-timer-list', 'Còi nhắc trật tự: Tắt');
await p.click('.v6-timer button:has-text("Tạm dừng")'); await text('#v6-timer-list', 'Đang tạm dừng');
const shot = async (q, name) => { ck(await q.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), 'tràn ngang ' + name); if (shots) { await q.locator('#controls-panel').screenshot({path: `${shots}/${name}-dieu-khien.png`}); await q.locator('#v6-timers').screenshot({path: `${shots}/${name}-hen-gio.png`}); } };
await shot(p, 'may-tinh'); await p.setViewportSize({width: 390, height: 844}); await sleep(300); await shot(p, 'dien-thoai');
await p.click('.v6-timer button:has-text("Xóa")'); await p.waitForFunction(() => document.querySelectorAll('.v6-timer').length === 1); ck(true, 'xóa hẹn giờ');
// Sơ đồ lớp
await p.goto(URL1 + '/#room'); await p.click('[data-v6-dev=fan] .v6-hit', {force: true}); await p.click('#v6-room-side button:has-text("30%")'); await text('#v6-room-side', 'Đang gửi'); await text('#v6-room-side', 'Đang chạy 30%'); ck(c1.fan_pct === 30, 'điều khiển trên sơ đồ');
// Bản demo
const d = await (await browser.newContext()).newPage(); d.on('pageerror', e => errors.push('demo ' + e)); await d.addInitScript(() => { sessionStorage.setItem('scai-gate', '1'); sessionStorage.setItem('scai-demo-admin', '1'); localStorage.setItem('scai-lang', 'en'); });
await d.goto(`http://localhost:${p2}/scai-v6-preview.html#overview`); await d.waitForFunction(() => document.querySelectorAll('.v6-timer').length === 2 && !document.querySelector('#cmd-light').disabled); await sleep(500);
const vi = await d.$$eval('#controls-panel, #v6-timers', els => els.map(e => e.innerText).join('\n').split('\n').filter(x => /[ăâđêôơưạảấầẩẫậắằẳẵặẹẻẽếềểễệỉịọỏốồổỗộớờởỡợụủứừửữựỳỵỷỹ]/i.test(x))); ck(!vi.length, 'chưa dịch: ' + vi.join(' | '));
ck(!errors.length, errors.join('\n'));
run = false; await loop; await browser.close(); s1.close(); s2.close();
console.log(`PASS ${n} control browser assertions (Chromium + mã máy chủ thật, mạch giả lập; đèn xác nhận sau ${(took / 1000).toFixed(1)} giây)`);
process.exit(0);
