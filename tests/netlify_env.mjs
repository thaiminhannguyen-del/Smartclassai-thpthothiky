// Netlify giả lập trên máy: máy chủ Blobs chính thức của Netlify (@netlify/blobs/server) + mã trong netlify/lib
import {mkdtempSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {BlobsServer} from '@netlify/blobs/server';
import {getStore} from '@netlify/blobs';
import {createServer} from '../netlify/lib/server.mjs';
await import('../netlify/build.mjs');
const {default: migrations} = await import('../netlify/lib/migrations.gen.mjs');
export const VARS = {ADMIN_PASSWORD: 'TEST_ONLY_PASSWORD', DEVICE_TOKEN: 'TEST_ONLY_TOKEN'};
export async function netlify(vars = VARS) {
  const blobs = new BlobsServer({directory: mkdtempSync(join(tmpdir(), 'blobs-')), token: 'test'});
  // Bản giả lập kiểm tra etag rồi mới ghi, giữa chừng có thể bị chen ngang; Netlify thật ghi nguyên tử nên ở đây xếp hàng các lượt ghi
  let queue = Promise.resolve(); const put = blobs.put.bind(blobs);
  blobs.put = req => { const p = queue.then(() => put(req)); queue = p.catch(() => {}); return p; };
  const {port} = await blobs.start();
  const store = getStore({name: 'scai-db', siteID: 'site', token: 'test', edgeURL: `http://127.0.0.1:${port}`, uncachedEdgeURL: `http://127.0.0.1:${port}`, consistency: 'strong'});
  // Mỗi lần gọi instance() = một tiến trình Functions khác, không chung bộ nhớ đệm
  return {store, migrations, url: `http://127.0.0.1:${port}`, instance: () => createServer({store, migrations, vars: () => vars}), stop: () => blobs.stop()};
}
