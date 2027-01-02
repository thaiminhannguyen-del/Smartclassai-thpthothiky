/* Smart Class AI – logic quyết định của trang Giám sát AI (không phụ thuộc trình duyệt, kiểm thử được bằng Node).
   - Điểm danh: một nhãn học sinh phải đứng đầu, ≥ ngưỡng, liên tục trong "hold" giây mới được gửi (1 lần/phiên).
   - Bạo lực: trong cửa sổ "hold" giây, xác suất nhãn cảnh báo trung bình ≥ ngưỡng VÀ đủ tỉ lệ khung vượt ngưỡng (theo cấu hình).
   Lọc theo thời gian giúp giảm báo nhầm do một khung hình mờ/nhòe. */
(function (root) {
  'use strict';
  const normalizeLabel = x => typeof x === 'string' && x.length <= 48 && /^[A-Za-z_ ]+$/.test(x.trim()) ? x.trim().toLowerCase().replace(/ +/g, '_') : '';

  // Teachable Machine: https://teachablemachine.withgoogle.com/models/ID/ → model.json + metadata.json
  // Tự lưu: /models/bao-luc/ (thư mục có model.json + metadata.json, sinh ra từ notebook Colab)
  function resolveModelUrls(raw) {
    if (typeof raw !== 'string' || !raw.trim()) throw new Error('Chưa nhập link mô hình');
    let s = raw.trim();
    if (/model\.json$/i.test(s)) s = s.replace(/model\.json$/i, '');
    if (!s.endsWith('/')) s += '/';
    const u = new URL(s, typeof location !== 'undefined' ? location.href : 'https://local.invalid/');
    if (!['https:', 'http:'].includes(u.protocol) || u.username || u.password) throw new Error('Link mô hình phải là http(s) và không chứa mật khẩu');
    return { model: u.href + 'model.json', metadata: u.href + 'metadata.json' };
  }

  function topOf(probs) {
    let best = null;
    for (const p of probs) if (!best || p.p > best.p) best = p;
    return best;
  }

  // probs: [{label, p (0..1)}], t: ms
  function makeAttendanceTracker({ threshold = 90, holdMs = 1500, allowed = null } = {}) {
    let cand = null, since = 0, last = 0, sum = 0, n = 0;
    const sent = new Set();
    return {
      reset() { cand = null; n = 0; sent.clear(); },
      markSent(label) { sent.add(label); },
      wasSent(label) { return sent.has(label); },
      update(probs, t) {
        const top = topOf(probs);
        const label = top ? normalizeLabel(top.label) : '';
        const conf = top ? top.p * 100 : 0;
        const ok = label && conf >= threshold && (!allowed || allowed.has(label));
        if (!ok || label !== cand || t - last > 1000) {
          cand = ok ? label : null; since = t; sum = 0; n = 0;
        }
        last = t;
        if (!ok) return null;
        sum += conf; n++;
        if (t - since >= holdMs && n >= 2 && !sent.has(label)) {
          return { label, confidence: Math.round((sum / n) * 10) / 10 };
        }
        return null;
      }
    };
  }

  function makeViolenceDetector({ threshold = 75, holdMs = 1500, alertLabels = ['bao_luc'], minRatio = 0.5, cooldownMs = 30000 } = {}) {
    const alertSet = new Set(alertLabels.map(normalizeLabel).filter(Boolean));
    let frames = [], lastAlert = -Infinity, firstHit = null, begin = 0;
    return {
      alertSet,
      update(probs, t) {
        let best = null;
        for (const p of probs) { const l = normalizeLabel(p.label); if (alertSet.has(l) && (!best || p.p > best.p)) best = { label: l, p: p.p }; }
        const pct = best ? best.p * 100 : 0;
        if (!frames.length || t - frames.at(-1).t > Math.max(3000, holdMs)) { frames = []; begin = t; }
        frames.push({ t, pct, label: best?.label || null });
        while (frames.length > 3 && t - frames[0].t > holdMs) frames.shift(); // luôn giữ ≥ 3 khung để máy chậm vẫn báo được
        if (pct >= threshold) { if (firstHit === null) firstHit = t; } else if (frames.every(f => f.pct < threshold)) firstHit = null;
        if (frames.length < 3 || t - begin < holdMs * 0.8) return null;
        const mean = frames.reduce((a, f) => a + f.pct, 0) / frames.length;
        const ratio = frames.filter(f => f.pct >= threshold).length / frames.length;
        if (mean >= threshold && ratio >= minRatio && t - lastAlert >= cooldownMs) {
          lastAlert = t;
          return { label: best?.label || [...alertSet][0], confidence: Math.round(mean * 10) / 10, duration_ms: Math.round(t - (firstHit ?? frames[0].t)) };
        }
        return null;
      },
      level() { // 0..1 để vẽ thanh mức nguy cơ
        return frames.length ? frames.reduce((a, f) => a + f.pct, 0) / frames.length / 100 : 0;
      }
    };
  }

  const api = { normalizeLabel, resolveModelUrls, makeAttendanceTracker, makeViolenceDetector, topOf };
  root.ScaiAI = api;
  if (typeof module === 'object' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
