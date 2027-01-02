// Bấm thử trang Học tập trên trình duyệt thật (Chromium), nối với mã Worker thật và SQLite giả lập D1.
// Chạy: node --experimental-sqlite tests/test_lms_browser.mjs [thư mục lưu ảnh]
import assert from 'node:assert/strict';
import http from 'node:http';
import {createRequire} from 'node:module';
import {readFileSync, readdirSync, existsSync, mkdirSync} from 'node:fs';
import {DatabaseSync} from 'node:sqlite';
import worker from '../worker/src/index.js';
const {chromium} = createRequire(import.meta.url)('playwright');
const root = new URL('../', import.meta.url), shots = process.argv[2]; if (shots) mkdirSync(shots, {recursive: true});
const sql = new DatabaseSync(':memory:'); sql.exec('PRAGMA foreign_keys=ON;');
for (const m of readdirSync(new URL('worker/migrations/', root)).filter(f => f.endsWith('.sql')).sort()) sql.exec(readFileSync(new URL(`worker/migrations/${m}`, root), 'utf8'));
const DB = {prepare(q) { const stmt = (args = []) => ({bind: (...a) => stmt(a), first: async () => sql.prepare(q).get(...args) || null, all: async () => ({results: sql.prepare(q).all(...args)}), run: async () => ({meta: {changes: sql.prepare(q).run(...args).changes}})}); return stmt(); }};
const TYPES = {html: 'text/html; charset=utf-8', js: 'text/javascript', css: 'text/css', png: 'image/png', webmanifest: 'application/manifest+json'};
// Giống Cloudflare: /hoc-tap trả hoc-tap.html, còn /hoc-tap.html chuyển hướng về /hoc-tap
const serve = dir => async request => { let p = new URL(request.url).pathname; if (p === '/') p = '/index.html'; else if (p.endsWith('.html') && dir === 'worker/public') return new Response(null, {status: 307, headers: {location: p.slice(0, -5)}}); if (!/\.\w+$/.test(p)) p += '.html';
  const f = new URL(dir + p, root); return existsSync(f) ? new Response(readFileSync(f), {headers: {'content-type': TYPES[p.split('.').pop()] || 'application/octet-stream'}}) : new Response('404', {status: 404}); };
const env = {DB, ASSETS: {fetch: serve('worker/public')}, ADMIN_PASSWORD: 'TEST_ONLY_PASSWORD', DEVICE_TOKEN: 'TEST_ONLY_TOKEN'};
const listen = handler => new Promise(ok => { const s = http.createServer(async (q, a) => { const parts = []; for await (const c of q) parts.push(c); const r = await handler(new Request(`http://${q.headers.host}${q.url}`, {method: q.method, headers: q.headers, body: parts.length ? Buffer.concat(parts) : undefined}));
  const h = Object.fromEntries(r.headers); delete h['set-cookie']; const c = r.headers.getSetCookie(); if (c.length) h['set-cookie'] = c; a.writeHead(r.status, h); a.end(Buffer.from(await r.arrayBuffer())); }).listen(0, 'localhost', () => ok([s, `http://localhost:${s.address().port}`])); });
const [s1, REAL] = await listen(r => worker.fetch(r, env)), demoServe = serve('preview'), [s2, DEMO] = await listen(demoServe);
const browser = await chromium.launch(), errors = []; let n = 0; const ck = (x, m) => { assert.ok(x, m); n++; };
const open = async (o = {}) => { const c = await browser.newContext({viewport: {width: 390, height: 844}, serviceWorkers: 'block', ...o}), p = await c.newPage(); p.on('pageerror', e => errors.push(String(e))); p.setDefaultTimeout(8000); return p; };
const has = (p, t) => p.getByText(t).first().waitFor(), tap = (p, name, exact = true) => p.getByRole('button', {name, exact}).first().click();
const fits = async (p, m) => ck(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), 'tràn ngang: ' + m);
const shot = async (p, name) => { await fits(p, name); if (shots) await p.screenshot({path: `${shots}/${name}.png`, fullPage: true}); };
const login = async (p, code, pass) => { await p.fill('#code', code); await p.fill('#pass', pass); await tap(p, 'Đăng nhập'); };

/* 1. Cổng chọn vai trò ở trang chính */
const gv = await open({viewport: {width: 1200, height: 900}}), hs = await open();
await hs.goto(REAL + '/'); await has(hs, 'Bạn là ai?'); await shot(hs, 'cong');
await hs.goto('about:blank'); await hs.goto(REAL + '/#home'); ck(await hs.locator('#role-gate').isVisible(), 'link có #home vẫn hỏi vai trò');
await gv.goto(REAL + '/'); await tap(gv, 'Xem trang lớp, không đăng nhập'); ck(!await gv.locator('#role-gate').isVisible(), 'đóng cổng');
await gv.locator('a.nav-item', {hasText: 'Học tập'}).click(); await has(gv, 'Bạn là ai?'); await gv.locator('[data-go=vao-giao-vien]').click();

/* 2. Quản trị cấp tài khoản, giáo viên đăng nhập */
await login(gv, 'admin', 'sai-mat-khau'); await gv.locator('.err').waitFor(); ck(await gv.inputValue('#code') === 'admin', 'giữ lại tên đăng nhập');
await login(gv, 'admin', 'TEST_ONLY_PASSWORD'); await has(gv, 'Lớp chưa có tài khoản học sinh nào.'); await shot(gv, 'gv-trong');
await tap(gv, 'Tài khoản'); await tap(gv, 'Cấp PIN cho các em chưa có'); await has(gv, 'PIN vừa cấp');
await gv.waitForFunction(() => document.querySelectorAll('.pin').length === 10); ck(true, 'cấp đủ 10 PIN');
const pin = await gv.locator('.msg', {hasText: 'HS02'}).locator('.pin').innerText();
await gv.fill('#tn', 'Cô Lan'); await gv.fill('#tc', 'co.lan'); await tap(gv, 'Tạo tài khoản giáo viên');
const gvp = await gv.locator('.msg', {hasText: 'co.lan'}).locator('div').innerText(); await tap(gv, 'Đăng xuất'); await has(gv, 'Bạn là ai?');
await gv.locator('[data-go=vao-giao-vien]').click(); await login(gv, 'co.lan', gvp); await has(gv, 'Đặt mật khẩu mới');
await gv.fill('#cur', gvp); await gv.fill('#n1', 'mat-khau-gv-1'); await gv.fill('#n2', 'mat-khau-gv-2'); await tap(gv, 'Lưu'); await has(gv, 'Hai lần nhập chưa giống nhau');
await gv.fill('#cur', gvp); await gv.fill('#n1', 'mat-khau-gv-1'); await gv.fill('#n2', 'mat-khau-gv-1'); await tap(gv, 'Lưu'); await has(gv, 'Chưa có tín hiệu từ lớp');

/* 3. Giáo viên đăng bài học và giao bài tập */
const day = ms => new Date(ms + 7 * 3600e3).toISOString().slice(0, 10), yest = day(Date.now() - 864e5);
sql.prepare("INSERT INTO attendance_sessions(id,class_date,started_at,ended_at) VALUES('p1',?,?,?)").run(yest, Date.now() - 9e7, Date.now() - 864e5);
sql.prepare("INSERT INTO attendance_presence(session_id,student_id,first_seen,source) VALUES('p1','hao_nam',?,'ai')").run(Date.now() - 9e7);
await tap(gv, 'Giao bài'); await gv.fill('#lt', 'Parabol <b>x</b>'); await gv.fill('#ld', yest); await gv.fill('#lh0', 'Dạng đồ thị'); await gv.fill('#lb0', 'a > 0 thì quay lên'); await tap(gv, 'Thêm một phần'); ck(await gv.inputValue('#lt') === 'Parabol <b>x</b>', 'thêm phần không mất chữ đã nhập');
await gv.fill('#lh1', 'Tìm đỉnh'); await gv.fill('#lb1', 'x = -b/2a'); await tap(gv, 'Đăng bài học'); await has(gv, 'Parabol <b>x</b>'); await shot(gv, 'gv-giao-bai');
await gv.fill('#wt', 'Luyện tập'); await gv.fill('#wu', day(Date.now() + 2 * 864e5) + 'T21:00'); await gv.fill('#q0', '1 + 1 = ?'); await gv.fill('#o0-0', '1'); await gv.fill('#o0-2', '2'); await tap(gv, 'Giao cho lớp');
await has(gv, 'chưa chọn đáp án đúng'); await gv.check('#c0-2'); await gv.fill('#e0', 'Một cộng một bằng hai'); await gv.check('#wess'); await tap(gv, 'Giao cho lớp');
await gv.locator('[data-go^=giao-bai-]').waitFor(); ck(true, 'giao bài, bỏ ô trống và giữ đúng đáp án');

/* 4. Học sinh: đăng nhập, đổi PIN, học ở nhà */
await hs.goto(REAL + '/hoc-tap.html#vao-hoc-sinh'); await login(hs, 'hs02', pin); await has(hs, 'Đặt PIN của riêng em'); await hs.fill('#cur', pin); await hs.fill('#n1', '482915'); await hs.fill('#n2', '482915'); await tap(hs, 'Lưu');
await has(hs, 'Tối nay còn 2 việc'); await has(hs, /hạn.*21:00/); await shot(hs, 'hs-toi-nay');
await tap(hs, 'Bài học'); await has(hs, 'Parabol <b>x</b>'); ck(await hs.locator('main b b').count() === 0, 'không chạy HTML do người dùng nhập'); await tap(hs, 'Mở');
await hs.locator('[data-a$=":0:1"]').click(); await hs.waitForSelector('[data-a$=":0:1"][aria-pressed=true]'); await hs.locator('[data-a$=":1:0"]').click(); await hs.waitForSelector('[data-a$=":1:0"][aria-pressed=true]');
await hs.fill('#note', 'Em chưa rõ công thức'); await tap(hs, 'Gửi cho giáo viên'); await has(hs, 'Đã gửi cho giáo viên'); await shot(hs, 'hs-bai-hoc');
await tap(hs, 'Bài tập'); await tap(hs, 'Làm bài'); await hs.locator('.opts button').nth(1).click(); ck(!(await hs.content()).includes('Một cộng một'), 'chưa nộp thì không thấy lời giải');
await hs.context().setOffline(true); await hs.fill('#essay', 'Bài viết khi mất mạng'); await has(hs, 'bản nháp đang lưu trên máy này');
await hs.context().setOffline(false); await hs.waitForFunction(() => Object.keys(localStorage).some(k => k.startsWith('scai-lms-draft-') && JSON.parse(localStorage[k]).saved)); ck(sql.prepare('SELECT essay FROM lms_submissions').get().essay === 'Bài viết khi mất mạng', 'có mạng lại thì nháp lên máy chủ');
await hs.reload(); ck(await hs.inputValue('#essay') === 'Bài viết khi mất mạng', 'tải lại không mất bài'); await tap(hs, 'Nộp bài'); await has(hs, 'Em đúng 1/1 câu'); await has(hs, 'Một cộng một bằng hai'); await shot(hs, 'hs-da-nop');
await tap(hs, 'Học bù'); await has(hs, 'Parabol'); await shot(hs, 'hs-hoc-bu'); await tap(hs, 'Em có đi học, báo điểm danh sai'); await has(hs, 'chờ giáo viên kiểm tra');
await tap(hs, 'Hỏi'); await hs.fill('#q', 'Câu hỏi giấu tên'); await hs.selectOption('#vis', 'anon'); await tap(hs, 'Gửi câu hỏi'); await has(hs, 'Em (ẩn tên với lớp)'); await hs.fill('#meet', 'Ra chơi thứ Tư'); await tap(hs, 'Gửi lịch hẹn'); await has(hs, 'Chờ giáo viên xác nhận'); await shot(hs, 'hs-hoi');

/* 5. Giáo viên xem kết quả và trả lời */
await gv.reload(); await tap(gv, 'Tổng kết'); await has(gv, 'Nên giảng lại: Tìm đỉnh'); await has(gv, 'Em chưa rõ công thức'); await shot(gv, 'gv-tong-ket');
await tap(gv, 'Giao bài'); await gv.locator('[data-go^=giao-bai-]').click(); await has(gv, 'Bài viết khi mất mạng');
await tap(gv, 'Hỏi đáp'); await gv.locator('textarea').fill('Cô trả lời em'); await tap(gv, 'Gửi trả lời'); await has(gv, 'Đã trả lời: Cô trả lời em'); await tap(gv, 'Đồng ý gặp'); await gv.getByRole('button', {name: 'Đồng ý gặp'}).waitFor({state: 'detached'}); await tap(gv, 'Em có đi học'); await gv.getByRole('button', {name: 'Em có đi học'}).waitFor({state: 'detached'}); await shot(gv, 'gv-hoi-dap');
await tap(gv, 'Trên lớp'); await tap(gv, 'Chọn một em'); await tap(gv, 'Chia 3 nhóm'); await tap(gv, '3 phút'); ck(await gv.locator('.groups .msg').count() === 3, 'chia nhóm'); await shot(gv, 'gv-tren-lop');
await gv.getByRole('link', {name: 'Điều khiển lớp'}).click(); await gv.waitForFunction(() => document.querySelector('#auth-toggle').textContent === 'Đăng xuất'); ck(!await gv.locator('#role-gate').isVisible(), 'giáo viên điều khiển lớp không cần đăng nhập hay chọn vai trò lần hai');
await hs.reload(); await has(hs, 'Giáo viên: Cô trả lời em'); await has(hs, 'Giáo viên đồng ý'); await tap(hs, 'Học bù'); await has(hs, 'không ghi em vắng');
await tap(hs, 'Đăng xuất'); await has(hs, 'Bạn là ai?'); ck(await hs.evaluate(() => !Object.keys(localStorage).some(k => k.startsWith('scai-lms-'))), 'thoát thì xóa dữ liệu trên máy');
await hs.goto(REAL + '/hoc-tap#hoi'); await has(hs, 'Bạn là ai?'); ck(true, 'chưa đăng nhập không vào được');

/* 5b. Zalo khi web chưa có bot */
await gv.goto(REAL + '/hoc-tap#thong-bao'); await has(gv, 'Quản trị viên chưa kết nối kênh gửi tin nào'); ck(true, 'chưa có bot thì nói rõ');

/* 6. Service worker: mở được khi mất mạng */
const sw = await open({serviceWorkers: 'allow'}); await sw.goto(REAL + '/#home'); await sw.evaluate(() => navigator.serviceWorker.ready); await sw.waitForFunction(() => navigator.serviceWorker.controller);
await sw.goto(REAL + '/hoc-tap.html'); ck(new URL(sw.url()).pathname === '/hoc-tap' && (await sw.title()).startsWith('Học tập'), 'link .html đi đúng trang'); await sw.context().setOffline(true); await sw.reload(); await has(sw, 'Bạn là ai?'); ck((await sw.title()).startsWith('Học tập'), 'mất mạng vẫn mở được trang'); 

/* 7. Bản demo Netlify, giao diện tối */
const d = await open({colorScheme: 'dark'}); await d.goto(DEMO + '/scai-v6-preview.html'); await has(d, 'Bạn là ai?'); await d.locator('#role-gate a').first().click(); await tap(d, 'Đăng nhập'); await has(d, 'Tối nay còn'); await shot(d, 'demo-hs');
for (const t of ['Bài học', 'Bài tập', 'Học bù', 'Hỏi']) { await tap(d, t); await shot(d, 'demo-' + t.replace(/\W/g, '')); }
await d.fill('#q', 'Câu hỏi từ bản demo'); await tap(d, 'Gửi câu hỏi'); await has(d, 'Câu hỏi từ bản demo'); await tap(d, 'Đăng xuất'); await has(d, 'Bạn là ai?'); await d.locator('[data-go=vao-giao-vien]').click(); await tap(d, 'Đăng nhập'); await has(d, 'Nên giảng lại'); await shot(d, 'demo-gv');
for (const t of ['Giao bài', 'Hỏi đáp', 'Trên lớp', 'Tài khoản']) { await tap(d, t); await shot(d, 'demo-gv-' + t.replace(/\W/g, '')); }
await tap(d, 'Hỏi đáp'); await has(d, 'Câu hỏi từ bản demo'); await d.getByRole('link', {name: 'Điều khiển lớp'}).click(); await d.waitForFunction(() => document.querySelector('#auth-toggle').textContent === 'Đăng xuất'); ck(!await d.locator('#role-gate').isVisible(), 'demo: giáo viên sang trang điều khiển');
await d.goto(DEMO + '/hoc-tap.html#thong-bao'); await has(d, 'Kênh của tôi'); await d.locator('[data-a="nlink:telegram"]').click(); await has(d, /DEMO-/); await shot(d, 'demo-thong-bao-ma'); await d.getByText('Đang nhận tin', {exact: true}).waitFor({timeout: 15000});
await d.uncheck('#ch-telegram-attendance'); await has(d, 'Đã lưu'); await d.reload(); await has(d, 'Kênh của tôi'); ck(!await d.isChecked('#ch-telegram-attendance') && await d.isChecked('#ch-telegram-alert'), 'nhớ loại tin từng kênh');
await d.fill('#mail-me', 'co.lan@example.com'); await tap(d, 'Gửi thư xác nhận'); await has(d, 'Đã gửi thư xác nhận tới co.lan@example.com.'); await has(d, 'Đang nhận tin ở co.lan@example.com'); 
await tap(d, 'Cài đặt'); await d.locator('.plist input[type=email]').fill('ph@example.com'); await shot(d, 'demo-thong-bao'); await d.locator('.plist form button').click(); await has(d, 'Đã gửi thư xác nhận tới ph@example.com.'); ck(true, 'email phụ huynh');
await tap(d, 'Tổng kết'); await tap(d, 'Báo phụ huynh'); await tap(d, 'Bấm lần nữa để gửi'); await has(d, 'Đã báo phụ huynh'); ck(true, 'demo báo phụ huynh');
/* 8. Quản trị xem cách cài kênh gửi */
const ad = await open(); await ad.goto(REAL + '/hoc-tap#vao-giao-vien'); await login(ad, 'admin', 'TEST_ONLY_PASSWORD'); await has(ad, 'Nên giảng lại'); await tap(ad, 'Tài khoản'); await tap(ad, 'Nhận thông báo'); await has(ad, 'Kênh gửi của web');
for (const c of ['Zalo', 'Telegram', 'Email']) await ad.locator('summary', {hasText: c}).click(); await has(ad, 'TELEGRAM_BOT_TOKEN'); ck(await ad.locator('[data-a^=nsetup]:disabled').count() === 3, 'chưa có khóa thì chưa kết nối được'); await shot(ad, 'admin-thong-bao');
ck(errors.length === 0, errors.join('\n'));
await browser.close(); s1.close(); s2.close(); console.log('PASS', n, 'LMS browser checks; real Worker code, SQLite only, no Cloudflare.'); process.exit(0);
