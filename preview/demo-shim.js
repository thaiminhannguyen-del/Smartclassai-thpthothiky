/* CHỈ DÙNG CHO BẢN XEM TRƯỚC. Không triển khai lên web thật.
   Giả lập toàn bộ API của SCAI V6 bằng số liệu mô phỏng; tên học sinh là tên giả. */
(() => {
  'use strict';
  const NAMES = [['an','Nguyễn Minh An','DE:MO:00:01'],['chau','Trần Bảo Châu',null],['huy','Lê Gia Huy',null],['han','Phạm Ngọc Hân',null],['khanh','Võ Quốc Khánh',null],['my','Đặng Thảo My',null],['nam','Bùi Đức Nam',null],['linh','Hồ Khánh Linh',null],['kiet','Ngô Tuấn Kiệt',null],['truc','Dương Thanh Trúc','DE:MO:00:02']];
  const now = () => Date.now(), today = (ms = now()) => new Date(ms + 7 * 3600e3).toISOString().slice(0, 10);
  const hourVN = ms => { const d = new Date(ms + 7 * 3600e3); return d.getUTCHours() + d.getUTCMinutes() / 60; };
  const uuid = () => 'xxxxxxxx-xxxx-4xxx-8xxx-xxxxxxxxxxxx'.replace(/x/g, () => (Math.random() * 16 | 0).toString(16));
  const SET_DEF = {light_threshold:30,fan_temp_threshold:30,co2_warn:1000,noise_yellow:55,noise_red:70,air_warn:35,sound_yellow:20,sound_red:40,noise_buzzer:1,trash_cm:10,smoke_threshold:40,temp_rise:2,temp_good_min:25,temp_good_max:30,light_good:40,w_temp:25,w_light:25,w_co2:25,w_noise:25,light_watts:160,fan_watts:120,ac_temp_threshold:33,ac_watts:1000,price:2000,session_hours:8};
  // Đăng nhập giáo viên ở trang Học tập (demo) cũng mở quyền điều khiển, giống web thật
  const adm = v => { try { if (v === undefined) return sessionStorage.getItem('scai-demo-admin') === '1'; sessionStorage.setItem('scai-demo-admin', v ? '1' : ''); if (!v) sessionStorage.removeItem('scai-demo-role'); } catch { return false; } };
  const D = {admin:adm(), settings:{...SET_DEF}, fire:0,
    ctl:{system_active:true,light_mode:'auto',light_on:false,fan_mode:'auto',fan_pct:0,ac_mode:'auto',ac_on:false,ac_wired:true,door_open:false,trash_open:false,lcd_text:null,wifi_rssi:-57,camera_receiving:true,attendance_session_id:null},
    timers:[{id:1,minute:420,days:[1,2,3,4,5],target:'light',value:true,enabled:true},{id:2,minute:675,days:[1,2,3,4,5],target:'light',value:'auto',enabled:true}], cmds:[], log:[], alarms:[{ts:now() - 3 * 86400e3, level:1, reasons:'Khói/gas vượt ngưỡng (đốt nhang thử nghiệm)'}],
    sessions:[], presence:{}, events:{}, materials:[], drills:[], safe:{}};
  const t0 = now();
  D.log.push({id:1,ts:t0 - 5400e3,actor:'Quản trị viên',action:'Quạt D7: 100%',result:'Thiết bị đã xác nhận'},{id:2,ts:t0 - 7200e3,actor:'Quản trị viên',action:'Cửa D13: Mở 5 giây',result:'Thiết bị đã xác nhận'},{id:3,ts:t0 - 86400e3,actor:'Quản trị viên',action:'Lưu cài đặt: fan_temp_threshold 31 → 30',result:'Đã lưu, YOLO UNO nhận ở lần đồng bộ kế tiếp'});
  D.materials = [
    {id:3,created_at:t0 - 3600e3,title:'Hướng dẫn an toàn khi có báo cháy',subject:'Sinh hoạt lớp',kind:'text',url:'',body:'Khi còi báo: bình tĩnh, đi theo cửa chính, quẹt thẻ RFID hoặc đứng trước camera tại điểm tập trung.',due_date:null},
    {id:2,created_at:t0 - 86400e3,title:'Phiếu bài tập Hàm số bậc hai',subject:'Toán',kind:'text',url:'',body:'Câu 1. Vẽ đồ thị y = x² − 4x + 3.\nCâu 2. Tìm m để đường thẳng y = m cắt đồ thị tại 2 điểm phân biệt.',due_date:today(t0 + 86400e3)},
    {id:1,created_at:t0 - 2 * 86400e3,title:'Bài 12: Định luật Ôm cho toàn mạch',subject:'Vật lí',kind:'link',url:'https://www.youtube.com/results?search_query=dinh+luat+om+toan+mach',body:'Xem video trước khi lên lớp, ghi lại 3 câu hỏi.',due_date:today(t0 + 2 * 86400e3)}];
  // phiên điểm danh hôm qua
  { const id = uuid(), st = t0 - 86400e3 - 3600e3; D.sessions.push({id, class_date:today(st), started_at:st, ended_at:st + 2700e3}); D.presence[id] = NAMES.slice(0, 9).map((s, i) => ({student_id:s[0], first_seen:st + i * 40e3, source:s[2] ? 'rfid' : 'ai'})); }
  const occ = ms => { const h = hourVN(ms); return (h >= 7 && h < 11.25) || (h >= 13.5 && h < 17); };
  function val(m, ms) {
    const h = hourVN(ms), w = Math.sin(ms / 7e5);
    const temp = 26.6 + 3.6 * Math.max(0, Math.sin((h - 7) / 12 * Math.PI)) + .25 * w;
    if (m === 'temperature') return temp;
    if (m === 'humidity') return 82 - (temp - 26) * 3 + 2 * Math.sin(ms / 9e5);
    if (m === 'light_pct') return Math.max(3, (h > 6 && h < 18 ? 55 * Math.sin((h - 6) / 12 * Math.PI) : 0) + 8 * w + 6);
    if (m === 'co2_ppm') { if (!occ(ms)) return 440 + 15 * w; const st = h < 11.25 ? 7 : 13.5; return 640 + Math.min(650, (h - st) * 240) + 30 * w; }
    if (m === 'noise_db') return occ(ms) ? 50 + 10 * Math.abs(Math.sin(ms / 4e5)) : 33 + 2 * w;
    if (m === 'smoke_pct') return 9 + 2 * w;
    if (m === 'air_pct') return (occ(ms) ? 24 : 14) + 3 * w;
    if (m === 'sound_pct') return occ(ms) ? 12 + 14 * Math.abs(Math.sin(ms / 4e5)) : 4 + w;
  }
  function readings() {
    const t = now(), r = {}; for (const m of ['temperature','humidity','light_pct','air_pct','sound_pct','smoke_pct']) r[m] = Math.round((val(m, t) + (Math.random() - .5) * .3) * 10) / 10;
    r.co2_ppm = r.noise_db = null; r.flame = false; r.temp_rise = .1;
    r.safety_seen = r.safety_online = true; r.buzzer_on = !!D.fire;
    if (D.fire) { r.smoke_pct = 72; r.air_pct = 58; r.air_bad = true; r.flame = true; r.temp_rise = 2.4; r.temperature += 2.5; }
    return r;
  }
  function autoStep(r) {
    const c = D.ctl, s = D.settings; if (!c.system_active) { c.light_on = false; c.fan_pct = 0; c.ac_on = false; return; }
    if (c.light_mode === 'auto') c.light_on = r.light_pct < s.light_threshold;
    // 2 mức: nóng vừa -> quạt; nóng cao -> máy lạnh (quạt tắt). Trễ 1 °C để máy lạnh không bật tắt liên tục.
    const acT = Math.max(s.ac_temp_threshold, s.fan_temp_threshold + 1);
    if (c.ac_mode === 'auto') c.ac_on = c.ac_on ? r.temperature >= acT - 1 : r.temperature >= acT;
    if (c.fan_mode === 'auto') c.fan_pct = c.ac_on ? 0 : r.temperature > s.fan_temp_threshold ? 100 : 0;
    if (Math.random() < .05) { c.trash_open = true; setTimeout(() => c.trash_open = false, 3000); }
    if (D.fire) { c.door_open = true; c.fan_pct = 0; }
    // phiên đang mở: học sinh lần lượt được nhận diện
    const open = D.sessions.find(x => !x.ended_at);
    if (open && Math.random() < .5) { const have = new Set(D.presence[open.id].map(p => p.student_id)); const left = NAMES.filter(s => !have.has(s[0])); if (left.length > 1) { const s = left[Math.random() * left.length | 0]; D.presence[open.id].push({student_id:s[0], first_seen:now(), source:s[2] && Math.random() < .5 ? 'rfid' : 'ai'}); } }
    const drill = D.drills.find(x => !x.ended_at);
    if (drill && Math.random() < .35) { const safe = D.safe[drill.id]; const left = drill.expected.filter(id => !safe.some(s => s.student_id === id)); if (left.length > 1) { const id = left[Math.random() * left.length | 0]; safe.push({student_id:id, ts:now(), source:NAMES.find(n => n[0] === id)[2] ? 'rfid' : 'ai'}); } }
  }
  function fireLevel(r) { const s = D.settings, why = []; if (r.smoke_pct >= s.smoke_threshold) why.push('Khói/gas vượt ngưỡng'); if (r.flame) why.push('Cảm biến lửa phát hiện lửa'); if (r.temp_rise >= s.temp_rise) why.push('Nhiệt độ tăng nhanh'); return {level:r.flame ? 2 : Math.min(2, why.length), reasons:why.join(', ')}; }
  let lastAlarm = 0;
  function status() {
    const r = readings(); autoStep(r); const f = fireLevel(r);
    if (f.level > lastAlarm) D.alarms.unshift({ts:now(), level:f.level, reasons:f.reasons}); lastAlarm = f.level;
    return {ok:true, online:true, updated_at:now(), ...r, alarm_level:f.level, alarm_reasons:f.reasons, ac_mode:D.ctl.ac_mode, ac_on:D.ctl.ac_on, ac_wired:D.ctl.ac_wired};
  }
  const TT = {master:'Hệ thống', light:'Đèn D3', light_mode:'Chế độ đèn', fan_mode:'Chế độ quạt', fan:'Quạt D7', ac_mode:'Chế độ máy lạnh', ac:'Máy lạnh', door:'Cửa D13', lcd:'Màn hình LCD', buzzer:'Còi báo D5'};
  const ctext = (t, v) => t === 'master' || t === 'light' || t === 'ac' ? `${TT[t]}: ${v ? 'Bật' : 'Tắt'}` : t === 'door' ? `${TT[t]}: ${v ? 'Mở 5 giây' : 'Đóng'}` : t === 'fan' ? `${TT[t]}: ${v}%` : t === 'buzzer' ? `${TT[t]}: ${v === 'mute' ? 'Tắt 2 phút' : 'Kêu thử 2 giây'}` : t === 'lcd' ? `${TT[t]}: “${v}”` : `${TT[t]}: ${v === 'auto' ? 'Tự động' : 'Thủ công'}`;
  function command(b) {
    const {target:t, value:v} = b, c = D.ctl;
    if (t === 'lcd' && !/^[ -~]{1,32}$/.test(v)) return [400, {ok:false, error:'Lệnh không hợp lệ'}];
    const id = uuid(), cmd = {id, result:null}, entry = {id:Date.now(), ts:now(), actor:'Quản trị viên', action:ctext(t, v), result:'Đang chờ thiết bị'}; D.log.unshift(entry); D.cmds = [cmd, ...D.cmds].slice(0, 20);
    setTimeout(() => {
      cmd.result = 'rejected';
      if ((t === 'light' || t === 'fan' || (t === 'ac' && v) || (t === 'door' && v)) && !c.system_active) { entry.result = 'Thiết bị từ chối (hệ thống đang tắt?)'; return; }
      if (t === 'master') c.system_active = v; else if (t === 'light') { c.light_mode = 'manual'; c.light_on = v; } else if (t === 'fan') { c.fan_mode = 'manual'; c.fan_pct = v; }
      else if (t === 'ac') { c.ac_mode = 'manual'; c.ac_on = v; } else if (t === 'ac_mode') c.ac_mode = v;
      else if (t === 'light_mode') c.light_mode = v; else if (t === 'fan_mode') c.fan_mode = v;
      else if (t === 'door') { c.door_open = v; if (v) setTimeout(() => c.door_open = false, 5000); }
      else if (t === 'buzzer') { if (D.fire) { entry.result = 'Mạch an toàn từ chối (đang có lửa)'; return; } }
      else if (t === 'lcd') { c.lcd_text = v; setTimeout(() => { if (c.lcd_text === v) c.lcd_text = null; }, 30000); }
      entry.result = 'Thiết bị đã xác nhận'; cmd.result = 'ok';
    }, 1500);
    return [202, {ok:true, id, status:'queued'}];
  }
  // Hẹn giờ (demo): chỉ hiện danh sách và lần chạy tới, không chạy thật
  function timers() {
    return D.timers.sort((a, b) => a.minute - b.minute).map(x => { let next = null; for (let d = 0; x.enabled && d < 8 && !next; d++) { const at = Date.parse(today(now() + d * 86400e3) + 'T00:00:00+07:00') + x.minute * 6e4; if (at > now() && (!x.days.length || x.days.includes(new Date(at + 7 * 3600e3).getUTCDay()))) next = at; } return {...x, next}; });
  }
  function attendance(q) {
    const sid = q.get('session_id'), date = q.get('date') || today();
    const active = D.sessions.find(s => !s.ended_at) || null;
    const sel = sid ? D.sessions.find(s => s.id === sid) : (date === today() && active) || [...D.sessions].reverse().find(s => s.class_date === date) || null;
    const rows = sel ? D.presence[sel.id] : [], seen = new Map(rows.map(r => [r.student_id, r]));
    const students = NAMES.map(([id, name, uid]) => ({id, name, uid, present:seen.has(id), first_seen:seen.get(id)?.first_seen ?? null, source:seen.get(id)?.source ?? null}));
    const present = students.filter(s => s.present).length;
    return {ok:true, date:sel?.class_date || date, total:10, present, absent:10 - present, students, scans:rows.slice().reverse().map(r => ({student_id:r.student_id, source:r.source, scanned_at:r.first_seen, eligible:1})), session:sel, active, device_ready:!!active, camera_receiving:true, legacy:false};
  }
  function evac() {
    const d = D.drills.find(x => !x.ended_at) || D.drills.at(-1);
    const students = NAMES.map(([id, name, uid]) => ({id, name, rfid:!!uid}));
    if (!d) return {ok:true, drill:null, students};
    return {ok:true, drill:{id:d.id, started_at:d.started_at, ended_at:d.ended_at || null, active:!d.ended_at, expected:d.expected}, safe:D.safe[d.id], students};
  }
  function history(q) {
    const m = q.get('metric'), hours = Math.min(720, Number(q.get('hours')) || 24), step = hours <= 24 ? 300e3 : hours <= 168 ? 1800e3 : 7200e3, end = now(), pts = [];
    if (m === 'co2_ppm' || m === 'noise_db') return [200, {ok:true, metric:m, hours, points:[]}]; // demo: chưa lắp
    if (!['temperature','humidity','light_pct','air_pct','sound_pct','smoke_pct'].includes(m)) return [400, {ok:false, error:'Chỉ số không hợp lệ'}];
    for (let t = Math.ceil((end - hours * 3600e3) / step) * step; t <= end; t += step) pts.push({t, v:Math.round(val(m, t) * 10) / 10});
    return [200, {ok:true, metric:m, hours, points:pts}];
  }
  function energy(q) {
    const days = Number(q.get('days')) || 7, out = [];
    for (let i = days - 1; i >= 0; i--) { const d = today(now() - i * 86400e3), seed = [...d].reduce((a, c) => a * 31 + c.charCodeAt(0) | 0, 7); const rnd = k => ((Math.sin(seed * k) + 1) / 2); const frac = i === 0 ? Math.max(0, Math.min(1, (hourVN(now()) - 6.5) / 10)) : 1; const on = 8 * 3600 * frac;
      out.push({date:d, online:Math.round(on), light:Math.round(on * (.25 + rnd(3) * .2)), fan:Math.round(on * (.3 + rnd(5) * .3)), ac:Math.round(on * rnd(7) * .12)}); }
    return {ok:true, days:out, settings:D.settings};
  }
  /*__CHAT_RULES__*/
  // Cảnh báo an toàn (demo): lưu trên máy để trang giám sát và trang chính cùng thấy
  const SKEY = 'scai-demo-safety';
  function safety(v) {
    try { if (v) localStorage.setItem(SKEY, JSON.stringify(v)); else { const x = JSON.parse(localStorage.getItem(SKEY)); if (x) return x; } } catch {}
    return v || [{id:2,ts:t0 - 3 * 86400e3,label:'bao_luc',confidence:86,duration_ms:2400,source:'web',ack_at:t0 - 3 * 86400e3,note:'Báo nhầm'},{id:1,ts:t0 - 5 * 86400e3,label:'bao_luc',confidence:93,duration_ms:3100,source:'web',ack_at:t0 - 5 * 86400e3,note:'Đã xử lý'}];
  }
  const CKEY = 'scai-demo-safety-cfg';
  function safetyCfg(v) {
    try { if (v) localStorage.setItem(CKEY, JSON.stringify(v)); else { const x = JSON.parse(localStorage.getItem(CKEY)); if (x) return x; } } catch {}
    return v || {threshold:75, hold_s:1.5, ratio:.5, fps:5, cooldown_s:30, wide:true, updated_at:0};
  }
  const J = (status, body) => new Response(JSON.stringify(body), {status, headers:{'content-type':'application/json'}});
  const realFetch = window.fetch.bind(window);
  window.fetch = async (input, init = {}) => {
    const url = new URL(typeof input === 'string' ? input : input.url, location.href);
    if (!url.pathname.startsWith('/api/') && !url.pathname.includes('/api/')) return realFetch(input, init);
    const path = url.pathname.slice(url.pathname.indexOf('/api/')), m = (init.method || 'GET').toUpperCase(), q = url.searchParams;
    let b = {}; try { b = init.body ? JSON.parse(init.body) : {}; } catch {}
    await new Promise(r => setTimeout(r, 80));
    const need = () => D.admin ? null : J(401, {ok:false, error:'Cần đăng nhập'});
    switch (m + ' ' + path) {
      case 'GET /api/public/status': return J(200, status());
      case 'GET /api/public/camera': return J(200, {ok:true, url:'', ai_enabled:false});
      case 'GET /api/public/settings': return J(200, {ok:true, settings:D.settings});
      case 'GET /api/public/history': return J(...history(q));
      case 'GET /api/public/energy': return J(200, energy(q));
      case 'GET /api/public/materials': return J(200, {ok:true, materials:D.materials});
      case 'POST /api/public/chat': { const m = String(b.message || '').trim(); if (!m) return J(400, {ok:false, error:'Thiếu câu hỏi'}); return J(200, {ok:true, source:'demo', reply:chatRules(m.slice(0, 500), status(), {...SET_DEF, ...D.settings}, D.materials.slice(0, 5), b.lang === 'en' ? 'en' : 'vi')}); }
      case 'POST /api/auth/login': D.admin = true; adm(true); return J(200, {ok:true});
      case 'POST /api/auth/logout': D.admin = false; adm(false); return J(200, {ok:true});
      case 'GET /api/auth/session': return J(200, {ok:true, authenticated:D.admin});
    }
    const deny = need(); if (deny) return deny;
    switch (m + ' ' + path) {
      case 'GET /api/admin/seats': return need() || J(200, {ok:true, now:now(), updated_at:now() - 8e3, session:true, students:NAMES.map((s, i) => { const c = i % 5, r = i < 5 ? 0 : 1; return {id:s[0], name:s[1], door:![4, 8].includes(i), taken:![6, 8].includes(i), box:[.03 + c * .19 + .01 * r, .12 + r * .45, .2 + c * .19 + .01 * r, .45 + r * .45]}; })});
      case 'GET /api/admin/safety': return need() || J(200, {ok:true, alerts:safety(), now:now(), camera:{last_seen:now() - 20e3, working:true, violence:true, fps:Math.min(4.8, safetyCfg().fps), peak:12, config_at:safetyCfg().updated_at}, config:safetyCfg()});
      case 'POST /api/admin/safety/config': safetyCfg({...b, updated_at:now()}); return J(200, {ok:true, config:safetyCfg()});
      case 'POST /api/admin/safety/alert': { if (!D.admin) return need(); const l = safety(), id = Math.max(0, ...l.map(a => a.id)) + 1; safety([{id, ts:now(), label:b.label, confidence:b.confidence, duration_ms:b.duration_ms, source:'web', ack_at:null, note:null}, ...l].slice(0, 50)); return J(200, {ok:true, id}); }
      case 'POST /api/admin/safety/ack': { if (!D.admin) return need(); const l = safety().map(a => a.id === b.id && !a.ack_at ? {...a, ack_at:now(), note:b.verdict === 'nham' ? 'Báo nhầm' : 'Đã xử lý'} : a); safety(l); return J(200, {ok:true, alerts:l}); }
      case 'GET /api/admin/status': return J(200, {ok:true, device:status(), commands:D.cmds, controls:{...D.ctl, attendance_session_id:D.sessions.find(s => !s.ended_at)?.id || null}, pending:0, safety_open:safety().filter(a => !a.ack_at).length});
      case 'POST /api/admin/command': return J(...command(b));
      case 'GET /api/admin/camera-roster': return J(200, {ok:true, expected_total:10, names:NAMES.map(n => n[1]), rfid_configured:2});
      case 'GET /api/admin/attendance': return J(200, attendance(q));
      case 'GET /api/admin/history': return J(200, {ok:true, sessions:[...D.sessions].reverse().map(s => ({...s, present:D.presence[s.id].length})), days:[]});
      case 'POST /api/admin/attendance-session': {
        if (b.action === 'start') { if (D.sessions.some(s => !s.ended_at)) return J(409, {ok:false, error:'Đã có phiên khác'}); D.sessions.push({id:b.session_id, class_date:today(), started_at:now(), ended_at:null}); D.presence[b.session_id] = []; D.log.unshift({id:Date.now(), ts:now(), actor:'Quản trị viên', action:'Bắt đầu phiên điểm danh', result:'Đã mở'}); }
        else { const s = D.sessions.find(x => x.id === b.session_id && !x.ended_at); if (s) { s.ended_at = now(); D.log.unshift({id:Date.now(), ts:now(), actor:'Quản trị viên', action:'Kết thúc phiên điểm danh', result:'Đã đóng'}); } }
        return J(200, {ok:true, active:D.sessions.find(s => !s.ended_at) || null});
      }
      case 'POST /api/admin/settings': { const nx = {...D.settings}; for (const k in SET_DEF) if (b[k] !== undefined && Number.isFinite(+b[k])) nx[k] = +b[k]; if (nx.ac_temp_threshold <= nx.fan_temp_threshold) return J(400, {ok:false, error:'Ngưỡng bật máy lạnh phải cao hơn ngưỡng bật quạt'}); for (const k in SET_DEF) if (b[k] !== undefined && Number.isFinite(+b[k])) D.settings[k] = +b[k]; D.log.unshift({id:Date.now(), ts:now(), actor:'Quản trị viên', action:'Lưu cài đặt ngưỡng', result:'Đã lưu, YOLO UNO nhận ở lần đồng bộ kế tiếp'}); return J(200, {ok:true, settings:D.settings}); }
      case 'GET /api/admin/timers': return J(200, {ok:true, timers:timers()});
      case 'POST /api/admin/timers': {
        if (b.action === 'add') D.timers.push({id:now(), minute:b.time.split(':')[0] * 60 + +b.time.split(':')[1], days:b.days, target:b.target, value:b.value, enabled:true});
        else if (b.action === 'delete') D.timers = D.timers.filter(x => x.id !== b.id); else { const x = D.timers.find(x => x.id === b.id); if (x) x.enabled = b.enabled; }
        return J(200, {ok:true, timers:timers()});
      }
      case 'GET /api/admin/log': return J(200, {ok:true, logs:D.log, alarms:D.alarms});
      case 'POST /api/admin/materials': {
        if (b.action === 'delete') { D.materials = D.materials.filter(x => x.id !== b.id); return J(200, {ok:true}); }
        if (!b.title) return J(400, {ok:false, error:'Thiếu tiêu đề'});
        if (b.kind !== 'text' && !/^https?:\/\//i.test(b.url || '')) return J(400, {ok:false, error:'Đường link phải là http(s)'});
        D.materials.unshift({id:Date.now(), created_at:now(), title:b.title, subject:b.subject || '', kind:b.kind === 'text' ? 'text' : 'link', url:b.url || '', body:b.body || '', due_date:b.due_date || null});
        D.log.unshift({id:Date.now(), ts:now(), actor:'Quản trị viên', action:'Gửi học liệu: ' + b.title, result:'Đã đăng cho lớp'}); return J(200, {ok:true});
      }
      case 'GET /api/admin/evac': return J(200, evac());
      case 'POST /api/admin/evac': {
        const open = D.drills.find(x => !x.ended_at);
        if (b.action === 'start') { if (open) return J(409, {ok:false, error:'Đang có sơ tán'}); const ses = [...D.sessions].reverse().find(s => s.class_date === today()); const exp = ses && D.presence[ses.id].length ? D.presence[ses.id].map(p => p.student_id) : NAMES.map(n => n[0]); const id = uuid(); D.drills.push({id, started_at:now(), ended_at:null, expected:exp}); D.safe[id] = []; D.log.unshift({id:Date.now(), ts:now(), actor:'Quản trị viên', action:'Bật điểm danh sơ tán', result:exp.length + ' học sinh cần xác nhận'}); }
        else if (b.action === 'stop') { if (open) open.ended_at = now(); }
        else if (b.action === 'mark' && open) { if (!D.safe[open.id].some(s => s.student_id === b.student_id)) D.safe[open.id].push({student_id:b.student_id, ts:now(), source:'manual'}); }
        return J(200, evac());
      }
    }
    return J(404, {ok:false, error:'Không tìm thấy API (demo)'});
  };
  window.confirm = () => true;
  window.SCAI_DEMO = {fire(on) { D.fire = on ? 1 : 0; }, openSession() { const id = uuid(); D.sessions.unshift({id, class_date:today(), started_at:now(), ended_at:null}); D.presence[id] = []; }};
})();
