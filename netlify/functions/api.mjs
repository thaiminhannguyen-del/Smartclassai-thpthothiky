// Mọi yêu cầu /api/* của SMART CLASS AI: web, hai mạch YOLO UNO, chương trình camera.
import {getStore} from '@netlify/blobs';
import migrations from '../lib/migrations.gen.mjs';
import {createServer} from '../lib/server.mjs';

const NAMES = ['ADMIN_PASSWORD', 'DEVICE_TOKEN', 'CAMERA_PUBLIC_URL', 'ZALO_BOT_TOKEN'];
const vars = () => Object.fromEntries(NAMES.map(k => [k, (Netlify.env.get(k) || '').trim()]));
const servers = new Map();

export default (request, context) => {
  // Bản xem trước của pull request dùng kho riêng, không đụng dữ liệu thật
  const name = context.deploy?.context === 'production' ? 'scai-db' : 'scai-db-preview';
  if (!servers.has(name)) servers.set(name, createServer({store: getStore({name, consistency: 'strong'}), migrations, vars}));
  return servers.get(name)(request, context);
};
export const config = {path: '/api/*'};
