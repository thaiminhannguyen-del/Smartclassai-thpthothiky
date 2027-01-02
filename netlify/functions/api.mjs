// Mọi yêu cầu /api/* của SMART CLASS AI: web, hai mạch YOLO UNO, chương trình camera.
import {getStore} from '@netlify/blobs';
import migrations from '../lib/migrations.gen.mjs';
import {createServer} from '../lib/server.mjs';

const NAMES = ['ADMIN_PASSWORD', 'DEVICE_TOKEN', 'CAMERA_PUBLIC_URL', 'ZALO_BOT_TOKEN', 'TELEGRAM_BOT_TOKEN', 'MAIL_URL', 'MAIL_SECRET'];
const vars = () => Object.fromEntries(NAMES.map(k => [k, (Netlify.env.get(k) || '').trim()]));
const servers = new Map();
// Khóa vào kho Blobs được Netlify cấp mới theo từng lần gọi và hết hạn sau ít phút, nên phải mở kho lại mỗi lần dùng.
// Giữ một kho cho cả tiến trình thì web chạy được một lúc rồi báo 503 mãi.
const freshStore = name => Object.fromEntries(['get', 'getWithMetadata', 'getMetadata', 'set', 'setJSON', 'list', 'delete']
  .map(m => [m, (...a) => getStore({name, consistency: 'strong'})[m](...a)]));

export default (request, context) => {
  // Bản xem trước của pull request dùng kho riêng, không đụng dữ liệu thật
  const name = context.deploy?.context === 'production' ? 'scai-db' : 'scai-db-preview';
  if (!servers.has(name)) servers.set(name, createServer({store: freshStore(name), migrations, vars}));
  return servers.get(name)(request, context);
};
export const config = {path: '/api/*'};
