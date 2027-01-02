/* Smart Class AI – trang Giám sát AI.
   Chạy mô hình Teachable Machine / Colab (TensorFlow.js) ngay trên trình duyệt:
   - Điểm danh khuôn mặt → POST /api/admin/ai-attendance (nhãn + độ tin cậy)
   - Phát hiện bạo lực    → POST /api/admin/safety/alert (nhãn + độ tin cậy + thời lượng)
   Webcam của trang: không gửi ảnh lên máy chủ. Camera IP: xem phần "hình camera IP". */
(() => {
  'use strict';
  const $ = s => document.querySelector(s);
  const AI = globalThis.ScaiAI;
  const DEFAULTS = {
    attendance: { url: '', threshold: 90, hold: 1.5, labels: '' },
    violence: { url: '', labels: 'bao_luc' }
  };
  const store = {
    get(mode) { try { return { ...DEFAULTS[mode], ...JSON.parse(localStorage.getItem('scai-ai-' + mode) || '{}') }; } catch { return { ...DEFAULTS[mode] }; } },
    set(mode, v) { localStorage.setItem('scai-ai-' + mode, JSON.stringify(v)); }
  };
  // Cấu hình bạo lực lưu trên máy chủ, dùng chung cho camera IP và webcam của trang này
  const CFG_DEFAULT = { threshold: 75, hold_s: 1.5, ratio: 0.5, fps: 5, cooldown_s: 30, wide: true };
  let cfg = { ...CFG_DEFAULT, updated_at: null }, cfgDirty = false;
  let pane = { '#diem-danh': 'attendance', '#vi-tri': 'seats' }[location.hash] || 'violence';
  let mode = pane === 'attendance' ? 'attendance' : 'violence', model = null, labels = [], imageSize = 224, stream = null, running = false, timer = null;
  let tracker = null, detector = null, roster = [], sessionId = null, frames = 0, fpsT = performance.now();
  const loaded = { attendance: null, violence: null };

  function log(msg) {
    const li = document.createElement('li');
    li.textContent = new Date().toLocaleTimeString('vi-VN') + ' · ' + msg;
    $('#gs-log').prepend(li);
    while ($('#gs-log').children.length > 80) $('#gs-log').lastChild.remove();
  }
  async function api(path, body) {
    const opt = body === undefined ? { credentials: 'same-origin' } : { method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) };
    const r = await fetch(path, opt);
    const j = await r.json().catch(() => ({}));
    if (!r.ok) { const e = new Error(j.error || ('HTTP ' + r.status)); e.status = r.status; throw e; }
    return j;
  }
  const uid = () => (crypto.randomUUID ? crypto.randomUUID() : Date.now() + '-' + Math.random().toString(36).slice(2)).replace(/[^A-Za-z0-9-]/g, '');

  /* ---------- đăng nhập ---------- */
  async function checkLogin() {
    try {
      const s = await api('/api/auth/session');
      const pill = $('#gs-login');
      pill.textContent = s.authenticated ? 'Đã đăng nhập giáo viên' : 'Chưa đăng nhập';
      $('#gs-gate').hidden = !!s.authenticated; $('#gs-app').hidden = !s.authenticated;
      pill.className = 'gs-pill ' + (s.authenticated ? 'ok' : 'bad');
      return !!s.authenticated;
    } catch { $('#gs-login').textContent = 'Không kết nối được máy chủ'; $('#gs-login').className = 'gs-pill bad'; return false; }
  }

  /* ---------- chế độ ---------- */
  function fillForm() {
    const c = store.get(mode);
    document.querySelectorAll('.gs-tab').forEach(b => { const on = b.dataset.mode === pane; b.classList.toggle('active', on); b.setAttribute('aria-pressed', on); });
    document.querySelectorAll('[data-only]').forEach(e => { e.hidden = !e.dataset.only.split(' ').includes(pane); });
    $('#gs-threshold-note').textContent = 'Tối thiểu 90%, máy chủ không nhận thấp hơn.';
    $('#gs-model-url').value = c.url; $('#gs-alert-labels').value = c.labels;
    if (mode === 'attendance') { $('#gs-threshold').value = c.threshold; $('#gs-hold').value = c.hold; }
    $('#gs-cam-title').textContent = 'Webcam trên máy này';
    $('#gs-panel-title').textContent = mode === 'attendance' ? 'Mô hình điểm danh' : 'Mô hình phát hiện bạo lực';
    $('#gs-alert-labels-wrap').hidden = mode !== 'violence';
  }
  function readForm() {
    if (mode === 'violence') { const c = { url: $('#gs-model-url').value.trim(), labels: $('#gs-alert-labels').value.trim() || 'bao_luc' }; store.set(mode, c); return c; }
    // Máy chủ chỉ ghi điểm danh khi độ tin cậy ≥ 90% (giống Camera AI trên YOLO UNO) nên không cho đặt thấp hơn.
    const c = { url: $('#gs-model-url').value.trim(), threshold: Math.min(100, Math.max(90, Number($('#gs-threshold').value) || DEFAULTS[mode].threshold)),
      hold: Math.min(10, Math.max(0.5, Number($('#gs-hold').value) || DEFAULTS[mode].hold)), labels: $('#gs-alert-labels').value.trim() || DEFAULTS[mode].labels };
    $('#gs-threshold').value = c.threshold;
    store.set(mode, c); return c;
  }
  function buildLogic() {
    const c = readForm();
    if (mode === 'attendance') {
      const allowed = roster.length ? new Set(roster.map(s => s.id)) : null;
      const prev = tracker; tracker = AI.makeAttendanceTracker({ threshold: c.threshold, holdMs: c.hold * 1000, allowed });
      roster.filter(s => s.present).forEach(s => tracker.markSent(s.id));
      if (prev) for (const s of roster) if (prev.wasSent(s.id)) tracker.markSent(s.id);
    } else {
      detector = AI.makeViolenceDetector({ threshold: cfg.threshold, holdMs: cfg.hold_s * 1000, minRatio: cfg.ratio, cooldownMs: cfg.cooldown_s * 1000, alertLabels: c.labels.split(',') });
    }
  }
  function setMode(m) {
    if (m === pane) return;
    pane = m; history.replaceState(null, '', { violence: '#bao-luc', seats: '#vi-tri', attendance: '#diem-danh' }[m]);
    // Xem sơ đồ chỗ ngồi không làm dừng phát hiện bạo lực đang chạy
    m = pane === 'attendance' ? 'attendance' : 'violence';
    if (m === mode) { fillForm(); poll(); return; }
    mode = m; stopSim();
    fillForm();
    const l = loaded[m]; model = l?.model || null; labels = l?.labels || []; imageSize = l?.imageSize || 224;
    $('#gs-model-status').textContent = model ? `Đã tải · ${labels.length} lớp: ${labels.join(', ')}` : 'Chưa tải';
    $('#gs-bars').replaceChildren(); $('#gs-overlay').hidden = true;
    buildLogic();
    poll();
  }
  function poll() { if (mode === 'attendance') refreshRoster(); else { refreshAlerts(); refreshDoor(); if (pane === 'seats') refreshSeats(); } }

  /* ---------- mô hình ---------- */
  async function loadModel() {
    if (!globalThis.tf) { $('#gs-model-status').textContent = 'Chưa tải được TensorFlow.js (kiểm tra Internet)'; return; }
    const c = readForm(); let urls;
    try { urls = AI.resolveModelUrls(c.url); } catch (e) { $('#gs-model-status').textContent = e.message; return; }
    $('#gs-model-status').textContent = 'Đang tải…';
    try {
      const meta = await fetch(urls.metadata).then(r => { if (!r.ok) throw new Error('Không đọc được metadata.json'); return r.json(); });
      let m;
      try { m = await tf.loadLayersModel(urls.model); } catch { m = await tf.loadGraphModel(urls.model); }
      const ls = Array.isArray(meta.labels) ? meta.labels.map(String) : [];
      if (!ls.length) throw new Error('metadata.json thiếu danh sách "labels"');
      const size = Number(meta.imageSize) || 224;
      tf.tidy(() => { const out = m.predict(tf.zeros([1, size, size, 3])); if (out.shape.at(-1) !== ls.length) throw new Error(`Mô hình có ${out.shape.at(-1)} đầu ra nhưng metadata có ${ls.length} nhãn`); });
      loaded[mode] = { model: m, labels: ls, imageSize: size };
      model = m; labels = ls; imageSize = size;
      $('#gs-model-status').textContent = `Đã tải · ${ls.length} lớp: ${ls.join(', ')}`;
      log(`Tải mô hình ${mode === 'attendance' ? 'điểm danh' : 'bạo lực'}: ${ls.join(', ')}`);
      if (mode === 'attendance') {
        const unknown = ls.map(AI.normalizeLabel).filter(l => roster.length && !roster.some(s => s.id === l));
        if (unknown.length) log(`Nhãn không phải học sinh (sẽ bỏ qua, đúng nếu là lớp nền): ${unknown.join(', ')}`);
      } else {
        const miss = [...AI.makeViolenceDetector({ alertLabels: c.labels.split(',') }).alertSet].filter(l => !ls.map(AI.normalizeLabel).includes(l));
        if (miss.length) log(`⚠ Mô hình không có nhãn cảnh báo: ${miss.join(', ')} – kiểm tra ô “Nhãn gây cảnh báo”`);
      }
      buildLogic();
    } catch (e) { $('#gs-model-status').textContent = 'Lỗi: ' + e.message; }
  }

  /* ---------- camera ---------- */
  async function listCameras() {
    try {
      const devs = (await navigator.mediaDevices.enumerateDevices()).filter(d => d.kind === 'videoinput');
      const sel = $('#gs-camera'), cur = sel.value;
      sel.replaceChildren(new Option('Mặc định', ''), ...devs.map((d, i) => new Option(d.label || `Camera ${i + 1}`, d.deviceId)));
      sel.value = cur;
    } catch {}
  }
  let wake = null;
  async function start() {
    stopSim();
    if (!model) { await loadModel(); if (!model) return; }
    try {
      const id = $('#gs-camera').value;
      stream = await navigator.mediaDevices.getUserMedia({ audio: false, video: id ? { deviceId: { exact: id } } : { facingMode: mode === 'violence' ? 'environment' : 'user', width: 640, height: 480 } });
    } catch (e) { log('Không mở được camera: ' + e.message); return; }
    const v = $('#gs-video'); v.srcObject = stream; await v.play();
    $('#gs-video-empty').hidden = true; running = true; $('#gs-start').disabled = true; $('#gs-stop').disabled = false;
    listCameras(); buildLogic(); log('Bật camera'); wake = await navigator.wakeLock?.request('screen').catch(() => null); loop();
  }
  function stop() {
    running = false; clearTimeout(timer); wake?.release?.(); wake = null;
    stream?.getTracks().forEach(t => t.stop()); stream = null;
    $('#gs-video').srcObject = null; $('#gs-video-empty').hidden = false; $('#gs-overlay').hidden = true;
    $('#gs-start').disabled = false; $('#gs-stop').disabled = true; log('Dừng camera');
  }

  // Tiền xử lý giống Teachable Machine: cắt vuông, đổi cỡ, chuẩn hóa về [-1, 1].
  // Bạo lực + "cả phòng": xem 3 ô trái, giữa, phải và lấy ô đáng ngờ nhất, giống camera_ip_bao_luc.py.
  function predict() {
    const v = $('#gs-video');
    return tf.tidy(() => {
      const img = tf.browser.fromPixels(v);
      const [h, w] = img.shape, s = Math.min(h, w);
      const lefts = mode === 'violence' && cfg.wide && w > h * 1.1 ? [0, Math.floor((w - h) / 2), w - h] : [Math.floor((w - s) / 2)];
      const x = tf.stack(lefts.map(l => tf.image.resizeBilinear(img.slice([Math.floor((h - s) / 2), l, 0], [s, s, 3]), [imageSize, imageSize]).toFloat().div(127.5).sub(1)));
      let out = model.predict(x); if (Array.isArray(out)) out = out[0];
      const d = Array.from(out.dataSync()), views = lefts.map((_, i) => d.slice(i * labels.length, (i + 1) * labels.length));
      const risk = v => Math.max(0, ...v.filter((_, i) => detector?.alertSet.has(AI.normalizeLabel(labels[i]))));
      return views.reduce((a, b) => risk(b) > risk(a) ? b : a);
    });
  }
  async function loop() {
    if (!running) return;
    const t0 = performance.now();
    try {
      if (model && $('#gs-video').readyState >= 2) {
        const p = predict(), probs = labels.map((label, i) => ({ label, p: p[i] }));
        drawBars(probs);
        if (mode === 'attendance') onAttendance(probs, t0); else onViolence(probs, t0);
        frames++;
        if (t0 - fpsT > 2000) { $('#gs-fps').textContent = (frames * 1000 / (t0 - fpsT)).toFixed(1); frames = 0; fpsT = t0; }
      }
    } catch (e) { log('Lỗi chạy mô hình: ' + e.message); }
    timer = setTimeout(loop, Math.max(30, 1000 / (mode === 'violence' ? cfg.fps : 5) - (performance.now() - t0)));
  }
  function drawBars(probs) {
    const top = AI.topOf(probs), alertSet = mode === 'violence' && detector ? detector.alertSet : new Set();
    $('#gs-bars').replaceChildren(...probs.map(({ label, p }) => {
      const row = document.createElement('div');
      row.className = 'gs-bar' + (alertSet.has(AI.normalizeLabel(label)) ? ' alert' : top && label === top.label ? ' top' : '');
      const a = document.createElement('span'); a.textContent = label;
      const tr = document.createElement('div'); tr.className = 'gs-bar-track';
      const f = document.createElement('div'); f.className = 'gs-bar-fill'; f.style.width = (p * 100).toFixed(1) + '%'; tr.append(f);
      const b = document.createElement('span'); b.textContent = Math.round(p * 100) + '%';
      row.append(a, tr, b); return row;
    }));
  }

  /* ---------- điểm danh ---------- */
  function nameOf(id) { return roster.find(s => s.id === id)?.name || id; }
  async function onAttendance(probs, t) {
    const top = AI.topOf(probs), ov = $('#gs-overlay');
    ov.hidden = !top; if (top) { ov.textContent = `${top.label} · ${Math.round(top.p * 100)}%`; ov.className = 'gs-overlay'; }
    const hit = tracker?.update(probs, t); if (!hit) return;
    if (!sessionId) { ov.textContent = 'Chưa mở phiên điểm danh'; return; }
    tracker.markSent(hit.label);
    try {
      const r = await api('/api/admin/ai-attendance', { event_id: uid(), label: hit.label, confidence: hit.confidence });
      ov.className = 'gs-overlay okay'; ov.textContent = `✓ ${nameOf(hit.label)} có mặt (${r.present}/${r.total})`;
      log(`Điểm danh: ${nameOf(hit.label)} (${hit.confidence}%)${r.accepted ? '' : ' – máy chủ không ghi nhận'}`);
      refreshRoster();
    } catch (e) { log('Gửi điểm danh lỗi: ' + e.message); if (e.status !== 409) tracker.reset(); }
  }
  async function refreshRoster() {
    try {
      const a = await api('/api/admin/attendance');
      roster = a.students || []; sessionId = a.active?.id || null;
      $('#gs-session').textContent = sessionId ? `Phiên đang mở · ${a.present}/${a.total} có mặt` : 'Chưa mở phiên. Vào trang chính › Sĩ số › Bắt đầu phiên.';
      $('#gs-roster').replaceChildren(...roster.map(s => { const li = document.createElement('li'); li.className = s.present ? 'present' : ''; li.textContent = (s.present ? '✓ ' : '') + s.name; li.title = s.id; return li; }));
      if (tracker) roster.filter(s => s.present).forEach(s => tracker.markSent(s.id));
    } catch (e) { $('#gs-session').textContent = e.status === 401 ? 'Cần đăng nhập quản trị.' : 'Không tải được sĩ số.'; }
  }

  /* ---------- bạo lực ---------- */
  let audioCtx = null, lastAlertAt = -Infinity;
  function beep() {
    try {
      audioCtx = audioCtx || new AudioContext();
      for (let i = 0; i < 3; i++) { const o = audioCtx.createOscillator(), g = audioCtx.createGain(); o.frequency.value = 880; o.connect(g); g.connect(audioCtx.destination); const s = audioCtx.currentTime + i * 0.35; g.gain.setValueAtTime(0.25, s); g.gain.setValueAtTime(0, s + 0.2); o.start(s); o.stop(s + 0.25); }
    } catch {}
  }
  async function onViolence(probs, t) {
    const lvl = detector ? detector.level(t) : 0, ov = $('#gs-overlay');
    ov.hidden = false; ov.className = 'gs-overlay' + (lvl * 100 >= cfg.threshold ? ' alert' : '');
    ov.textContent = `Mức nghi ngờ ${Math.round(lvl * 100)}%`;
    const hit = detector?.update(probs, t); if (!hit) return;
    if (t - lastAlertAt < cfg.cooldown_s * 1000) return; // giữ khoảng cách kể cả khi vừa đổi cài đặt
    lastAlertAt = t;
    $('#gs-alarm-text').textContent = `${sim ? 'Khi có thật, hãy đến kiểm tra ngay.' : 'Đến kiểm tra ngay.'} Mức nghi ngờ ${Math.round(hit.confidence)}%.`;
    $('#gs-alarm').hidden = false; beep();
    log(`${sim ? 'Cảnh báo thử' : '⚠ Cảnh báo'} ${hit.label} (${hit.confidence}%)`);
    $('#gs-alarm-kind').textContent = sim ? 'CẢNH BÁO THỬ, không phải sự việc thật' : 'Nghi có xô xát, bạo lực';
    if (sim && !DEMO) return; // web thật chỉ lưu dữ liệu thật
    try { await api('/api/admin/safety/alert', { event_id: uid(), ...hit }); refreshAlerts(); }
    catch (e) { log('Gửi cảnh báo lỗi: ' + e.message); }
  }
  function renderAlerts(list) {
    const ok = list.filter(a => a.note === 'Đã xử lý').length, bad = list.filter(a => a.note === 'Báo nhầm').length;
    $('#gs-n-open').textContent = list.filter(a => !a.ack_at).length; $('#gs-n-ok').textContent = ok; $('#gs-n-bad').textContent = bad;
    $('#gs-rate').textContent = ok + bad ? `Giáo viên xác nhận đúng ${ok} trong ${ok + bad} cảnh báo đã kiểm tra. Số này không tính vụ việc AI bỏ sót.` : 'Chưa có cảnh báo nào được giáo viên kiểm tra.';
    $('#gs-alerts-empty').hidden = !!list.length;
    $('#gs-alerts').replaceChildren(...list.map(a => {
      const li = document.createElement('li'); li.className = a.ack_at ? '' : 'open';
      const s = document.createElement('span');
      s.textContent = `${new Date(a.ts).toLocaleString('vi-VN')}: ${a.label === 'bao_luc' ? 'nghi bạo lực' : a.label}, ${Math.round(a.confidence)}%. ` + (a.ack_at ? a.note : 'Chưa kiểm tra');
      li.append(s);
      if (!a.ack_at) for (const [v, txt] of [['dung', 'Đúng, đã xử lý'], ['nham', 'Báo nhầm']]) {
        const b = document.createElement('button'); b.type = 'button'; b.className = 'gs-btn gs-btn-small' + (v === 'nham' ? ' gs-btn-ghost' : ''); b.textContent = txt;
        b.onclick = async () => { const g = ++alertGen; try { const list = (await api('/api/admin/safety/ack', { id: a.id, verdict: v })).alerts; if (g === alertGen) renderAlerts(list); } catch (e) { log(e.message); } };
        li.append(b);
      }
      return li;
    }));
  }
  let alertGen = 0, seenId = null;
  // Camera IP chạy ở máy khác nên trang này phải nói rõ khi nó im lặng vì đã hỏng
  function renderCamera(s) {
    const c = $('#gs-cam'), age = s?.camera ? s.now - s.camera.last_seen : 0;
    const [k, t] = !s ? ['bad', 'Mất kết nối máy chủ, chưa biết camera có đang chạy không.'] : !s.camera ? ['', 'Chưa nối camera trong lớp.'] :
      age > 150000 ? ['bad', `Camera trong lớp đã ngừng. Lần cuối: ${new Date(s.camera.last_seen).toLocaleString('vi-VN')}. Kiểm tra laptop và chương trình.`] :
      !s.camera.working ? ['bad', 'Chương trình đang chạy nhưng không có hình từ camera. Kiểm tra nguồn, Wi-Fi và link RTSP.'] : !s.camera.violence ? ['', 'Đang xem chỗ ngồi. Chưa bật phát hiện bạo lực.'] : ['ok', 'Đang phát hiện bạo lực.' + (s.camera.fps ? ` Tốc độ ${String(s.camera.fps).replace('.', ',')} khung/giây, mức nghi ngờ cao nhất vừa qua ${Math.round(s.camera.peak || 0)}%.` : '')];
    c.className = 'gs-cam ' + k; if (c.textContent !== t) c.textContent = t;
  }
  /* ---------- hình camera IP ----------
     'web'  : máy nào đã đăng nhập giáo viên cũng xem được, qua máy chủ, 1 khung/giây, tự dừng sau 5 phút để đỡ tốn hạn mức.
     'local': lấy thẳng từ chương trình ở 127.0.0.1, mượt, chỉ trên chính laptop ấy. Trình duyệt hỏi quyền ở lần đầu,
              vì vậy chỉ tự mở lại khi quyền đã được cấp. */
  const LIVE_URL = 'http://127.0.0.1:8765/frame.jpg', LIVE_KEY = 'scai-live-view';
  const LIVE_MAX = 5 * 60e3, LIVE_HINT = $('#gs-live-empty').textContent;
  let live = '', liveGen = 0, liveSrc = '';
  function liveText(t) { const e = $('#gs-live-empty'); e.hidden = !t; if (e.textContent !== t) e.textContent = t; if (t) { $('#gs-live-img').hidden = true; $('#gs-live-tag').hidden = true; $('.gs-live-wrap').classList.remove('alert'); } }
  const livePerm = async () => { try { return (await navigator.permissions.query({ name: 'loopback-network' })).state; } catch { return ''; } };
  const livePull = (signal) => live === 'web' ? fetch('/api/admin/camera/frame', { credentials: 'same-origin', cache: 'no-store', signal }) :
    fetch(LIVE_URL, { mode: 'cors', credentials: 'omit', cache: 'no-store', targetAddressSpace: 'loopback', signal });
  async function liveLoop(gen) {
    const web = live === 'web', began = Date.now();
    while (live && gen === liveGen) {
      const t0 = performance.now(); let wait = web ? 1000 : 120;
      if (web && Date.now() - began > LIVE_MAX) { setLive(''); liveText('Đã tạm dừng sau 5 phút để tiết kiệm hạn mức. Bấm “Xem hình camera” để xem tiếp.'); return; }
      if (document.hidden || $('#gs-live').hidden || $('#gs-app').hidden) { await new Promise(r => setTimeout(r, 500)); continue; }
      try {
        const ctl = new AbortController(), kill = !web && (await livePerm()) === 'prompt' ? 0 : setTimeout(() => ctl.abort(), 10000);
        let r, blob; try { r = await livePull(ctl.signal); blob = r.status === 200 ? await r.blob() : null; } finally { clearTimeout(kill); }
        if (!live || gen !== liveGen) return;
        if (web && r.status === 401) { setLive(''); checkLogin(); return; }
        if (web && !blob) { liveText(r.status !== 204 ? 'Máy chủ chưa trả được hình, đang thử lại…' : Date.now() - began < 15000 ? 'Đang chờ hình từ laptop trong lớp (khoảng 5 đến 10 giây)…' : 'Chưa nhận được hình. Kiểm tra laptop trong lớp: chương trình camera phải đang chạy, là bản mới nhất, và camera còn tín hiệu.'); wait = 2000; }
        else if (!blob) { liveText('Chương trình đang chạy nhưng chưa có hình từ camera. Kiểm tra nguồn, Wi-Fi và link RTSP.'); wait = 2000; }
        else {
          const img = $('#gs-live-img'), old = liveSrc; liveSrc = URL.createObjectURL(blob); img.src = liveSrc; await img.decode().catch(() => {}); if (old) URL.revokeObjectURL(old);
          if (!live || gen !== liveGen) return;
          const lv = r.headers.get('x-level'), al = r.headers.get('x-alert') === '1', tag = $('#gs-live-tag');
          liveText(''); img.hidden = false; tag.hidden = !lv && !al; tag.className = 'gs-overlay' + (al || lv && +lv >= cfg.threshold ? ' alert' : '');
          tag.textContent = al ? 'Nghi có xô xát, kiểm tra ngay' : `Mức nghi ngờ ${lv}%`; $('.gs-live-wrap').classList.toggle('alert', al);
        }
      } catch {
        if (!live || gen !== liveGen) return;
        if (web) { liveText('Mất kết nối máy chủ, đang thử lại…'); await new Promise(r => setTimeout(r, 3000)); continue; }
        liveText(await livePerm() === 'denied' ? 'Trình duyệt đang chặn. Bấm biểu tượng bên trái địa chỉ web, cho phép kết nối với ứng dụng trên thiết bị này, rồi tải lại trang.' :
          'Chưa thấy chương trình camera trên máy này. Mở chay_giam_sat.bat trên laptop này. Nếu đã mở mà vẫn không có hình, hãy tải lại chương trình mới theo hướng dẫn ở dưới và dùng Chrome hoặc Edge.'); wait = 3000;
      }
      await new Promise(r => setTimeout(r, Math.max(20, wait - (performance.now() - t0))));
    }
  }
  function setLive(how) {
    const on = !!how; live = how; const gen = ++liveGen; $('#gs-live-on').hidden = $('#gs-live-local').hidden = on; $('#gs-live-off').hidden = !on;
    try { localStorage.setItem(LIVE_KEY, how === 'local' ? '1' : ''); } catch {}
    if (on && DEMO) { liveText('Bản demo không nối với camera thật nên không có hình.'); return; }
    liveText(on ? 'Đang kết nối…' : LIVE_HINT);
    if (on) liveLoop(gen);
  }

  /* ---------- cấu hình ---------- */
  const cfgForm = $('#gs-cfg');
  function fillCfg(c) { for (const k of ['threshold', 'hold_s', 'fps', 'cooldown_s']) cfgForm.elements[k].value = c[k]; cfgForm.elements.ratio.value = Math.round(c.ratio * 100); cfgForm.elements.wide.value = c.wide ? '1' : '0'; }
  function renderCfg(s) {
    if (s.config && s.config.updated_at !== cfg.updated_at) { cfg = s.config; if (!cfgDirty) fillCfg(cfg); if (mode === 'violence') buildLogic(); }
    const live = s.camera && s.now - s.camera.last_seen <= 150000 && s.camera.violence, at = s.camera?.config_at;
    const [k, t] = !live ? ['', 'Camera trong lớp chưa nối với web. Bạn vẫn lưu được, chương trình sẽ nhận cấu hình khi chạy.'] :
      at == null ? ['bad', 'Chương trình trên laptop chưa nhận cấu hình từ web. Hãy tải lại bản mới theo phần “Cách nối camera phát hiện bạo lực với web”.'] :
      at !== cfg.updated_at ? ['', 'Đã lưu, đang chờ chương trình trên laptop nhận (khoảng 30 giây).'] : ['ok', `Laptop đang dùng đúng cấu hình này: ngưỡng ${cfg.threshold}%, ${cfg.fps} khung/giây.`];
    const e = $('#gs-cfg-state'); e.className = 'gs-cam ' + k; if (e.textContent !== t) e.textContent = t;
    const slow = live && s.camera.working && s.camera.fps && s.camera.fps < cfg.fps * 0.7;
    $('#gs-cfg-fps').textContent = slow ? `Laptop chỉ chạy được ${String(s.camera.fps).replace('.', ',')} khung/giây. Giảm số này hoặc chọn “Chỉ giữa hình”.` : 'Cao hơn thì laptop nóng và nặng hơn.';
  }
  async function saveCfg(ev) {
    ev.preventDefault();
    const bad = [...cfgForm.querySelectorAll('input')].find(i => i.value === '' || !Number.isFinite(i.valueAsNumber) || i.valueAsNumber < +i.min || i.valueAsNumber > +i.max), msg = $('#gs-cfg-msg');
    if (bad) { msg.textContent = `${bad.labels[0].firstChild.textContent.trim()}: nhập từ ${bad.min.replace('.', ',')} đến ${bad.max}.`; bad.focus(); return; }
    const v = k => cfgForm.elements[k].valueAsNumber;
    msg.textContent = 'Đang lưu…';
    try {
      await api('/api/admin/safety/config', { threshold: v('threshold'), hold_s: v('hold_s'), ratio: v('ratio') / 100, fps: v('fps'), cooldown_s: v('cooldown_s'), wide: cfgForm.elements.wide.value === '1' });
      cfgDirty = false; msg.textContent = 'Đã lưu.'; log('Đã lưu cấu hình phát hiện bạo lực'); refreshAlerts();
    } catch (e) { msg.textContent = 'Chưa lưu được: ' + e.message; if (e.status === 401) checkLogin(); }
  }
  async function refreshDoor() {
    let k = 'bad', t = 'Không đọc được trạng thái.';
    try { const s = await api('/api/admin/status'), on = s.device?.online, c = s.controls;
      [k, t] = !on ? ['bad', 'YOLO UNO ngoại tuyến, cửa chưa điểm danh được.'] : !c?.attendance_session_id ? ['', 'Chưa mở phiên điểm danh. Mở ở mục Sĩ số.'] : c.camera_receiving ? ['ok', 'Đang điểm danh ở cửa.'] : ['', 'Phiên đang mở, camera chưa gửi nhận diện nào trong 5 giây qua.'];
    } catch {}
    const e = $('#gs-door'); e.className = 'gs-cam ' + k; if (e.textContent !== t) e.textContent = t;
  }
  async function refreshSeats() {
    let s; try { s = await api('/api/admin/seats'); } catch { $('#gs-seat-note').textContent = 'Không tải được sơ đồ chỗ ngồi.'; return; }
    const seated = s.students.filter(x => x.box), stale = !s.updated_at || s.now - s.updated_at > 150000;
    const kind = x => x.taken ? (x.door || !s.session ? 'ok' : 'warn') : x.door ? 'away' : '';
    $('#gs-map').replaceChildren(...(stale ? [] : seated.map(x => { const d = document.createElement('div'); d.className = 'gs-seat ' + kind(x); d.style.cssText = `left:${x.box[0] * 100}%;top:${x.box[1] * 100}%;width:${(x.box[2] - x.box[0]) * 100}%;height:${(x.box[3] - x.box[1]) * 100}%`; d.textContent = x.name.split(' ').slice(-2).join(' '); return d; })));
    $('#gs-seat-note').textContent = !s.updated_at ? 'Chưa có sơ đồ. Nối camera trong lớp và vẽ ô chỗ ngồi trước.' : stale ? `Sơ đồ đã cũ (lúc ${new Date(s.updated_at).toLocaleString('vi-VN')}) nên không hiện. Kiểm tra camera trong lớp.` :
      `${seated.filter(x => x.taken).length}/${seated.length} chỗ có người, cập nhật lúc ${new Date(s.updated_at).toLocaleTimeString('vi-VN')}.` + (s.session ? '' : ' Chưa mở phiên điểm danh nên chưa đối chiếu được với cửa.');
    const names = k => seated.filter(x => kind(x) === k).map(x => x.name).join(', ');
    const rows = stale || !s.session ? [] : [['Có người ngồi, chưa qua cửa', names('warn')], ['Đã qua cửa, chưa ngồi vào chỗ', names('away')], ['Chưa thấy ở cả hai camera', names('')]].filter(x => x[1]);
    $('#gs-check').replaceChildren(...rows.map(([h, n]) => { const p = document.createElement('p'), b = document.createElement('b'); b.textContent = h + ': '; p.append(b, n); return p; }));
  }
  // Cảnh báo mới từ camera IP cũng kêu chuông trên trang này
  function announce(list) {
    const top = Math.max(0, ...list.map(a => a.id)), a = list.find(x => x.id === top);
    if (seenId !== null && top > seenId && !a.ack_at && $('#gs-alarm').hidden) { $('#gs-alarm-kind').textContent = 'Nghi có xô xát, bạo lực'; $('#gs-alarm-text').textContent = `Đến kiểm tra ngay. Camera báo lúc ${new Date(a.ts).toLocaleTimeString('vi-VN')}, mức nghi ngờ ${Math.round(a.confidence)}%.`; $('#gs-alarm').hidden = false; beep(); log(`⚠ Cảnh báo mới từ camera (${Math.round(a.confidence)}%)`); }
    seenId = top;
  }
  async function refreshAlerts() {
    const g = ++alertGen;
    try { const s = await api('/api/admin/safety'), list = s.alerts || []; renderCamera(s); if (g === alertGen) renderCfg(s); if (g === alertGen) announce(list); if (g === alertGen) renderAlerts(list); }
    catch (e) { if (e.status === 401) checkLogin(); else renderCamera(null); }
  }

  /* ---------- thử cảnh báo: điểm số giả đi qua đúng bộ lọc thật, không dùng camera ---------- */
  const DEMO = !!window.SCAI_DEMO;
  let sim = 0;
  function stopSim() { if (!sim) return; clearInterval(sim); sim = 0; lastAlertAt = -Infinity; buildLogic(); /* cảnh báo thử không được chặn cảnh báo thật */ $('#gs-sim').disabled = false; $('#gs-video-empty').textContent = 'Chưa bật camera'; $('#gs-overlay').hidden = true; $('#gs-bars').replaceChildren(); }
  function startSim() {
    if (running) { log('Dừng webcam trước khi thử cảnh báo'); return; }
    stopSim(); buildLogic(); lastAlertAt = -Infinity;
    const t0 = performance.now(); $('#gs-sim').disabled = true; $('#gs-video-empty').textContent = 'Đang thử bằng điểm số giả, không có hình camera';
    log('Bắt đầu thử cảnh báo');
    sim = setInterval(() => {
      const t = performance.now(), s = (t - t0) / 1000;
      if (s > 9) { stopSim(); log('Kết thúc thử cảnh báo'); return; }
      const p = (s < 2.5 ? .08 : s < 6.5 ? .96 : .1) + Math.random() * .03, alert = [...detector.alertSet][0] || 'bao_luc';
      const probs = [{ label: 'binh_thuong', p: 1 - p }, { label: alert, p }];
      drawBars(probs); onViolence(probs, t);
    }, 200);
  }

  /* ---------- khởi động ---------- */
  document.querySelectorAll('.gs-tab').forEach(b => b.addEventListener('click', () => setMode(b.dataset.mode)));
  $('#gs-load').addEventListener('click', loadModel);
  $('#gs-start').addEventListener('click', start);
  $('#gs-stop').addEventListener('click', stop);
  $('#gs-alarm-close').addEventListener('click', () => { $('#gs-alarm').hidden = true; });
  $('#gs-sim').addEventListener('click', startSim);
  $('#gs-cmd').textContent = `python camera_ip_lop_hoc.py --camera "<link RTSP>" --seats cho_ngoi.json --model <thư mục mô hình> --web ${DEMO ? 'https://<địa chỉ web thật>' : location.origin} --show`;
  $('#gs-cmd1').textContent = 'python camera_ip_lop_hoc.py --camera "<link RTSP>" --setup-seats cho_ngoi.json';
  const SITE = location.protocol === 'https:' && !DEMO ? location.origin : 'https://smartclassai-thpthothiky.netlify.app';
  $('#gs-get').textContent = ['cd D:\\SCAI', ...['camera_ip_bao_luc.py', 'chay_giam_sat.bat'].map(f => `Invoke-WebRequest ${SITE}/tai-ve/${f} -OutFile ${f}`)].join('\n');
  document.querySelectorAll('[data-copy]').forEach(b => b.addEventListener('click', async () => { try { await navigator.clipboard.writeText($('#' + b.dataset.copy).textContent); log('Đã chép lệnh'); b.textContent = 'Đã chép'; } catch { b.textContent = 'Hãy chọn và chép bằng tay'; } }));
  $('#gs-live-on').addEventListener('click', () => setLive('web')); $('#gs-live-local').addEventListener('click', () => setLive('local')); $('#gs-live-off').addEventListener('click', () => setLive(''));
  if (!DEMO && localStorage.getItem(LIVE_KEY)) livePerm().then(s => { if (s === 'granted') setLive('local'); });
  cfgForm.addEventListener('submit', saveCfg);
  cfgForm.addEventListener('input', () => { cfgDirty = true; $('#gs-cfg-msg').textContent = 'Có thay đổi chưa lưu.'; });
  $('#gs-cfg-reset').addEventListener('click', () => { fillCfg(CFG_DEFAULT); cfgDirty = true; $('#gs-cfg-msg').textContent = 'Đã điền mặc định, bấm Lưu để áp dụng.'; });
  $('#gs-to-login').addEventListener('click', () => { try { sessionStorage.setItem('scai-next', 'giam-sat'); } catch {} });
  document.addEventListener('visibilitychange', () => { if (running) log(document.hidden ? '⚠ Trang bị ẩn: AI chạy chậm, có thể bỏ sót' : 'Trang hiện trở lại'); });
  ['#gs-threshold', '#gs-hold', '#gs-alert-labels', '#gs-model-url'].forEach(s => $(s).addEventListener('change', buildLogic));
  fillForm(); buildLogic();
  checkLogin().then(ok => { if (ok) poll(); });
  setInterval(() => { if (!$('#gs-app').hidden) poll(); }, 10000);
  listCameras();
})();
