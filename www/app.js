/* ==========================================================================
   Punchy Habit - app logic
   Everything is stored in localStorage; sounds are synthesized with the
   Web Audio API; no network or external files are needed.
   ========================================================================== */
(function () {
  'use strict';

  /* ------------------------------------------------------------------ */
  /* Constants                                                           */
  /* ------------------------------------------------------------------ */
  const STORE_KEY = 'punchyhabit.v1';
  const APP_VERSION = '1.0.0';
  const FREE_CARD_LIMIT = 3;
  const MIN_PUNCHES = 3;
  const MAX_PUNCHES = 30;
  const UNDO_LIMIT = 40;
  const PROMO_CODES = ['TESTER'];

  const TEMPLATES = [
    { icon: '💧', title: 'Drink Water', reward: 'Iced Coffee', total: 10 },
    { icon: '💪', title: 'Workout', reward: 'Cheat Meal', total: 10 },
    { icon: '📖', title: 'Read 15 Mins', reward: 'Buy a Book', total: 12 },
    { icon: '🧹', title: 'Clean Room', reward: 'Gaming Session', total: 8 }
  ];

  const reducedMotion = !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);

  /* ------------------------------------------------------------------ */
  /* Tiny helpers                                                        */
  /* ------------------------------------------------------------------ */
  const $ = (sel, root) => (root || document).querySelector(sel);
  const $$ = (sel, root) => Array.prototype.slice.call((root || document).querySelectorAll(sel));
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const clamp = (n, a, b) => Math.max(a, Math.min(b, n));
  const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
  const rand = (a, b) => a + Math.random() * (b - a);
  const fmtDate = (ts) => new Date(ts).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });

  function hex2rgb(h) {
    let s = String(h).replace('#', '');
    if (s.length === 3) s = s.split('').map((c) => c + c).join('');
    const n = parseInt(s, 16);
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  }
  function rgb2hex(r, g, b) {
    return '#' + [r, g, b].map((v) => clamp(Math.round(v), 0, 255).toString(16).padStart(2, '0')).join('');
  }
  function mix(a, b, t) {
    const A = hex2rgb(a);
    const B = hex2rgb(b);
    return rgb2hex(A[0] + (B[0] - A[0]) * t, A[1] + (B[1] - A[1]) * t, A[2] + (B[2] - A[2]) * t);
  }
  function lum(h) {
    const c = hex2rgb(h).map((v) => {
      v /= 255;
      return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
    });
    return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
  }
  const contrastInk = (bg) => (lum(bg) > 0.4 ? '#1d1d1d' : '#ffffff');
  const isHex = (v) => typeof v === 'string' && /^#[0-9a-fA-F]{6}$/.test(v);

  /* ------------------------------------------------------------------ */
  /* Glyphs (punch stamps)                                               */
  /* ------------------------------------------------------------------ */
  const STAR_PATH = 'M12 2l3 6.9 7.5.7-5.7 5 1.7 7.4L12 18.3 5.5 22l1.7-7.4-5.7-5 7.5-.7z';
  const CHECK_PATH = 'M5 12.5l4.5 4.5L19 7';
  const PAW_TOES = [[5.5, 11, 2], [9.5, 6.5, 2.3], [14.5, 6.5, 2.3], [18.5, 11, 2]];

  function glyphSVG(type) {
    if (type === 'check') {
      return '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="' + CHECK_PATH + '" fill="none" stroke="currentColor" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round"/></svg>';
    }
    if (type === 'paw') {
      return '<svg viewBox="0 0 24 24" aria-hidden="true" fill="currentColor"><ellipse cx="12" cy="16" rx="5.2" ry="4.2"/>' +
        PAW_TOES.map((p) => '<circle cx="' + p[0] + '" cy="' + p[1] + '" r="' + p[2] + '"/>').join('') + '</svg>';
    }
    return '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="' + STAR_PATH + '" fill="currentColor"/></svg>';
  }

  function drawGlyph(g, type, cx, cy, size, color, rotDeg) {
    g.save();
    g.translate(cx, cy);
    g.rotate((rotDeg * Math.PI) / 180);
    const s = size / 24;
    g.scale(s, s);
    g.translate(-12, -12);
    g.fillStyle = color;
    g.strokeStyle = color;
    if (type === 'star') {
      g.fill(new Path2D(STAR_PATH));
    } else if (type === 'check') {
      g.lineWidth = 3.2;
      g.lineCap = 'round';
      g.lineJoin = 'round';
      g.stroke(new Path2D(CHECK_PATH));
    } else {
      g.beginPath();
      g.ellipse(12, 16, 5.2, 4.2, 0, 0, Math.PI * 2);
      g.fill();
      PAW_TOES.forEach((p) => {
        g.beginPath();
        g.arc(p[0], p[1], p[2], 0, Math.PI * 2);
        g.fill();
      });
    }
    g.restore();
  }

  const rotFor = (i) => ((i * 37) % 17) - 8;

  /* ------------------------------------------------------------------ */
  /* Themes                                                              */
  /* ------------------------------------------------------------------ */
  function finalize(t) {
    t.accentInk = contrastInk(t.accent);
    t.slotTop = mix(t.cardBg, '#ffffff', 0.3);
    t.slotBottom = mix(t.cardBg, '#000000', 0.1);
    t.edgeDark = mix(t.cardBg, '#000000', 0.32);
    t.edgeLight = lum(t.cardBg) > 0.25 ? 'rgba(255,255,255,0.6)' : 'rgba(255,255,255,0.18)';
    t.sheetBg = lum(t.appBg) < 0.3 ? mix(t.appBg, '#ffffff', 0.09) : mix(t.appBg, '#ffffff', 0.55);
    t.muted = mix(t.text, t.appBg, 0.4);
    return t;
  }

  const THEMES = {
    kraft: finalize({
      id: 'kraft', name: 'Classic Kraft Paper', blurb: 'Hole-punched cardstock', free: true,
      appBg: '#f3ead8', cardBg: '#d9bc8c', cardInk: '#3d2a18', accent: '#b5532a', stamp: '#8b2e1a',
      hole: '#3b2a1c', text: '#3a2a1a', mode: 'hole', glyph: 'star', texture: true
    }),
    neon: finalize({
      id: 'neon', name: 'Dark Neon', blurb: 'Glowing ink stamps', free: true,
      appBg: '#0b0b16', cardBg: '#1a1a30', cardInk: '#e8e8ff', accent: '#00e5ff', stamp: '#ff2bd6',
      hole: '#05050c', text: '#e8e8ff', mode: 'ink', glyph: 'star', texture: false
    }),
    minimal: finalize({
      id: 'minimal', name: 'Clean Minimal', blurb: 'Crisp and quiet', free: true,
      appBg: '#f4f5f7', cardBg: '#ffffff', cardInk: '#1c1c1e', accent: '#2f6bff', stamp: '#2f6bff',
      hole: '#dfe3ea', text: '#1c1c1e', mode: 'ink', glyph: 'check', texture: false
    }),
    puppy: finalize({
      id: 'puppy', name: 'Puppy Pack', blurb: 'Paw-print stamps', free: false,
      appBg: '#fff1dc', cardBg: '#ffe2b0', cardInk: '#5a3716', accent: '#ff8a3d', stamp: '#8d4f1d',
      hole: '#e8b878', text: '#5a3716', mode: 'ink', glyph: 'paw', texture: true
    })
  };

  const DEFAULT_CUSTOM = { bg: '#ffd9a0', accent: '#ff5d73', stamp: '#7a2bff' };

  function sanitizeCustom(c) {
    c = c || {};
    return {
      bg: isHex(c.bg) ? c.bg : DEFAULT_CUSTOM.bg,
      accent: isHex(c.accent) ? c.accent : DEFAULT_CUSTOM.accent,
      stamp: isHex(c.stamp) ? c.stamp : DEFAULT_CUSTOM.stamp
    };
  }

  function buildCustomTheme(custom) {
    const c = sanitizeCustom(custom);
    const dark = lum(c.bg) < 0.3;
    const appBg = dark ? mix(c.bg, '#000000', 0.55) : mix(c.bg, '#ffffff', 0.6);
    return finalize({
      id: 'custom', name: 'Custom', blurb: 'Your colors', free: false,
      appBg: appBg, cardBg: c.bg, cardInk: contrastInk(c.bg), accent: c.accent, stamp: c.stamp,
      hole: dark ? mix(c.bg, '#000000', 0.7) : mix(c.bg, '#000000', 0.55),
      text: contrastInk(appBg), mode: 'ink', glyph: 'star', texture: true
    });
  }

  function themeFor(id, custom) {
    if (id === 'custom') return buildCustomTheme(custom);
    return THEMES[id] || THEMES.kraft;
  }

  /* ------------------------------------------------------------------ */
  /* State                                                               */
  /* ------------------------------------------------------------------ */
  function defaultState() {
    return {
      v: 1,
      cards: [],
      completed: [],
      lifetime: { punches: 0, rewards: 0 },
      undo: [],
      pro: false,
      tester: false,
      settings: { theme: 'kraft', muted: false, haptics: true, custom: sanitizeCustom() }
    };
  }

  let storageWarned = false;

  function loadState() {
    const base = defaultState();
    let raw = null;
    try {
      raw = JSON.parse(localStorage.getItem(STORE_KEY));
    } catch (e) {
      raw = null;
    }
    if (!raw || typeof raw !== 'object') return base;

    const s = base;
    s.pro = !!raw.pro;
    s.tester = !!raw.tester;
    if (raw.lifetime) {
      s.lifetime.punches = Math.max(0, parseInt(raw.lifetime.punches, 10) || 0);
      s.lifetime.rewards = Math.max(0, parseInt(raw.lifetime.rewards, 10) || 0);
    }
    if (raw.settings) {
      if (typeof raw.settings.theme === 'string') s.settings.theme = raw.settings.theme;
      s.settings.muted = !!raw.settings.muted;
      s.settings.haptics = raw.settings.haptics !== false;
      s.settings.custom = sanitizeCustom(raw.settings.custom);
    }
    if (Array.isArray(raw.cards)) {
      raw.cards.forEach((c) => {
        if (!c || typeof c !== 'object') return;
        const total = clamp(parseInt(c.total, 10) || 10, MIN_PUNCHES, MAX_PUNCHES);
        const punched = [];
        for (let i = 0; i < total; i++) punched.push(!!(c.punched && c.punched[i]));
        const card = {
          id: String(c.id || uid()),
          title: String(c.title || 'My Habit').slice(0, 40),
          reward: String(c.reward || 'A treat').slice(0, 40),
          total: total,
          punched: punched,
          createdAt: Number(c.createdAt) || Date.now()
        };
        if (punched.every(Boolean)) card.completedAt = Number(c.completedAt) || Date.now();
        s.cards.push(card);
      });
    }
    if (Array.isArray(raw.completed)) {
      raw.completed.forEach((c) => {
        if (!c || typeof c !== 'object') return;
        s.completed.push({
          id: String(c.id || uid()),
          title: String(c.title || 'My Habit').slice(0, 40),
          reward: String(c.reward || 'A treat').slice(0, 40),
          total: clamp(parseInt(c.total, 10) || 10, MIN_PUNCHES, MAX_PUNCHES),
          createdAt: Number(c.createdAt) || 0,
          completedAt: Number(c.completedAt) || Date.now(),
          themeId: typeof c.themeId === 'string' ? c.themeId : 'kraft',
          custom: sanitizeCustom(c.custom)
        });
      });
    }
    if (Array.isArray(raw.undo)) {
      raw.undo.forEach((u) => {
        if (u && typeof u.cardId === 'string' && Number.isInteger(u.slot)) s.undo.push({ cardId: u.cardId, slot: u.slot });
      });
    }
    return s;
  }

  const state = loadState();

  function save() {
    try {
      localStorage.setItem(STORE_KEY, JSON.stringify(state));
    } catch (e) {
      if (!storageWarned) {
        storageWarned = true;
        toast('Storage is unavailable - progress may not be saved');
      }
    }
  }

  const isPro = () => !!state.pro;
  const countPunched = (card) => card.punched.reduce((n, v) => n + (v ? 1 : 0), 0);
  const isComplete = (card) => countPunched(card) === card.total;
  const findCard = (id) => state.cards.find((c) => c.id === id);

  function themeAvailable(id) {
    if (id === 'puppy' || id === 'custom') return isPro();
    return !!THEMES[id];
  }

  function activeTheme() {
    let id = state.settings.theme;
    if (!themeAvailable(id)) id = 'kraft';
    return themeFor(id, state.settings.custom);
  }

  /* ------------------------------------------------------------------ */
  /* Theme application                                                   */
  /* ------------------------------------------------------------------ */
  function applyTheme() {
    const t = activeTheme();
    const root = document.documentElement;
    const set = (k, v) => root.style.setProperty(k, v);
    set('--app-bg', t.appBg);
    set('--card-bg', t.cardBg);
    set('--card-ink', t.cardInk);
    set('--accent', t.accent);
    set('--accent-ink', t.accentInk);
    set('--stamp', t.stamp);
    set('--hole', t.hole);
    set('--text', t.text);
    set('--muted', t.muted);
    set('--sheet-bg', t.sheetBg);
    set('--slot-top', t.slotTop);
    set('--slot-bottom', t.slotBottom);
    set('--edge-dark', t.edgeDark);
    set('--edge-light', t.edgeLight);
    root.dataset.theme = t.id;
    root.dataset.mode = t.mode;
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', t.appBg);
  }

  /* ------------------------------------------------------------------ */
  /* Icons                                                               */
  /* ------------------------------------------------------------------ */
  const ICON = {
    soundOn: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 9v6h4l5 4V5L8 9z" fill="currentColor"/><path d="M16.5 8.5a5 5 0 0 1 0 7M19 6a8.5 8.5 0 0 1 0 12"/></svg>',
    soundOff: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 9v6h4l5 4V5L8 9z" fill="currentColor"/><path d="M17 9l5 6M22 9l-5 6"/></svg>',
    palette: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3a9 9 0 1 0 0 18c1.4 0 2-.9 2-1.8 0-1.2-1-1.6-1-2.7 0-1 .8-1.5 1.8-1.5H17a4 4 0 0 0 4-4C21 6.7 17 3 12 3z"/><circle cx="7.5" cy="11" r="1" fill="currentColor"/><circle cx="10" cy="7.5" r="1" fill="currentColor"/><circle cx="14.5" cy="7.5" r="1" fill="currentColor"/></svg>'
  };

  /* ------------------------------------------------------------------ */
  /* Toast                                                               */
  /* ------------------------------------------------------------------ */
  let toastTimer = null;
  function toast(msg) {
    const el = $('#toast');
    if (!el) return;
    el.textContent = msg;
    el.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.remove('show'), 2400);
  }

  /* ------------------------------------------------------------------ */
  /* Haptics                                                             */
  /* ------------------------------------------------------------------ */
  function buzz(pattern) {
    if (!state.settings.haptics) return;
    try {
      if (navigator.vibrate) navigator.vibrate(pattern);
    } catch (e) { /* not supported */ }
  }
  const HAPTIC_PUNCH = [18, 45, 28];
  const HAPTIC_DONE = [40, 60, 40, 60, 40, 120, 90, 60, 260];

  /* ------------------------------------------------------------------ */
  /* Sound (Web Audio, synthesized - no audio files)                     */
  /* ------------------------------------------------------------------ */
  let actx = null;
  let noiseBuf = null;

  function audio() {
    if (state.settings.muted) return null;
    try {
      if (!actx) {
        const AC = window.AudioContext || window.webkitAudioContext;
        if (!AC) return null;
        actx = new AC();
      }
      if (actx.state === 'suspended') actx.resume();
      return actx;
    } catch (e) {
      return null;
    }
  }

  function getNoise(ctx) {
    if (!noiseBuf || noiseBuf.sampleRate !== ctx.sampleRate) {
      const len = Math.floor(ctx.sampleRate * 0.25);
      noiseBuf = ctx.createBuffer(1, len, ctx.sampleRate);
      const d = noiseBuf.getChannelData(0);
      for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
    }
    return noiseBuf;
  }

  function noiseBurst(ctx, t, dur, filterType, freq, peak, q) {
    const src = ctx.createBufferSource();
    src.buffer = getNoise(ctx);
    const f = ctx.createBiquadFilter();
    f.type = filterType;
    f.frequency.value = freq;
    if (q) f.Q.value = q;
    const g = ctx.createGain();
    g.gain.setValueAtTime(peak, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    src.connect(f);
    f.connect(g);
    g.connect(ctx.destination);
    src.start(t);
    src.stop(t + dur + 0.02);
  }

  function tone(ctx, type, freq, t, dur, peak, attack) {
    const o = ctx.createOscillator();
    o.type = type;
    o.frequency.setValueAtTime(freq, t);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(peak, t + (attack || 0.006));
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g);
    g.connect(ctx.destination);
    o.start(t);
    o.stop(t + dur + 0.03);
  }

  const PENTATONIC = [0, 2, 4, 7, 9, 12, 14, 16, 19, 21, 24];

  function playPunch(progress, isFinal) {
    const ctx = audio();
    if (!ctx) return;
    const t = ctx.currentTime;

    // 1) Sharp mechanical "click": bright noise tick
    noiseBurst(ctx, t, 0.035, 'highpass', 2600, 0.8);
    tone(ctx, 'square', 1800, t, 0.02, 0.12, 0.002);

    // 2) Heavy "chunk": falling sine thump + low noise body
    const o = ctx.createOscillator();
    o.type = 'sine';
    o.frequency.setValueAtTime(200, t + 0.025);
    o.frequency.exponentialRampToValueAtTime(52, t + 0.16);
    const og = ctx.createGain();
    og.gain.setValueAtTime(0.0001, t + 0.02);
    og.gain.exponentialRampToValueAtTime(0.95, t + 0.032);
    og.gain.exponentialRampToValueAtTime(0.0001, t + 0.19);
    o.connect(og);
    og.connect(ctx.destination);
    o.start(t + 0.02);
    o.stop(t + 0.22);
    noiseBurst(ctx, t + 0.03, 0.09, 'lowpass', 700, 0.5);

    if (isFinal) {
      playFanfare(ctx, t + 0.14);
      return;
    }

    // 3) Rising chime - climbs the scale as the card fills up
    const step = Math.min(PENTATONIC.length - 1, Math.round(clamp(progress, 0, 1) * (PENTATONIC.length - 1)));
    const f = 523.25 * Math.pow(2, PENTATONIC[step] / 12);
    tone(ctx, 'triangle', f, t + 0.09, 0.55, 0.22, 0.008);
    tone(ctx, 'sine', f * 2, t + 0.09, 0.4, 0.07, 0.008);
  }

  function playFanfare(ctx, t) {
    const arp = [523.25, 659.25, 783.99, 1046.5];
    arp.forEach((f, i) => {
      tone(ctx, 'triangle', f, t + i * 0.085, 0.35, 0.22, 0.006);
      tone(ctx, 'square', f, t + i * 0.085, 0.18, 0.05, 0.004);
    });
    const hold = t + arp.length * 0.085 + 0.02;
    [261.63, 329.63, 392.0, 523.25, 659.25, 783.99].forEach((f) => {
      tone(ctx, 'triangle', f, hold, 1.5, 0.13, 0.015);
    });
    tone(ctx, 'sine', 1567.98, hold + 0.05, 1.1, 0.07, 0.01);
    noiseBurst(ctx, hold, 0.5, 'highpass', 6000, 0.12);
  }

  function playUndo() {
    const ctx = audio();
    if (!ctx) return;
    const t = ctx.currentTime;
    tone(ctx, 'triangle', 520, t, 0.1, 0.16, 0.004);
    tone(ctx, 'triangle', 392, t + 0.07, 0.14, 0.14, 0.004);
  }

  function playUnlock() {
    const ctx = audio();
    if (!ctx) return;
    const t = ctx.currentTime;
    [523.25, 659.25, 783.99, 1046.5].forEach((f, i) => tone(ctx, 'triangle', f, t + i * 0.07, 0.4, 0.18, 0.006));
  }

  /* ------------------------------------------------------------------ */
  /* Confetti                                                            */
  /* ------------------------------------------------------------------ */
  function burst(x, y, count) {
    const layer = $('#fxLayer');
    if (!layer) return;
    const t = activeTheme();
    const colors = [t.accent, t.stamp, t.cardBg, '#ffffff', mix(t.accent, '#ffffff', 0.4), mix(t.stamp, '#000000', 0.2)];
    const n = reducedMotion ? 6 : (count || 16);
    for (let i = 0; i < n; i++) {
      const el = document.createElement('i');
      el.className = 'confetti';
      const w = rand(4, 8);
      const h = rand(6, 12);
      el.style.cssText = 'left:' + x + 'px;top:' + y + 'px;width:' + w + 'px;height:' + h + 'px;background:' + colors[i % colors.length] + ';';
      layer.appendChild(el);
      const ang = rand(0, Math.PI * 2);
      const dist = rand(36, 96);
      const dx = Math.cos(ang) * dist;
      const dy = Math.sin(ang) * dist - 28;
      const rot = rand(-360, 360);
      const dur = rand(600, 1050);
      if (el.animate) {
        const anim = el.animate([
          { transform: 'translate(-50%,-50%) translate(0,0) rotate(0deg) scale(1)', opacity: 1 },
          { transform: 'translate(-50%,-50%) translate(' + dx + 'px,' + dy + 'px) rotate(' + rot / 2 + 'deg) scale(1)', opacity: 1, offset: 0.55 },
          { transform: 'translate(-50%,-50%) translate(' + dx * 1.2 + 'px,' + (dy + 90) + 'px) rotate(' + rot + 'deg) scale(0.6)', opacity: 0 }
        ], { duration: dur, easing: 'cubic-bezier(0.2,0.7,0.4,1)', fill: 'forwards' });
        anim.onfinish = () => el.remove();
      } else {
        setTimeout(() => el.remove(), 600);
      }
    }
  }

  function bigCelebration() {
    const w = window.innerWidth;
    const h = window.innerHeight;
    const spots = 7;
    for (let i = 0; i < spots; i++) {
      setTimeout(() => burst(rand(w * 0.1, w * 0.9), rand(h * 0.12, h * 0.55), 26), i * 150);
    }
  }

  /* ------------------------------------------------------------------ */
  /* Modals                                                              */
  /* ------------------------------------------------------------------ */
  const modalRoot = $('#modalRoot');

  function openModal(html, onMount) {
    const wrap = document.createElement('div');
    wrap.className = 'modal-backdrop';
    wrap.innerHTML = '<div class="sheet" role="dialog" aria-modal="true">' + html + '</div>';
    modalRoot.appendChild(wrap);
    document.body.classList.add('modal-open');
    requestAnimationFrame(() => requestAnimationFrame(() => wrap.classList.add('show')));
    wrap.addEventListener('click', (e) => {
      if (e.target === wrap) closeModal(wrap);
    });
    $$('[data-close]', wrap).forEach((b) => b.addEventListener('click', () => closeModal(wrap)));
    if (onMount) onMount(wrap);
    return wrap;
  }

  function closeModal(wrap) {
    if (!wrap || !wrap.parentNode) return;
    wrap.classList.remove('show');
    setTimeout(() => {
      if (wrap.parentNode) wrap.parentNode.removeChild(wrap);
      if (!modalRoot.children.length) document.body.classList.remove('modal-open');
    }, 200);
  }

  function closeAllModals() {
    $$('.modal-backdrop', modalRoot).forEach(closeModal);
  }

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      const all = $$('.modal-backdrop', modalRoot);
      if (all.length) closeModal(all[all.length - 1]);
    }
  });

  /* ------------------------------------------------------------------ */
  /* Rendering                                                           */
  /* ------------------------------------------------------------------ */
  let currentTab = 'cards';
  let justPunched = null; // { cardId, slot }

  function templateChipsHTML() {
    return '<div class="chips">' + TEMPLATES.map((t, i) =>
      '<button type="button" class="chip" data-tpl="' + i + '"><span class="chip-ico">' + t.icon + '</span>' +
      '<span class="chip-txt"><b>' + esc(t.title) + '</b><i>→ ' + esc(t.reward) + '</i></span></button>'
    ).join('') + '</div>';
  }

  function renderTop() {
    $('#muteBtn').innerHTML = state.settings.muted ? ICON.soundOff : ICON.soundOn;
    $('#muteBtn').setAttribute('aria-pressed', state.settings.muted ? 'true' : 'false');
    $('#muteBtn').setAttribute('aria-label', state.settings.muted ? 'Sound off - tap to turn on' : 'Sound on - tap to mute');
    $('#themeBtn').innerHTML = ICON.palette;
    const pb = $('#proBtn');
    if (isPro()) {
      pb.textContent = '★ PRO';
      pb.classList.add('on');
    } else {
      pb.textContent = 'GO PRO';
      pb.classList.remove('on');
    }
    $('#verTag').textContent = 'v' + APP_VERSION;
  }

  function renderStats() {
    $('#statPunches').textContent = state.lifetime.punches.toLocaleString();
    $('#statRewards').textContent = state.lifetime.rewards.toLocaleString();
    $('#statActive').textContent = isPro() ? String(state.cards.length) : state.cards.length + '/' + FREE_CARD_LIMIT;
    const p = state.lifetime.punches;
    let msg;
    if (p === 0) msg = 'Tap a circle to punch your first hole. Nothing ever resets.';
    else if (p % 3 === 0) msg = p + ' punches so far. Missed a day? No problem - your progress is permanent.';
    else if (p % 3 === 1) msg = 'Every punch counts. There are no streaks to lose here.';
    else msg = 'Look at you go - ' + p + ' lifetime punches and counting.';
    $('#encourage').textContent = msg;
  }

  function slotHTML(card, i) {
    const t = activeTheme();
    const punched = card.punched[i];
    const fresh = justPunched && justPunched.cardId === card.id && justPunched.slot === i;
    return '<button type="button" class="slot' + (punched ? ' punched' : '') + (fresh ? ' fresh' : '') + '"' +
      ' data-act="punch" data-slot="' + i + '" style="--rot:' + rotFor(i) + 'deg"' +
      ' aria-label="' + (punched ? 'Punched ' : 'Punch ') + (i + 1) + ' of ' + card.total + '"' +
      ' aria-pressed="' + (punched ? 'true' : 'false') + '">' +
      '<span class="num">' + (i + 1) + '</span><span class="hole"></span>' +
      '<span class="stamp">' + glyphSVG(t.glyph) + '</span></button>';
  }

  function cardHTML(card) {
    const done = countPunched(card);
    const left = card.total - done;
    const pct = Math.round((done / card.total) * 100);
    const cols = card.total <= 12 ? 5 : 6;
    let slots = '';
    for (let i = 0; i < card.total; i++) slots += slotHTML(card, i);
    return '<div class="card-wrap" data-id="' + esc(card.id) + '"><article class="card">' +
      '<div class="card-head"><div class="card-titles"><h2>' + esc(card.title) + '</h2>' +
      '<p class="reward">🎁 ' + esc(card.reward) + '</p></div>' +
      '<button type="button" class="card-menu" data-act="menu" aria-label="Card options">⋯</button></div>' +
      '<div class="progress"><div class="bar" role="progressbar" aria-valuemin="0" aria-valuemax="' + card.total + '" aria-valuenow="' + done + '"><i style="width:' + pct + '%"></i></div>' +
      '<div class="count"><span class="left"><strong>' + left + '</strong> ' + (left === 1 ? 'punch to go' : 'punches to go') + '</span>' +
      '<span class="frac">' + done + ' / ' + card.total + '</span></div></div>' +
      '<div class="slots' + (cols === 6 ? ' six' : '') + '" style="--cols:' + cols + '">' + slots + '</div>' +
      (left === 0 ? '<button type="button" class="claim-btn" data-act="claim">🎉 Claim your reward</button>' : '') +
      '</article></div>';
  }

  function renderCards() {
    const list = $('#cardList');
    if (!state.cards.length) {
      list.innerHTML = '<div class="empty"><div class="big-emoji">🥊</div><h2>Start your first card</h2>' +
        '<p>Pick a quick start, or make your own below.</p>' + templateChipsHTML() + '</div>';
    } else {
      list.innerHTML = state.cards.map(cardHTML).join('');
    }
    if (justPunched) {
      const wrap = $('.card-wrap[data-id="' + justPunched.cardId + '"]', list);
      if (wrap) {
        wrap.classList.add('thud');
        setTimeout(() => wrap.classList.remove('thud'), 220);
      }
      justPunched = null;
    }
  }

  function renderTrophies() {
    const el = $('#view-trophies');
    if (!state.completed.length) {
      el.innerHTML = '<div class="empty"><div class="big-emoji">🏆</div><h2>Your trophy case</h2>' +
        '<p>Finish a punch card and claim its reward - it will live here forever.</p></div>';
      return;
    }
    const items = state.completed.slice().sort((a, b) => b.completedAt - a.completedAt).map((c) => {
      const th = themeFor(c.themeId, c.custom);
      return '<article class="trophy-item"><div class="ti-main">' +
        '<div class="ti-badge" style="background:' + th.cardBg + ';color:' + th.cardInk + '">🏆</div>' +
        '<div><h3>' + esc(c.title) + '</h3><p>🎁 ' + esc(c.reward) + '</p>' +
        '<small>' + fmtDate(c.completedAt) + ' · ' + c.total + ' punches</small></div></div>' +
        '<button type="button" class="btn small" data-share-id="' + esc(c.id) + '">Share Card</button></article>';
    }).join('');
    el.innerHTML = '<p class="trophy-summary">' + state.completed.length + ' reward' + (state.completed.length === 1 ? '' : 's') +
      ' earned · ' + state.lifetime.punches.toLocaleString() + ' lifetime punches</p>' + items;
  }

  function renderUndo() {
    const btn = $('#undoBtn');
    const last = state.undo[state.undo.length - 1];
    const card = last && findCard(last.cardId);
    if (currentTab === 'cards' && card) {
      btn.hidden = false;
      btn.textContent = '↩ Undo last punch · ' + card.title;
    } else {
      btn.hidden = true;
    }
  }

  function renderTabs() {
    $$('.tab').forEach((b) => b.classList.toggle('active', b.dataset.tab === currentTab));
    $('#view-cards').hidden = currentTab !== 'cards';
    $('#view-trophies').hidden = currentTab !== 'trophies';
  }

  function renderAll() {
    applyTheme();
    renderTop();
    renderStats();
    renderCards();
    renderTrophies();
    renderTabs();
    renderUndo();
  }

  /* ------------------------------------------------------------------ */
  /* Card actions                                                        */
  /* ------------------------------------------------------------------ */
  function createCard(o) {
    if (!isPro() && state.cards.length >= FREE_CARD_LIMIT) {
      openProModal('cards');
      return false;
    }
    const total = clamp(parseInt(o.total, 10) || 10, MIN_PUNCHES, MAX_PUNCHES);
    const card = {
      id: uid(),
      title: (o.title || '').trim().slice(0, 40) || 'My Habit',
      reward: (o.reward || '').trim().slice(0, 40) || 'A treat',
      total: total,
      punched: new Array(total).fill(false),
      createdAt: Date.now()
    };
    state.cards.unshift(card);
    save();
    renderStats();
    renderCards();
    renderUndo();
    toast('Card created - start punching!');
    return true;
  }

  function punch(cardId, slot, x, y) {
    const card = findCard(cardId);
    if (!card || slot < 0 || slot >= card.total) return;
    if (card.punched[slot]) {
      buzz(8);
      return;
    }
    card.punched[slot] = true;
    state.lifetime.punches += 1;
    state.undo.push({ cardId: card.id, slot: slot });
    if (state.undo.length > UNDO_LIMIT) state.undo.shift();
    const count = countPunched(card);
    const done = count === card.total;
    if (done) card.completedAt = Date.now();
    save();

    justPunched = { cardId: card.id, slot: slot };
    renderCards();
    renderStats();
    renderUndo();

    burst(x, y, done ? 22 : 16);
    playPunch(count / card.total, done);
    buzz(done ? HAPTIC_DONE : HAPTIC_PUNCH);

    if (done) setTimeout(() => openCelebration(card.id), 700);
  }

  function undoLast() {
    while (state.undo.length) {
      const u = state.undo.pop();
      const card = findCard(u.cardId);
      if (card && card.punched[u.slot]) {
        card.punched[u.slot] = false;
        delete card.completedAt;
        state.lifetime.punches = Math.max(0, state.lifetime.punches - 1);
        save();
        renderCards();
        renderStats();
        renderUndo();
        playUndo();
        buzz(14);
        toast('Punch undone');
        return true;
      }
    }
    renderUndo();
    return false;
  }

  function dropUndoFor(cardId) {
    state.undo = state.undo.filter((u) => u.cardId !== cardId);
  }

  function entryFromCard(card) {
    return {
      id: card.id,
      title: card.title,
      reward: card.reward,
      total: card.total,
      createdAt: card.createdAt,
      completedAt: card.completedAt || Date.now(),
      themeId: themeAvailable(state.settings.theme) ? state.settings.theme : 'kraft',
      custom: sanitizeCustom(state.settings.custom)
    };
  }

  function claimCard(cardId) {
    const card = findCard(cardId);
    if (!card || !isComplete(card)) return;
    state.completed.push(entryFromCard(card));
    state.cards = state.cards.filter((c) => c.id !== cardId);
    state.lifetime.rewards += 1;
    dropUndoFor(cardId);
    save();
    closeAllModals();
    renderStats();
    renderCards();
    renderTrophies();
    renderUndo();
    toast('🏆 Reward claimed - saved to your Trophy Case');
  }

  /* ------------------------------------------------------------------ */
  /* Share image (canvas)                                                */
  /* ------------------------------------------------------------------ */
  function chamferPath(g, x, y, w, h, n) {
    g.beginPath();
    g.moveTo(x + n, y);
    g.lineTo(x + w - n, y);
    g.lineTo(x + w, y + n);
    g.lineTo(x + w, y + h - n);
    g.lineTo(x + w - n, y + h);
    g.lineTo(x + n, y + h);
    g.lineTo(x, y + h - n);
    g.lineTo(x, y + n);
    g.closePath();
  }

  function roundRectPath(g, x, y, w, h, r) {
    g.beginPath();
    g.moveTo(x + r, y);
    g.arcTo(x + w, y, x + w, y + h, r);
    g.arcTo(x + w, y + h, x, y + h, r);
    g.arcTo(x, y + h, x, y, r);
    g.arcTo(x, y, x + w, y, r);
    g.closePath();
  }

  function wrapLines(g, text, maxW, maxLines) {
    const words = String(text).split(/\s+/).filter(Boolean);
    const lines = [];
    let cur = '';
    words.forEach((w) => {
      const test = cur ? cur + ' ' + w : w;
      if (!cur || g.measureText(test).width <= maxW) {
        cur = test;
      } else {
        lines.push(cur);
        cur = w;
      }
    });
    if (cur) lines.push(cur);
    if (lines.length > maxLines) {
      const keep = lines.slice(0, maxLines);
      let last = keep[maxLines - 1];
      while (last.length > 1 && g.measureText(last + '…').width > maxW) last = last.slice(0, -1);
      keep[maxLines - 1] = last + '…';
      return keep;
    }
    return lines;
  }

  function drawShareSlot(g, t, cx, cy, r, i) {
    g.beginPath();
    g.arc(cx, cy, r, 0, Math.PI * 2);
    g.fillStyle = mix(t.cardBg, '#000000', 0.22);
    g.fill();
    if (t.mode === 'hole') {
      g.beginPath();
      g.arc(cx, cy, r * 0.84, 0, Math.PI * 2);
      const gr = g.createRadialGradient(cx, cy - r * 0.35, r * 0.1, cx, cy, r * 0.9);
      gr.addColorStop(0, mix(t.hole, '#000000', 0.4));
      gr.addColorStop(1, t.hole);
      g.fillStyle = gr;
      g.fill();
      g.beginPath();
      g.arc(cx, cy, r * 0.84, Math.PI * 0.15, Math.PI * 0.85);
      g.strokeStyle = 'rgba(255,255,255,0.2)';
      g.lineWidth = Math.max(2, r * 0.06);
      g.stroke();
    } else {
      g.beginPath();
      g.arc(cx, cy, r * 0.9, 0, Math.PI * 2);
      g.fillStyle = mix(t.cardBg, '#000000', 0.07);
      g.fill();
      drawGlyph(g, t.glyph, cx, cy, r * 1.25, t.stamp, rotFor(i));
    }
  }

  function renderShareCanvas(entry) {
    const W = 1080;
    const H = 1350;
    const c = document.createElement('canvas');
    c.width = W;
    c.height = H;
    const g = c.getContext('2d');
    const t = themeFor(entry.themeId, entry.custom);
    const FONT = '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif';

    // Background
    g.fillStyle = t.appBg;
    g.fillRect(0, 0, W, H);
    const rg = g.createRadialGradient(W / 2, H * 0.35, 80, W / 2, H * 0.35, W);
    rg.addColorStop(0, 'rgba(255,255,255,0.16)');
    rg.addColorStop(1, 'rgba(0,0,0,0.16)');
    g.fillStyle = rg;
    g.fillRect(0, 0, W, H);

    // Header
    g.textAlign = 'center';
    g.textBaseline = 'alphabetic';
    g.fillStyle = t.text;
    g.font = '800 62px ' + FONT;
    g.fillText('🏆 Card complete!', W / 2, 118);

    // Card body with chamfered corners + drop shadow
    const x = 70;
    const y = 170;
    const w = W - 140;
    const h = 880;
    const n = 46;
    g.save();
    g.shadowColor = 'rgba(0,0,0,0.42)';
    g.shadowBlur = 42;
    g.shadowOffsetY = 20;
    chamferPath(g, x, y, w, h, n);
    g.fillStyle = t.cardBg;
    g.fill();
    g.restore();

    g.save();
    chamferPath(g, x, y, w, h, n);
    g.clip();
    if (t.texture) {
      let seed = 7;
      const rnd = () => {
        seed = (seed * 16807) % 2147483647;
        return seed / 2147483647;
      };
      for (let i = 0; i < 2800; i++) {
        g.fillStyle = 'rgba(0,0,0,' + (0.02 + rnd() * 0.04).toFixed(3) + ')';
        g.fillRect(x + rnd() * w, y + rnd() * h, 1 + rnd() * 2.4, 1 + rnd() * 2.4);
      }
    }
    g.setLineDash([14, 12]);
    g.lineWidth = 3;
    g.strokeStyle = 'rgba(0,0,0,0.2)';
    chamferPath(g, x + 24, y + 24, w - 48, h - 48, n - 14);
    g.stroke();
    g.restore();
    g.setLineDash([]);

    // Title
    g.fillStyle = t.cardInk;
    g.font = '800 66px ' + FONT;
    const titleLines = wrapLines(g, entry.title, w - 140, 2);
    let ty = y + 130;
    titleLines.forEach((ln) => {
      g.fillText(ln, W / 2, ty);
      ty += 76;
    });
    ty -= 76;
    g.globalAlpha = 0.7;
    g.font = '600 32px ' + FONT;
    g.fillText(entry.total + ' of ' + entry.total + ' punches', W / 2, ty + 58);
    g.globalAlpha = 1;

    // Slot grid
    const cols = entry.total <= 12 ? 5 : 6;
    const rows = Math.ceil(entry.total / cols);
    const gap = 26;
    const gridTop = ty + 100;
    const gridBottom = y + h - 70;
    const availW = w - 160;
    const availH = gridBottom - gridTop;
    const size = Math.min(150, (availW - (cols - 1) * gap) / cols, (availH - (rows - 1) * gap) / rows);
    const gridW = cols * size + (cols - 1) * gap;
    const gridH = rows * size + (rows - 1) * gap;
    const startX = x + (w - gridW) / 2;
    const startY = gridTop + Math.max(0, (availH - gridH) / 2);
    for (let i = 0; i < entry.total; i++) {
      const col = i % cols;
      const row = Math.floor(i / cols);
      // Center the final, shorter row
      const inRow = row === rows - 1 ? entry.total - row * cols : cols;
      const rowW = inRow * size + (inRow - 1) * gap;
      const rowStart = x + (w - rowW) / 2;
      const cx = (row === rows - 1 ? rowStart : startX) + col * (size + gap) + size / 2;
      const cy = startY + row * (size + gap) + size / 2;
      drawShareSlot(g, t, cx, cy, size / 2, i);
    }

    // Reward banner
    const bx = 70;
    const by = 1088;
    const bw = W - 140;
    const bh = 156;
    g.save();
    g.shadowColor = 'rgba(0,0,0,0.3)';
    g.shadowBlur = 22;
    g.shadowOffsetY = 10;
    roundRectPath(g, bx, by, bw, bh, 38);
    g.fillStyle = t.accent;
    g.fill();
    g.restore();
    g.fillStyle = t.accentInk;
    g.globalAlpha = 0.85;
    g.font = '800 27px ' + FONT;
    g.fillText('🎁  REWARD UNLOCKED', W / 2, by + 52);
    g.globalAlpha = 1;
    let fs = 56;
    g.font = '850 ' + fs + 'px ' + FONT;
    while (fs > 26 && g.measureText(entry.reward).width > bw - 90) {
      fs -= 2;
      g.font = '850 ' + fs + 'px ' + FONT;
    }
    g.fillText(entry.reward, W / 2, by + 118);

    // Footer
    g.fillStyle = t.text;
    g.globalAlpha = 0.72;
    g.font = '600 30px ' + FONT;
    g.fillText('Completed ' + fmtDate(entry.completedAt) + '  ·  Punchy Habit', W / 2, 1302);
    g.globalAlpha = 1;

    return c;
  }

  function canvasToBlob(canvas) {
    return new Promise((resolve) => {
      if (canvas.toBlob) {
        canvas.toBlob((b) => resolve(b), 'image/png');
      } else {
        resolve(null);
      }
    });
  }

  function safeName(s) {
    return String(s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'card';
  }

  function openSharePreview(entry) {
    const canvas = renderShareCanvas(entry);
    const url = canvas.toDataURL('image/png');
    const filename = 'punchy-habit-' + safeName(entry.title) + '.png';
    openModal(
      '<h2>Share your card</h2><p class="muted">Your completed punch card, ready to show off.</p>' +
      '<img class="share-img" alt="Completed punch card" src="' + url + '">' +
      '<div class="row"><button type="button" class="btn primary" data-do-share>Share…</button>' +
      '<button type="button" class="btn" data-do-dl>Download PNG</button></div>' +
      '<p class="hint">Tip: you can also press and hold the image to save it.</p>' +
      '<button type="button" class="btn ghost big" data-close>Close</button>',
      (m) => {
        $('[data-do-dl]', m).addEventListener('click', async () => {
          const blob = await canvasToBlob(canvas);
          if (blob) {
            const a = document.createElement('a');
            a.href = URL.createObjectURL(blob);
            a.download = filename;
            document.body.appendChild(a);
            a.click();
            a.remove();
            setTimeout(() => URL.revokeObjectURL(a.href), 4000);
            toast('Saving PNG...');
          } else {
            toast('Press and hold the image to save it');
          }
        });
        $('[data-do-share]', m).addEventListener('click', async () => {
          const blob = await canvasToBlob(canvas);
          try {
            if (blob && window.File && navigator.canShare) {
              const file = new File([blob], filename, { type: 'image/png' });
              if (navigator.canShare({ files: [file] })) {
                await navigator.share({ files: [file], title: 'Punchy Habit', text: 'I finished "' + entry.title + '" and earned: ' + entry.reward + '!' });
                return;
              }
            }
            if (navigator.share) {
              await navigator.share({ title: 'Punchy Habit', text: 'I finished "' + entry.title + '" on Punchy Habit and earned: ' + entry.reward + '!' });
              return;
            }
            toast('Sharing is not supported here - use Download PNG');
          } catch (err) {
            if (err && err.name !== 'AbortError') toast('Could not share - try Download PNG');
          }
        });
      }
    );
  }

  /* ------------------------------------------------------------------ */
  /* Celebration                                                         */
  /* ------------------------------------------------------------------ */
  function openCelebration(cardId) {
    const card = findCard(cardId);
    if (!card || !isComplete(card)) return;
    const entry = entryFromCard(card);
    const url = renderShareCanvas(entry).toDataURL('image/png');
    openModal(
      '<div class="celebrate"><div class="trophy">🏆</div><h2>Card complete!</h2>' +
      '<p class="muted">' + esc(card.title) + ' · ' + card.total + ' punches</p>' +
      '<div class="reward-box"><small>Reward unlocked</small><strong>🎁 ' + esc(card.reward) + '</strong></div>' +
      '<img class="share-img" alt="Your completed card" src="' + url + '">' +
      '<button type="button" class="btn primary big" data-claim>Claim reward</button>' +
      '<div class="row"><button type="button" class="btn" data-share>Share Card</button>' +
      '<button type="button" class="btn ghost" data-undo>Undo last punch</button></div></div>',
      (m) => {
        $('[data-claim]', m).addEventListener('click', () => claimCard(cardId));
        $('[data-share]', m).addEventListener('click', () => openSharePreview(entry));
        $('[data-undo]', m).addEventListener('click', () => {
          closeModal(m);
          undoLast();
        });
        bigCelebration();
      }
    );
  }

  /* ------------------------------------------------------------------ */
  /* New card modal                                                      */
  /* ------------------------------------------------------------------ */
  function openNewCardModal() {
    if (!isPro() && state.cards.length >= FREE_CARD_LIMIT) {
      openProModal('cards');
      return;
    }
    let total = 10;
    openModal(
      '<h2>New punch card</h2>' +
      '<div class="section-title" style="margin-top:8px">Quick start - tap one to begin</div>' + templateChipsHTML() +
      '<div class="section-title">Or make your own</div>' +
      '<label class="field"><span>Habit</span><input type="text" id="ncTitle" maxlength="40" placeholder="e.g. Stretch 10 minutes" autocomplete="off"></label>' +
      '<label class="field"><span>Reward</span><input type="text" id="ncReward" maxlength="40" placeholder="e.g. New headphones" autocomplete="off"></label>' +
      '<div class="field"><span>Punches to earn the reward</span><div class="stepper">' +
      '<button type="button" class="btn" id="ncMinus" aria-label="Fewer punches">−</button>' +
      '<output id="ncTotal">10</output>' +
      '<button type="button" class="btn" id="ncPlus" aria-label="More punches">+</button></div></div>' +
      '<button type="button" class="btn primary big" id="ncCreate">Create card</button>' +
      '<button type="button" class="btn ghost big" data-close>Cancel</button>',
      (m) => {
        const out = $('#ncTotal', m);
        const setTotal = (v) => {
          total = clamp(v, MIN_PUNCHES, MAX_PUNCHES);
          out.textContent = total;
        };
        $('#ncMinus', m).addEventListener('click', () => setTotal(total - 1));
        $('#ncPlus', m).addEventListener('click', () => setTotal(total + 1));
        $$('[data-tpl]', m).forEach((b) => b.addEventListener('click', () => {
          const tpl = TEMPLATES[parseInt(b.dataset.tpl, 10)];
          if (tpl && createCard(tpl)) closeModal(m);
        }));
        $('#ncCreate', m).addEventListener('click', () => {
          if (createCard({ title: $('#ncTitle', m).value, reward: $('#ncReward', m).value, total: total })) closeModal(m);
        });
      }
    );
  }

  function openCardMenu(cardId) {
    const card = findCard(cardId);
    if (!card) return;
    openModal(
      '<h2>' + esc(card.title) + '</h2>' +
      '<p class="muted">' + countPunched(card) + ' of ' + card.total + ' punched. Deleting this card keeps your lifetime totals - they are permanent.</p>' +
      '<button type="button" class="btn danger big" id="cmDelete">Delete card</button>' +
      '<button type="button" class="btn ghost big" data-close>Keep it</button>',
      (m) => {
        let armed = false;
        const btn = $('#cmDelete', m);
        btn.addEventListener('click', () => {
          if (!armed) {
            armed = true;
            btn.textContent = 'Tap again to delete';
            return;
          }
          state.cards = state.cards.filter((c) => c.id !== cardId);
          dropUndoFor(cardId);
          save();
          renderStats();
          renderCards();
          renderUndo();
          closeModal(m);
          toast('Card deleted');
        });
      }
    );
  }

  /* ------------------------------------------------------------------ */
  /* Pro + tester unlock                                                 */
  /* ------------------------------------------------------------------ */
  function unlockPro(viaTester) {
    state.pro = true;
    if (viaTester) state.tester = true;
    save();
    closeAllModals();
    renderAll();
    playUnlock();
    buzz([30, 50, 30, 50, 90]);
    toast(viaTester ? '🔓 Pro unlocked (tester) - everything is yours' : '★ Pro unlocked - thank you!');
  }

  // Integration point for a real one-time purchase (Google Play Billing / StoreKit / RevenueCat).
  // Resolve true once the store confirms the purchase, then call unlockPro(false).
  function startPurchase() {
    return Promise.resolve(false);
  }

  function openProModal(reason) {
    const pro = isPro();
    let note = '';
    if (reason === 'cards') note = '<div class="callout">Free accounts can have ' + FREE_CARD_LIMIT + ' active cards. Pro removes the limit.</div>';
    if (reason === 'custom') note = '<div class="callout">The Custom Theme Generator is a Pro feature.</div>';
    if (reason === 'theme') note = '<div class="callout">The Puppy Pack theme is part of Pro.</div>';
    openModal(
      '<div class="pro"><div class="pro-crown">👑</div><h2>Punchy Habit Pro</h2>' +
      '<p class="muted">One-time unlock. No subscription, ever.</p>' + note +
      '<ul class="pro-list"><li>Unlimited active punch cards</li><li>Custom Theme Generator</li>' +
      '<li>Puppy Pack theme with paw-print stamps</li><li>All future themes</li></ul>' +
      (pro
        ? '<div class="callout ok">✅ Pro is unlocked' + (state.tester ? ' (tester access)' : '') + '. Enjoy!</div>' +
          '<button type="button" class="btn big" data-close>Close</button>'
        : '<button type="button" class="btn primary big" id="proBuy">Unlock Pro - one-time</button>' +
          '<p class="hint" id="proMsg"></p>' +
          '<div class="promo"><label for="promoIn">Have a promo code?</label>' +
          '<div class="row"><input type="text" id="promoIn" placeholder="Enter code" autocomplete="off" autocapitalize="characters" spellcheck="false">' +
          '<button type="button" class="btn" id="promoGo">Apply</button></div>' +
          '<p class="err" id="promoErr"></p></div>' +
          '<button type="button" class="btn ghost big" data-close>Not now</button>') +
      '</div>',
      (m) => {
        if (pro) return;
        $('#proBuy', m).addEventListener('click', async () => {
          const ok = await startPurchase();
          if (ok) unlockPro(false);
          else $('#proMsg', m).textContent = 'Store purchases are not connected in this build yet. Testers: enter your promo code below.';
        });
        const apply = () => {
          const code = $('#promoIn', m).value.trim().toUpperCase();
          if (PROMO_CODES.indexOf(code) !== -1) {
            unlockPro(true);
          } else {
            $('#promoErr', m).textContent = code ? 'That code is not valid.' : 'Enter a code first.';
            buzz([30, 40, 30]);
          }
        };
        $('#promoGo', m).addEventListener('click', apply);
        $('#promoIn', m).addEventListener('keydown', (e) => {
          if (e.key === 'Enter') apply();
        });
      }
    );
  }

  let secretTaps = 0;
  let secretTimer = null;
  function onLogoTap() {
    secretTaps += 1;
    clearTimeout(secretTimer);
    secretTimer = setTimeout(() => { secretTaps = 0; }, 1800);
    if (secretTaps >= 5) {
      secretTaps = 0;
      if (isPro() && state.tester) {
        toast('Tester unlock is already on');
      } else {
        unlockPro(true);
      }
    }
  }

  /* ------------------------------------------------------------------ */
  /* Themes modal                                                        */
  /* ------------------------------------------------------------------ */
  function themeTileHTML(id) {
    const t = THEMES[id];
    const locked = !themeAvailable(id);
    const sel = state.settings.theme === id && !locked;
    return '<button type="button" class="theme-tile' + (sel ? ' selected' : '') + '" data-theme-id="' + id + '">' +
      (locked ? '<span class="lock" aria-hidden="true">🔒</span>' : '') +
      '<div class="sw" style="background:' + t.appBg + '"><i style="background:' + t.cardBg + '"></i><i style="background:' + t.accent + '"></i><i style="background:' + t.stamp + '"></i></div>' +
      '<b>' + esc(t.name) + (id === 'puppy' ? '<span class="pro-badge">PRO</span>' : '') + '</b><small>' + esc(t.blurb) + '</small></button>';
  }

  function openThemesModal() {
    const c = sanitizeCustom(state.settings.custom);
    const lockedCustom = !isPro();
    openModal(
      '<h2>Themes</h2><p class="muted">Pick how your cards look and feel.</p><div class="section-title" style="margin-top:12px">Starter themes</div>' +
      '<div class="theme-grid">' + themeTileHTML('kraft') + themeTileHTML('neon') + themeTileHTML('minimal') + themeTileHTML('puppy') + '</div>' +
      '<div class="section-title">Custom Theme Generator <span class="pro-badge">PRO</span></div>' +
      '<div class="custom-box">' +
      '<div class="color-row">' +
      '<label>Card background<input type="color" id="cBg" value="' + c.bg + '"></label>' +
      '<label>Accent<input type="color" id="cAccent" value="' + c.accent + '"></label>' +
      '<label>Stamp<input type="color" id="cStamp" value="' + c.stamp + '"></label></div>' +
      '<div class="row"><button type="button" class="btn" id="cReset">Reset colors</button></div>' +
      (lockedCustom ? '<button type="button" class="lock-overlay" id="cLock">🔒 Unlock with Pro</button>' : '') +
      '</div>' +
      '<label class="switch-row"><span>Haptic feedback</span><input type="checkbox" id="hapticToggle"' + (state.settings.haptics ? ' checked' : '') + '></label>' +
      '<button type="button" class="btn ghost big" data-close>Done</button>',
      (m) => {
        const updateSelected = () => {
          $$('.theme-tile', m).forEach((tile) => {
            const id = tile.dataset.themeId;
            tile.classList.toggle('selected', state.settings.theme === id && themeAvailable(id));
          });
        };
        $$('.theme-tile', m).forEach((tile) => tile.addEventListener('click', () => {
          const id = tile.dataset.themeId;
          if (!themeAvailable(id)) {
            openProModal('theme');
            return;
          }
          state.settings.theme = id;
          save();
          applyTheme();
          renderCards();
          updateSelected();
          buzz(12);
        }));
        const applyCustom = () => {
          if (!isPro()) {
            openProModal('custom');
            return;
          }
          state.settings.custom = sanitizeCustom({ bg: $('#cBg', m).value, accent: $('#cAccent', m).value, stamp: $('#cStamp', m).value });
          state.settings.theme = 'custom';
          save();
          applyTheme();
          renderCards();
          updateSelected();
        };
        ['#cBg', '#cAccent', '#cStamp'].forEach((sel) => $(sel, m).addEventListener('input', applyCustom));
        $('#cReset', m).addEventListener('click', () => {
          if (!isPro()) {
            openProModal('custom');
            return;
          }
          state.settings.custom = sanitizeCustom();
          $('#cBg', m).value = DEFAULT_CUSTOM.bg;
          $('#cAccent', m).value = DEFAULT_CUSTOM.accent;
          $('#cStamp', m).value = DEFAULT_CUSTOM.stamp;
          if (state.settings.theme === 'custom') {
            applyTheme();
            renderCards();
          }
          save();
        });
        const lock = $('#cLock', m);
        if (lock) lock.addEventListener('click', () => openProModal('custom'));
        $('#hapticToggle', m).addEventListener('change', (e) => {
          state.settings.haptics = e.target.checked;
          save();
          if (e.target.checked) buzz(HAPTIC_PUNCH);
        });
      }
    );
  }

  /* ------------------------------------------------------------------ */
  /* Event wiring                                                        */
  /* ------------------------------------------------------------------ */
  const cardList = $('#cardList');

  cardList.addEventListener('pointerdown', (e) => {
    const slot = e.target.closest ? e.target.closest('.slot') : null;
    if (slot && !slot.classList.contains('punched')) slot.classList.add('pressing');
  });
  const clearPressing = () => $$('.slot.pressing').forEach((s) => s.classList.remove('pressing'));
  document.addEventListener('pointerup', clearPressing);
  document.addEventListener('pointercancel', clearPressing);
  cardList.addEventListener('pointerout', (e) => {
    const slot = e.target.closest ? e.target.closest('.slot') : null;
    if (slot && !slot.contains(e.relatedTarget)) slot.classList.remove('pressing');
  });
  cardList.addEventListener('contextmenu', (e) => {
    if (e.target.closest && e.target.closest('.slot')) e.preventDefault();
  });

  cardList.addEventListener('click', (e) => {
    const tplBtn = e.target.closest('[data-tpl]');
    if (tplBtn) {
      const tpl = TEMPLATES[parseInt(tplBtn.dataset.tpl, 10)];
      if (tpl) createCard(tpl);
      return;
    }
    const wrap = e.target.closest('.card-wrap');
    if (!wrap) return;
    const cardId = wrap.dataset.id;
    const slot = e.target.closest('.slot');
    if (slot) {
      const rect = slot.getBoundingClientRect();
      const x = e.clientX || rect.left + rect.width / 2;
      const y = e.clientY || rect.top + rect.height / 2;
      punch(cardId, parseInt(slot.dataset.slot, 10), x, y);
      return;
    }
    const act = e.target.closest('[data-act]');
    if (!act) return;
    if (act.dataset.act === 'menu') openCardMenu(cardId);
    else if (act.dataset.act === 'claim') openCelebration(cardId);
  });

  $('#view-trophies').addEventListener('click', (e) => {
    const b = e.target.closest('[data-share-id]');
    if (!b) return;
    const entry = state.completed.find((c) => c.id === b.dataset.shareId);
    if (entry) openSharePreview(entry);
  });

  $('#newCardBtn').addEventListener('click', openNewCardModal);
  $('#undoBtn').addEventListener('click', undoLast);
  $('#themeBtn').addEventListener('click', openThemesModal);
  $('#proBtn').addEventListener('click', () => openProModal());
  $('#logoBtn').addEventListener('click', onLogoTap);
  $('#muteBtn').addEventListener('click', () => {
    state.settings.muted = !state.settings.muted;
    save();
    renderTop();
    if (!state.settings.muted) {
      const ctx = audio();
      if (ctx) tone(ctx, 'triangle', 660, ctx.currentTime, 0.12, 0.15, 0.004);
    }
    toast(state.settings.muted ? 'Sound off' : 'Sound on');
  });

  $$('.tab').forEach((b) => b.addEventListener('click', () => {
    currentTab = b.dataset.tab;
    renderTabs();
    renderUndo();
    window.scrollTo(0, 0);
  }));

  /* ------------------------------------------------------------------ */
  /* Boot                                                                */
  /* ------------------------------------------------------------------ */
  renderAll();

  if ('serviceWorker' in navigator && /^https?:$/.test(location.protocol)) {
    window.addEventListener('load', () => {
      navigator.serviceWorker.register('sw.js').catch(() => { /* offline cache is optional */ });
    });
  }
})();
