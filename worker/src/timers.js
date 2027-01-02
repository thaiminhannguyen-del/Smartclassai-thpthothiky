/* Hẹn giờ tự động. Không cần cron: mạch gửi số đo vài giây một lần, mỗi lần đó máy chủ xem có việc nào tới giờ.
   Mạch mất mạng lúc tới giờ thì việc được làm bù khi mạch nối lại trong vòng 30 phút, sau đó bỏ qua.
   Cố ý KHÔNG cho hẹn giờ mở cửa và còi báo lửa. */
const DAY = 86400e3, VN = 7 * 3600e3, GRACE = 30 * 60e3, MAX = 30;
const midnight = ms => Math.floor((ms + VN) / DAY) * DAY - VN;
const onDay = (mask, at) => mask >> new Date(at + VN).getUTCDay() & 1;
const onOff = v => typeof v === 'boolean', orAuto = f => v => v === 'auto' || f(v);
const ACTIONS = {
  master: onOff, light: orAuto(onOff), ac: orAuto(onOff), noise: onOff,
  fan: orAuto(v => Number.isInteger(v) && v >= 0 && v <= 100),
  attendance: v => v === 'start' || v === 'stop'
};
const onceAt = x => { const at = midnight(x.updated_at) + x.minute * 60e3; return at < x.updated_at ? at + DAY : at; };
// Lần đã tới giờ mà chưa chạy, hoặc null
export function dueAt(x, t) {
  const list = x.days ? [0, 1].map(d => midnight(t) - d * DAY + x.minute * 60e3).filter(at => onDay(x.days, at)) : [onceAt(x)];
  return list.find(at => at <= t && t - at <= GRACE && at >= x.updated_at && at > (x.last_run || 0)) ?? null;
}
export function nextAt(x, t) {
  if (!x.enabled) return null;
  if (!x.days) return onceAt(x) > t - GRACE ? onceAt(x) : null;
  for (let d = 0; d < 8; d++) { const at = midnight(t) + d * DAY + x.minute * 60e3; if (at > t && onDay(x.days, at)) return at; }
  return null;
}
// do_(target, value, thứ tự) thực hiện việc; mine = các loại việc thuộc mạch đang gửi
export async function runTimers(env, t, mine, do_) {
  const rows = (await env.DB.prepare('SELECT * FROM timers WHERE enabled=1').all()).results || [];
  const due = rows.filter(x => mine.includes(x.target)).map(x => ({...x, at: dueAt(x, t)})).filter(x => x.at !== null).sort((a, b) => a.at - b.at || a.id - b.id);
  for (const [i, x] of due.entries()) {
    await env.DB.prepare('UPDATE timers SET last_run=?,enabled=? WHERE id=?').bind(x.at, x.days ? 1 : 0, x.id).run();
    await do_(x.target, JSON.parse(x.value), i);
  }
}
export async function listTimers(env, t) {
  const rows = (await env.DB.prepare('SELECT * FROM timers ORDER BY minute,id').all()).results || [];
  return rows.map(x => ({id: x.id, minute: x.minute, days: [0, 1, 2, 3, 4, 5, 6].filter(d => x.days >> d & 1), target: x.target, value: JSON.parse(x.value), enabled: !!x.enabled, next: nextAt(x, t)}));
}
// Trả về chuỗi lỗi, hoặc null khi xong
export async function changeTimer(env, b, t) {
  if (b.action === 'add') {
    const time = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(b.time || '');
    if (!time) return 'Chọn giờ chạy';
    if (!Object.hasOwn(ACTIONS, b.target) || !ACTIONS[b.target](b.value)) return 'Việc hẹn giờ không hợp lệ';
    if (!Array.isArray(b.days) || b.days.some(d => !Number.isInteger(d) || d < 0 || d > 6)) return 'Ngày trong tuần không hợp lệ';
    if ((await env.DB.prepare('SELECT COUNT(*) AS n FROM timers').first()).n >= MAX) return `Tối đa ${MAX} hẹn giờ, hãy xóa bớt`;
    const days = b.days.reduce((m, d) => m | 1 << d, 0);
    await env.DB.prepare('INSERT INTO timers(minute,days,target,value,enabled,updated_at) VALUES(?,?,?,?,1,?)').bind(time[1] * 60 + +time[2], days, b.target, JSON.stringify(b.value), t).run();
    return null;
  }
  if (!Number.isInteger(b.id)) return 'Thiếu hẹn giờ';
  if (b.action === 'delete') await env.DB.prepare('DELETE FROM timers WHERE id=?').bind(b.id).run();
  else if (b.action === 'toggle' && typeof b.enabled === 'boolean') await env.DB.prepare('UPDATE timers SET enabled=?,updated_at=? WHERE id=?').bind(b.enabled ? 1 : 0, t, b.id).run();
  else return 'Thao tác không hợp lệ';
  return null;
}
