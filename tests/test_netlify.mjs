// Máy chủ Netlify: lưu dữ liệu, nhiều yêu cầu cùng lúc, không gửi trùng tin Zalo, nhịp gửi của mạch.
import {existsSync, readFileSync} from 'node:fs';
import {netlify, VARS} from './netlify_env.mjs';
let n = 0; const ck = (x, m) => { n++; if (!x) throw new Error(m); };
const H = 'https://smartclassai-thpthothiky.netlify.app', net = await netlify();
const call = async (f, path, body, {key, cookie, origin = H, ctx} = {}) => {
  const r = await f(new Request(H + path, {method: body === undefined ? 'GET' : 'POST', headers: {...(body !== undefined && {'content-type': 'application/json'}), origin, ...(key && {'x-device-key': key}), ...(cookie && {cookie})}, body: body === undefined ? undefined : JSON.stringify(body)}), ctx);
  return {status: r.status, body: await r.json(), cookie: r.headers.get('set-cookie')?.split(';')[0]};
};
const K = {key: VARS.DEVICE_TOKEN};
const one = (x = {}) => ({device_id: 'lhtm-yolo-uno', readings: {temperature: 28, humidity: 60, light_pct: 50}, controls: {light_mode: 'auto', fan_mode: 'auto', fan_pct: 0, system_active: true}, ...x});
const two = (r = {}) => ({device_id: 'lhtm-yolo-uno-2', readings: {flame: false, air_pct: 10, sound_pct: 5, ...r}, controls: {}});

// Chưa đặt khóa thì nói rõ, không lộ giá trị khóa
const bare = await netlify({}), h0 = await call(bare.instance(), '/api/health');
ck(h0.status === 503 && h0.body.database && !h0.body.admin_password && !h0.body.device_token, 'health khi chưa có khóa');
ck((await call(bare.instance(), '/api/device/sync', one(), K)).status === 503, 'chưa cấu hình: 503');
await bare.stop();

const A = net.instance(), B = net.instance();
const h1 = await call(A, '/api/health'); ck(h1.status === 200 && h1.body.ok && !JSON.stringify(h1.body).includes('TEST_ONLY'), 'health');
ck((await call(A, '/api/device/sync', one(), {key: 'sai'})).status === 401, 'sai khóa: 401');
ck((await call(A, '/api/auth/login', {password: VARS.ADMIN_PASSWORD}, {origin: 'https://evil.example'})).status === 403, 'chặn trang khác');
// Hai mạch, hai tiến trình: số đo ghi ở A đọc được ở B
const s1 = await call(A, '/api/device/sync', one(), K); ck(s1.status === 200 && s1.body.idle === true, 'không ai xem web: gửi thưa');
for (const k of ['config', 'commands', 'accepted_acks', 'accepted_scan_ids', 'attendance_session', 'alarm_level', 'peer']) ck(k in s1.body, 'thiếu ' + k);
ck((await call(B, '/api/device/sync', two(), K)).body.peer.temperature === 28, 'mạch 2 nhận số đo mạch 1 qua web');
const st = (await call(B, '/api/public/status')).body; ck(st.online && st.safety_online && st.temperature === 28, 'web thấy hai mạch');
ck((await call(A, '/api/device/sync', one(), K)).body.idle === false, 'có người xem: gửi nhanh');
const login = await call(A, '/api/auth/login', {password: VARS.ADMIN_PASSWORD}); ck(login.status === 200 && login.cookie, 'đăng nhập');
const C = {cookie: login.cookie};
// Hình camera: chỉ giáo viên, chỉ khi có người xem, không lưu cơ sở dữ liệu
{const raw = (f, method, {body, cookie, origin = H, q = ''} = {}) => f(new Request(H + '/api/admin/camera/frame' + q, {method, body, headers: {...(body && {'content-type': 'image/jpeg'}), origin, ...(cookie && {cookie})}}));
const jpg = Buffer.from([0xff, 0xd8, 1, 2, 3]);
ck((await raw(A, 'GET')).status === 401 && (await raw(A, 'POST', {body: jpg})).status === 401, 'hình camera cần đăng nhập');
ck((await raw(A, 'GET', {cookie: 'lhtm_session=' + 'a'.repeat(64)})).status === 401, 'cookie giả');
ck((await raw(A, 'POST', {...C, body: jpg, origin: 'https://evil.example'})).status === 403, 'chặn trang khác gửi hình');
ck((await raw(A, 'POST', {...C, body: Buffer.from('<svg>')})).status === 400, 'chỉ nhận JPEG');
ck((await raw(A, 'POST', {...C, body: Buffer.alloc(260e3, 255)})).status === 413, 'hình quá lớn');
ck((await (await raw(A, 'POST', {...C, body: jpg})).json()).watch === false && !await net.store.get('camera/frame'), 'không ai xem: không giữ hình');
ck((await raw(B, 'GET', C)).status === 204, 'chưa có hình');
ck((await (await raw(A, 'POST', {...C, body: jpg, q: '?level=41&alert=1'})).json()).watch === true, 'laptop biết có người xem');
const f = await raw(B, 'GET', C); ck(f.status === 200 && Buffer.from(await f.arrayBuffer()).equals(jpg) && f.headers.get('x-level') === '41' && f.headers.get('x-alert') === '1' && f.headers.get('cache-control') === 'no-store', 'máy khác xem được hình');
await raw(A, 'POST', {...C, q: '?clear=1'}); ck(!await net.store.get('camera/frame'), 'xóa khi ngừng xem');
await net.store.set('camera/frame', new Uint8Array(jpg).buffer, {metadata: {t: Date.now() - 60e3}}); ck((await raw(B, 'GET', C)).status === 204 && !await net.store.get('camera/frame'), 'hình cũ bị xóa, không hiện');}
// Gửi cùng lúc từ 2 tiến trình: không mất lệnh, lượt quẹt thẻ hay bị ghi đè
const sid = '11111111-1111-4111-8111-111111111111';
ck((await call(B, '/api/admin/attendance-session', {action: 'start', session_id: sid}, C)).status === 200, 'mở phiên');
const label = ['chi_kien', 'gia_hung', 'hao_nam', 'the_phat', 'hoang_thinh', 'thien_kim'];
const all = await Promise.all([
  ...label.map((l, i) => call(i % 2 ? A : B, '/api/device/sync', one({scans: [{event_id: 'event-' + l, source: 'ai', label: l, confidence: 99, session_id: sid}]}), K)),
  call(A, '/api/admin/command', {target: 'lcd', value: 'Xin chao'}, C), call(B, '/api/device/sync', two(), K)]);
const bad = all.filter(r => r.status === 503).length; ck(all.every(r => r.status < 300), 'cùng lúc: ' + all.map(r => r.status) + ' bận ' + bad);
ck((await call(B, '/api/admin/attendance', undefined, C)).body.present === label.length, 'đủ lượt điểm danh');
const cmd = (await call(A, '/api/device/sync', one(), K)).body; ck(cmd.commands.length === 1 && cmd.commands[0].value === 'Xin chao', 'lệnh không mất');
// Tiến trình mới hoàn toàn vẫn đọc được dữ liệu cũ; kho có bản sao lưu đầu ngày
ck((await call(net.instance(), '/api/admin/attendance', undefined, C)).body.present === label.length, 'dữ liệu còn sau khi khởi động lại');
ck((await net.store.list({prefix: 'backup/'})).blobs.length === 1, 'sao lưu');
// Đường IP giả do người gửi đặt bị ghi đè: khóa đăng nhập sau 8 lần sai theo IP thật
const ip = {ctx: {ip: '203.0.113.9'}}; let last; for (let i = 0; i < 9; i++) last = await call(A, '/api/auth/login', {password: 'sai' + i}, ip);
ck(last.status === 429, 'khóa dò mật khẩu'); ck((await call(A, '/api/auth/login', {password: VARS.ADMIN_PASSWORD}, {ctx: {ip: '203.0.113.10'}})).status === 200, 'IP khác vẫn vào được');
await net.stop();

// Zalo: báo cháy khi nhiều yêu cầu tranh nhau ghi vẫn chỉ gửi một tin; mạch không phải chờ Zalo
const real = globalThis.fetch; let sent = 0;
globalThis.fetch = async (u, o) => String(u).startsWith('https://bot-api.zaloplatforms.com/') ? (await new Promise(r => setTimeout(r, 300)), sent++, Response.json({ok: true, result: {}})) : real(u, o);
const z = await netlify({...VARS, ZALO_BOT_TOKEN: '1:test'}), Z = [z.instance(), z.instance()];
await call(Z[0], '/api/device/sync', one(), K);
const {createDatabase} = await import('../netlify/lib/store.mjs'), db = await createDatabase(z.store, z.migrations).session();
await db.DB.prepare("INSERT INTO notify_links(channel,kind,ref,address,linked_at) VALUES('zalo','admin','admin','chat-1',1)").run(); await db.commit(); db.close();
const late = [], t0 = Date.now(), fire = await Promise.all([...Array(4)].map((_, i) => call(Z[i % 2], '/api/device/sync', i % 2 ? one() : two({flame: true}), {...K, ctx: {waitUntil: p => late.push(p)}})));
const took = Date.now() - t0; await Promise.all(late);
ck(fire.every(r => r.status === 200), 'báo cháy: ' + fire.map(r => r.status)); ck(sent === 1, 'số tin Zalo: ' + sent);
const check = await createDatabase(z.store, z.migrations).session();
ck((await check.DB.prepare('SELECT last_ok FROM notify_links').first()).last_ok > 0, 'kết quả gửi được lưu sau cùng'); ck((await check.DB.prepare('SELECT COUNT(*) AS n FROM alarms').first()).n === 1, 'một dòng cảnh báo'); check.close();
ck(!(await call(Z[0], '/api/device/sync', one(), K)).body.idle, 'đang báo cháy: gửi nhanh');
await z.stop();

// Khóa Blobs đổi theo từng lần gọi: tiến trình chạy lâu phải dùng khóa mới, không giữ khóa của lần gọi đầu
const http = await import('node:http'), fn = (await import('../netlify/functions/api.mjs')).default, t = await netlify();
let token = 'khoa-1'; const gate = http.createServer(async (q, a) => {
  if (q.headers.authorization !== `Bearer ${token}`) { a.writeHead(401).end(); return; }
  const b = []; for await (const c of q) b.push(c);
  const r = await real(t.url + q.url, {method: q.method, headers: {...Object.fromEntries(Object.entries(q.headers).filter(([k]) => /^(if-|content-type|x-amz|netlify)/.test(k))), authorization: 'Bearer test'}, body: b.length ? Buffer.concat(b) : undefined});
  a.writeHead(r.status, {...(r.headers.get('etag') && {etag: r.headers.get('etag')})}).end(Buffer.from(await r.arrayBuffer()));
}); await new Promise(r => gate.listen(0, '127.0.0.1', r));
const edge = `http://127.0.0.1:${gate.address().port}`, grant = k => { token = k; process.env.NETLIFY_BLOBS_CONTEXT = Buffer.from(JSON.stringify({edgeURL: edge, uncachedEdgeURL: edge, siteID: 'site', token: k})).toString('base64'); };
globalThis.Netlify = {env: {get: k => VARS[k] ?? process.env[k]}};
const P = {...K, ctx: {deploy: {context: 'production'}}};
grant('khoa-1'); ck((await call(fn, '/api/device/sync', one(), P)).status === 200, 'khóa đầu');
grant('khoa-2'); const again = await call(fn, '/api/device/sync', two(), P); ck(again.status === 200 && again.body.peer.temperature === 28, 'khóa mới sau khi khóa cũ hết hạn: ' + again.status);
gate.close(); await t.stop();

// Nhiều yêu cầu đọc và ghi chen nhau trong CÙNG tiến trình (bộ nhớ đệm đổi giữa chừng)
const m = await netlify(), M = m.instance(); await call(M, '/api/device/sync', one(), K);
for (let i = 0; i < 15; i++) { const r = await Promise.all([call(M, '/api/device/sync', one(), K), call(M, '/api/device/sync', two(), K), ...Array.from({length: 6}, () => call(M, '/api/public/status'))]); ck(r.every(x => x.status === 200), 'chen nhau: ' + r.map(x => x.status)); }
await m.stop();

// Không còn địa chỉ Cloudflare trong mạch và web; firmware trỏ đúng site
const root = p => new URL('../' + p, import.meta.url);
for (const f of ['ohstem/main.py', 'ohstem/main_mach_2.py', 'ohstem/device_config_example.py']) { const s = readFileSync(root(f), 'utf8'); ck(!/workers\.dev|WORKER_URL/i.test(s) && s.includes(`WEB_URL = '${H}'`), f); }
ck(!/workers\.dev/.test(readFileSync(root('dist/app.js'), 'utf8') + readFileSync(root('dist/index.html'), 'utf8')) && existsSync(root('dist/demo/index.html')) && existsSync(root('dist/hoc-tap.html')), 'dist');
console.log(`PASS ${n} Netlify assertions (Blobs local; 4 yêu cầu báo cháy cùng lúc mất ${took} ms)`);
process.exit(0);
