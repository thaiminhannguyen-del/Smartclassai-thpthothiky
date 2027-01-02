/* Hình camera IP cho máy khác đã đăng nhập giáo viên.
   Laptop chỉ gửi hình khi có người đang xem. Máy chủ giữ MỘT khung mới nhất trong Blobs, khung sau đè khung trước,
   không đụng tới cơ sở dữ liệu và không lưu lịch sử. */
import {createHash} from 'node:crypto';

const FRAME = 'camera/frame', WATCH = 'camera/watch';
const WATCH_MS = 12e3, MARK_MS = 4e3, STALE_MS = 15e3, AUTH_MS = 30e3, MAX_BYTES = 250e3;
export const CAMERA_PATH = '/api/admin/camera/frame';
const head = {'cache-control': 'no-store', 'x-content-type-options': 'nosniff'};
const json = (o, status = 200) => new Response(JSON.stringify(o), {status, headers: {...head, 'content-type': 'application/json; charset=utf-8'}});
const pct = v => v !== null && v !== '' && Number(v) >= 0 && Number(v) <= 100 ? Math.round(Number(v)) : null;

// isStaff(request): giáo viên hoặc quản trị đang đăng nhập; kết quả "được phép" nhớ 30 giây để không mở cơ sở dữ liệu ở mỗi khung hình
export function createCamera(store, isStaff) {
  const allowed = new Map();
  let marked = 0;
  async function staff(request) {
    const k = createHash('sha256').update(request.headers.get('cookie') || '').digest('hex'), t = Date.now();
    if (allowed.get(k) > t) return true;
    allowed.delete(k);
    if (!await isStaff(request)) return false;
    if (allowed.size > 200) allowed.clear();
    allowed.set(k, t + AUTH_MS);
    return true;
  }
  return async function camera(request) {
    if (!['GET', 'POST'].includes(request.method)) return json({ok: false, error: 'Không hỗ trợ'}, 405);
    if (!await staff(request)) return json({ok: false, error: 'Cần đăng nhập'}, 401);
    const url = new URL(request.url), t = Date.now();
    if (request.method === 'GET') {
      if (t - marked > MARK_MS) { marked = t; await store.setJSON(WATCH, {t}); }
      const got = await store.getWithMetadata(FRAME, {type: 'arrayBuffer'}), age = got ? t - (got.metadata?.t || 0) : 0;
      if (got && age > STALE_MS) await store.delete(FRAME);   // laptop đã tắt: không giữ hình cũ
      if (!got || age > STALE_MS) return new Response(null, {status: 204, headers: head});
      return new Response(got.data, {headers: {...head, 'content-type': 'image/jpeg', 'x-level': String(got.metadata.level ?? ''), 'x-alert': got.metadata.alert ? '1' : '0', 'x-time': String(got.metadata.t)}});
    }
    if (request.headers.get('origin') !== url.origin) return json({ok: false, error: 'Nguồn gửi không hợp lệ'}, 403);
    if (Number(request.headers.get('content-length') || 0) > MAX_BYTES) return json({ok: false, error: 'Hình quá lớn'}, 413);
    const b = Buffer.from(await request.arrayBuffer());
    if (b.length > MAX_BYTES) return json({ok: false, error: 'Hình quá lớn'}, 413);
    if (b.length && !(b[0] === 0xff && b[1] === 0xd8)) return json({ok: false, error: 'Không phải hình JPEG'}, 400);
    const seen = (await store.get(WATCH, {type: 'json'}))?.t || 0, watch = t - seen < WATCH_MS;
    if (b.length && watch) await store.set(FRAME, new Uint8Array(b).buffer, {metadata: {t, level: pct(url.searchParams.get('level')), alert: url.searchParams.get('alert') === '1'}});
    else if (b.length || url.searchParams.get('clear') === '1') await store.delete(FRAME);   // không còn ai xem
    return json({ok: true, watch});
  };
}
