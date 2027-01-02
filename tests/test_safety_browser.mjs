// Bấm thử trang Giám sát an toàn: mã Worker thật + SQLite, camera giả của Chromium, mô hình thử luôn trả "bao_luc",
// và phần gửi web của camera_ip_bao_luc.py. Chạy: TFJS=/đường/dẫn/tf.min.js node --experimental-sqlite tests/test_safety_browser.mjs [thư mục ảnh]
import assert from 'node:assert/strict';
import http from 'node:http';
import {spawn} from 'node:child_process';
import {createRequire} from 'node:module';
import {readFileSync, readdirSync, existsSync, mkdirSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {DatabaseSync} from 'node:sqlite';
import worker from '../worker/src/index.js';
import {createCamera, CAMERA_PATH} from '../netlify/lib/camera.mjs';
const {chromium} = createRequire(import.meta.url)('playwright');
const root = new URL('../', import.meta.url), shots = process.argv[2]; if (shots) mkdirSync(shots, {recursive: true});
const sql = new DatabaseSync(':memory:'); sql.exec('PRAGMA foreign_keys=ON;');
for (const m of readdirSync(new URL('worker/migrations/', root)).filter(f => f.endsWith('.sql')).sort()) sql.exec(readFileSync(new URL(`worker/migrations/${m}`, root), 'utf8'));
const DB = {prepare(q) { const stmt = (args = []) => ({bind: (...a) => stmt(a), first: async () => sql.prepare(q).get(...args) || null, all: async () => ({results: sql.prepare(q).all(...args)}), run: async () => ({meta: {changes: sql.prepare(q).run(...args).changes}})}); return stmt(); }};
const TYPES = {html: 'text/html; charset=utf-8', js: 'text/javascript', css: 'text/css', png: 'image/png'};
const serve = dir => async request => { let p = new URL(request.url).pathname; if (p === '/') p = '/index.html'; if (!/\.\w+$/.test(p)) p += '.html'; const f = new URL(dir + p, root); return existsSync(f) ? new Response(readFileSync(f), {headers: {'content-type': TYPES[p.split('.').pop()] || 'application/octet-stream'}}) : new Response('404', {status: 404}); };
const env = {DB, ASSETS: {fetch: serve('worker/public')}, ADMIN_PASSWORD: 'TEST_ONLY_PASSWORD', DEVICE_TOKEN: 'TEST_ONLY_TOKEN'};
const mem = new Map(), cam = createCamera({get: async k => mem.get(k)?.data ?? null, getWithMetadata: async k => mem.get(k) ?? null, set: async (k, data, o) => void mem.set(k, {data, metadata: o.metadata}), setJSON: async (k, data) => void mem.set(k, {data}), delete: async k => void mem.delete(k)},
  async r => (await (await worker.fetch(new Request(new URL('/api/auth/session', r.url), {headers: {cookie: r.headers.get('cookie') || ''}}), env)).json()).authenticated);
const listen = handler => new Promise(ok => { const s = http.createServer(async (q, a) => { const parts = []; for await (const c of q) parts.push(c); const r = await handler(new Request(`http://${q.headers.host}${q.url}`, {method: q.method, headers: q.headers, body: parts.length ? Buffer.concat(parts) : undefined}));
  const h = Object.fromEntries(r.headers); delete h['set-cookie']; const c = r.headers.getSetCookie(); if (c.length) h['set-cookie'] = c; a.writeHead(r.status, h); a.end(Buffer.from(await r.arrayBuffer())); }).listen(0, () => ok([s, s.address().port])); });
const [s1, port] = await listen(r => new URL(r.url).pathname === CAMERA_PATH ? cam(r) : worker.fetch(r, env)), REAL = `http://localhost:${port}`, [s2, p2] = await listen(serve('preview')), DEMO = `http://localhost:${p2}`;
const browser = await chromium.launch({args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream']}), errors = []; let n = 0; const ck = (x, m) => { assert.ok(x, m); n++; };
// Mô hình thử: gộp trung bình ảnh rồi lớp Dense có trọng số 0, độ lệch nghiêng hẳn về bao_luc
const weights = Buffer.from(new Float32Array([0, 0, 0, 0, 0, 0, 0, 6]).buffer), model = {format: 'layers-model', modelTopology: {class_name: 'Sequential', config: {name: 's', layers: [{class_name: 'GlobalAveragePooling2D', config: {name: 'g', batch_input_shape: [null, 224, 224, 3], dtype: 'float32'}}, {class_name: 'Dense', config: {name: 'd', units: 2, activation: 'softmax', use_bias: true}}]}}, weightsManifest: [{paths: ['w.bin'], weights: [{name: 'd/kernel', shape: [3, 2], dtype: 'float32'}, {name: 'd/bias', shape: [2], dtype: 'float32'}]}]};
const open = async o => { const c = await browser.newContext({viewport: {width: 390, height: 844}, serviceWorkers: 'block', ...o}), p = await c.newPage(); p.on('pageerror', e => errors.push(String(e))); p.setDefaultTimeout(15000);
  await p.route('https://cdn.jsdelivr.net/**', r => process.env.TFJS ? r.fulfill({path: process.env.TFJS, contentType: 'text/javascript'}) : r.abort());
  await p.route('**/test-model/*', r => { const f = r.request().url().split('/').pop(); return f === 'model.json' ? r.fulfill({json: model}) : f === 'metadata.json' ? r.fulfill({json: {labels: ['binh_thuong', 'bao_luc'], imageSize: 224}}) : r.fulfill({body: weights, contentType: 'application/octet-stream'}); }); return p; };
const has = (p, t) => p.getByText(t).first().waitFor(), tap = (p, name) => p.getByRole('button', {name, exact: true}).first().click();
const shot = async (p, name) => { ck(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), 'tràn ngang ' + name); if (shots) await p.screenshot({path: `${shots}/${name}.png`, fullPage: true}); };

const p = await open({viewport: {width: 1200, height: 900}});
await p.goto(REAL + '/giam-sat#bao-luc'); await has(p, 'Dành cho giáo viên'); ck(!await p.locator('#gs-app').isVisible(), 'chưa đăng nhập không thấy cảnh báo');
await p.click('#gs-to-login'); await p.fill('#code', 'admin'); await p.fill('#pass', 'TEST_ONLY_PASSWORD'); await tap(p, 'Đăng nhập'); await has(p, 'Chưa nối camera trong lớp.'); ck(p.url().includes('/giam-sat'), 'đăng nhập xong quay lại trang giám sát'); await shot(p, 'an-toan-trong');

// Chương trình camera IP: đăng nhập, báo còn chạy, gửi cảnh báo
const py = spawn('python3', ['-c', `import sys,time\nsys.dont_write_bytecode=True\nsys.path.insert(0,${JSON.stringify(fileURLToPath(new URL('ai_training', root)))})\nimport camera_ip_lop_hoc as k\nc=k.base\nd=c.ViolenceDetector(["binh_thuong","bao_luc"])\na=None\nfor i in range(20):\n a=a or d.update([.05,.95],i*.2)\nw=k.ClassSite("http://127.0.0.1:${port}","TEST_ONLY_PASSWORD");w.login()\nc.time.sleep=lambda s,z=time.sleep:z(min(s,.2))\nw.start_heartbeat(lambda:True);time.sleep(.2);time.sleep(.2);time.sleep(.2);time.sleep(.2)\nw.send_alert(a)\nw.send_seats([{"label":"chi_kien","box":(.05,.1,.3,.5)},{"label":"hao_nam","box":(.4,.1,.65,.5)}],{"chi_kien"})`]);
let out = ''; py.stdout.on('data', x => out += x); py.stderr.on('data', x => out += x); ck(await new Promise(ok => py.on('close', ok)) === 0, out);
await has(p, 'Đang phát hiện bạo lực.'); await p.locator('#gs-alarm').waitFor(); ck((await p.locator('#gs-alarm').innerText()).includes('Camera báo lúc'), 'trang kêu báo khi camera IP gửi cảnh báo'); await shot(p, 'an-toan-canh-bao'); await tap(p, 'Đã thấy');
const main = await p.context().newPage(); await main.goto(REAL + '/#home'); await tap(main, 'Xem trang lớp, không đăng nhập'); await main.locator('#v6-safety').waitFor(); ck(await main.locator('#v6-safety-n').innerText() === '1', 'trang lớp hiện băng đỏ'); await main.close();
// Hình camera: chương trình Python phát ở 127.0.0.1, trang hiện lên; tắt chương trình thì trang nói rõ
const PY = `import sys,time\nsys.dont_write_bytecode=True\nsys.path.insert(0,${JSON.stringify(fileURLToPath(new URL('ai_training', root)))})\nimport numpy as np,camera_ip_bao_luc as c\nclass K:\n def latest(s):\n  f=np.zeros((1080,1920,3),np.uint8);f[:,:960]=(200,120,40);f[300:800,1200:1600]=(60,180,240);return f,time.time()\n`;
const far = spawn('python3', ['-c', PY + `w=c.Website("http://127.0.0.1:${port}","TEST_ONLY_PASSWORD");w.login()\nc.RemoteView.IDLE=1\nc.RemoteView(K(),w,lambda:12.3,lambda:True)\ntime.sleep(60)`], {stdio: 'inherit'});
await p.waitForTimeout(2500); ck(!mem.has('camera/frame'), 'không ai xem thì laptop không gửi hình'); await tap(p, 'Xem hình camera'); await p.locator('#gs-live-img:not([hidden])').waitFor(); ck(await p.evaluate(() => document.querySelector('#gs-live-img').naturalWidth) === 640 && await p.locator('#gs-live-tag').innerText() === 'Nghi có xô xát, kiểm tra ngay', 'xem hình từ máy khác'); await tap(p, 'Ẩn hình');
for (let i = 0; i < 40 && mem.has('camera/frame'); i++) await p.waitForTimeout(500); ck(!mem.has('camera/frame'), 'ngừng xem thì hình bị xóa khỏi máy chủ'); far.kill();
await tap(p, 'Xem hình mượt (chỉ trên laptop chạy camera)'); await has(p, 'Chưa thấy chương trình camera trên máy này');
const live = spawn('python3', ['-c', PY + `c.LocalView.start(K(),${JSON.stringify(REAL)},lambda:12.3,lambda:False)\ntime.sleep(60)`], {stdio: 'inherit'});
await p.locator('#gs-live-img:not([hidden])').waitFor(); ck(await p.evaluate(() => document.querySelector('#gs-live-img').naturalWidth) === 960 && await p.locator('#gs-live-tag').innerText() === 'Mức nghi ngờ 12%', 'hình camera hiện trên trang'); await shot(p, 'hinh-camera'); live.kill(); await has(p, 'Chưa thấy chương trình camera trên máy này'); await tap(p, 'Ẩn hình');
// Cấu hình: báo lỗi khi nhập sai, lưu, rồi chương trình camera nhận
await has(p, 'Chương trình trên laptop chưa nhận cấu hình từ web'); await p.fill('[name=fps]', '99'); await tap(p, 'Lưu cấu hình'); await has(p, 'nhập từ 1 đến 15'); await p.fill('[name=fps]', '4'); await p.fill('[name=threshold]', '70'); await tap(p, 'Lưu cấu hình'); await has(p, 'Đã lưu.');
ck(JSON.parse(sql.prepare('SELECT config_json c FROM safety_config').get().c).threshold === 70, 'lưu cấu hình từ trang');
sql.exec('UPDATE safety_camera SET fps=1.2,peak=33,config_at=(SELECT updated_at FROM safety_config)'); await has(p, 'Laptop đang dùng đúng cấu hình này: ngưỡng 70%, 4 khung/giây'); await has(p, 'Laptop chỉ chạy được 1,2 khung/giây'); await p.locator('#gs-guide summary').click(); ck((await p.locator('#gs-get').innerText()).includes('/tai-ve/chay_giam_sat.bat'), 'lệnh tải chương trình'); await shot(p, 'an-toan-cau-hinh'); await p.setViewportSize({width: 390, height: 844}); await shot(p, 'an-toan-cau-hinh-dt'); await p.setViewportSize({width: 1200, height: 900});
await tap(p, 'Báo nhầm'); await has(p, 'Giáo viên xác nhận đúng 0 trong 1'); ck(await p.locator('#gs-n-bad').innerText() === '1', 'thống kê báo nhầm');
sql.exec('UPDATE safety_camera SET last_seen=last_seen-300000'); await has(p, 'Camera trong lớp đã ngừng.'); ck(true, 'biết khi chương trình tắt');
await tap(p, 'Thử cảnh báo'); await has(p, 'CẢNH BÁO THỬ'); ck(sql.prepare('SELECT COUNT(*) n FROM safety_alerts').get().n === 1, 'thử cảnh báo không ghi vào dữ liệu thật'); await tap(p, 'Đã thấy'); await p.locator('#gs-sim:not([disabled])').waitFor();
if (process.env.TFJS) { sql.exec("UPDATE safety_alerts SET ts=ts-60000"); await p.fill('#gs-model-url', REAL + '/test-model/'); await tap(p, 'Tải mô hình'); await has(p, 'Đã tải · 2 lớp'); await tap(p, 'Bật camera và AI'); await p.locator('#gs-alarm').waitFor(); await p.waitForFunction(() => document.querySelector('#gs-n-open').textContent === '1'); ck(sql.prepare('SELECT COUNT(*) n FROM safety_alerts').get().n === 2, 'webcam + mô hình thật chạy và ghi cảnh báo'); await tap(p, 'Đã thấy'); await tap(p, 'Dừng'); }
sql.exec("INSERT INTO attendance_sessions(id,class_date,started_at) VALUES('s1','2026-12-31',1)"); sql.exec("INSERT INTO attendance_events(event_id,session_id,source,identity,student_id,confidence,received_at,eligible) VALUES('ev-1','s1','ai','hao_nam','hao_nam',95,2,1)");
await tap(p, 'Vị trí trong lớp'); await has(p, '1/2 chỗ có người'); ck((await p.locator('.gs-seat.warn').innerText()) === 'Chí Kiên' && (await p.locator('.gs-seat.away').innerText()) === 'Hạo Nam', 'đối chiếu cửa với chỗ ngồi'); await shot(p, 'vi-tri');
await tap(p, 'Webcam dự phòng'); await has(p, 'Phiên đang mở'); await shot(p, 'an-toan-diem-danh');

const d = await open({colorScheme: 'dark'}); await d.goto(DEMO + '/scai-v6-preview.html'); await tap(d, 'Xem trang lớp, không đăng nhập'); await d.locator('a.nav-item', {hasText: 'An toàn'}).click(); await d.click('#gs-to-login'); await tap(d, 'Đăng nhập'); await has(d, 'Đang phát hiện bạo lực.'); await shot(d, 'demo-an-toan');
await tap(d, 'Thử cảnh báo'); await has(d, 'CẢNH BÁO THỬ'); await d.waitForFunction(() => document.querySelector('#gs-n-open').textContent === '1'); if (shots) await d.screenshot({path: shots + '/demo-an-toan-bao.png'}); await tap(d, 'Đã thấy'); await tap(d, 'Đúng, đã xử lý'); await has(d, 'Giáo viên xác nhận đúng 2 trong 3'); ck(true, 'demo xác nhận cảnh báo'); await tap(d, 'Vị trí trong lớp'); await has(d, '8/10 chỗ có người'); await has(d, 'Đang điểm danh ở cửa.'); await shot(d, 'demo-vi-tri');
ck(errors.length === 0, errors.join('\n')); await browser.close(); console.log('PASS', n, 'safety browser checks; fake camera and constant test model, no real IP camera or Cloudflare.'); process.exit(0);
