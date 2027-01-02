/* Cơ sở dữ liệu của web: một tệp SQLite (nén gzip) trong Netlify Blobs, thay cho Cloudflare D1.
   Mỗi yêu cầu mở một bản sao riêng. Ghi lại bằng "onlyIfMatch": nếu người khác vừa ghi trước thì
   KHÔNG ghi đè mà chạy lại yêu cầu trên bản mới, nên hai mạch và web gửi cùng lúc không làm mất dữ liệu. */
import {DatabaseSync} from 'node:sqlite';
import {gunzipSync, gzipSync} from 'node:zlib';
import {readFileSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createHash, randomUUID} from 'node:crypto';

const KEY = 'scai.sqlite.gz', DAY = 86400e3, KEEP_BACKUPS = 14;
export class Conflict extends Error { constructor() { super('DB_CONFLICT'); } }

export function createDatabase(store, migrations) {
  let cache = null, backedUp = '';   // cache = {etag, bytes} của lần đọc/ghi gần nhất trong tiến trình này

  async function load() {
    // Giữ bản đang có vào biến riêng: yêu cầu khác có thể đổi "cache" trong lúc chờ mạng
    const had = cache, got = await store.getWithMetadata(KEY, {type: 'arrayBuffer', etag: had?.etag});
    if (!got) return cache = null;
    if (got.data) return cache = {etag: got.etag, bytes: gunzipSync(Buffer.from(got.data))};
    return had;   // "không đổi": không so etag, vì máy chủ có thể trả etag ở dạng khác (W/"...")
  }
  function open(base) {
    const file = join(tmpdir(), `scai-${randomUUID()}.sqlite`);
    if (base) writeFileSync(file, base.bytes);
    const sql = new DatabaseSync(file);
    sql.exec('PRAGMA synchronous=OFF');
    const from = sql.prepare('PRAGMA user_version').get().user_version;
    for (const m of migrations.slice(from)) sql.exec(m);
    if (from < migrations.length) sql.exec(`PRAGMA user_version=${migrations.length}`);
    return {sql, file, migrated: from < migrations.length, close() { sql.close(); rmSync(file, {force: true}); }};
  }
  async function write(bytes, etag) {
    const zip = gzipSync(bytes, {level: 1}), md5 = `"${createHash('md5').update(zip).digest('hex')}"`;
    const r = await store.set(KEY, new Uint8Array(zip).buffer, etag ? {onlyIfMatch: etag} : {onlyIfNew: true});
    // Mất phản hồi rồi tự gửi lại thì lần sau báo "đã có": etag là MD5 nên biết được đó chính là bản của mình
    if (!r.modified && (await store.getMetadata(KEY))?.etag !== md5) return null;
    const now = r.etag || md5;
    cache = {etag: now, bytes};
    return now;
  }
  // Mỗi ngày giữ lại bản đầu ngày, 14 ngày gần nhất
  async function backup(base) {
    const day = new Date().toISOString().slice(0, 10);
    if (backedUp === day || !base) return;
    backedUp = day;
    try {
      await store.set(`backup/${day}.sqlite.gz`, new Uint8Array(gzipSync(base.bytes)).buffer, {onlyIfNew: true});
      const old = `backup/${new Date(Date.now() - KEEP_BACKUPS * DAY).toISOString().slice(0, 10)}`;
      for (const b of (await store.list({prefix: 'backup/'})).blobs) if (b.key < old) await store.delete(b.key);
    } catch (e) { console.warn('backup', e.message); }
  }

  /* Một phiên = một yêu cầu. DB có cùng giao diện với D1: prepare().bind().first()/all()/run(). */
  async function session() {
    const base = await load();
    let db = open(base), etag = base?.etag, dirty = db.migrated, log = [], saved = false, failed = false, chain = Promise.resolve();
    const stmt = (q, a = []) => ({
      bind: (...b) => stmt(q, b),
      first: async () => db.sql.prepare(q).get(...a) || null,
      all: async () => ({results: db.sql.prepare(q).all(...a)}),
      run: async () => {
        const changes = Number(db.sql.prepare(q).run(...a).changes);
        if (changes) { dirty = true; log.push([q, a]); }
        return {meta: {changes}};
      }
    });
    async function save() {
      if (failed) throw new Conflict();
      if (!dirty) return;
      const mine = log; log = []; dirty = false;
      let next = await write(readFileSync(db.file), etag);
      if (!next && !saved) { failed = true; throw new Conflict(); }   // chưa gửi gì ra ngoài: chạy lại cả yêu cầu
      // Đã lưu một lần và có thể đã nhắn Zalo: không chạy lại yêu cầu, chỉ áp các lệnh ghi còn lại lên bản mới
      for (let i = 0; !next && i < 8; i++) {
        await new Promise(r => setTimeout(r, 20 + Math.random() * 80 * (i + 1)));
        const fresh = await load(), later = open(fresh);
        for (const [q, a] of [...mine, ...log]) try { later.sql.prepare(q).run(...a); } catch (e) { console.warn('replay', e.message); }
        mine.push(...log); log = []; dirty = false;
        db.close(); db = later;
        next = await write(readFileSync(db.file), fresh?.etag);
      }
      if (!next) throw new Error('DB_BUSY');
      etag = next; saved = true;
    }
    return {
      DB: {prepare: q => stmt(q)},
      commit: () => { const p = chain.then(save); chain = p.catch(() => {}); return p; },
      backup: () => backup(base),
      close: () => db.close()
    };
  }
  return {session};
}
