/* SCAI V6 – các mục mới: điểm sức khỏe, cảm biến bổ sung, báo cháy, sơ đồ lớp, thiết bị,
   biểu đồ, nhật ký, điện năng, học liệu, sơ tán, ngưỡng chỉnh trên web, xuất Excel.
   Chỉ dùng dữ liệu thật từ máy chủ. Không có số liệu mẫu trong bản chạy thật. */
(() => {
  'use strict';
  const $ = s => document.querySelector(s);
  const S = window.SCAI_STATE || (window.SCAI_STATE = {isAdmin:false,status:null,controls:null,page:'overview'});
  let settings = null, chartMetric = 'temperature', chartHours = 24, chartPoints = [], roomSel = 'light', evacTimer = null, toastTimer = null;
  const DEF = {light_threshold:30,fan_temp_threshold:30,co2_warn:1000,noise_yellow:55,noise_red:70,air_warn:35,sound_yellow:20,sound_red:40,noise_buzzer:1,trash_cm:10,smoke_threshold:40,temp_rise:2,temp_good_min:25,temp_good_max:30,light_good:40,w_temp:25,w_light:25,w_co2:25,w_noise:25,light_watts:160,fan_watts:120,ac_temp_threshold:33,ac_watts:1000,price:2000,session_hours:8};
  const METRICS = {temperature:['Nhiệt độ','°C',1],humidity:['Độ ẩm','%',0],light_pct:['Ánh sáng','%',0],air_pct:['Không khí MQ-135','%',0],sound_pct:['Độ ồn','%',0],co2_ppm:['CO₂','ppm',0],noise_db:['Tiếng ồn','dB',0],smoke_pct:['Khói/gas MQ-2','%',0]};

  /* ---------- tiện ích ---------- */
  const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const fmt = (v, d = 0) => typeof v === 'number' && Number.isFinite(v) ? v.toLocaleString('vi-VN', {minimumFractionDigits:d, maximumFractionDigits:d}) : '—';
  const tz = {timeZone:'Asia/Ho_Chi_Minh'};
  const hm = ms => new Intl.DateTimeFormat('vi-VN', {...tz, hour:'2-digit', minute:'2-digit'}).format(new Date(ms));
  const dt = ms => new Intl.DateTimeFormat('vi-VN', {...tz, day:'2-digit', month:'2-digit', year:'numeric', hour:'2-digit', minute:'2-digit'}).format(new Date(ms));
  const dmy = s => s ? s.split('-').reverse().join('/') : '';
  const todayVN = () => new Date(Date.now() + 7 * 3600e3).toISOString().slice(0, 10);
  function notify(msg) { const t = $('#toast'); if (!t) return; t.textContent = msg; t.classList.add('visible'); clearTimeout(toastTimer); toastTimer = setTimeout(() => t.classList.remove('visible'), 3300); }
  async function api(path, options = {}) {
    const res = await fetch(path, {credentials:'same-origin', cache:'no-store', ...options});
    let body = null; try { body = await res.json(); } catch {}
    if (!res.ok) throw Object.assign(Error(body?.error || `Lỗi mạng/API: HTTP ${res.status}`), {status:res.status});
    return body;
  }
  const post = (path, body) => api(path, {method:'POST', headers:{'content-type':'application/json'}, body:JSON.stringify(body)});
  function csv(name, rows) {
    const text = '﻿' + rows.map(r => r.map(c => { const v = String(c ?? ''); return /[",\n;]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v; }).join(',')).join('\r\n');
    try {
      const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([text], {type:'text/csv;charset=utf-8'})); a.download = name;
      document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 4000);
      notify('Đã tải ' + name + ' (mở bằng Excel)');
    } catch { navigator.clipboard?.writeText(text).then(() => notify('Đã sao chép bảng, dán vào Excel'), () => notify('Không xuất được')); }
  }
  const cfg = () => ({...DEF, ...(settings || {})});
  const online = () => !!S.status?.online;
  const loginBtn = '<button type="button" class="primary-button" data-v6-login>Đăng nhập</button>';

  /* ---------- tính toán ---------- */
  function health(st, c) {
    const parts = [];
    if (st.temperature != null) { const d = st.temperature < c.temp_good_min ? c.temp_good_min - st.temperature : st.temperature > c.temp_good_max ? st.temperature - c.temp_good_max : 0; parts.push(['Nhiệt độ', c.w_temp, Math.max(0, 1 - d / 5)]); }
    if (st.light_pct != null) parts.push(['Ánh sáng', c.w_light, Math.min(1, st.light_pct / c.light_good)]);
    if (st.co2_ppm != null) parts.push(['CO₂', c.w_co2, st.co2_ppm <= c.co2_warn ? 1 : Math.max(0, 1 - (st.co2_ppm - c.co2_warn) / 1000)]);
    else if (st.air_pct != null) parts.push(['Không khí', c.w_co2, st.air_pct <= c.air_warn ? 1 : Math.max(0, 1 - (st.air_pct - c.air_warn) / 30)]);
    const n = noiseOf(st, c);
    if (n) parts.push(['Tiếng ồn', c.w_noise, n.v <= n.y ? 1 : n.v < n.r ? 1 - .5 * (n.v - n.y) / (n.r - n.y) : Math.max(0, .5 - (n.v - n.r) / 20)]);
    const W = parts.reduce((a, p) => a + p[1], 0);
    return {score: W ? Math.round(parts.reduce((a, p) => a + p[1] * p[2], 0) / W * 100) : null, parts: parts.map(([l, w, r]) => ({l, r, max: W ? w / W * 100 : 0}))};
  }
  // Module âm thanh của mạch 2 cho % (không phải dB); máy đo dB thật nếu có thì dùng ngưỡng dB
  const noiseOf = (st, c) => st?.sound_pct != null ? {v:st.sound_pct, u:'%', y:c.sound_yellow, r:c.sound_red} : st?.noise_db != null ? {v:st.noise_db, u:'dB', y:c.noise_yellow, r:c.noise_red} : null;
  const noiseLevel = n => !n ? null : n.v >= n.r ? 'r' : n.v >= n.y ? 'y' : 'g';
  const noData = () => S.status?.safety_online ? 'Chưa có số đo' : S.status?.safety_seen ? 'Mạch an toàn ngoại tuyến' : online() ? 'Chưa lắp cảm biến' : 'Ngoại tuyến';

  /* ---------- thanh chỉnh ngưỡng ngay tại thiết bị ---------- */
  const TH = { // [nhãn, nhỏ nhất, lớn nhất, bước, đơn vị, số đo hiện tại]
    light_threshold:['Bật đèn khi ánh sáng dưới', 5, 95, 1, '%', s => s.light_pct],
    fan_temp_threshold:['Bật quạt khi nhiệt độ trên', 20, 39, .5, '°C', s => s.temperature],
    ac_temp_threshold:['Bật máy lạnh khi nhiệt độ từ', 22, 40, .5, '°C', s => s.temperature],
    trash_cm:['Mở nắp khi tay gần hơn', 3, 40, 1, ' cm'],
    air_warn:['Báo không khí kém từ', 1, 100, 1, '%', s => s.air_pct],
    smoke_threshold:['Báo khói từ', 1, 100, 1, '%', s => s.smoke_pct],
    temp_rise:['Báo nhiệt độ tăng nhanh từ', .5, 10, .5, '°C/phút', s => s.temp_rise]
  };
  let dragging = false; // đang kéo thanh nào đó: không vẽ lại kẻo thanh nhảy về chỗ cũ
  const thVal = (k, v) => fmt(Number(v), Number.isInteger(Number(v)) ? 0 : 1) + TH[k][4];
  function thRow(k) {
    const [label, lo, hi, step, , live] = TH[k], v = cfg()[k], now = live && S.status ? live(S.status) : null;
    return `<label class="v6-th"><span>${label}</span><output>${thVal(k, v)}</output><input type="range" data-v6-set="${k}" min="${lo}" max="${hi}" step="${step}" value="${esc(v)}"></label>${live ? `<small class="v6-th-now">Đang đo: ${now == null ? '—' : thVal(k, now)}</small>` : ''}`;
  }
  function renderThresholds() { if (!dragging && S.isAdmin) document.querySelectorAll('[data-th]').forEach(b => { if (!b.contains(document.activeElement)) b.innerHTML = thRow(b.dataset.th); }); }
  document.addEventListener('input', e => { if (e.target.type !== 'range') return; dragging = true; const k = e.target.dataset.v6Set; if (k) e.target.parentElement.querySelector('output').textContent = thVal(k, e.target.value); });
  for (const n of ['pointerup', 'pointercancel']) document.addEventListener(n, () => setTimeout(() => { dragging = false; }, 300));
  document.addEventListener('change', async e => {
    if (e.target.type !== 'range') return;
    dragging = false; const k = e.target.dataset.v6Set; if (!k) return;
    const v = Number(e.target.value); e.target.blur();
    try { settings = (await post('/api/admin/settings', {[k]: v})).settings; notify('Đã lưu ngưỡng. Mạch nhận sau vài giây.'); } catch (err) { notify(err.message); }
    renderThresholds(); renderAcTile(); if (S.page === 'overview') renderOverview(); if (S.page === 'room') renderRoom();
  });

  /* ---------- hẹn giờ tự động ---------- */
  const DAYS = [[1, 'T2'], [2, 'T3'], [3, 'T4'], [4, 'T5'], [5, 'T6'], [6, 'T7'], [0, 'CN']];
  const sw = [['Bật', true], ['Tắt', false]], auto = ['Về tự động theo ngưỡng', 'auto'];
  const JOBS = {
    light:['Đèn', [...sw, auto]], fan:['Quạt', [['Bật 100%', 100], ['Bật 60%', 60], ['Bật 30%', 30], ['Tắt', 0], auto]], ac:['Máy lạnh', [...sw, auto]],
    noise:['Còi nhắc trật tự', sw], attendance:['Điểm danh', [['Bắt đầu phiên', 'start'], ['Kết thúc phiên', 'stop']]], master:['Cả hệ thống', sw]
  };
  const jobOptions = t => JOBS[t][1].map(([l, v]) => `<option value="${esc(JSON.stringify(v))}">${l}</option>`).join('');
  let timers = null;
  function renderTimers() {
    const box = $('#v6-timers'); if (!box) return;
    box.hidden = !S.isAdmin; if (!S.isAdmin) { box.innerHTML = ''; timers = null; return; }
    if (!$('#v6-timer-form')) box.innerHTML = `<div class="tile-head"><h3>Hẹn giờ tự động</h3></div>
      <p class="muted-note">Đến giờ, web gửi lệnh cho mạch. Mạch cần có mạng; nếu mất mạng, việc được làm bù khi có mạng lại trong vòng 30 phút.</p>
      <div id="v6-timer-list"></div>
      <form id="v6-timer-form"><div class="v6-form"><label>Giờ<input type="time" name="time" required value="07:00"></label>
        <label>Thiết bị<select name="target">${Object.entries(JOBS).map(([k, [l]]) => `<option value="${k}">${l}</option>`).join('')}</select></label>
        <label>Việc cần làm<select name="value">${jobOptions('light')}</select></label></div>
        <fieldset class="v6-days"><legend>Lặp lại vào (bỏ trống: chỉ chạy một lần)</legend>${DAYS.map(([d, l]) => `<label><input type="checkbox" name="day" value="${d}" ${d && d < 6 ? 'checked' : ''}><span>${l}</span></label>`).join('')}</fieldset>
        <button type="submit" class="primary-button compact">Thêm hẹn giờ</button></form>
      <p class="muted-note">Cửa và còi báo lửa không hẹn giờ được, để giữ an toàn.</p>`;
    const list = $('#v6-timer-list');
    list.innerHTML = !timers ? '<p class="muted-note">Đang tải…</p>' : !timers.length ? '<p class="muted-note">Chưa có hẹn giờ nào.</p>' : timers.map(t => {
      const [name, jobs] = JOBS[t.target] || [t.target, []], job = jobs.find(j => j[1] === t.value)?.[0] ?? String(t.value);
      const days = !t.days.length ? '<span>Một lần</span>' : t.days.length === 7 ? '<span>Hằng ngày</span>' : DAYS.filter(d => t.days.includes(d[0])).map(d => `<span>${d[1]}</span>`).join(' ');
      return `<div class="v6-timer${t.enabled ? '' : ' off'}"><b>${String(t.minute / 60 | 0).padStart(2, '0')}:${String(t.minute % 60).padStart(2, '0')}</b><div><strong><span>${name}</span>: <span>${job}</span></strong><small>${days} · ${t.next ? `<span>Lần tới</span> ${dt(t.next)}` : `<span>${t.enabled ? 'Đã qua giờ' : 'Đang tạm dừng'}</span>`}</small></div>
        <div class="v6-seg"><button type="button" class="secondary-button compact" data-v6-timer="${t.id}" data-on="${t.enabled ? 0 : 1}">${t.enabled ? 'Tạm dừng' : 'Bật lại'}</button><button type="button" class="secondary-button compact" data-v6-timer="${t.id}">Xóa</button></div></div>`;
    }).join('');
  }
  async function loadTimers() { if (!S.isAdmin) return renderTimers(); try { timers = (await api('/api/admin/timers')).timers; } catch (e) { notify(e.message); } renderTimers(); }
  async function saveTimer(body, done) { try { timers = (await post('/api/admin/timers', body)).timers; notify(done); } catch (e) { notify(e.message); } renderTimers(); }
  document.addEventListener('change', e => { if (e.target.name === 'target' && e.target.form?.id === 'v6-timer-form') e.target.form.elements.value.innerHTML = jobOptions(e.target.value); });
  document.addEventListener('submit', e => {
    if (e.target.id !== 'v6-timer-form') return; e.preventDefault();
    const f = new FormData(e.target);
    saveTimer({action:'add', time:f.get('time'), target:f.get('target'), value:JSON.parse(f.get('value')), days:f.getAll('day').map(Number)}, 'Đã thêm hẹn giờ');
  });
  addEventListener('scai:auth', () => { void loadTimers(); renderThresholds(); });

  /* ---------- nhắc trật tự: mức ồn + công tắc (giờ ra chơi) ---------- */
  function renderNoise() {
    const box = $('#v6-noise'); if (!box) return;
    const st = S.status; box.hidden = !(S.isAdmin && st?.safety_seen);
    if (box.hidden || dragging || document.activeElement?.id === 'v6-noise-level') return;
    const c = cfg(), on = !!c.noise_buzzer;
    box.innerHTML = `<div class="tile-head"><h3>Còi nhắc trật tự</h3><span class="v6-badge ${on ? 'ok' : 'mut'}">${on ? 'Đang bật' : 'Đang tắt'}</span></div>
      <p class="muted-note">${on ? 'Lớp ồn từ mức này thì còi kêu đến khi trật tự hơn.' : 'Còi không nhắc ồn cho đến khi bạn bật lại. Còi báo lửa vẫn kêu.'}</p>
      <label class="v6-noise-row"><span>Mức ồn làm còi kêu</span><input type="range" id="v6-noise-level" min="5" max="100" step="1" value="${esc(c.sound_red)}"><output id="v6-noise-out">${fmt(c.sound_red)}%</output></label>
      <p class="muted-note">Tiếng ồn hiện tại: <b>${st.sound_pct != null ? fmt(st.sound_pct) + '%' : '—'}</b></p>
      <div class="v6-seg"><button type="button" class="${on ? 'primary-button' : 'secondary-button'} compact" id="v6-noise-on">Bật nhắc ồn</button><button type="button" class="${on ? 'secondary-button' : 'primary-button'} compact" id="v6-noise-off">Tắt (giờ ra chơi)</button></div>`;
  }
  async function saveNoise(body) {
    try { settings = (await post('/api/admin/settings', body)).settings; notify('Đã lưu. Mạch 2 nhận sau vài giây.'); } catch (err) { notify(err.message); }
    renderNoise(); renderOverview();
  }
  document.addEventListener('input', e => { if (e.target.id === 'v6-noise-level') $('#v6-noise-out').textContent = e.target.value + '%'; });
  document.addEventListener('change', e => {
    if (e.target.id !== 'v6-noise-level') return;
    const v = Number(e.target.value); e.target.blur();
    saveNoise({sound_red:v, sound_yellow:Math.min(cfg().sound_yellow, Math.max(1, Math.round(v / 2)))});   // mức vàng luôn thấp hơn mức đỏ
  });

  /* ---------- tổng quan: sức khỏe + cảm biến bổ sung + băng báo cháy ---------- */
  function renderOverview() {
    const st = S.status, c = cfg(), box = $('#v6-health'), chip = $('#v6-health-chip'), ex = $('#v6-extra-sensors');
    if (!box) return;
    renderNoise(); renderThresholds();
    if (!online()) { chip.textContent = 'Ngoại tuyến'; box.innerHTML = '<p class="muted-note">Chưa có số đo thật nên chưa tính điểm.</p>'; }
    else {
      const h = health(st, c), col = h.score >= 80 ? 'var(--v6-ok)' : h.score >= 60 ? 'var(--v6-warn)' : 'var(--v6-bad)';
      chip.textContent = h.score >= 80 ? 'Tốt' : h.score >= 60 ? 'Khá' : h.score == null ? '—' : 'Cần cải thiện';
      const C = 2 * Math.PI * 52;
      box.innerHTML = `<div class="v6-health-body"><div class="v6-ring"><svg viewBox="0 0 128 128" width="128" height="128" aria-hidden="true"><circle cx="64" cy="64" r="52" fill="none" stroke="var(--line)" stroke-width="12"/><circle cx="64" cy="64" r="52" fill="none" stroke="${col}" stroke-width="12" stroke-linecap="round" stroke-dasharray="${C * (h.score || 0) / 100} ${C}" transform="rotate(-90 64 64)"/></svg><b>${h.score ?? '—'}<small>/100</small></b></div>
        <div class="v6-parts">${h.parts.map(p => `<div class="v6-part"><span>${p.l}</span><i><em style="width:${p.r * 100}%;background:${p.r >= .8 ? 'var(--v6-ok)' : p.r >= .5 ? 'var(--v6-warn)' : 'var(--v6-bad)'}"></em></i><span>${fmt(p.r * p.max)}/${fmt(p.max)}</span></div>`).join('')}
        <p class="muted-note">Tính trên ${h.parts.length} chỉ số đang có cảm biến; ngưỡng và trọng số chỉnh ở Cài đặt.</p></div></div>`;
    }
    const ns = noiseOf(st, c), nl = noiseLevel(ns), fire = st?.alarm_level || 0;
    const tile = (name, val, unit, badge, extra = '') => `<article class="card sensor-tile v6-tile"><div class="sensor-top"><span class="sensor-name">${name}</span></div><div class="sensor-reading"><span>${val}</span><span>${unit}</span></div>${badge ? `<span class="v6-badge ${badge[1]}">${badge[0]}</span>` : ''}${extra}</article>`;
    const na = name => `<article class="card sensor-tile v6-tile v6-na"><div class="sensor-top"><span class="sensor-name">${name}</span></div><p>${noData()}</p></article>`;
    ex.innerHTML = [
      st?.co2_ppm != null ? tile('CO₂', fmt(st.co2_ppm), 'ppm', st.co2_ppm >= c.co2_warn ? ['Cao – mở cửa sổ', 'warn'] : ['Tốt', 'ok']) : st?.air_pct != null ? tile('Không khí', fmt(st.air_pct), '%', st.air_pct >= c.air_warn ? ['Kém – mở cửa sổ', 'warn'] : ['Tốt', 'ok'], '<small class="muted-note">MQ-135: số càng cao, không khí càng kém</small>') : na('Không khí'),
      ns ? tile('Tiếng ồn', fmt(ns.v), ns.u, nl === 'r' ? ['Quá ồn', 'bad'] : nl === 'y' ? ['Hơi ồn', 'warn'] : ['Yên tĩnh', 'ok'], `<div class="v6-traffic" aria-hidden="true"><i class="g${nl === 'g' ? ' on' : ''}"></i><i class="y${nl === 'y' ? ' on' : ''}"></i><i class="r${nl === 'r' ? ' on' : ''}"></i></div>`) : na('Tiếng ồn'),
      st?.smoke_pct != null || st?.flame != null ? tile('Khói & lửa', st.smoke_pct != null ? fmt(st.smoke_pct) : '—', st.smoke_pct != null ? '%' : '', fire === 2 ? ['CHÁY', 'bad'] : fire === 1 ? ['Cảnh báo sớm', 'warn'] : ['An toàn', 'ok'], `<small class="muted-note">Cảm biến lửa: ${st.flame == null ? 'chưa lắp' : st.flame ? 'CÓ LỬA' : 'không có lửa'}</small>`) : na('Khói MQ-2 & lửa')
    ].join('');
    // nhãn ngưỡng tự động trên khối điều khiển V5
    const la = $('#light-auto-label'), fa = $('#fan-auto-label');
    if (la) la.textContent = `Tự động (ánh sáng dưới ${fmt(c.light_threshold)}%)`;
    if (fa) fa.textContent = `Tự động (trên ${fmt(c.fan_temp_threshold)}°C)`;
  }
  function renderFire() {
    const b = $('#v6-fire'), st = S.status; if (!b) return;
    const lvl = st?.alarm_level || 0; // máy chủ trả 0 khi cả hai mạch đều ngoại tuyến
    const air = !lvl && !!st?.air_bad;
    b.hidden = !lvl && !air; b.classList.toggle('early', lvl < 2);
    if (air) b.innerHTML = `<strong>Không khí trong lớp kém – mở cửa sổ</strong><span>MQ-135: ${fmt(st.air_pct)}%</span>`;
    if (lvl) b.innerHTML = `<strong>${lvl === 2 ? 'CÓ CHÁY – SƠ TÁN NGAY' : 'Cảnh báo sớm – giáo viên kiểm tra phòng'}</strong><span>${esc(st.alarm_reasons)}</span>${lvl === 2 ? '<button type="button" class="secondary-button" data-v6-go="evac">Mở điểm danh sơ tán</button>' : ''}`;
  }

  /* ---------- sơ đồ lớp ---------- */
  function roomSvg() {
    const desks = []; for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) desks.push(`<rect x="${210 + c * 160}" y="${200 + r * 80}" width="110" height="34" rx="5" class="v6-desk"/>`);
    const dev = (id, label, inner) => `<g class="v6-dev" data-v6-dev="${id}" tabindex="0" role="button" aria-label="${label}">${inner}</g>`;
    return `<svg id="v6-svg" viewBox="0 0 800 520" role="img" aria-label="Sơ đồ phòng học">
      <rect x="18" y="18" width="764" height="484" rx="6" class="v6-wall"/>
      <rect x="260" y="28" width="280" height="14" rx="3" class="v6-board"/><text x="400" y="62" text-anchor="middle" class="v6-lbl">Bảng</text>
      ${desks.join('')}
      ${dev('light', 'Đèn D3', `<circle class="v6-glow" cx="400" cy="130" r="54"/><circle class="v6-hit" cx="400" cy="130" r="20"/><text x="400" y="135" text-anchor="middle" class="v6-strong">D3</text><text x="400" y="172" text-anchor="middle" class="v6-lbl">Đèn LED</text>`)}
      ${dev('fan', 'Quạt D7', `<circle class="v6-hit" cx="400" cy="320" r="38"/><g class="v6-blade"><path d="M400 320 L392 286 Q400 277 408 286Z M400 320 L434 328 Q443 320 434 312Z M400 320 L408 354 Q400 363 392 354Z M400 320 L366 312 Q357 320 366 328Z"/></g><circle cx="400" cy="320" r="5" class="v6-ink"/><text x="400" y="376" text-anchor="middle" class="v6-lbl">Quạt D7</text>`)}
      ${dev('ac', 'Máy lạnh', `<rect class="v6-hit" x="560" y="104" width="120" height="34" rx="7"/><line x1="572" y1="128" x2="668" y2="128" class="v6-ink v6-acvent"/><circle id="v6-acled" cx="666" cy="114" r="4" class="v6-off"/><g class="v6-acair"><path d="M585 146 q5 9 0 18"/><path d="M620 146 q5 9 0 18"/><path d="M655 146 q5 9 0 18"/></g><text x="620" y="98" text-anchor="middle" class="v6-lbl">Máy lạnh</text>`)}
      ${dev('door', 'Cửa servo D13', `<rect class="v6-hit v6-ghost" x="22" y="400" width="96" height="96"/><line x1="18" y1="490" x2="18" y2="405" class="v6-gap"/><line id="v6-door" x1="20" y1="490" x2="20" y2="405" class="v6-leaf"/><text x="70" y="470" class="v6-lbl">Cửa D13</text>`)}
      ${dev('rfid', 'Đầu đọc RFID', `<rect class="v6-hit" x="40" y="340" width="62" height="34" rx="5"/><text x="71" y="362" text-anchor="middle" class="v6-strong">RFID</text>`)}
      ${dev('lcd', 'Màn hình LCD 1602', `<rect class="v6-hit v6-lcdbg" x="40" y="270" width="150" height="46" rx="5"/><text id="v6-lcd1" x="52" y="290" class="v6-lcdtxt"></text><text id="v6-lcd2" x="52" y="308" class="v6-lcdtxt"></text>`)}
      ${dev('trash', 'Thùng rác D12', `<rect class="v6-hit" x="694" y="420" width="50" height="62" rx="5"/><line id="v6-lid" x1="690" y1="414" x2="748" y2="414" class="v6-leaf"/><text x="719" y="456" text-anchor="middle" class="v6-lbl">D12</text><text x="684" y="404" text-anchor="end" class="v6-lbl">Thùng rác + siêu âm A3/A2</text>`)}
      ${dev('camera', 'Camera AI', `<rect class="v6-hit" x="694" y="34" width="62" height="34" rx="7"/><circle cx="725" cy="51" r="9" class="v6-ink"/><circle id="v6-camdot" cx="747" cy="42" r="4" class="v6-off"/><text x="725" y="86" text-anchor="middle" class="v6-lbl">Camera AI</text>`)}
      ${dev('master', 'Hệ thống, RGB A0, nút D9/D10', `<rect class="v6-hit" x="40" y="80" width="150" height="56" rx="8"/><circle id="v6-rgb" cx="64" cy="108" r="11" class="v6-off"/><text x="82" y="104" class="v6-strong">YOLO UNO</text><text x="82" y="122" class="v6-lbl">RGB A0 · D9/D10</text>`)}
      <g><rect x="560" y="440" width="112" height="48" rx="7" class="v6-tag"/><text id="v6-s-dht" x="616" y="461" text-anchor="middle" class="v6-strong"></text><text x="616" y="478" text-anchor="middle" class="v6-lbl">DHT20</text></g>
      <g><rect x="660" y="200" width="104" height="48" rx="7" class="v6-tag"/><text id="v6-s-light" x="712" y="221" text-anchor="middle" class="v6-strong"></text><text x="712" y="238" text-anchor="middle" class="v6-lbl">Ánh sáng A1</text></g>
      <g><rect x="40" y="180" width="130" height="48" rx="7" class="v6-tag"/><text id="v6-s-env" x="105" y="201" text-anchor="middle" class="v6-strong"></text><text x="105" y="218" text-anchor="middle" class="v6-lbl">Không khí · tiếng ồn</text></g>
      <g><rect x="380" y="440" width="150" height="48" rx="7" class="v6-tag"/><text id="v6-s-fire" x="455" y="461" text-anchor="middle" class="v6-strong"></text><text x="455" y="478" text-anchor="middle" class="v6-lbl">MQ-2 + cảm biến lửa</text></g>
    </svg>`;
  }
  function renderRoom() {
    const map = $('#v6-room-map'); if (!map) return;
    if (!$('#v6-svg')) map.innerHTML = roomSvg() + '<p class="muted-note v6-pad">Bấm vào thiết bị trên sơ đồ để xem và điều khiển.</p>';
    const st = S.status || {}, c = S.controls, on = online(), admin = S.isAdmin, ns = noiseOf(st, cfg());
    $('#room-chip').textContent = !on ? 'Ngoại tuyến' : admin ? 'Trạng thái thật' : 'Đăng nhập để xem thiết bị';
    const svg = $('#v6-svg');
    const known = on && admin && c;
    svg.querySelector('[data-v6-dev=light] .v6-glow').classList.toggle('on', !!(known && c.light_on));
    const fan = svg.querySelector('[data-v6-dev=fan]'); fan.classList.toggle('spin', !!(known && c.fan_pct > 0)); fan.style.setProperty('--spd', known && c.fan_pct > 0 ? (1.6 - c.fan_pct / 100 * 1.2) + 's' : '0s');
    const acG = svg.querySelector('[data-v6-dev=ac]'); acG.classList.toggle('on', !!(known && c.ac_on)); $('#v6-acled').setAttribute('class', known && c.ac_on ? 'v6-onc' : 'v6-off');
    const leaf = $('#v6-door'); leaf.setAttribute('x2', known && c.door_open ? '96' : '20'); leaf.setAttribute('y2', known && c.door_open ? '478' : '405');
    $('#v6-lid').setAttribute('transform', known && c.trash_open ? 'rotate(-35 690 414)' : '');
    $('#v6-camdot').setAttribute('class', known && c.camera_receiving ? 'v6-onc' : 'v6-off');
    $('#v6-rgb').setAttribute('class', known && c.system_active ? 'v6-white' : 'v6-off');
    const lcd = known && c.lcd_text ? c.lcd_text : on ? `T:${st.temperature != null ? Math.round(st.temperature) : '--'}C AS:${st.light_pct != null ? Math.round(st.light_pct) : '--'}%` : '';
    $('#v6-lcd1').textContent = known && c.lcd_text ? lcd.slice(0, 16) : (on ? 'LCD 1602' : '');
    $('#v6-lcd2').textContent = known && c.lcd_text ? lcd.slice(16, 32) : lcd;
    $('#v6-s-dht').textContent = on && st.temperature != null ? `${fmt(st.temperature, 1)}°C · ${fmt(st.humidity)}%` : on ? 'Chưa có số' : 'Ngoại tuyến';
    $('#v6-s-light').textContent = on && st.light_pct != null ? fmt(st.light_pct) + '%' : '—';
    $('#v6-s-env').textContent = st.co2_ppm == null && st.air_pct == null && !ns ? (on && !st.safety_seen ? 'Chưa lắp' : '—') : `${st.co2_ppm != null ? fmt(st.co2_ppm) + ' ppm' : st.air_pct != null ? fmt(st.air_pct) + '%' : '—'} · ${ns ? fmt(ns.v) + (ns.u === '%' ? '' : ' ') + ns.u : '—'}`;
    $('#v6-s-fire').textContent = st.smoke_pct == null && st.flame == null ? (on && !st.safety_seen ? 'Chưa lắp' : '—') : st.alarm_level === 2 ? 'CHÁY' : st.alarm_level === 1 ? 'Cảnh báo sớm' : 'An toàn';
    const side = $('#v6-room-side'), fa = document.activeElement;
    if (side && !dragging && !(side.contains(fa) && /INPUT|TEXTAREA|SELECT/.test(fa.tagName))) side.innerHTML = roomSide();
  }
  /* ---------- máy lạnh: 2 mức nhiệt (quạt trước, máy lạnh khi nóng cao) ---------- */
  function acText(c) {
    const k = cfg();
    if (!c || !c.ac_mode) return `Firmware trên mạch chưa gửi trạng thái máy lạnh. Cập nhật ohstem/main.py bản mới để dùng: quạt bật trên ${fmt(k.fan_temp_threshold)}°C, máy lạnh bật từ ${fmt(k.ac_temp_threshold)}°C.`;
    if (c.sending?.ac) return 'Đang gửi tới mạch…';
    return `${c.ac_on ? 'Đang bật' : 'Đang tắt'} · ${c.ac_mode === 'auto' ? `Tự động (từ ${fmt(k.ac_temp_threshold)}°C, quạt tắt khi máy lạnh chạy)` : 'Thủ công'}${c.ac_wired ? '' : '. Chưa thấy quạt máy lạnh: cắm vào cổng D8-D7 của mạch 2 và nạp chương trình mới cho cả hai mạch.'}`;
  }
  function renderAcTile() {
    const box = $('#v6-ac-body'); if (!box) return;
    const c = S.controls, on = online(), dis = !on || !S.isAdmin ? 'disabled' : '', off = c && !c.system_active ? 'disabled title="Hệ thống đang tắt"' : '';
    const ctl = c && c.ac_mode ? ctlButtons([['Bật', 'ac', true, c.ac_on && c.ac_mode === 'manual', dis || off], ['Tắt', 'ac', false, !c.ac_on && c.ac_mode === 'manual', dis || off], ['Tự động', 'ac_mode', 'auto', c.ac_mode === 'auto', dis]]) : '';
    box.innerHTML = `${ctl}<small>${c ? esc(acText(c)) : 'Chưa có phản hồi'}</small>`;
  }
  function ctlButtons(list) { return `<div class="v6-seg">${list.map(([label, target, value, active, extra = '']) => `<button type="button" class="${active ? 'primary-button' : 'secondary-button'} compact" data-v6-cmd='${esc(JSON.stringify([target, value]))}' ${extra}>${label}</button>`).join('')}</div>`; }
  function roomSide() {
    const c = S.controls, on = online(), admin = S.isAdmin, dis = !on ? 'disabled' : '';
    const head = (t, d) => `<article class="card v6-side"><h3>${t}</h3><p class="muted-note">${d}</p>`;
    if (!admin) return head('Thiết bị', 'Thông số môi trường xem công khai. Trạng thái và điều khiển đèn, quạt, cửa cần tài khoản quản trị.') + loginBtn + '</article>';
    if (!c) return head('Thiết bị', 'Chưa có phản hồi từ YOLO UNO.') + '</article>';
    const off = !c.system_active ? 'disabled title="Hệ thống đang tắt"' : '';
    switch (roomSel) {
      case 'light': return head('Đèn LED D3', c.sending?.light ? 'Đang gửi tới mạch…' : `Đang ${c.light_on ? 'sáng' : 'tắt'} · ${c.light_mode === 'auto' ? `Tự động (ánh sáng dưới ${fmt(cfg().light_threshold)}%)` : 'Thủ công'}`) + ctlButtons([['Bật', 'light', true, c.light_on && c.light_mode === 'manual', dis || off], ['Tắt', 'light', false, !c.light_on && c.light_mode === 'manual', dis || off], ['Tự động', 'light_mode', 'auto', c.light_mode === 'auto', dis]]) + thRow('light_threshold') + '</article>';
      case 'fan': return head('Quạt D7 (PWM)', c.sending?.fan ? 'Đang gửi tới mạch…' : `Đang chạy ${c.fan_pct}% · ${c.fan_mode === 'auto' ? `Tự động (trên ${fmt(cfg().fan_temp_threshold)}°C)` : 'Thủ công'}`) + ctlButtons([['Tắt', 'fan', 0, c.fan_mode === 'manual' && c.fan_pct === 0, dis || off], ['30%', 'fan', 30, c.fan_mode === 'manual' && c.fan_pct === 30, dis || off], ['60%', 'fan', 60, c.fan_mode === 'manual' && c.fan_pct === 60, dis || off], ['100%', 'fan', 100, c.fan_mode === 'manual' && c.fan_pct === 100, dis || off], ['Tự động', 'fan_mode', 'auto', c.fan_mode === 'auto', dis]]) + thRow('fan_temp_threshold') + '</article>';
      case 'ac': return head('Máy lạnh', acText(c)) + (c.ac_mode ? ctlButtons([['Bật', 'ac', true, c.ac_on && c.ac_mode === 'manual', dis || off], ['Tắt', 'ac', false, !c.ac_on && c.ac_mode === 'manual', dis || off], ['Tự động', 'ac_mode', 'auto', c.ac_mode === 'auto', dis]]) : '') + thRow('ac_temp_threshold') + '</article>';
      case 'door': return head('Cửa servo D13', `${c.door_open ? 'Đang mở' : 'Đang đóng'}. Lệnh mở tối đa 5 giây rồi tự đóng; chỉ thử khi khu vực cửa an toàn. Thẻ RFID hợp lệ cũng mở cửa.`) + ctlButtons([['Mở cửa 5 giây', 'door', true, false, dis || off], ['Đóng ngay', 'door', false, false, dis]]) + '</article>';
      case 'lcd': return head('Màn hình LCD 1602', `Đang hiện: ${c.lcd_text ? '“' + esc(c.lcd_text) + '” (tin nhắn từ web, 30 giây)' : 'ngày giờ, nhiệt độ, ánh sáng'}`) + `<label class="v6-label">Dòng chữ (không dấu, tối đa 32 ký tự)<input id="v6-lcd-in" maxlength="32" placeholder="VD: Kiem tra 15 phut"></label><button type="button" class="primary-button compact" id="v6-lcd-send" ${dis}>Hiện lên LCD 30 giây</button></article>`;
      case 'trash': return head('Thùng rác thông minh', `Nắp ${c.trash_open ? 'đang mở' : 'đóng'}. Cảm biến siêu âm A3/A2 thấy tay lại gần thì servo D12 mở nắp, tự đóng sau 3 giây. Hoạt động cả khi hệ thống tắt.`) + thRow('trash_cm') + '</article>';
      case 'camera': return head('Camera AI', `${c.camera_receiving ? 'Đang nhận dữ liệu nhận diện' : 'Chưa nhận dữ liệu nhận diện gần đây'}. Chỉ ghi điểm danh khi phiên điểm danh đang mở.`) + '<button type="button" class="secondary-button" data-v6-go="monitor">Mở Giám sát</button> <button type="button" class="secondary-button" data-v6-go="attendance">Mở Sĩ số</button></article>';
      case 'rfid': return head('Đầu đọc RFID MFRC522', 'Thẻ hợp lệ mở cửa 5 giây và được tính điểm danh khi phiên đang mở. Khi đang sơ tán, quẹt thẻ = đã đến điểm tập trung.') + '<button type="button" class="secondary-button" data-v6-go="attendance">Xem lượt quẹt</button></article>';
      case 'master': return head('Hệ thống (YOLO UNO)', `${c.system_active ? 'Đang bật (RGB A0 trắng)' : 'Đang tắt (RGB A0 tắt)'}. Nút D10 bật, D9 tắt tại chỗ. Wi-Fi ${c.wifi_rssi != null ? c.wifi_rssi + ' dBm' : '—'}.`) + ctlButtons([['Bật hệ thống', 'master', true, c.system_active, dis], ['Tắt hệ thống', 'master', false, !c.system_active, dis]]) + '</article>';
    }
    return '';
  }

  /* ---------- thiết bị ---------- */
  const PARTS = [
    ['YOLO UNO (ESP32-S3)', 'Bộ điều khiển trung tâm, Wi-Fi, HTTPS', 'built', (s, c) => s?.online ? `Trực tuyến${c?.wifi_rssi != null ? ' · Wi-Fi ' + c.wifi_rssi + ' dBm' : ''}` : 'Ngoại tuyến'],
    ['DHT20 (I2C)', 'Nhiệt độ, độ ẩm', 'built', s => s?.online && s.temperature != null ? `${fmt(s.temperature, 1)}°C · ${fmt(s.humidity)}%` : null],
    ['Cảm biến ánh sáng A1', 'Tự bật đèn theo ngưỡng', 'built', s => s?.online && s.light_pct != null ? fmt(s.light_pct) + '%' : null],
    ['Đèn LED D3', 'Tự động / thủ công', 'built', (s, c) => c ? `${c.light_on ? 'Sáng' : 'Tắt'} · ${c.light_mode === 'auto' ? 'Tự động' : 'Thủ công'}` : null, true],
    ['Quạt D7 (PWM)', 'Tốc độ 0–100%', 'built', (s, c) => c ? `${c.fan_pct}% · ${c.fan_mode === 'auto' ? 'Tự động' : 'Thủ công'}` : null, true],
    ['Quạt làm máy lạnh (mạch 2, D7)', 'Bật khi nóng cao; khi máy lạnh chạy thì tắt quạt', 'auto', s => s?.ac_wired ? `${s.ac_on ? 'Đang bật' : 'Tắt'} · ${s.ac_mode === 'auto' ? 'Tự động' : 'Thủ công'}` : null],
    ['Servo cửa D13', 'Mở 5 giây bằng web hoặc thẻ RFID; có lửa thì tự mở', 'built', (s, c) => c ? (c.door_open ? 'Đang mở' : 'Đang đóng') : null, true],
    ['Thùng rác: servo D12 + siêu âm A3/A2', 'Mở nắp khi tay lại gần', 'built', (s, c) => c ? (c.trash_open ? 'Nắp đang mở' : 'Nắp đóng') : null, true],
    ['LCD 1602 (I2C)', 'Ngày giờ, nhiệt độ, ánh sáng, chữ từ web', 'built', (s, c) => c ? (c.lcd_text ? '“' + c.lcd_text + '”' : 'Hiện thông số') : null, true],
    ['RFID MFRC522 (I2C)', 'Mở cửa, điểm danh, sơ tán', 'built', s => s?.online ? 'Sẵn sàng' : null],
    ['Camera AI OhStem', 'Điểm danh AI 10 học sinh', 'built', (s, c) => c ? (c.camera_receiving ? 'Đang nhận dữ liệu' : 'Chưa nhận dữ liệu gần đây') : null, true],
    ['LED RGB A0', 'Báo trạng thái hệ thống', 'built', (s, c) => c ? (c.system_active ? 'Trắng (hệ thống bật)' : 'Tắt') : null, true],
    ['Nút D9 / D10', 'Tắt / bật hệ thống tại chỗ', 'built', (s, c) => c ? (c.system_active ? 'Hệ thống đang bật' : 'Hệ thống đang tắt') : null, true],
    ['YOLO UNO số 2 (mạch an toàn)', 'Đọc lửa, khói, không khí, âm thanh và bật còi, kể cả khi mất Wi-Fi', 'auto', s => s?.safety_online ? 'Trực tuyến' : null],
    ['Cảm biến CO₂', 'Nhắc mở cửa sổ khi vượt ngưỡng', 'prop', s => s?.online && s.co2_ppm != null ? fmt(s.co2_ppm) + ' ppm' : null],
    ['Chất lượng không khí MQ-135 (mạch 2, A0)', 'Nhắc mở cửa sổ khi vượt ngưỡng', 'auto', s => s?.air_pct != null ? fmt(s.air_pct) + '%' : null],
    ['Cảm biến âm thanh (mạch 2, A1)', 'Đo ồn xanh/vàng/đỏ, tới mức đỏ thì còi nhắc trật tự', 'auto', s => { const n = noiseOf(s, cfg()); return n ? fmt(n.v) + (n.u === '%' ? '' : ' ') + n.u : null; }],
    ['MQ-2 khói/gas (mạch 2, A2)', 'Cảnh báo sớm khi có khói', 'auto', s => s?.smoke_pct != null ? fmt(s.smoke_pct) + '%' : null],
    ['Cảm biến lửa (mạch 2, D3)', 'Có lửa: còi kêu liên tục, cửa tự mở', 'auto', s => s?.flame != null ? (s.flame ? 'CÓ LỬA' : 'Không có lửa') : null],
    ['Còi báo (mạch 2, D5)', 'Có lửa: kêu liền một hơi. Lớp ồn: bíp liên tục đến khi trật tự hơn', 'auto', s => s?.buzzer_on != null ? (s.buzzer_on ? 'Còi đang kêu' : 'Còi đang im') : null],
    ['Pin năng lượng mặt trời', 'Cấp điện cho mô hình', 'design', () => null],
    ['AI phát hiện xô xát', 'Camera xử lý tại chỗ, giáo viên xác minh', 'design', () => null]
  ];
  function renderDevices() {
    const box = $('#v6-devices'); if (!box) return;
    const lab = {built:['Đã lắp trên mạch', 'ok'], prop:['Đề xuất – chưa lắp', 'warn'], design:['Thiết kế, chưa chế tạo', 'mut']};
    const st = S.status, c = S.isAdmin && online() ? S.controls : null;
    box.innerHTML = `<p class="muted-note">${PARTS.length} bộ phận. Trạng thái lấy trực tiếp từ dữ liệu YOLO UNO gửi lên${S.isAdmin ? '' : '; trạng thái đèn, quạt, cửa chỉ hiện khi đăng nhập'}.</p>
      <div class="card v6-table-wrap"><table class="v6-table"><thead><tr><th>Bộ phận</th><th>Chức năng</th><th>Mức hoàn thiện</th><th>Trạng thái</th></tr></thead><tbody>
      ${PARTS.map(([n, f, k0, fn, priv]) => { const v = fn(st, c), k = k0 !== 'auto' ? k0 : v != null || st?.safety_seen && !st.safety_online ? 'built' : 'prop'; /* mạch 2: chỉ ghi “Đã lắp” khi đã thật sự gửi dữ liệu */ return `<tr><td data-l="Bộ phận"><strong>${n}</strong></td><td data-l="Chức năng">${f}</td><td data-l="Mức"><span class="v6-badge ${lab[k][1]}">${lab[k][0]}</span></td><td data-l="Trạng thái">${v == null ? `<span class="muted-note">${(k0 === 'auto' ? st?.safety_seen && !st.safety_online : !online()) ? 'Ngoại tuyến' : priv && !S.isAdmin ? 'Cần đăng nhập' : k === 'built' ? 'Chưa có dữ liệu' : 'Chưa kết nối'}</span>` : esc(v)}</td></tr>`; }).join('')}
      </tbody></table></div>`;
  }

  /* ---------- biểu đồ ---------- */
  function renderChartsShell() {
    const box = $('#v6-charts'); if (!box) return;
    box.innerHTML = `<div class="v6-toolbar"><div class="v6-seg">${Object.entries(METRICS).map(([k, [l]]) => `<button type="button" class="${k === chartMetric ? 'primary-button' : 'secondary-button'} compact" data-v6-metric="${k}">${l}</button>`).join('')}</div>
      <div class="v6-seg">${[[24, '24 giờ'], [168, '7 ngày'], [720, '30 ngày']].map(([h, l]) => `<button type="button" class="${h === chartHours ? 'primary-button' : 'secondary-button'} compact" data-v6-hours="${h}">${l}</button>`).join('')}<button type="button" class="secondary-button compact" id="v6-chart-export">Xuất Excel</button></div></div>
      <article class="card"><h3 id="v6-chart-title">Đang tải…</h3><p class="muted-note" id="v6-chart-sub"></p><svg id="v6-chart" class="v6-chart" role="img" aria-label="Biểu đồ lịch sử"></svg></article>`;
    void loadChart();
  }
  async function loadChart() {
    try { chartPoints = (await api(`/api/public/history?metric=${chartMetric}&hours=${chartHours}`)).points || []; } catch (e) { chartPoints = []; }
    const [l, u, d] = METRICS[chartMetric], t = $('#v6-chart-title'), sub = $('#v6-chart-sub'); if (!t) return;
    if (!chartPoints.length) { t.textContent = `Chưa có lịch sử ${l.toLowerCase()}`; sub.textContent = chartMetric === 'temperature' || chartMetric === 'humidity' || chartMetric === 'light_pct' ? 'Lịch sử bắt đầu ghi từ khi cài V6 và YOLO UNO trực tuyến.' : 'Cảm biến này chưa lắp trên mạch.'; drawChart(); return; }
    const mx = chartPoints.reduce((a, p) => p.v > a.v ? p : a), mn = chartPoints.reduce((a, p) => p.v < a.v ? p : a), avg = chartPoints.reduce((a, p) => a + p.v, 0) / chartPoints.length;
    const when = ms => chartHours <= 24 ? 'lúc ' + hm(ms) : dt(ms);
    t.textContent = chartMetric === 'temperature' ? `Lớp nóng nhất ${when(mx.t)}: ${fmt(mx.v, 1)}°C` : `${l} cao nhất ${when(mx.t)}: ${fmt(mx.v, d)} ${u}`;
    sub.textContent = `Thấp nhất ${fmt(mn.v, d)} ${u} (${when(mn.t)}) · trung bình ${fmt(avg, d)} ${u}`;
    drawChart();
  }
  function drawChart() {
    const svg = $('#v6-chart'); if (!svg) return;
    const W = svg.clientWidth || 700, H = 280, P = {l:46, r:14, t:14, b:30}; svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
    if (!chartPoints.length) { svg.innerHTML = `<text x="${W / 2}" y="${H / 2}" text-anchor="middle" class="v6-lbl">Chưa có dữ liệu</text>`; return; }
    const c = cfg(), thr = {temperature:c.fan_temp_threshold, light_pct:c.light_threshold, co2_ppm:c.co2_warn, noise_db:c.noise_red, air_pct:c.air_warn, sound_pct:c.sound_red, smoke_pct:c.smoke_threshold}[chartMetric];
    const vs = chartPoints.map(p => p.v).concat(thr != null ? [thr] : []); let lo = Math.min(...vs), hi = Math.max(...vs); const pad = (hi - lo) * .12 || 1; lo -= pad; hi += pad;
    const t0 = chartPoints[0].t, t1 = chartPoints.at(-1).t, x = t => P.l + (t - t0) / ((t1 - t0) || 1) * (W - P.l - P.r), y = v => H - P.b - (v - lo) / (hi - lo) * (H - P.t - P.b);
    let g = '';
    for (let i = 0; i <= 4; i++) { const v = lo + (hi - lo) * i / 4; g += `<line x1="${P.l}" x2="${W - P.r}" y1="${y(v)}" y2="${y(v)}" class="v6-grid"/><text x="${P.l - 6}" y="${y(v) + 4}" text-anchor="end" class="v6-axis">${fmt(v, hi - lo < 10 ? 1 : 0)}</text>`; }
    const n = Math.max(2, Math.floor((W - P.l) / 95));
    for (let i = 0; i <= n; i++) { const t = t0 + (t1 - t0) * i / n; g += `<text x="${x(t)}" y="${H - 8}" text-anchor="middle" class="v6-axis">${chartHours <= 24 ? hm(t) : new Intl.DateTimeFormat('vi-VN', {...tz, day:'2-digit', month:'2-digit'}).format(new Date(t))}</text>`; }
    if (thr != null) g += `<line x1="${P.l}" x2="${W - P.r}" y1="${y(thr)}" y2="${y(thr)}" class="v6-thr"/><text x="${W - P.r}" y="${y(thr) - 6}" text-anchor="end" class="v6-axis v6-thr-t">Ngưỡng ${fmt(thr, 1)}</text>`;
    const path = chartPoints.map((p, i) => (i ? 'L' : 'M') + x(p.t).toFixed(1) + ' ' + y(p.v).toFixed(1)).join('');
    svg.innerHTML = g + `<path d="${path}L${x(t1)} ${H - P.b}L${x(t0)} ${H - P.b}Z" class="v6-area"/><path d="${path}" class="v6-line"/>${chartPoints.length < 3 ? chartPoints.map(p => `<circle cx="${x(p.t)}" cy="${y(p.v)}" r="5" class="v6-dot"/>`).join('') : ''}<g id="v6-hov"></g>`;
    svg.onpointermove = e => { const r = svg.getBoundingClientRect(), mx = (e.clientX - r.left) / r.width * W; let b = chartPoints[0]; for (const p of chartPoints) if (Math.abs(x(p.t) - mx) < Math.abs(x(b.t) - mx)) b = p; const [, u, d] = METRICS[chartMetric], bx = x(b.t), tx = Math.min(Math.max(bx, P.l + 64), W - P.r - 64);
      $('#v6-hov').innerHTML = `<line x1="${bx}" x2="${bx}" y1="${P.t}" y2="${H - P.b}" class="v6-grid"/><circle cx="${bx}" cy="${y(b.v)}" r="5" class="v6-dot"/><rect x="${tx - 62}" y="${P.t}" width="124" height="24" rx="6" class="v6-tip"/><text x="${tx}" y="${P.t + 16}" text-anchor="middle" class="v6-tipt">${hm(b.t)} · ${fmt(b.v, d)} ${u}</text>`; };
    svg.onpointerleave = () => { const h = $('#v6-hov'); if (h) h.innerHTML = ''; };
  }
  const chartRO = typeof ResizeObserver === 'function' ? new ResizeObserver(() => drawChart()) : null;

  /* ---------- cảnh báo & nhật ký ---------- */
  let logCache = [];
  async function renderAlerts() {
    const box = $('#v6-alerts'); if (!box) return;
    const st = S.status || {}, c = cfg(), on = online(), on2 = !!st.safety_online, lvl = st.alarm_level || 0;
    const sig = (active, label, missing) => `<li><span class="v6-badge ${missing ? 'mut' : active ? 'bad' : 'ok'}">${missing ? missing : active ? 'Có' : 'Không'}</span>${label}</li>`;
    const gone = v => v != null ? '' : on2 || st.safety_seen ? 'Chưa có số' : on ? 'Chưa lắp' : 'Ngoại tuyến';
    let html = `<div class="v6-grid2"><article class="card"><h3>${!on && !on2 ? 'Thiết bị ngoại tuyến' : lvl === 2 ? 'Đang có báo cháy' : lvl === 1 ? 'Cảnh báo sớm: cần kiểm tra' : 'Không có cảnh báo cháy'}</h3>
      <p class="muted-note">Có lửa là báo CHÁY ngay: còi kêu liên tục và cửa tự mở. Chỉ có khói hoặc chỉ nhiệt độ tăng nhanh là cảnh báo sớm, có cả hai là CHÁY.</p>
      <ul class="v6-signals">${sig(st.smoke_pct != null && st.smoke_pct >= c.smoke_threshold, `Khói/gas MQ-2 ≥ ${fmt(c.smoke_threshold)}%${st.smoke_pct != null ? ' (hiện ' + fmt(st.smoke_pct) + '%)' : ''}`, gone(st.smoke_pct))}${sig(st.flame === true, 'Cảm biến lửa phát hiện lửa', gone(st.flame))}${sig(on && st.temp_rise >= c.temp_rise, `Nhiệt độ tăng ≥ ${fmt(c.temp_rise, 1)}°C/phút${on && st.temp_rise != null ? ' (hiện ' + fmt(st.temp_rise, 1) + ')' : ''}`, on && st.temperature != null ? '' : on ? 'Chưa có số' : 'Ngoại tuyến')}</ul>
      ${st.buzzer_on != null ? `<p>${st.buzzer_on ? 'Còi đang kêu' : 'Còi đang im'}</p>${st.flame ? '<p class="muted-note">Đang có lửa: còi kêu đến khi hết lửa, không tắt được từ web.</p>' : S.isAdmin ? ctlButtons([['Tắt còi 2 phút', 'buzzer', 'mute', false], ['Thử còi 2 giây', 'buzzer', 'test', false]]) : ''}` : ''}
      <p class="muted-note">${st.safety_seen || st.smoke_pct != null || st.flame != null ? '' : 'Chưa nhận dữ liệu từ mạch an toàn (YOLO UNO số 2); hiện chỉ dấu hiệu “nhiệt độ tăng nhanh” hoạt động. '}Đây là mô hình học tập, không thay thế hệ thống PCCC đạt chuẩn.</p></article>`;
    if (!S.isAdmin) { box.innerHTML = html + `<article class="card"><h3>Nhật ký thao tác</h3><p class="muted-note">Đăng nhập quản trị để xem ai bật/tắt thiết bị nào, lúc nào và lịch sử cảnh báo.</p>${loginBtn}</article></div>`; return; }
    try {
      const j = await api('/api/admin/log'); logCache = j.logs || [];
      html += `<article class="card"><h3>Lịch sử cảnh báo</h3>${j.alarms.length ? `<div class="v6-list">${j.alarms.map(a => `<div><span class="v6-badge ${a.level === 2 ? 'bad' : 'warn'}">${a.level === 2 ? 'Cháy' : a.level ? 'Cảnh báo sớm' : 'Không khí'}</span> ${dt(a.ts)} · ${esc(a.reasons)}</div>`).join('')}</div>` : '<p class="muted-note">Chưa có cảnh báo.</p>'}</article></div>
        <article class="card"><div class="tile-head"><h3>Nhật ký thao tác</h3><button type="button" class="secondary-button compact" id="v6-log-export">Xuất Excel</button></div>
        <div class="v6-table-wrap"><table class="v6-table"><thead><tr><th>Thời điểm</th><th>Người</th><th>Thao tác</th><th>Kết quả</th></tr></thead><tbody>${logCache.map(l => `<tr><td data-l="Thời điểm">${dt(l.ts)}</td><td data-l="Người">${esc(l.actor)}</td><td data-l="Thao tác">${esc(l.action)}</td><td data-l="Kết quả">${esc(l.result)}</td></tr>`).join('') || '<tr><td colspan="4" class="muted-note">Chưa có thao tác.</td></tr>'}</tbody></table></div></article>`;
    } catch (e) { html += `<article class="card"><p>${esc(e.message)}</p></article></div>`; }
    box.innerHTML = html;
  }

  /* ---------- điện năng ---------- */
  async function renderEnergy() {
    const box = $('#v6-energy'); if (!box) return;
    let j; try { j = await api('/api/public/energy?days=7'); } catch (e) { box.innerHTML = `<article class="card"><p>${esc(e.message)}</p></article>`; return; }
    const c = {...cfg(), ...(j.settings || {})};
    // Mốc so sánh: nếu bật đèn + quạt suốt thời gian thiết bị trực tuyến trong ngày (tối đa số giờ học).
    const rows = j.days.map(d => { const lk = d.light / 3600 * c.light_watts / 1000, fk = d.fan / 3600 * c.fan_watts / 1000, ak = (d.ac || 0) / 3600 * c.ac_watts / 1000, hrs = Math.min((d.online || 0) / 3600, c.session_hours), base = hrs * (c.light_watts + c.fan_watts + (d.ac ? c.ac_watts : 0)) / 1000; return {...d, hrs, lk, fk, ak, used: lk + fk + ak, base, saved: Math.max(0, base - lk - fk - ak)}; });
    const wk = rows.reduce((a, r) => ({used: a.used + r.used, saved: a.saved + r.saved, base: a.base + r.base}), {used:0, saved:0, base:0}), td = rows.at(-1), max = Math.max(...rows.map(r => Math.max(r.base, r.used)), .001);
    const days = ['CN', 'T2', 'T3', 'T4', 'T5', 'T6', 'T7'];
    box.innerHTML = `<article class="card v6-energy-head"><h3>${wk.base ? `7 ngày qua tiết kiệm ${fmt(wk.saved, 2)} kWh, khoảng ${fmt(Math.round(wk.saved * c.price))} đồng` : 'Chưa có dữ liệu điện năng'}</h3><p class="muted-note">So với bật đèn và quạt suốt thời gian lớp hoạt động (tối đa ${fmt(c.session_hours)} giờ/ngày, tính theo thời gian YOLO UNO trực tuyến). Hôm nay đã ghi nhận ${fmt(td.hrs, 1)} giờ.</p>
      <div class="v6-kpis"><div><span>Hôm nay đèn D3 sáng</span><b>${fmt(td.light / 3600, 1)} giờ</b></div><div><span>Hôm nay quạt D7 (quy đổi 100%)</span><b>${fmt(td.fan / 3600, 1)} giờ</b></div><div><span>Hôm nay máy lạnh</span><b>${fmt((td.ac || 0) / 3600, 1)} giờ</b></div><div><span>Điện dùng 7 ngày</span><b>${fmt(wk.used, 2)} kWh</b></div><div><span>Giảm so với bật suốt buổi</span><b class="v6-good">${wk.base ? fmt(wk.saved / wk.base * 100) + '%' : '—'}</b></div></div></article>
      <article class="card"><h3>Điện năng từng ngày (kWh)</h3><div class="v6-legend"><span><i style="background:var(--primary)"></i>Đèn</span><span><i style="background:#16a3a3"></i>Quạt</span><span><i style="background:#5b8def"></i>Máy lạnh</span><span><i style="background:var(--line)"></i>Phần tiết kiệm</span></div>
      ${rows.map(r => { const d = new Date(r.date + 'T00:00:00Z'); return `<div class="v6-hbar"><span>${days[d.getUTCDay()]} ${dmy(r.date).slice(0, 5)}</span><div><i style="width:${r.lk / max * 100}%;background:var(--primary)"></i><i style="width:${r.fk / max * 100}%;background:#16a3a3"></i><i style="width:${r.ak / max * 100}%;background:#5b8def"></i><i style="width:${r.saved / max * 100}%;background:var(--line)"></i></div><span>${fmt(r.used, 2)}</span></div>`; }).join('')}
      <p class="muted-note">Quy đổi theo lớp học thật (chỉnh ở Cài đặt): đèn ${fmt(c.light_watts)} W, quạt ${fmt(c.fan_watts)} W, máy lạnh ${fmt(c.ac_watts)} W, giá điện ${fmt(c.price)} đ/kWh. Mô hình thu nhỏ dùng điện ít hơn nhiều. Pin mặt trời: thiết kế, chưa lắp.</p></article>`;
  }

  /* ---------- học liệu ---------- */
  async function renderMaterials() {
    const box = $('#v6-materials'); if (!box) return;
    let list = []; try { list = (await api('/api/public/materials')).materials || []; } catch (e) { box.innerHTML = `<article class="card"><p>${esc(e.message)}</p></article>`; return; }
    const t = todayVN();
    const form = S.isAdmin ? `<details class="card v6-form-card" ${list.length ? '' : 'open'}><summary><strong>Gửi học liệu mới cho lớp</strong></summary><form id="v6-mat-form" class="v6-form">
      <label class="full">Tiêu đề<input name="title" required maxlength="120" placeholder="VD: Bài 5 – Hệ phương trình"></label>
      <label>Môn<input name="subject" maxlength="40" placeholder="Toán"></label>
      <label>Loại<select name="kind"><option value="link">Đường link (Drive, YouTube, PDF…)</option><option value="text">Nội dung văn bản</option></select></label>
      <label>Hạn hoàn thành<input name="due_date" type="date"></label>
      <label class="full">Đường link<input name="url" type="url" placeholder="https://drive.google.com/…"></label>
      <label class="full">Nội dung / lời dặn<textarea name="body" maxlength="4000" rows="4"></textarea></label>
      <div class="full"><button type="submit" class="primary-button compact">Đăng cho cả lớp</button></div></form></details>` : '';
    box.innerHTML = form + (list.length ? `<div class="v6-mats">${list.map(m => { const ok = /^https?:\/\//i.test(m.url || ''); return `<article class="card v6-mat"><div class="tile-head"><span class="demo-chip">${esc(m.subject || 'Chung')}</span><small class="muted-note">${dt(m.created_at)}</small></div><h3>${esc(m.title)}</h3>${m.body ? `<p class="v6-pre">${esc(m.body)}</p>` : ''}${ok ? `<a class="secondary-button compact" href="${esc(m.url)}" target="_blank" rel="noopener noreferrer">Mở tài liệu</a><small class="muted-note v6-url">${esc(m.url)}</small>` : ''}<div class="v6-row">${m.due_date ? `<span class="v6-badge ${m.due_date < t ? 'bad' : 'warn'}">Hạn ${dmy(m.due_date)}</span>` : ''}${S.isAdmin ? `<button type="button" class="secondary-button compact" data-v6-delmat="${m.id}">Xóa</button>` : ''}</div></article>`; }).join('')}</div>` : '<article class="card"><p class="muted-note">Chưa có học liệu nào.</p></article>');
  }

  /* ---------- sơ tán ---------- */
  let evacData = null;
  async function renderEvac() {
    const box = $('#v6-evac'); if (!box) return;
    if (!S.isAdmin) { box.innerHTML = `<article class="card"><h3>Thông tin học sinh được bảo vệ</h3><p class="muted-note">Đăng nhập quản trị để bật điểm danh sơ tán.</p>${loginBtn}</article>`; return; }
    try { evacData = await api('/api/admin/evac'); } catch (e) { box.innerHTML = `<article class="card"><p>${esc(e.message)}</p></article>`; return; }
    const d = evacData.drill, names = new Map(evacData.students.map(s => [s.id, s.name]));
    if (!d || !d.active) {
      box.innerHTML = `<article class="card v6-evac-start"><h3>Khi có sự cố (cháy, ngập, động đất)</h3><p>Bật chế độ này, học sinh quẹt thẻ RFID hoặc đứng trước Camera AI tại điểm tập trung. Web so với danh sách có mặt của phiên điểm danh hôm nay và hiện ngay tên những em chưa ra khỏi lớp. Giáo viên có thể đánh dấu an toàn bằng tay cho em không có thẻ.</p><button type="button" class="primary-button v6-danger" id="v6-evac-start">Bắt đầu điểm danh sơ tán</button></article>
        ${d ? `<article class="card"><h3>Lần gần nhất</h3><p class="muted-note">${dt(d.started_at)} → ${dt(d.ended_at)} · ${evacData.safe.length}/${d.expected.length} học sinh đã xác nhận an toàn.</p></article>` : ''}`;
      return;
    }
    const safe = new Map(evacData.safe.map(s => [s.student_id, s])), miss = d.expected.filter(id => !safe.has(id));
    box.innerHTML = `<article class="card"><h3 class="${miss.length ? 'v6-badtext' : 'v6-good'}">${miss.length ? `Còn ${miss.length} học sinh chưa xác nhận an toàn` : 'Tất cả học sinh đã an toàn'}</h3><p class="muted-note">Bắt đầu lúc ${dt(d.started_at)} · đã an toàn ${safe.size}/${d.expected.length}</p>
      <div class="v6-row"><button type="button" class="secondary-button compact" id="v6-evac-copy">Sao chép danh sách chưa ra</button><button type="button" class="secondary-button compact" id="v6-evac-stop">Kết thúc sơ tán</button></div></article>
      <h3 class="v6-h">Chưa ra khỏi lớp</h3><div class="v6-miss">${miss.map(id => `<div><strong>${esc(names.get(id) || id)}</strong><button type="button" class="secondary-button compact" data-v6-safe="${esc(id)}">Đánh dấu an toàn</button></div>`).join('') || '<p class="muted-note">Không còn ai.</p>'}</div>
      <h3 class="v6-h">Đã an toàn</h3><div class="v6-miss v6-safe">${[...safe.values()].map(s => `<div><strong>${esc(names.get(s.student_id) || s.student_id)}</strong><small>${hm(s.ts)} · ${s.source === 'rfid' ? 'RFID' : s.source === 'ai' ? 'Camera AI' : 'Giáo viên xác nhận'}</small></div>`).join('') || '<p class="muted-note">Chưa có ai.</p>'}</div>`;
  }

  /* ---------- cài đặt ngưỡng ---------- */
  const SET_GROUPS = [
    ['Tự động trên YOLO UNO (gửi xuống mạch)', [['light_threshold', 'Bật đèn khi ánh sáng dưới (%)'], ['fan_temp_threshold', 'Bật quạt khi nhiệt độ trên (°C)'], ['ac_temp_threshold', 'Bật máy lạnh khi nhiệt độ từ (°C)'], ['trash_cm', 'Mở nắp thùng rác khi tay gần hơn (cm)']]],
    ['Không khí, tiếng ồn, báo cháy', [['air_warn', 'Cảnh báo không khí kém từ (%)'], ['sound_yellow', 'Đèn vàng độ ồn từ (%)'], ['sound_red', 'Đèn đỏ độ ồn, còi nhắc trật tự từ (%)'], ['co2_warn', 'Cảnh báo CO₂ từ (ppm)'], ['noise_yellow', 'Đèn vàng tiếng ồn từ (dB)'], ['noise_red', 'Đèn đỏ tiếng ồn từ (dB)'], ['smoke_threshold', 'Ngưỡng khói MQ-2 (%)'], ['temp_rise', 'Nhiệt độ tăng nhanh (°C/phút)']]],
    ['Điểm sức khỏe lớp học', [['temp_good_min', 'Nhiệt độ tốt từ (°C)'], ['temp_good_max', 'đến (°C)'], ['light_good', 'Đủ sáng từ (%)'], ['w_temp', 'Trọng số nhiệt độ'], ['w_light', 'Trọng số ánh sáng'], ['w_co2', 'Trọng số không khí / CO₂'], ['w_noise', 'Trọng số tiếng ồn']]],
    ['Quy đổi điện năng', [['light_watts', 'Tổng công suất đèn lớp thật (W)'], ['fan_watts', 'Tổng công suất quạt lớp thật (W)'], ['ac_watts', 'Công suất máy lạnh lớp thật (W)'], ['price', 'Giá điện (đ/kWh)'], ['session_hours', 'Số giờ học mỗi ngày']]]];
  function renderSettings() {
    const box = $('#v6-settings'); if (!box) return;
    if (!S.isAdmin) { box.innerHTML = `<h3>Ngưỡng và thông số</h3><p class="muted-note">Đăng nhập quản trị để chỉnh ngưỡng bật quạt, bật đèn, CO₂, tiếng ồn, báo cháy ngay trên web.</p>`; return; }
    if (box.contains(document.activeElement)) return;
    const c = cfg();
    box.innerHTML = `<h3>Ngưỡng và thông số</h3><p class="muted-note">Lưu xong, YOLO UNO nhận ngưỡng mới ở lần đồng bộ kế tiếp (vài giây), không cần nạp lại chương trình.</p>
      <form id="v6-set-form">${SET_GROUPS.map(([t, f]) => `<h4>${t}</h4><div class="v6-form">${f.map(([k, l]) => `<label>${l}<input name="${k}" type="number" step="any" value="${esc(c[k])}" required></label>`).join('')}</div>`).join('')}
      <div class="v6-row"><button type="submit" class="primary-button compact">Lưu cài đặt</button><button type="button" class="secondary-button compact" id="v6-set-reset">Điền giá trị mặc định</button></div></form>`;
  }

  /* ---------- xuất Excel điểm danh ---------- */
  async function exportAttendance() {
    if (!S.isAdmin) return notify('Cần đăng nhập');
    try {
      const h = await api('/api/admin/history'), sessions = (h.sessions || []).slice(0, 30).reverse();
      if (!sessions.length) return notify('Chưa có phiên điểm danh nào');
      const data = [];
      for (const s of sessions) data.push(await api('/api/admin/attendance?session_id=' + encodeURIComponent(s.id)));
      const students = data[0].students;
      const head = ['STT', 'Họ tên', 'Thẻ RFID', ...sessions.map(s => dt(s.started_at)), 'Số phiên có mặt', 'Số phiên vắng'];
      const rows = students.map((st, i) => { let p = 0; const cells = data.map(d => { const x = d.students.find(y => y.id === st.id); if (x?.present) { p++; return `${hm(x.first_seen)} (${x.source === 'rfid' ? 'RFID' : 'AI'})`; } return 'Vắng'; }); return [i + 1, st.name, st.uid || '', ...cells, p, sessions.length - p]; });
      csv(`diem-danh-${todayVN()}.csv`, [head, ...rows]);
    } catch (e) { notify('Xuất Excel: ' + e.message); }
  }

  /* ---------- điều phối ---------- */
  function renderPage(page = S.page) {
    if (page === 'overview') renderOverview();
    else if (page === 'room') renderRoom();
    else if (page === 'devices') renderDevices();
    else if (page === 'charts') { renderChartsShell(); const c = $('#v6-chart'); if (c && chartRO) { chartRO.disconnect(); chartRO.observe(c); } }
    else if (page === 'alerts') void renderAlerts();
    else if (page === 'energy') void renderEnergy();
    else if (page === 'materials') void renderMaterials();
    else if (page === 'evac') void renderEvac();
    else if (page === 'settings') renderSettings();
    clearInterval(evacTimer); if (page === 'evac' && S.isAdmin) evacTimer = setInterval(() => { if (!document.querySelector('#v6-evac :focus')) void renderEvac(); }, 4000);
  }
  async function loadSettings() { try { settings = (await api('/api/public/settings')).settings; } catch { settings = null; } }
  addEventListener('scai:route', e => renderPage(e.detail));
  addEventListener('scai:route', () => { const a = document.querySelector('.navigation .nav-item.active'); if (a) a.scrollIntoView({block:'nearest', inline:'center'}); scrollTo(0, 0); });
  addEventListener('scai:auth', () => renderPage());
  /* ---------- tổng quan: khối "Lớp học hôm nay" ---------- */
  function renderOvHero() {
    const hero = $('.ov-hero'); if (!hero) return;
    const st = S.status || {}, c = S.controls, on = online(), known = on && S.isAdmin && c, C = 2 * Math.PI * 50;
    $('#ov-live-text').textContent = on ? 'Trực tiếp' : 'Ngoại tuyến'; $('#ov-dot').classList.toggle('on', on);
    const t = st.updated_at ? new Date(st.updated_at) : null;
    $('#ov-time').textContent = on && t && !isNaN(t) ? t.toLocaleTimeString('vi-VN') : '--';
    const h = on ? health(st, cfg()).score : null;
    const G = {temp: [st.temperature, 50, v => fmt(v, 1) + '°C'], hum: [st.humidity, 100, v => fmt(v) + '%'], light: [st.light_pct, 100, v => fmt(v) + '%'], score: [h, 100, v => v + '/100']};
    for (const [k, [v, max, f]] of Object.entries(G)) {
      const el = hero.querySelector(`[data-g="${k}"]`), ok = on && v != null;
      el.querySelector('b').textContent = ok ? f(v) : '--';
      el.querySelector('.ovg-arc').setAttribute('stroke-dasharray', `${ok ? C * Math.min(1, Math.max(0, v / max)) : 0} ${C}`);
    }
    $('#ov-lamp').classList.toggle('on', !!(known && c.light_on));
    const fan = $('#ov-fan'); fan.classList.toggle('spin', !!(known && c.fan_pct > 0)); fan.style.setProperty('--spd', known && c.fan_pct > 0 ? (1.6 - c.fan_pct / 100 * 1.2) + 's' : '0s');
    $('#ov-door').classList.toggle('open', !!(known && c.door_open));
    const oac = $('#ov-ac'); if (oac) oac.classList.toggle('on', !!(known && c.ac_on));
    $('#ov-cam').classList.toggle('on', !!(known && c.camera_receiving));
    $('#ov-wifi').classList.toggle('on', on);
  }
  /* ---------- trang giới thiệu: thẻ "Lớp học lúc này" (chỉ số thật) ---------- */
  function renderHome() {
    const chip = $('#hl-chip'); if (!chip) return;
    const st = S.status || {}, on = online(), set = (id, v) => { const e = $(id); if (e) e.textContent = v; };
    chip.textContent = on ? 'Trực tuyến' : 'Ngoại tuyến'; chip.classList.toggle('on', on);
    set('#hl-temp', on && st.temperature != null ? fmt(st.temperature, 1) + '°C' : '—');
    set('#hl-hum', on && st.humidity != null ? fmt(st.humidity) + '%' : '—');
    set('#hl-light', on && st.light_pct != null ? fmt(st.light_pct) + '%' : '—');
    const h = on ? health(st, cfg()) : {score: null}, C = 2 * Math.PI * 50;
    set('#hl-score', h.score ?? '—');
    const arc = $('#hl-arc'); if (arc) { arc.setAttribute('stroke-dasharray', `${C * (h.score || 0) / 100} ${C}`); arc.dataset.lvl = h.score == null ? '' : h.score >= 80 ? 'ok' : h.score >= 60 ? 'warn' : 'bad'; }
    set('#hl-foot', on ? 'Cập nhật tự động từ YOLO UNO mỗi vài giây.' : 'Mạch đang ngoại tuyến nên không hiện số đo.');
  }
  renderHome(); renderOvHero(); renderAcTile();
  let alertSig = ''; // trang Cảnh báo tải lại khi mức báo hoặc còi đổi, không đợi bấm lại
  addEventListener('scai:status', () => { const s = S.status, k = s ? [s.alarm_level, s.buzzer_on, s.safety_online, s.flame, s.air_bad].join() : ''; if (k !== alertSig) { alertSig = k; if (S.page === 'alerts') void renderAlerts(); } });
  addEventListener('scai:safety', () => { const b = $('#v6-safety'); if (!b) return; const n = S.isAdmin ? S.safetyOpen || 0 : 0; b.hidden = !n; $('#v6-safety-n').textContent = n; });
  addEventListener('scai:status', () => { renderAcTile(); renderFire(); renderHome(); renderOvHero(); if (S.page === 'overview') renderOverview(); if (S.page === 'room') renderRoom(); if (S.page === 'devices') renderDevices(); });
  addEventListener('scai:controls', () => { renderNoise(); renderAcTile(); renderOvHero(); if (S.page === 'room') renderRoom(); if (S.page === 'devices') renderDevices(); });
  function openLogin() { const b = document.querySelector('#auth-toggle'); if (b && !S.isAdmin) b.click(); }

  document.addEventListener('click', async e => {
    const el = e.target.closest('[data-v6-timer],[data-v6-cmd],[data-v6-dev],[data-v6-go],[data-v6-metric],[data-v6-hours],[data-v6-delmat],[data-v6-safe],[data-v6-login],button[id^="v6-"]'); if (!el) return;
    if (el.dataset.v6Login !== undefined) return openLogin();
    if (el.dataset.v6Go) { location.hash = el.dataset.v6Go; return; }
    if (el.dataset.v6Dev) { roomSel = el.dataset.v6Dev; const s = $('#v6-room-side'); if (s) s.innerHTML = roomSide(); return; }
    if (el.dataset.v6Metric) { chartMetric = el.dataset.v6Metric; return renderPage('charts'); }
    if (el.dataset.v6Hours) { chartHours = Number(el.dataset.v6Hours); return renderPage('charts'); }
    if (el.dataset.v6Cmd) {
      const [target, value] = JSON.parse(el.dataset.v6Cmd);
      if (target === 'door' && value === true && !confirm('Khu vực cửa đã an toàn? Mở cửa trong tối đa 5 giây?')) return;
      return S.send(target, value);
    }
    if (el.dataset.v6Timer) { const id = Number(el.dataset.v6Timer), on = el.dataset.on; return saveTimer(on === undefined ? {action:'delete', id} : {action:'toggle', id, enabled:on === '1'}, on === undefined ? 'Đã xóa hẹn giờ' : on === '1' ? 'Đã bật lại hẹn giờ' : 'Đã tạm dừng hẹn giờ'); }
    if (el.dataset.v6Delmat) { if (!confirm('Xóa học liệu này?')) return; try { await post('/api/admin/materials', {action:'delete', id:Number(el.dataset.v6Delmat)}); notify('Đã xóa'); renderMaterials(); } catch (err) { notify(err.message); } return; }
    if (el.dataset.v6Safe) { try { await post('/api/admin/evac', {action:'mark', student_id:el.dataset.v6Safe}); renderEvac(); } catch (err) { notify(err.message); } return; }
    switch (el.id) {
      case 'v6-lcd-send': { const raw = $('#v6-lcd-in').value, v = raw.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/đ/g, 'd').replace(/Đ/g, 'D').replace(/[^ -~]/g, '').slice(0, 32).trim(); if (!v) return notify('Nhập dòng chữ'); try { await post('/api/admin/command', {target:'lcd', value:v}); notify('Đã gửi lên LCD, chờ mạch xác nhận'); $('#v6-lcd-in').value = ''; } catch (err) { notify(err.message); } return; }
      case 'v6-noise-on': return saveNoise({noise_buzzer:1});
      case 'v6-noise-off': return saveNoise({noise_buzzer:0});
      case 'v6-chart-export': { const [l, u, d] = METRICS[chartMetric]; return csv(`${chartMetric}-${chartHours}h.csv`, [['Thời điểm', `${l} (${u})`], ...chartPoints.map(p => [dt(p.t), fmt(p.v, d)])]); }
      case 'v6-log-export': return csv('nhat-ky-thao-tac.csv', [['Thời điểm', 'Người thực hiện', 'Thao tác', 'Kết quả'], ...logCache.map(l => [dt(l.ts), l.actor, l.action, l.result])]);
      case 'v6-att-export': return exportAttendance();
      case 'v6-evac-start': if (!confirm('Bật chế độ điểm danh sơ tán?')) return; try { await post('/api/admin/evac', {action:'start'}); renderEvac(); } catch (err) { notify(err.message); } return;
      case 'v6-evac-stop': try { await post('/api/admin/evac', {action:'stop'}); renderEvac(); } catch (err) { notify(err.message); } return;
      case 'v6-evac-copy': { const d = evacData?.drill; if (!d) return; const safe = new Set(evacData.safe.map(s => s.student_id)), names = new Map(evacData.students.map(s => [s.id, s.name])); const txt = 'CHƯA RA KHỎI LỚP: ' + d.expected.filter(id => !safe.has(id)).map(id => names.get(id) || id).join(', '); try { await navigator.clipboard.writeText(txt); notify('Đã sao chép'); } catch { notify(txt); } return; }
      case 'v6-set-reset': for (const [k, v] of Object.entries(DEF)) { const i = document.querySelector(`#v6-set-form [name="${k}"]`); if (i) i.value = v; } return notify('Đã điền mặc định, bấm Lưu để áp dụng');
    }
  });
  document.addEventListener('click', e => { const b = e.target.closest('[data-home-scroll]'); if (b) document.getElementById(b.dataset.homeScroll)?.scrollIntoView({behavior:'smooth', block:'start'}); });
  document.addEventListener('keydown', e => { const g = e.target.closest?.('[data-v6-dev]'); if (g && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); g.dispatchEvent(new MouseEvent('click', {bubbles:true})); } });
  document.addEventListener('submit', async e => {
    const f = e.target; if (f.id !== 'v6-mat-form' && f.id !== 'v6-set-form') return; e.preventDefault();
    const data = Object.fromEntries(new FormData(f));
    try {
      if (f.id === 'v6-mat-form') { await post('/api/admin/materials', data); notify('Đã đăng học liệu cho lớp'); renderMaterials(); }
      else { const body = {}; for (const [k, v] of Object.entries(data)) body[k] = Number(v); settings = (await post('/api/admin/settings', body)).settings; notify('Đã lưu cài đặt'); f.querySelector('button[type=submit]').blur(); renderSettings(); renderOverview(); }
    } catch (err) { notify(err.message); }
  });

  /* ---------- Trợ lý AI: ô chat nổi ---------- */
  (function chatBox() {
    const T = k => (window.SCAI_I18N ? window.SCAI_I18N.tr(k) : k);
    const lang = () => (window.SCAI_I18N && window.SCAI_I18N.lang) || 'vi';
    const hist = [];
    const fab = document.createElement('button');
    fab.type = 'button'; fab.className = 'scai-chat-fab'; fab.setAttribute('aria-label', 'Mở trợ lý AI'); fab.setAttribute('aria-expanded', 'false');
    fab.innerHTML = '<svg viewBox="0 0 24 24" class="icon" aria-hidden="true"><path d="M4 5h16v11H9l-5 4z"/><path d="M8 10h.01M12 10h.01M16 10h.01" stroke-width="3"/></svg><span>Trợ lý AI</span>';
    const box = document.createElement('section');
    box.className = 'scai-chat'; box.hidden = true; box.setAttribute('aria-label', 'Trợ lý AI SCAI');
    box.innerHTML = `<header><span class="scai-chat-av" aria-hidden="true">AI</span><div><b>Trợ lý AI SCAI</b><small>Trả lời từ số đo thật của lớp</small></div><button type="button" class="scai-chat-x" aria-label="Đóng">×</button></header>
      <div class="scai-chat-log" role="log" aria-live="polite"></div>
      <div class="scai-chat-sugg">${['Lớp có nóng không?', 'Có cần bật đèn không?', 'Có cảnh báo cháy không?', 'Có học liệu mới không?'].map(q => `<button type="button" data-q="${esc(q)}">${esc(q)}</button>`).join('')}</div>
      <form class="scai-chat-form"><input type="text" maxlength="500" placeholder="Hỏi về lớp học…" aria-label="Câu hỏi" autocomplete="off"><button type="submit" class="primary-button">Gửi</button></form>
      <p class="scai-chat-note">Trợ lý chỉ xem số đo công khai, không xem dữ liệu học sinh.</p>`;
    document.body.append(fab, box);
    const log = box.querySelector('.scai-chat-log'), input = box.querySelector('input'), form = box.querySelector('form');
    const add = (role, text, cls = '') => { const d = document.createElement('div'); d.className = `scai-msg ${role} ${cls}`; d.dataset.i18nSkip = ''; d.textContent = text; log.append(d); log.scrollTop = log.scrollHeight; return d; };
    let greeted = false;
    const open = v => { box.hidden = !v; fab.setAttribute('aria-expanded', String(v)); fab.classList.toggle('on', v);
      if (v && !greeted) { greeted = true; add('bot', T('Xin chào! Mình là Trợ lý AI SCAI. Bạn muốn biết gì về lớp học lúc này?')); }
      if (v) input.focus(); };
    fab.addEventListener('click', () => open(box.hidden));
    box.querySelector('.scai-chat-x').addEventListener('click', () => { open(false); fab.focus(); });
    box.addEventListener('keydown', e => { if (e.key === 'Escape') { open(false); fab.focus(); } });
    let busy = false;
    async function ask(q) {
      q = q.trim(); if (!q || busy) return;
      busy = true; add('me', q); input.value = '';
      const wait = add('bot', '…', 'typing');
      try {
        const r = await fetch('/api/public/chat', {method: 'POST', headers: {'content-type': 'application/json'}, credentials: 'same-origin', body: JSON.stringify({message: q, lang: lang(), history: hist.slice(-6)})});
        const j = await r.json().catch(() => ({}));
        const reply = r.ok && j.reply ? j.reply : T('Trợ lý chưa trả lời được, bạn thử lại sau nhé.');
        wait.classList.remove('typing'); wait.textContent = reply;
        if (j.source === 'rules' || j.source === 'demo') { const tag = document.createElement('small'); tag.textContent = j.source === 'demo' ? T('bản demo') : T('trả lời tự động theo số đo'); wait.append(tag); }
        hist.push({role: 'user', content: q}, {role: 'assistant', content: reply});
      } catch { wait.classList.remove('typing'); wait.textContent = T('Không kết nối được máy chủ.'); }
      busy = false; log.scrollTop = log.scrollHeight;
    }
    form.addEventListener('submit', e => { e.preventDefault(); ask(input.value); });
    box.querySelector('.scai-chat-sugg').addEventListener('click', e => { const b = e.target.closest('[data-q]'); if (b) ask(T(b.dataset.q)); });
  })();

  (async () => { await loadSettings(); renderFire(); renderPage(S.page || (location.hash.slice(1) || 'overview')); })();
  setInterval(async () => { if (S.isAdmin && S.page === 'overview' && !document.hidden) void loadTimers(); await loadSettings(); if (S.page === 'overview') renderOverview(); }, 60000);
})();
