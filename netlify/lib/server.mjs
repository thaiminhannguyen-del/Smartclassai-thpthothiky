// Chạy mã máy chủ (worker/src) trên Netlify Functions: nối cơ sở dữ liệu, địa chỉ IP và biến môi trường.
import worker from '../../worker/src/index.js';
import {createDatabase, Conflict} from './store.mjs';
import {createCamera, CAMERA_PATH} from './camera.mjs';

const VIEW_MS = 60e3, MARK_MS = 20e3, TRIES = 8, VIEWER = 'viewer';
const VIEW_PATHS = new Set(['/api/public/status', '/api/admin/status', '/api/admin/safety']);
const json = (o, status = 200) => new Response(JSON.stringify(o), {status, headers: {'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store'}});

export function createServer({store, migrations, vars}) {
  const db = createDatabase(store, migrations);
  let marked = 0;
  // Có người đang mở web không? Không có thì mạch gửi thưa hơn để tiết kiệm hạn mức Netlify.
  const markViewer = async () => {
    if (Date.now() - marked < MARK_MS) return;
    marked = Date.now();
    await store.setJSON(VIEWER, {t: marked}).catch(() => { marked = 0; });
  };
  const watched = async () => { try { return Date.now() - ((await store.get(VIEWER, {type: 'json'}))?.t || 0) < VIEW_MS; } catch { return true; } };

  const camera = createCamera(store, async request => {
    const s = await db.session();
    try {
      const env = {...vars(), ASSETS: {fetch: async () => json({}, 404)}, DB: s.DB};
      const r = await worker.fetch(new Request(new URL('/api/auth/session', request.url), {headers: {cookie: request.headers.get('cookie') || ''}}), env, {waitUntil() {}});
      return r.status === 200 && (await r.json()).authenticated === true;
    } finally { s.close(); }
  });

  async function health(v) {
    const out = {ok: false, admin_password: !!v.ADMIN_PASSWORD, device_token: !!v.DEVICE_TOKEN, database: false};
    try { const s = await db.session(); try { await s.DB.prepare('SELECT COUNT(*) AS n FROM telemetry').first(); await s.commit(); out.database = true; } finally { s.close(); } }
    catch (e) { if (e instanceof Conflict) out.database = true; else { console.error('health', e); out.reason = `${e.name}: ${e.message}`.slice(0, 200); } }
    out.ok = out.admin_password && out.device_token && out.database;
    return json(out, out.ok ? 200 : 503);
  }

  return async function handle(request, context = {}) {
    const v = vars(), path = new URL(request.url).pathname;
    if (path === '/api/health') return health(v);
    if (!v.ADMIN_PASSWORD || !v.DEVICE_TOKEN) return json({ok: false, error: 'Chưa đặt ADMIN_PASSWORD và DEVICE_TOKEN trên Netlify'}, 503);
    if (path === CAMERA_PATH) try { return await camera(request); } catch (e) { console.error('camera', e); return json({ok: false, error: 'Chưa xử lý được hình camera'}, 503); }
    const headers = new Headers(request.headers);
    // Mã máy chủ đọc IP ở tiêu đề này để chặn dò mật khẩu; luôn ghi đè giá trị người gửi tự đặt
    headers.set('cf-connecting-ip', context.ip || 'unknown');
    if (Number(headers.get('content-length') || 0) > 1e6) return json({ok: false, error: 'Dữ liệu quá lớn'}, 413);
    const body = ['GET', 'HEAD'].includes(request.method) ? undefined : await request.arrayBuffer();
    const board = path === '/api/device/sync', seen = board ? watched() : VIEW_PATHS.has(path) ? markViewer() : null;
    for (let i = 0; i < TRIES; i++) {
      if (i) await new Promise(r => setTimeout(r, Math.random() * 40 * i));
      let s;
      try { s = await db.session(); } catch (e) { console.error('database', e); return json({ok: false, error: 'Chưa đọc được dữ liệu'}, 503); }
      const jobs = [], env = {...v, ASSETS: {fetch: async () => json({ok: false, error: 'Không tìm thấy'}, 404)}, DB: s.DB, COMMIT: s.commit};
      const finish = async () => { try { await Promise.allSettled(jobs); await s.commit(); await s.backup(); } catch (e) { if (!(e instanceof Conflict)) console.error('commit', e); } finally { s.close(); } };
      try {
        let res = await worker.fetch(new Request(request.url, {method: request.method, headers, body}), env, {waitUntil: p => jobs.push(p)});
        await s.commit();
        const late = finish();
        if (context.waitUntil) context.waitUntil(late); else await late;
        if (board && res.status === 200) {
          const r = await res.json();
          res = json({...r, idle: !r.alarm_level && !r.commands?.length && !await seen});
          // Ghi rõ độ dài để mạch đọc đủ rồi dừng, không phải chờ máy chủ đóng kết nối (mạch thật có thể báo lỗi lúc đó và mất lệnh)
          const text = await res.text(); res = new Response(text, {status: 200, headers: {...Object.fromEntries(res.headers), 'content-length': String(new TextEncoder().encode(text).length)}});
        } else await seen;
        return res;
      } catch (e) {
        await finish();
        if (!(e instanceof Conflict)) { console.error('server', e); return json({ok: false, error: 'Chưa lưu được dữ liệu, thử lại sau'}, 503); }
      }
    }
    return json({ok: false, error: 'Máy chủ đang bận, thử lại sau'}, 503);
  };
}
