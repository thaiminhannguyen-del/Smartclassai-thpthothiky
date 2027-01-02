// TẠM THỜI: chỉ đọc, chỉ chạy ở bản xem trước, không trả nội dung dữ liệu. Xóa trước khi merge.
import {getStore} from '@netlify/blobs';
import {gunzipSync} from 'node:zlib';
import {DatabaseSync} from 'node:sqlite';
import {writeFileSync, rmSync} from 'node:fs';
export default async (req, context) => {
  if (context.deploy?.context === 'production') return new Response('404', {status: 404});
  const out = {}, step = async (k, f) => { try { out[k] = await f(); } catch (e) { out[k] = 'LOI ' + e.name + ': ' + String(e.message).slice(0, 300); } };
  await step('token', () => { // chỉ thời hạn, không trả khóa
    const c = JSON.parse(Buffer.from(globalThis.netlifyBlobsContext || process.env.NETLIFY_BLOBS_CONTEXT || '', 'base64').toString()), p = String(c.token || '').split('.');
    let j = {}; for (const x of p) try { j = {...j, ...JSON.parse(Buffer.from(x, 'base64url').toString())}; } catch {}
    return {parts: p.length, fields: Object.keys(j), exp: j.exp, now: Math.round(Date.now() / 1000), left_s: j.exp ? j.exp - Math.round(Date.now() / 1000) : null}; });
  const st = getStore({name: 'scai-db', consistency: 'strong'}), KEY = 'scai.sqlite.gz'; let g, raw;
  await step('meta', () => st.getMetadata(KEY));
  await step('list', async () => (await st.list()).blobs.map(b => [b.key, b.etag]));
  const check = async (key, name) => { await step(name, async () => {
    g = await st.getWithMetadata(key, {type: 'arrayBuffer'}); if (!g) return null;
    const r = {etag: g.etag, gz: g.data.byteLength, head: Buffer.from(g.data).subarray(0, 4).toString('hex')}; out[name + '_gz'] = r;
    raw = gunzipSync(Buffer.from(g.data)); const f = `/tmp/d-${Date.now()}.sqlite`; writeFileSync(f, raw);
    const d = new DatabaseSync(f); try { return {raw: raw.length, v: d.prepare('PRAGMA user_version').get().user_version, ok: d.prepare('PRAGMA integrity_check').all().slice(0, 5).map(x => x.integrity_check), readings: d.prepare('SELECT COUNT(*) n FROM readings').get().n, telemetry: d.prepare('SELECT device_id,received_at FROM telemetry').all()}; } finally { d.close(); rmSync(f, {force: true}); } }); };
  await check(KEY, 'main');
  const et = g?.etag;
  await step('conditional', async () => { const c = await st.getWithMetadata(KEY, {type: 'arrayBuffer', etag: et}); return {etag: c?.etag, isNull: c?.data === null}; });
  for (const b of (out.list || []).filter?.(b => b[0].startsWith('backup/')) || []) await check(b[0], b[0]);
  return Response.json(out);
};
export const config = {path: '/chan-doan'};
