// Chạy máy chủ Netlify (mã thật, Blobs giả lập) trên cổng localhost; dùng cho test_boards_web.py
import http from 'node:http';
const print = console.log; console.log = () => {};
const {netlify} = await import('./netlify_env.mjs');
const n = await netlify(), instances = [n.instance(), n.instance()];
let turn = 0;
const server = http.createServer(async (q, a) => {
  const b = []; for await (const c of q) b.push(c);
  const r = await instances[turn++ % 2](new Request(`http://${q.headers.host}${q.url}`, {method: q.method, headers: q.headers, body: b.length ? Buffer.concat(b) : undefined}));
  const h = Object.fromEntries(r.headers); delete h['set-cookie']; if (r.headers.getSetCookie().length) h['set-cookie'] = r.headers.getSetCookie();
  a.writeHead(r.status, h); a.end(Buffer.from(await r.arrayBuffer()));
}).listen(0, '127.0.0.1', () => print(server.address().port));
