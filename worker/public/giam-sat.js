/* Smart Class AI – trang Giám sát AI.
   Chạy mô hình Teachable Machine / Colab (TensorFlow.js) ngay trên trình duyệt:
   - Điểm danh khuôn mặt → POST /api/admin/ai-attendance (nhãn + độ tin cậy)
   - Phát hiện bạo lực    → POST /api/admin/safety/alert (nhãn + độ tin cậy + thời lượng)
   Không gửi ảnh hay video lên máy chủ. */
(() => {
  'use strict';
  const $ = s => document.querySelector(s);
  const AI = globalThis.ScaiAI;
  const DEFAULTS = {
    attendance: { url: '', threshold: 90, hold: 1.5, labels: '' },
    violence: { url: '', threshold: 80, hold: 2, labels: 'bao_luc' }
  };
  const store = {
    get(mode) { try { return { ...DEFAULTS[mode], ...JSON.parse(localStorage.getItem('scai-ai-' + mode) || '{}') }; } catch { return { ...DEFAULTS[mode] }; } },
    set(mode, v) { localStorage.setItem('scai-ai-' + mode, JSON.stringify(v)); }
  };
  let mode = 'attendance', model = null, labels = [], imageSize = 224, stream = null, running = false, timer = null;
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
      pill.textContent = s.authenticated ? 'Đã đăng nhập quản trị' : 'Chưa đăng nhập – hãy đăng nhập ở trang chính';
      pill.className = 'gs-pill ' + (s.authenticated ? 'ok' : 'bad');
      return !!s.authenticated;
    } catch { $('#gs-login').textContent = 'Không kết nối được máy chủ'; return false; }
  }

  /* ---------- chế độ ---------- */
  function fillForm() {
    const c = store.get(mode);
    $('#gs-model-url').value = c.url; $('#gs-threshold').value = c.threshold; $('#gs-hold').value = c.hold; $('#gs-alert-labels').value = c.labels;
    $('#gs-panel-title').textContent = mode === 'attendance' ? 'Mô hình điểm danh' : 'Mô hình phát hiện bạo lực';
    $('#gs-alert-labels-wrap').hidden = mode !== 'violence';
    $('#gs-att-panel').hidden = mode !== 'attendance';
    $('#gs-vio-panel').hidden = mode !== 'violence';
  }
  function readForm() {
    // Máy chủ chỉ ghi điểm danh khi độ tin cậy ≥ 90% (giống Camera AI trên YOLO UNO) nên không cho đặt thấp hơn.
    const minT = mode === 'attendance' ? 90 : 50;
    const c = { url: $('#gs-model-url').value.trim(), threshold: Math.min(100, Math.max(minT, Number($('#gs-threshold').value) || DEFAULTS[mode].threshold)),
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
      detector = AI.makeViolenceDetector({ threshold: c.threshold, holdMs: c.hold * 1000, alertLabels: c.labels.split(',') });
    }
  }
  function setMode(m) {
    if (m === mode) return;
    mode = m;
    document.querySelectorAll('.gs-tab').forEach(b => { const on = b.dataset.mode === m; b.classList.toggle('active', on); b.setAttribute('aria-selected', on); });
    fillForm();
    const l = loaded[m]; model = l?.model || null; labels = l?.labels || []; imageSize = l?.imageSize || 224;
    $('#gs-model-status').textContent = model ? `Đã tải · ${labels.length} lớp: ${labels.join(', ')}` : 'Chưa tải';
    $('#gs-bars').replaceChildren(); $('#gs-overlay').hidden = true;
    buildLogic();
    if (m === 'attendance') refreshRoster(); else refreshAlerts();
  }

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
  async function start() {
    if (!model) { await loadModel(); if (!model) return; }
    try {
      const id = $('#gs-camera').value;
      stream = await navigator.mediaDevices.getUserMedia({ audio: false, video: id ? { deviceId: { exact: id } } : { facingMode: 'user', width: 640, height: 480 } });
    } catch (e) { log('Không mở được camera: ' + e.message); return; }
    const v = $('#gs-video'); v.srcObject = stream; await v.play();
    $('#gs-video-empty').hidden = true; running = true; $('#gs-start').disabled = true; $('#gs-stop').disabled = false;
    listCameras(); buildLogic(); log('Bật camera'); loop();
  }
  function stop() {
    running = false; clearTimeout(timer);
    stream?.getTracks().forEach(t => t.stop()); stream = null;
    $('#gs-video').srcObject = null; $('#gs-video-empty').hidden = false; $('#gs-overlay').hidden = true;
    $('#gs-start').disabled = false; $('#gs-stop').disabled = true; log('Dừng camera');
  }

  // Tiền xử lý giống Teachable Machine: cắt vuông ở giữa, đổi cỡ, chuẩn hóa về [-1, 1].
  function predict() {
    const v = $('#gs-video');
    return tf.tidy(() => {
      const img = tf.browser.fromPixels(v);
      const [h, w] = img.shape, s = Math.min(h, w);
      const crop = img.slice([Math.floor((h - s) / 2), Math.floor((w - s) / 2), 0], [s, s, 3]);
      const x = tf.image.resizeBilinear(crop, [imageSize, imageSize]).toFloat().div(127.5).sub(1).expandDims(0);
      let out = model.predict(x); if (Array.isArray(out)) out = out[0];
      return out.dataSync();
    });
  }
  async function loop() {
    if (!running) return;
    const t0 = performance.now();
    try {
      if (model && $('#gs-video').readyState >= 2) {
        const p = Array.from(predict()), probs = labels.map((label, i) => ({ label, p: p[i] }));
        drawBars(probs);
        if (mode === 'attendance') onAttendance(probs, t0); else onViolence(probs, t0);
        frames++;
        if (t0 - fpsT > 2000) { $('#gs-fps').textContent = (frames * 1000 / (t0 - fpsT)).toFixed(1); frames = 0; fpsT = t0; }
      }
    } catch (e) { log('Lỗi chạy mô hình: ' + e.message); }
    timer = setTimeout(loop, Math.max(30, 200 - (performance.now() - t0))); // ~5 khung/giây là đủ, đỡ nóng máy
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
    ov.hidden = false; ov.className = 'gs-overlay' + (lvl * 100 >= store.get('violence').threshold ? ' alert' : '');
    ov.textContent = `Mức nghi ngờ ${Math.round(lvl * 100)}%`;
    const hit = detector?.update(probs, t); if (!hit) return;
    if (t - lastAlertAt < 30000) return; // giữ khoảng cách 30 giây kể cả khi vừa đổi cài đặt
    lastAlertAt = t;
    $('#gs-alarm-text').textContent = `${hit.label} · ${hit.confidence}% · ${(hit.duration_ms / 1000).toFixed(1)} giây`;
    $('#gs-alarm').hidden = false; beep();
    log(`⚠ Cảnh báo ${hit.label} (${hit.confidence}%)`);
    try { await api('/api/admin/safety/alert', { event_id: uid(), ...hit }); refreshAlerts(); }
    catch (e) { log('Gửi cảnh báo lỗi: ' + e.message); }
  }
  function renderAlerts(list) {
    $('#gs-alerts').replaceChildren(...list.map(a => {
      const li = document.createElement('li'); li.className = a.ack_at ? '' : 'open';
      const s = document.createElement('span');
      s.textContent = `${new Date(a.ts).toLocaleString('vi-VN')} · ${a.label} ${Math.round(a.confidence)}%` + (a.ack_at ? ` · ${a.note}` : ' · chưa xử lý');
      li.append(s);
      if (!a.ack_at) for (const [v, txt] of [['dung', 'Đúng, đã xử lý'], ['nham', 'Báo nhầm']]) {
        const b = document.createElement('button'); b.type = 'button'; b.className = 'gs-btn gs-btn-small' + (v === 'nham' ? ' gs-btn-ghost' : ''); b.textContent = txt;
        b.onclick = async () => { const g = ++alertGen; try { const list = (await api('/api/admin/safety/ack', { id: a.id, verdict: v })).alerts; if (g === alertGen) renderAlerts(list); } catch (e) { log(e.message); } };
        li.append(b);
      }
      return li;
    }));
  }
  let alertGen = 0;
  async function refreshAlerts() {
    const g = ++alertGen;
    try { const list = (await api('/api/admin/safety')).alerts || []; if (g === alertGen) renderAlerts(list); } catch {}
  }

  /* ---------- khởi động ---------- */
  document.querySelectorAll('.gs-tab').forEach(b => b.addEventListener('click', () => setMode(b.dataset.mode)));
  $('#gs-load').addEventListener('click', loadModel);
  $('#gs-start').addEventListener('click', start);
  $('#gs-stop').addEventListener('click', stop);
  $('#gs-alarm-close').addEventListener('click', () => { $('#gs-alarm').hidden = true; });
  ['#gs-threshold', '#gs-hold', '#gs-alert-labels', '#gs-model-url'].forEach(s => $(s).addEventListener('change', buildLogic));
  fillForm(); buildLogic();
  checkLogin().then(ok => { if (ok) refreshRoster(); });
  setInterval(() => { if (mode === 'attendance') refreshRoster(); else refreshAlerts(); }, 15000);
  listCameras();
})();
