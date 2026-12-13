"""Sinh worker/public/i18n.js từ từ điển i18n_dict.py. Chạy: python3 preview/build_i18n.py"""
import json
from pathlib import Path
HERE = Path(__file__).resolve().parent
exec((HERE / 'i18n_dict.py').read_text(encoding='utf-8'))
data=json.dumps({"D":D,"P":P,"DOW":DOW,"DOWS":DOWS},ensure_ascii=False)
js = r'''/* SCAI – chế độ sáng/tối và song ngữ Việt/Anh (chỉ đổi phần hiển thị, không đổi dữ liệu) */
(() => {
  'use strict';
  const LS = (k, v) => { try { if (v === undefined) return localStorage.getItem(k); localStorage.setItem(k, v); } catch { return null; } };
  const root = document.documentElement;
  const sysDark = matchMedia('(prefers-color-scheme: dark)');
  const theme0 = LS('scai-theme') || (sysDark.matches ? 'dark' : 'light');
  root.dataset.theme = theme0;
  const PALS = ['cam', 'tim', 'vang', 'xanh'], PAL_VI = {cam: 'Cam vàng', tim: 'Xanh tím', vang: 'Xanh dương vàng', xanh: 'Xanh dương'}, PAL_EN = {cam: 'Orange-yellow', tim: 'Blue-violet', vang: 'Blue-yellow', xanh: 'Blue'};
  root.dataset.palette = 'navy'; /* bảng màu chốt: xanh dương đậm (dark blue) */
  let lang = LS('scai-lang') === 'en' ? 'en' : 'vi';
  const X = __DATA__;
  const PAT = X.P.map(([re, out]) => [new RegExp(re, 'su'), out]);
  const NUMONLY = /^[\d\s,.%°CkWhpmdBVND·\/:+\-–—x×()]+$/u;
  const num = s => /https?:|\d+\.\d+\.\d+\.\d/.test(s) ? s : s.replace(/(\d)\.(?=\d{3}\b)/g, '$1\u0001').replace(/(\d),(\d)/g, '$1.$2').replace(/\u0001/g, ',');
  const cache = new Map();
  function tr(s) {
    if (s == null) return s;
    const lead = s.match(/^\s*/)[0], tail = s.match(/\s*$/)[0], t = s.trim();
    if (!t) return s;
    let r = cache.get(t);
    if (r === undefined) { r = core(t, 0); cache.set(t, r); }
    return r == null ? s : lead + r + tail;
  }
  function core(t, depth) {
    if (Object.prototype.hasOwnProperty.call(X.D, t)) return X.D[t];
    if (depth > 3) return null;
    for (const [re, out] of PAT) {
      const m = t.match(re); if (!m) continue;
      let ok = true;
      const res = out.replace(/\{(T|DOWS|DOW)?(\d)\}/g, (_, k, i) => {
        const g = m[+i] ?? '';
        if (!k) return g;
        if (k === 'DOW') return X.DOW[g] || g;
        if (k === 'DOWS') return X.DOWS[g] || g;
        const v = core(g.trim(), depth + 1); if (v == null) { ok = false; return g; } return v;
      });
      if (ok) return num(res);
    }
    if (NUMONLY.test(t) && /\d/.test(t)) return num(t);
    return null;
  }
  /* ---- duyệt DOM ---- */
  const orig = new WeakMap(), ATTRS = ['aria-label', 'placeholder', 'title', 'alt'], mine = new WeakSet();
  const skip = el => !el || el.closest('title,script,style,textarea,[data-i18n-skip],[contenteditable]');
  function doText(n) {
    if (skip(n.parentElement)) return;
    if (!orig.has(n) || (n.nodeValue !== orig.get(n).out)) orig.set(n, {src: n.nodeValue, out: null});
    const o = orig.get(n), want = lang === 'en' ? tr(o.src) : o.src;
    o.out = want; if (n.nodeValue !== want) { mine.add(n); n.nodeValue = want; }
  }
  function doAttrs(el) {
    if (skip(el)) return;
    for (const a of ATTRS) {
      if (!el.hasAttribute(a)) continue;
      const key = 'i18n' + a.replace(/-./g, x => x[1].toUpperCase());
      const cur = el.getAttribute(a);
      if (el.dataset[key] === undefined || (cur !== el.dataset[key + 'Out'])) el.dataset[key] = cur;
      const want = lang === 'en' ? tr(el.dataset[key]) : el.dataset[key];
      el.dataset[key + 'Out'] = want; if (cur !== want) el.setAttribute(a, want);
    }
  }
  function walk(node) {
    if (node.nodeType === 3) return doText(node);
    if (node.nodeType !== 1) return;
    doAttrs(node);
    const w = document.createTreeWalker(node, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT);
    let n; while ((n = w.nextNode())) n.nodeType === 3 ? doText(n) : doAttrs(n);
  }
  let titleSrc = document.title, titleOut = null;
  function doTitle() {
    if (document.title !== titleOut) titleSrc = document.title;
    const want = lang === 'en' ? tr(titleSrc) : titleSrc; titleOut = want; if (document.title !== want) document.title = want;
  }
  const mo = new MutationObserver(ms => {
    mo.disconnect();
    for (const m of ms) {
      if (m.type === 'characterData') doText(m.target);
      else if (m.type === 'attributes') doAttrs(m.target);
      else m.addedNodes.forEach(walk);
    }
    doTitle(); observe();
  });
  const observe = () => { mo.observe(document.body, {subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ATTRS}); const t = document.querySelector('title'); if (t) mo.observe(t, {childList: true, characterData: true, subtree: true}); };
  const nativeConfirm = window.confirm.bind(window);
  window.confirm = m => nativeConfirm(lang === 'en' ? tr(String(m)) : m);
  window.SCAI_I18N = {tr: s => (lang === 'en' ? tr(s) : s), get lang() { return lang; }};
  /* ---- nút bấm ---- */
  const ICON_MOON = '<svg viewBox="0 0 24 24" class="icon" aria-hidden="true"><path d="M20 14.5A8 8 0 1 1 9.5 4a6.5 6.5 0 0 0 10.5 10.5z"/></svg>';
  const ICON_SUN = '<svg viewBox="0 0 24 24" class="icon" aria-hidden="true"><circle cx="12" cy="12" r="4.2"/><path d="M12 2.5v2.2M12 19.3v2.2M4.6 4.6l1.6 1.6M17.8 17.8l1.6 1.6M2.5 12h2.2M19.3 12h2.2M4.6 19.4l1.6-1.6M17.8 6.2l1.6-1.6"/></svg>';
  function paintTools() {
    const lb = document.getElementById('scai-lang'), tb = document.getElementById('scai-theme');
    if (lb) { lb.querySelectorAll('[data-l]').forEach(s => s.classList.toggle('on', s.dataset.l === lang)); lb.setAttribute('aria-label', lang === 'en' ? 'Tiếng Việt' : 'English'); }
    if (tb) { const dark = root.dataset.theme === 'dark'; tb.innerHTML = dark ? ICON_SUN : ICON_MOON; tb.setAttribute('aria-label', dark ? (lang === 'en' ? 'Light mode' : 'Chế độ sáng') : (lang === 'en' ? 'Dark mode' : 'Chế độ tối')); tb.setAttribute('aria-pressed', String(dark)); }
    const pb = document.getElementById('scai-pal'); if (pb) { const p = root.dataset.palette, n = (lang === 'en' ? PAL_EN : PAL_VI)[p]; pb.setAttribute('aria-label', (lang === 'en' ? 'Colour scheme: ' : 'Bảng màu: ') + n); pb.title = pb.getAttribute('aria-label'); }
    const mc = document.querySelector('meta[name="theme-color"]'); if (mc) mc.content = root.dataset.theme === 'dark' ? '#03060d' : '#05080f';
  }
  function setLang(l) { lang = l; LS('scai-lang', l); root.lang = l; mo.disconnect(); walk(document.body); doTitle(); observe(); paintTools(); dispatchEvent(new CustomEvent('scai:lang', {detail: l})); }
  function setTheme(t) { root.dataset.theme = t; LS('scai-theme', t); paintTools(); dispatchEvent(new CustomEvent('scai:theme', {detail: t})); }
  function init() {
    const host = document.querySelector('.sidebar');
    if (host && !document.getElementById('scai-tools')) {
      const box = document.createElement('div'); box.id = 'scai-tools'; box.className = 'scai-tools'; box.dataset.i18nSkip = '';
      box.innerHTML = '<button type="button" id="scai-lang" class="scai-lang"><span data-l="vi">VI</span><span data-l="en">EN</span></button><button type="button" id="scai-theme" class="scai-theme"></button>';
      host.append(box);
      box.querySelector('#scai-lang').addEventListener('click', () => setLang(lang === 'en' ? 'vi' : 'en'));
      box.querySelector('#scai-theme').addEventListener('click', () => setTheme(root.dataset.theme === 'dark' ? 'light' : 'dark'));
    }
    titleOut = null; root.lang = lang;
    if (lang === 'en') walk(document.body);
    doTitle(); observe(); paintTools();
  }
  sysDark.addEventListener?.('change', e => { if (!LS('scai-theme')) setTheme(e.matches ? 'dark' : 'light'); });
  document.readyState === 'loading' ? addEventListener('DOMContentLoaded', init) : init();
})();
'''
(HERE.parent / 'worker/public/i18n.js').write_text(encoding='utf-8', data=js.replace('__DATA__',data))
