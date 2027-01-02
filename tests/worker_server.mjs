// Chạy mã máy chủ thật trên cổng localhost với SQLite giả lập D1; dùng cho test_boards_web.py
import http from 'node:http';
import {readFileSync, readdirSync} from 'node:fs';
import {DatabaseSync} from 'node:sqlite';
import worker from '../worker/src/index.js';
const dir = new URL('../worker/migrations/', import.meta.url), sql = new DatabaseSync(':memory:');
for (const m of readdirSync(dir).filter(f => f.endsWith('.sql')).sort()) sql.exec(readFileSync(new URL(m, dir), 'utf8'));
const stmt = (q, a = []) => ({bind: (...b) => stmt(q, b), first: async () => sql.prepare(q).get(...a) || null, all: async () => ({results: sql.prepare(q).all(...a)}), run: async () => ({meta: {changes: sql.prepare(q).run(...a).changes}})});
const env = {DB: {prepare: q => stmt(q)}, ASSETS: {fetch: async () => new Response('')}, ADMIN_PASSWORD: 'TEST_ONLY_PASSWORD', DEVICE_TOKEN: 'TEST_ONLY_TOKEN'};
const server = http.createServer(async (q, a) => {
  const b = []; for await (const c of q) b.push(c);
  const r = await worker.fetch(new Request(`http://${q.headers.host}${q.url}`, {method: q.method, headers: q.headers, body: b.length ? Buffer.concat(b) : undefined}), env);
  const h = Object.fromEntries(r.headers); delete h['set-cookie']; if (r.headers.getSetCookie().length) h['set-cookie'] = r.headers.getSetCookie();
  a.writeHead(r.status, h); a.end(Buffer.from(await r.arrayBuffer()));
}).listen(0, '127.0.0.1', () => console.log(server.address().port));
