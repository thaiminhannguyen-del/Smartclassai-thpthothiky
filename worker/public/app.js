(() => {
  'use strict';
  const $ = s => document.querySelector(s);
  const $$ = s => [...document.querySelectorAll(s)];
  const routes = new Set(['home', 'overview', 'attendance', 'monitor', 'room', 'devices', 'charts', 'alerts', 'energy', 'materials', 'evac', 'settings']);
  const titles = { home: 'Giới thiệu', overview: 'Tổng quan', attendance: 'Sĩ số', monitor: 'Giám sát', room: 'Sơ đồ lớp', devices: 'Thiết bị', charts: 'Biểu đồ', alerts: 'Cảnh báo & nhật ký', energy: 'Điện năng', materials: 'Học liệu', evac: 'Sơ tán', settings: 'Cài đặt' };
  // V6: chia sẻ trạng thái cho v6.js (các mục mới) mà không đổi logic V5.
  const shared = window.SCAI_STATE = window.SCAI_STATE || {isAdmin:false,status:null,controls:null,page:'overview'};
  const emit = (name, detail) => { try { dispatchEvent(new CustomEvent(name, {detail})); } catch {} };
  const deviceOffline = 'Chưa nhận số đo thật hoặc thiết bị đang ngoại tuyến.';
  let isAdmin = false, deviceOnline = false, controls = null, rawControls = null, deferredInstall = null, fanTouched = 0, polling = false, toastTimer = null;
  let attendanceEpoch=0, activeSession=null, selectedSession=null, selectedLegacy=false, sessionBusy=false, pendingStartId=null;
  let summary = {total: null, present: null, absent: null};

  function notify(s) {
    $('#toast').textContent = s;
    $('#toast').classList.add('visible');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => $('#toast').classList.remove('visible'), 3300);
  }
  async function api(path, options = {}) {
    const res = await fetch(path, { credentials: 'same-origin', cache: 'no-store', ...options });
    let body = null;
    try { body = await res.json(); } catch { /* server may be inaccessible */ }
    if (!res.ok) throw Object.assign(Error(body?.error || `Lỗi mạng/API: HTTP ${res.status}`),{status:res.status});
    return body;
  }
  function post(path, body) {
    return api(path, { method: 'POST', headers: {'content-type': 'application/json'}, body: JSON.stringify(body) });
  }
  function formatTime(ms) {
    if (!ms) return 'Chưa có';
    return new Intl.DateTimeFormat('vi-VN', {timeZone:'Asia/Ho_Chi_Minh',day:'2-digit',month:'2-digit',year:'numeric',hour:'2-digit',minute:'2-digit'}).format(new Date(ms));
  }
  function todayVN() { return new Date(Date.now() + 7 * 3600e3).toISOString().slice(0,10); }
  const unitNumber = n => typeof n === 'number' && Number.isFinite(n) ? String(Math.round(n * 10)/10).replace('.', ',') : '—';
  function route(name, replace = false) {
    const page = routes.has(name) ? name : 'home';
    $$('[data-view]').forEach(el => { el.hidden = el.dataset.view !== page; });
    $$('[data-route]').forEach(btn => {
      const selected = btn.classList.contains('nav-item') && btn.dataset.route === page;
      btn.classList.toggle('active', selected);
      if (selected) btn.setAttribute('aria-current','page'); else btn.removeAttribute('aria-current');
    });
    $('#page-title').textContent = titles[page];
    document.title = `SMART CLASS AI | ${titles[page]}`;
    if (location.hash !== `#${page}`) {
      if (replace) history.replaceState(null, '', `#${page}`);
      else history.pushState(null, '', `#${page}`);
    }
    if (!replace) window.scrollTo({top:0,behavior:'instant'});
    shared.page = page; emit('scai:route', page);
  }
  $$('[data-route]').forEach(el => el.addEventListener('click', () => route(el.dataset.route)));
  addEventListener('hashchange', () => route(location.hash.slice(1), true));
  route(location.hash.slice(1), true);
  $('#current-date').textContent = new Intl.DateTimeFormat('vi-VN', {timeZone:'Asia/Ho_Chi_Minh',weekday:'long',day:'numeric',month:'numeric',year:'numeric'}).format(new Date());

  let cameraRosterGeneration = 0;
  function setGate() {
    ++cameraRosterGeneration;
    if (shared.isAdmin !== isAdmin) { shared.isAdmin = isAdmin; emit('scai:auth', isAdmin); }
    $('#camera-roster-gate').hidden = isAdmin;
    $('#camera-roster-private').hidden = !isAdmin;
    $('#camera-roster-list').replaceChildren();
    $('#camera-roster-count').textContent = '—';
    $('#camera-roster-note').textContent = 'Đang tải danh sách.';
    if (isAdmin) void refreshAttendance();
    $('#controls-gate').hidden = isAdmin;
    $('#controls-panel').hidden = !isAdmin;
    $('#attendance-gate').hidden = isAdmin;
    $('#attendance-private').hidden = !isAdmin;
    $('#auth-toggle').textContent = isAdmin ? 'Đăng xuất' : 'Đăng nhập';
    $('#settings-login').textContent = isAdmin ? 'Đăng xuất' : 'Đăng nhập quản trị';
    $('#attendance-chip').textContent = isAdmin ? 'AI + RFID' : 'Cần đăng nhập';
    if (!isAdmin) {
      ++attendanceEpoch; activeSession=null; selectedSession=null; selectedLegacy=false; pendingStartId=null; renderSession(null);
      summary = {present:null,total:null,absent:null}; renderCounts();
      $('#roster').textContent = 'Cần đăng nhập'; $('#scan-events').textContent = '';
      $('#history-days').textContent = '';
    }
  }
  function renderCounts() {
    const {present,total,absent} = summary;
    const known = Number.isInteger(total) && Number.isInteger(present);
    const pct = known && total > 0 ? Math.round(present / total * 100) : 0;
    $$('[data-bind="present"]').forEach(el => el.textContent = known ? String(present) : '—');
    $$('[data-bind="total"]').forEach(el => el.textContent = known ? String(total) : '—');
    $$('[data-bind="absent"]').forEach(el => el.textContent = known ? String(absent) : '—');
    $$('[data-bind="percent"]').forEach(el => el.textContent = known ? `${pct}%` : '—');
    $('[data-progress]').style.width = `${pct}%`;
    $('#attendance-donut').style.setProperty('--percent', `${pct}%`);
    $('#attendance-donut').setAttribute('aria-valuenow', String(pct));
    $('#announcement-text').textContent = known ? `Điểm danh: ${present}/${total} học sinh có mặt, ${absent} chưa quét.` : 'Đăng nhập để xem sĩ số.';
  }
  function renderPublic(p) {
    deviceOnline = Boolean(p?.online);
    shared.status = p || null; emit('scai:status', shared.status);
    $('#connection-pill').classList.toggle('online',deviceOnline);
    $('#connection-pill').classList.toggle('offline',!deviceOnline);
    $('#connection-label').textContent = deviceOnline ? 'YOLO UNO Online' : 'YOLO UNO Offline';
    $('#sensor-chip').textContent = deviceOnline ? 'Dữ liệu cảm biến thật' : 'Ngoại tuyến';
    $('#reading-temp').textContent = deviceOnline ? unitNumber(p.temperature) : '—';
    $('#reading-humidity').textContent = deviceOnline ? unitNumber(p.humidity) : '—';
    $('#reading-light').textContent = deviceOnline ? unitNumber(p.light_pct) : '—';
    $('#sync-notice').querySelector('span').textContent = deviceOnline
      ? `Dữ liệu thật cập nhật lúc ${formatTime(p.updated_at)}. Cảm biến ánh sáng hiển thị theo phần trăm.`
      : `${deviceOffline} Dữ liệu gần nhất: ${formatTime(p?.updated_at)}.`;
    setControlsEnabled();
  }
  function setControlsEnabled() {
    const enabled = isAdmin && deviceOnline;
    ['#cmd-master','#light-mode','#fan-mode','#fan-speed','#cmd-light','#cmd-fan','#cmd-door-open','#cmd-door-close'].forEach(s => {$(s).disabled = !enabled;});
    // No accidental toggles of outputs when master disabled.
    if (controls && !controls.system_active) {
      ['#cmd-light','#cmd-fan','#cmd-door-open'].forEach(s => {$(s).disabled = true;});
    }
  }
  /* Lệnh đã bấm mà mạch chưa trả lời. Web hiện ngay điều vừa chọn kèm chữ "Đang gửi tới mạch…",
     rồi chỉ báo xong khi mạch xác nhận; mạch từ chối hoặc không trả lời thì quay về trạng thái thật. */
  const waiting = new Map();
  const groupOf = target => target.replace('_mode', '');
  const expected = (target, v) => ({
    master: v ? {system_active:true} : {system_active:false, light_on:false, fan_pct:0, ac_on:false},
    light: {light_mode:'manual', light_on:v}, fan: {fan_mode:'manual', fan_pct:v}, ac: {ac_mode:'manual', ac_on:v},
    light_mode: {light_mode:v}, fan_mode: {fan_mode:v}, ac_mode: {ac_mode:v}
  })[target] || {};
  function settle(list) {
    for (const [group, w] of waiting) {
      if (!w.id) continue;
      const result = (list || []).find(c => c.id === w.id)?.result ?? (Date.now() > w.until ? 'expired' : null);
      if (!result) continue;
      waiting.delete(group);
      notify(result === 'ok' ? 'Mạch đã thực hiện.' : result === 'rejected' ? 'Mạch từ chối: hệ thống đang tắt hoặc đang có lửa.' : result === 'failed' ? 'Mạch báo lỗi khi thực hiện.' : 'Mạch chưa trả lời. Kiểm tra nguồn và Wi-Fi của mạch rồi bấm lại.');
    }
  }
  function renderControls(raw) {
    rawControls = raw;
    const s = controls = raw && Object.assign({...raw, sending: Object.fromEntries([...waiting.keys()].map(k => [k, true]))}, ...[...waiting.values()].map(w => w.patch));
    const said = (group, text) => s.sending[group] ? 'Đang gửi tới mạch…' : `Thiết bị báo: ${text}`;
    shared.controls = s || null; emit('scai:controls', shared.controls);
    if (!s) return;
    $('#cmd-master').textContent = s.system_active ? 'Tắt hệ thống' : 'Bật hệ thống';
    $('#light-mode').value = s.light_mode;
    $('#fan-mode').value = s.fan_mode;
    $('#cmd-light').textContent = s.light_on ? 'Tắt đèn' : 'Bật đèn';
    $('#light-status').textContent = said('light', `${s.light_on ? 'Đang sáng' : 'Đang tắt'} · ${s.light_mode === 'auto' ? 'Tự động' : 'Thủ công'}`);
    if (Date.now() - fanTouched > 8000) $('#fan-speed').value = String(s.fan_pct);
    $('#fan-value').textContent = `${$('#fan-speed').value}%`;
    $('#cmd-fan').textContent = s.fan_pct > 0 ? 'Tắt quạt' : 'Bật quạt';
    $('#fan-status').textContent = said('fan', `${s.fan_pct}% · ${s.fan_mode === 'auto' ? 'Tự động' : 'Thủ công'}`);
    $('#door-status').textContent = said('door', s.door_open ? 'Cửa đang mở' : 'Cửa đang đóng');
    $('#light-mode').title = 'Đổi chế độ đèn';
    setControlsEnabled();
  }
  function row(s) {
    const el = document.createElement('div'); el.className = 'roster-row';
    const who = document.createElement('div');
    const strong = document.createElement('strong'); strong.textContent = s.name;
    const small = document.createElement('small'); small.textContent = s.uid ? 'AI + RFID' : 'Camera AI';
    who.append(strong,small);
    const state = document.createElement('span');state.className = `roster-badge${s.present?' present':''}`;
    state.textContent = s.present ? `Có mặt · ${s.source==='rfid'?'RFID':'AI'} · ${formatTime(s.first_seen)}` : 'Chưa quét';
    el.append(who,state); return el;
  }
  function renderSession(body) {
    activeSession=body?.active||null;
    $('#session-state').textContent=activeSession?'Đang điểm danh':'Chưa mở phiên';
    $('#session-device-note').textContent=!body?'Chưa tải trạng thái.':activeSession
      ? (body.device_ready?'YOLO UNO đã đồng bộ phiên.':'Đang chờ YOLO UNO nhận phiên.')+(body.camera_receiving?' Đang nhận dữ liệu camera.':' Chưa nhận dữ liệu camera gần đây.')
      : 'Bắt đầu phiên mới để ghi nhận sĩ số từ 0/10.';
    $('#camera-ai-status').textContent=body?.camera_receiving?'Có dữ liệu camera gần đây':'Chưa nhận dữ liệu camera gần đây';
    $('#session-start').disabled=!isAdmin||!body||sessionBusy||!!activeSession;
    $('#session-stop').disabled=!isAdmin||!body||sessionBusy||!activeSession;
  }
  async function refreshAttendance() {
    if (!isAdmin) return;
    const epoch=++attendanceEpoch;
    const date=$('#attendance-date').value||todayVN();
    const query=new URLSearchParams({date});
    if(selectedSession)query.set('session_id',selectedSession);
    if(selectedLegacy)query.set('legacy','1');
    try {
      const body=await api(`/api/admin/attendance?${query}`);
      if(!isAdmin||epoch!==attendanceEpoch)return;
      summary={total:body.total,present:body.present,absent:body.absent};renderCounts();
      renderSession(body);
      $('#roster').replaceChildren(...body.students.map(row));
      $('#camera-roster-list').replaceChildren(...body.students.map(row));
      $('#camera-roster-count').textContent=`${body.present}/${body.total} có mặt`;
      $('#camera-roster-note').textContent=body.session?`Phiên ${formatTime(body.session.started_at)} · ${body.session.ended_at?'Đã kết thúc':'Đang mở'}`:body.legacy?'Lịch sử RFID cũ.':'Chưa có phiên trong ngày này.';
      const scans=$('#scan-events');scans.replaceChildren();
      const roster=new Map(body.students.map(s=>[s.id,s.name]));
      for(const s of body.scans){
        const line=document.createElement('div');line.className='scan-item';
        line.textContent=`${formatTime(s.scanned_at)} · ${roster.get(s.student_id)||'Thẻ cũ/không hợp lệ'} · ${s.source==='ai'?'AI':'RFID'}`;
        scans.append(line);
      }
      if(!body.scans.length)scans.textContent='Chưa có lượt điểm danh trong phiên.';
    }catch(err){if(isAdmin&&epoch===attendanceEpoch){renderSession(null);notify(`Điểm danh: ${err.message}`);}}
  }
  async function refreshHistory(){
    if(!isAdmin)return;
    const generation=cameraRosterGeneration;
    try{
      const body=await api('/api/admin/history');
      if(!isAdmin||generation!==cameraRosterGeneration)return;
      const history=$('#history-days');history.replaceChildren();
      for(const d of body.sessions||[]){
        const button=document.createElement('button');button.type='button';
        button.textContent=`${formatTime(d.started_at)} · ${d.present}/${summary.total||10} · ${d.ended_at?'Đã kết thúc':'Đang mở'}`;
        button.addEventListener('click',()=>{$('#attendance-date').value=d.class_date;selectedSession=d.id;selectedLegacy=false;void refreshAttendance();});history.append(button);
      }
      for(const d of body.days||[]){
        const button=document.createElement('button');button.type='button';
        button.textContent=`${d.class_date} · ${d.present} · RFID cũ`;
        button.addEventListener('click',()=>{$('#attendance-date').value=d.class_date;selectedSession=null;selectedLegacy=true;void refreshAttendance();});history.append(button);
      }
      if(!history.children.length)history.textContent='Chưa có lịch sử điểm danh.';
    }catch(err){if(isAdmin)notify(`Lịch sử: ${err.message}`);}
  }
  async function changeSession(action){
    if(!isAdmin||sessionBusy)return;
    if(action==='start'&&activeSession||action==='stop'&&!activeSession)return;
    sessionBusy=true;$('#session-start').disabled=true;$('#session-stop').disabled=true;
    const id=action==='start'?(pendingStartId||=crypto.randomUUID()):activeSession.id;
    try{
      await post('/api/admin/attendance-session',{action,session_id:id});
      pendingStartId=null;selectedSession=null;selectedLegacy=false;$('#attendance-date').value=todayVN();
      notify(action==='start'?'Đã mở phiên. Chờ thiết bị đồng bộ.':'Đã kết thúc phiên.');
    }catch(err){if(err.status===409)pendingStartId=null;notify(err.message);}
    finally{sessionBusy=false;await refreshAttendance();await refreshHistory();if(activeSession)pendingStartId=null;}
  }
  $('#session-start').addEventListener('click',()=>changeSession('start'));
  $('#session-stop').addEventListener('click',()=>changeSession('stop'));
  $('#session-current').addEventListener('click',()=>{selectedSession=null;selectedLegacy=false;$('#attendance-date').value=todayVN();void refreshAttendance();});
  let refreshInFlight = null;
  async function refresh() {
    if (refreshInFlight) return refreshInFlight;
    refreshInFlight = refreshOnce();
    try { return await refreshInFlight; } finally { refreshInFlight = null; }
  }
  async function refreshOnce() {
    if (!isAdmin) {
      try { renderPublic(await api('/api/public/status')); } catch { renderPublic(null); }
      return;
    }
    await refreshDevice();
    await refreshAttendance(); await refreshHistory();
  }
  // Số đo + trạng thái thiết bị trong một lần hỏi
  async function refreshDevice() {
    try {
      const status = await api('/api/admin/status');
      if (!isAdmin) return;
      renderPublic(status.device);
      settle(status.commands);
      renderControls(status.controls);
      shared.safetyOpen = status.safety_open || 0; emit('scai:safety', shared.safetyOpen);
      $('#command-status').textContent = status.pending
        ? `Đang chờ mạch xác nhận ${status.pending} lệnh. Kết nối gần nhất: ${formatTime(status.device.updated_at)}.`
        : `Không có lệnh đang chờ. Kết nối gần nhất: ${formatTime(status.device.updated_at)}.`;
    } catch (e) { renderPublic(null); notify(`Điều khiển: ${e.message}`); }
  }
  // Đang chờ mạch trả lời thì hỏi mỗi giây, xong thì thôi
  async function poll() {
    if (polling) return;
    polling = true;
    try { while (isAdmin && waiting.size) { await new Promise(r => setTimeout(r, 1000)); await refreshDevice(); } } finally { polling = false; }
  }
  async function sendCommand(target, value) {
    if (!isAdmin || !(target === 'buzzer' ? shared.status?.safety_online : deviceOnline)) {notify('Thiết bị không sẵn sàng');return;}
    const group = groupOf(target), w = {id:null, patch:expected(target, value), until:0};
    waiting.set(group, w); renderControls(rawControls);
    try {
      const r = await post('/api/admin/command', {target,value});
      w.id = r.id; w.until = Date.now() + 75000;
      void poll();
    } catch (e) {
      if (waiting.get(group) === w) waiting.delete(group);
      renderControls(rawControls); notify(e.message);
    }
  }
  shared.send = sendCommand;
  $('#cmd-master').addEventListener('click', () => sendCommand('master', !(controls?.system_active)));
  $('#cmd-light').addEventListener('click', () => sendCommand('light', !(controls?.light_on)));
  $('#light-mode').addEventListener('change', e => sendCommand('light_mode', e.target.value));
  $('#fan-mode').addEventListener('change', e => sendCommand('fan_mode', e.target.value));
  // Kéo thanh rồi thả ra là đổi tốc độ luôn
  $('#fan-speed').addEventListener('input', e => { fanTouched = Date.now(); $('#fan-value').textContent = `${e.target.value}%`; });
  $('#fan-speed').addEventListener('change', e => { fanTouched = 0; sendCommand('fan', Number(e.target.value)); });
  $('#cmd-fan').addEventListener('click', () => sendCommand('fan', controls?.fan_pct > 0 ? 0 : 100));
  $('#cmd-door-open').addEventListener('click', () => {
    if (confirm('Khu vực cửa đã an toàn? Mở cửa trong tối đa 5 giây?')) sendCommand('door', true);
  });
  $('#cmd-door-close').addEventListener('click', () => sendCommand('door', false));
  $('#attendance-date').addEventListener('change',()=>{selectedSession=null;selectedLegacy=false;void refreshAttendance();});
  $('#copy-announcement').addEventListener('click', async () => {
    if (!isAdmin) {notify('Cần đăng nhập');return;}
    try {await navigator.clipboard.writeText($('#announcement-text').textContent);notify('Đã sao chép');}
    catch {notify('Không sao chép được');}
  });

  function modal(open) {
    $('#auth-modal').hidden = !open;
    if (open) setTimeout(() => $('#admin-password').focus(), 10);
    if (!open) {$('#admin-password').value='';$('#auth-error').hidden=true;}
  }
  async function logout() {
    try {await post('/api/auth/logout', {});} catch { /* invalidate UI anyway */ }
    isAdmin = false; waiting.clear(); controls = rawControls = null; shared.controls = null; setGate();notify('Đã đăng xuất');await refresh();
  }
  $$('[data-login]').forEach(b => b.addEventListener('click', () => isAdmin ? logout() : modal(true)));
  $('#auth-toggle').addEventListener('click', () => isAdmin ? logout() : modal(true));
  $('#auth-close').addEventListener('click',()=>modal(false));
  $('#auth-modal').addEventListener('click',e=>{if(e.target===$('#auth-modal'))modal(false);});
  document.addEventListener('keydown',e=>{if(e.key==='Escape')modal(false);});
  $('#auth-form').addEventListener('submit', async e=>{
    e.preventDefault();
    const p = $('#admin-password').value;
    $('#auth-error').hidden = true;
    try {
      await post('/api/auth/login',{password:p});
      isAdmin=true;modal(false);setGate();notify('Đã đăng nhập quản trị');
      await refresh();await refreshAttendance();await refreshHistory();
    } catch(err){$('#auth-error').textContent=err.message;$('#auth-error').hidden=false;}
  });

  // Public camera: URL is optional. Never pass Wi-Fi credentials into the page.
  // Local-only camera URL is saved in this browser; an HTTPS public URL may be configured on Netlify (CAMERA_PUBLIC_URL).
  let cameraGlobal = '';
  function parseCameraUrl(value) {
    if (!value || !value.trim()) return '';
    const u = new URL(value.trim());
    if (!['http:', 'https:'].includes(u.protocol) || u.username || u.password) throw new Error('Chỉ chấp nhận URL http(s) không chứa mật khẩu.');
    return u.href;
  }
  function displayCamera(raw) {
    let url = '';
    try { url = parseCameraUrl(raw); } catch (e) { notify(e.message); }
    const frame = $('#camera-frame');
    const open = $('#camera-open');
    open.hidden = !url;
    open.href = url || '#';
    const mayEmbed = url.startsWith('https://');
    frame.hidden = !mayEmbed;
    frame.src = mayEmbed ? url : 'about:blank';
    $('#camera-placeholder').hidden = mayEmbed;
    $('#camera-signal').textContent = !url ? 'Chưa cấu hình' : mayEmbed ? 'Đang thử nhúng HTTPS' : 'Mở tab camera LAN';
    $('#camera-help').textContent = !url
      ? 'Để xem công khai trên Internet cần địa chỉ camera HTTPS có quyền truy cập hợp lệ. Kết quả nhận diện không phụ thuộc vào khung xem video.'
      : mayEmbed ? 'Nếu camera chặn nhúng (X-Frame-Options/CSP), dùng nút Mở camera riêng.'
      : 'Camera HTTP/LAN không thể nhúng đáng tin cậy vào trang web HTTPS. Bấm Mở camera riêng khi ở cùng Wi-Fi.';
  }
  async function initCamera() {
    try {
      const body = await api('/api/public/camera');
      cameraGlobal = typeof body.url === 'string' ? body.url : '';
    } catch { cameraGlobal = ''; }
    let cameraLocal = '';
    try { cameraLocal = localStorage.getItem('lhtm_camera_url') || ''; } catch {}
    $('#camera-url').value = cameraLocal || cameraGlobal;
    displayCamera(cameraLocal || cameraGlobal);
  }
  $('#camera-save').addEventListener('click', () => {
    try {
      const url = parseCameraUrl($('#camera-url').value);
      if (url) localStorage.setItem('lhtm_camera_url', url);
      else localStorage.removeItem('lhtm_camera_url');
      displayCamera(url || cameraGlobal);
      notify(url ? 'Đã lưu địa chỉ trên trình duyệt hiện tại' : 'Đã dùng cấu hình camera mặc định');
    } catch(e) { notify(e.message); }
  });
  initCamera();

  // Installation instructions inherited from original LHTM PWA.
  function platform(which){
    $$('[data-platform]').forEach(b=>{const on=b.dataset.platform===which;b.classList.toggle('selected',on);b.setAttribute('aria-selected',String(on));b.tabIndex=on?0:-1;});
    $('#steps-android').hidden=which!=='android';$('#steps-ios').hidden=which!=='ios';
  }
  $$('[data-platform]').forEach(b=>b.addEventListener('click',()=>platform(b.dataset.platform)));
  $('.platform-toggle').addEventListener('keydown',e=>{
    if (!['ArrowRight','ArrowLeft'].includes(e.key)) return;
    e.preventDefault();const next=e.key==='ArrowRight'?'ios':'android';platform(next);$(`#tab-${next}`).focus();
  });
  if (/iPhone|iPad|iPod/.test(navigator.userAgent)) platform('ios');
  addEventListener('beforeinstallprompt',e=>{e.preventDefault();deferredInstall=e;$('#install-now').hidden=false;});
  $('#install-now').addEventListener('click',async()=>{
    if(!deferredInstall)return;const prompt=deferredInstall;deferredInstall=null;$('#install-now').hidden=true;
    try {await prompt.prompt();await prompt.userChoice;} catch {notify('Cài từ menu trình duyệt');}
  });
  addEventListener('appinstalled',()=>{deferredInstall=null;$('#install-now').hidden=true;notify('Đã cài SCAI');});
  if ('serviceWorker' in navigator && (location.protocol==='https:'||['localhost','127.0.0.1'].includes(location.hostname))) {
    addEventListener('load',()=>navigator.serviceWorker.register('./sw.js').catch(()=>{}));
  }
  $('#attendance-date').value=todayVN();
  setGate();renderPublic(null);renderCounts();
  (async()=>{
    try {const session=await api('/api/auth/session');isAdmin=Boolean(session.authenticated);} catch {isAdmin=false;}
    setGate();await refresh();
    if(isAdmin){await refreshAttendance();await refreshHistory();}
  })();
  // Tab bị ẩn thì hỏi thưa hơn (30 giây) để tiết kiệm hạn mức máy chủ
  let ticks = 0;
  setInterval(() => { if (!document.hidden || ++ticks % 6 === 0) refresh(); }, 5000);
})();
