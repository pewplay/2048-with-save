/* 2048 with Save — PewPlay. Original code, MIT License.
   Zero-bar HUD: autosave panel top-left, big scoreboard top-centre,
   red fullscreen + pause/sound top-right, Undo/Save/Load by the board. */
(function () {
  'use strict';

  const GAME_ID = '2048-with-save';
  const SAVE_KEY = 'PewPlay2048';         // parola chiave del blocco di testo dentro il PNG salvato
  const N = 4;
  const SLIDE = window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 110;
  const MAX_TILE = 131072;

  const EDGE = 16, GAP = 14, TOOLS_H = 46, TOOLS_GAP = 12;

  const store = {
    get(k, d) { try { const v = localStorage.getItem(GAME_ID + ':' + k); return v === null ? d : JSON.parse(v); } catch (e) { return d; } },
    set(k, v) { try { localStorage.setItem(GAME_ID + ':' + k, JSON.stringify(v)); } catch (e) { /* storage bloccato */ } },
    del(k) { try { localStorage.removeItem(GAME_ID + ':' + k); } catch (e) { /* storage bloccato */ } }
  };

  // ── palette delle tessere (testo sempre ≥ 4.5:1 sul colore della tessera) ──
  const PAL = {
    light: {
      2: ['#fffaf0', '#2b3a34'], 4: ['#f6dfae', '#5c4210'], 8: ['#b9ecdf', '#0d4238'], 16: ['#5fd0b8', '#073a31'],
      32: ['#178a7a', '#ffffff'], 64: ['#1f6fb2', '#ffffff'], 128: ['#2b4fa2', '#ffffff'], 256: ['#b9541a', '#ffffff'],
      512: ['#b03a5b', '#ffffff'], 1024: ['#c42f7d', '#ffffff'], 2048: ['#f4b63f', '#2d1c00'], big: ['#17352e', '#fffaf0'],
      board: '#c9dcc9', cell: '#aec9b2', bg: '#f3ecd9', text: '#17352e', text2: '#5d7268'
    },
    dark: {
      2: ['#3d5c52', '#f2f7f0'], 4: ['#7a6228', '#fff6dd'], 8: ['#276857', '#d8f7ef'], 16: ['#2f9e88', '#04201b'],
      32: ['#178a7a', '#ffffff'], 64: ['#1f6fb2', '#ffffff'], 128: ['#2b4fa2', '#ffffff'], 256: ['#b9541a', '#ffffff'],
      512: ['#b03a5b', '#ffffff'], 1024: ['#c42f7d', '#ffffff'], 2048: ['#f4b63f', '#2d1c00'], big: ['#fffaf0', '#17352e'],
      board: '#103a32', cell: '#1a4a40', bg: '#0b2e28', text: '#fffaf0', text2: '#c4d8cf'
    }
  };
  const theme = () => (window.PewPlayTheme && PewPlayTheme.get() === 'light' ? 'light' : 'dark');
  const look = v => PAL[theme()][v > 2048 ? 'big' : v];

  // ── elementi ──
  const $ = id => document.getElementById(id);
  const app = $('app'), boardEl = $('board'), cellsEl = $('cells'), tilesEl = $('tiles'), dropEl = $('drop');
  const modeNameEl = $('hud-mode-name'), modeSubEl = $('hud-mode-sub');
  const scoreEl = $('score'), bestEl = $('best'), toolsEl = $('tools');
  const btnUndo = $('btn-undo'), btnSave = $('btn-save'), btnLoad = $('btn-load'), btnPause = $('btn-pause'), btnSound = $('btn-sound'), btnFs = $('btn-fullscreen');
  const startEl = $('start'), overlay = $('overlay'), ovTitle = $('ov-title'), ovText = $('ov-text'), actionsEl = $('actions');
  const toastEl = $('toast'), fileEl = $('file'), recordEl = $('record'), srStatus = $('sr-status');
  const announce = msg => { srStatus.textContent = ''; requestAnimationFrame(() => { srStatus.textContent = msg; }); };

  // ── stato ──
  let cells = new Array(N * N).fill(null);   // {id, v}
  let nextId = 1;
  let score = 0, moves = 0, won = false;
  let best = Number(store.get('best', 0)) || 0;
  let undoSnap = null;
  let state = 'menu';                         // menu | playing | paused | won | over
  let soundOn = store.get('sound', true) !== false;
  let panelPrimary = null, panelPrimaryEl = null;
  const els = new Map();
  let dying = [], dyingTimer = 0;
  let geo = { B: 300, g: 10, cs: 62 };

  // ── regole ──
  function lineIdx(dir, k) {                  // 0 su, 1 destra, 2 giù, 3 sinistra: indici dal bordo verso cui si scorre
    const out = [];
    for (let j = 0; j < N; j++) {
      let r, c;
      if (dir === 0) { c = k; r = j; } else if (dir === 2) { c = k; r = N - 1 - j; }
      else if (dir === 3) { r = k; c = j; } else { r = k; c = N - 1 - j; }
      out.push(r * N + c);
    }
    return out;
  }
  function freeIdx() { const f = []; for (let i = 0; i < N * N; i++) if (!cells[i]) f.push(i); return f; }
  function addRandom() {
    const f = freeIdx();
    if (!f.length) return null;
    const at = f[Math.floor(Math.random() * f.length)];
    const tile = { id: nextId++, v: Math.random() < 0.9 ? 2 : 4 };
    cells[at] = tile;
    return { tile, at };
  }
  function canMove() {
    for (let i = 0; i < N * N; i++) {
      const t = cells[i];
      if (!t) return true;
      const r = Math.floor(i / N), c = i % N;
      if (c < N - 1 && cells[i + 1] && cells[i + 1].v === t.v) return true;
      if (r < N - 1 && cells[i + N] && cells[i + N].v === t.v) return true;
    }
    return false;
  }
  const values = () => cells.map(t => (t ? t.v : 0));
  const maxTile = () => Math.max(0, ...values());
  const snapshot = () => ({ cells: values(), score, moves, won });
  function fromValues(vals) { cells = vals.map(v => (v ? { id: nextId++, v } : null)); }

  function doMove(dir) {
    if (state !== 'playing') return;
    settle();
    const before = snapshot();
    const next = new Array(N * N).fill(null);
    const slides = [], births = [], dead = [];
    let gained = 0, changed = false, top = 0; const mergedVals = [];
    for (let k = 0; k < N; k++) {
      const idx = lineIdx(dir, k);
      const list = idx.map(i => cells[i]).filter(Boolean);
      let p = 0;
      for (let q = 0; q < list.length; q++, p++) {
        const t = list[q], to = idx[p];
        const u = list[q + 1];
        if (u && u.v === t.v && t.v < MAX_TILE) {
          const m = { id: nextId++, v: t.v * 2 };
          next[to] = m;
          slides.push({ id: t.id, to }, { id: u.id, to });
          dead.push(t.id, u.id);
          births.push({ tile: m, at: to, kind: 'merge' });
          gained += m.v; top = Math.max(top, m.v); mergedVals.push(m.v);
          changed = true;
          q++;
        } else {
          next[to] = t;
          slides.push({ id: t.id, to });
          if (cells[to] !== t) changed = true;
        }
      }
    }
    if (!changed) { nudge(dir); announce('No tiles can slide ' + ['up','right','down','left'][dir] + '.'); return; }
    cells = next;
    score += gained;
    moves++;
    undoSnap = before;
    const sp = addRandom();
    if (sp) births.push({ tile: sp.tile, at: sp.at, kind: 'spawn' });
    animate(slides, dead, births);
    if (gained) { sfx.merge(top); showGain(gained); } else sfx.slide();
    updateHud();
    if (!won && top >= 2048) {
      won = true;
      state = 'won';
      persist();
      setTimeout(showWin, SLIDE + 260);
      return;
    }
    if (!canMove()) {
      state = 'over';
      persist();
      setTimeout(showOver, SLIDE + 320);
      return;
    }
    announce(mergedVals.length
      ? 'Merged ' + mergedVals.join(' and ') + '. Score ' + score.toLocaleString('en-US') + ', largest tile ' + maxTile() + '. Game saved.'
      : 'Slid ' + ['up','right','down','left'][dir] + '. Score ' + score.toLocaleString('en-US') + ', largest tile ' + maxTile() + '. Game saved.');
    persist();
  }

  function newGame() {
    settle();
    cells = new Array(N * N).fill(null);
    score = 0; moves = 0; won = false; undoSnap = null;
    addRandom(); addRandom();
    rebuild('spawn');
    updateHud();
    state = 'playing';
    persist();
    hideAll();
    announce('New game. Two tiles on the board. Slide with the arrow keys, W A S D, or a swipe. Your game saves itself after every move.');
  }
  function undo() {
    if (!undoSnap || (state !== 'playing' && state !== 'over')) return;
    settle();
    const s = undoSnap;
    undoSnap = null;
    fromValues(s.cells);
    score = s.score; moves = s.moves; won = s.won;
    rebuild(null);
    updateHud();
    state = 'playing';
    persist();
    hideAll();
    sfx.undo();
    announce('Move undone. Score ' + score.toLocaleString('en-US') + ', largest tile ' + maxTile() + '.');
  }

  // ── salvataggio automatico ──
  function persist() {
    store.set('game', { v: 1, cells: values(), score, moves, won, over: state === 'over', undo: undoSnap });
    if (score > best) { best = score; store.set('best', best); }
  }
  function validState(o) {
    if (!o || !Array.isArray(o.cells) || o.cells.length !== N * N) return false;
    for (const v of o.cells) if (!(v === 0 || (Number.isInteger(v) && v >= 2 && v <= MAX_TILE && (v & (v - 1)) === 0))) return false;
    return Number.isInteger(o.score) && o.score >= 0 && o.score < 1e10;
  }
  function savedGame() {
    const g = store.get('game', null);
    return validState(g) && !g.over && g.cells.some(Boolean) ? g : null;
  }
  function resumeSaved() {
    const g = savedGame();
    if (!g) { newGame(); return; }
    settle();
    fromValues(g.cells);
    score = g.score; moves = Number(g.moves) || 0; won = !!g.won;
    undoSnap = validState(g.undo) ? { cells: g.undo.cells, score: g.undo.score, moves: Number(g.undo.moves) || 0, won: !!g.undo.won } : null;
    rebuild('spawn');
    updateHud();
    state = 'playing';
    hideAll();
    announce('Continued your saved game. Score ' + score.toLocaleString('en-US') + ', largest tile ' + maxTile() + '.');
    if (!canMove()) { state = 'over'; persist(); setTimeout(showOver, 300); }
  }

  // ── disegno del tabellone (DOM) ──
  function pos(i) { return { x: geo.g + (i % N) * (geo.cs + geo.g), y: geo.g + Math.floor(i / N) * (geo.cs + geo.g) }; }
  function place(el, at) { const p = pos(at); el.style.transform = 'translate(' + p.x + 'px,' + p.y + 'px)'; }
  function paint(el, v) {
    const c = look(v);
    el.style.background = c[0];
    el.style.color = c[1];
    el.textContent = v;
    const d = String(v).length;
    el.className = el.className.replace(/\bd\d\b/g, '').trim() + (d >= 3 ? ' d' + d : '');
  }
  function makeTile(t, at, kind) {
    const el = document.createElement('div');
    el.className = 'tile' + (kind ? ' ' + kind : '');
    paint(el, t.v);
    place(el, at);
    tilesEl.appendChild(el);
    els.set(t.id, el);
    if (kind) el.addEventListener('animationend', () => el.classList.remove(kind), { once: true });
    return el;
  }
  function rebuild(kind) {
    tilesEl.textContent = '';
    els.clear();
    tilesEl.classList.add('still');
    cells.forEach((t, i) => { if (t) makeTile(t, i, kind); });
    void tilesEl.offsetWidth;
    tilesEl.classList.remove('still');
  }
  function animate(slides, dead, births) {
    for (const s of slides) { const el = els.get(s.id); if (el) place(el, s.to); }
    for (const id of dead) { const el = els.get(id); if (el) { dying.push(el); els.delete(id); } }
    for (const b of births) makeTile(b.tile, b.at, b.kind);
    clearTimeout(dyingTimer);
    dyingTimer = setTimeout(settle, SLIDE + 10);
  }
  function settle() {
    clearTimeout(dyingTimer);
    for (const el of dying) el.remove();
    dying = [];
  }
  function nudge(dir) {                       // mossa impossibile: piccolo scatto del tabellone
    const dx = dir === 1 ? 4 : dir === 3 ? -4 : 0, dy = dir === 2 ? 4 : dir === 0 ? -4 : 0;
    if (!boardEl.animate || !SLIDE) return;
    boardEl.animate([{ translate: '0 0' }, { translate: dx + 'px ' + dy + 'px' }, { translate: '0 0' }], { duration: 140, easing: 'ease-out' });
  }
  function repaintTiles() { cells.forEach(t => { if (t && els.get(t.id)) paint(els.get(t.id), t.v); }); }

  function updateMode() {
    modeNameEl.textContent = won ? '2048 reached' : 'Autosave on';
    modeSubEl.textContent = 'Largest tile ' + maxTile().toLocaleString('en-US') + ' · ' + moves + (moves === 1 ? ' move' : ' moves');
  }
  function updateHud() {
    if (score > best) { best = score; store.set('best', best); }
    scoreEl.textContent = score.toLocaleString('en-US');
    bestEl.textContent = best.toLocaleString('en-US');
    btnUndo.disabled = !undoSnap;
    updateMode();
  }
  function showGain(n) {
    const g = document.createElement('span');
    g.className = 'gain';
    g.textContent = '+' + n;
    scoreEl.parentNode.appendChild(g);
    g.addEventListener('animationend', () => g.remove());
    setTimeout(() => g.remove(), 900);
  }

  // ── impaginazione: HUD in alto, tabellone centrato, strumenti sotto (a lato in orizzontale basso) ──
  const safeProbe = document.createElement('div');
  safeProbe.style.cssText = 'position:fixed;visibility:hidden;pointer-events:none;padding:env(safe-area-inset-top) env(safe-area-inset-right) env(safe-area-inset-bottom) env(safe-area-inset-left)';
  document.body.appendChild(safeProbe);
  function safe() {
    const s = getComputedStyle(safeProbe);
    return { t: parseFloat(s.paddingTop) || 0, r: parseFloat(s.paddingRight) || 0, b: parseFloat(s.paddingBottom) || 0, l: parseFloat(s.paddingLeft) || 0 };
  }
  function layout() {
    const W = app.clientWidth, H = app.clientHeight, s = safe();
    const portrait = W <= 640;
    const lowLand = !portrait && H <= 520;
    let B, bx, by;
    if (lowLand) {
      // phone landscape: compact HUD row on top, tools down the right side
      const topZone = 12 + s.t + 56 + 12;
      const toolsW = 118;
      B = Math.floor(Math.min(620, H - topZone - EDGE - s.b, W - toolsW - 64 - s.l - s.r));
      B = Math.max(160, B);
      const areaW = W - toolsW - 40 - s.r;
      bx = Math.round(s.l + Math.max(EDGE, (areaW - B) / 2));
      by = Math.round(topZone + Math.max(0, (H - topZone - EDGE - s.b - B) / 2));
      toolsEl.classList.add('side');
      toolsEl.style.width = toolsW + 'px';
      toolsEl.style.left = (W - 22 - s.r - toolsW) + 'px';
      toolsEl.style.top = Math.round(by + B / 2 - (TOOLS_H * 3 + 16) / 2) + 'px';
      for (const b of toolsEl.children) { b.style.flex = 'none'; b.style.width = toolsW + 'px'; }
    } else {
      // desktop/tablet: one HUD row; portrait phone: mode+buttons, then scoreboard
      const topZone = portrait ? 66 + s.t + 72 + 14 : 18 + s.t + 82 + 16;
      B = Math.floor(Math.min(620, W - 2 * EDGE - s.l - s.r, H - topZone - TOOLS_GAP - TOOLS_H - 20 - s.b));
      B = Math.max(160, B);
      bx = Math.round(EDGE + s.l + (W - 2 * EDGE - s.l - s.r - B) / 2);
      toolsEl.classList.remove('side');
      const tw = Math.min(B, 440);
      toolsEl.style.width = tw + 'px';
      toolsEl.style.left = Math.round(bx + (B - tw) / 2) + 'px';
      if (portrait) {
        // tools anchored to the bottom, board centred in the space above
        const toolsTop = H - 20 - s.b - TOOLS_H;
        by = Math.round(topZone + Math.max(0, (toolsTop - TOOLS_GAP - topZone - B) / 2));
        toolsEl.style.top = toolsTop + 'px';
      } else {
        const blockH = B + TOOLS_GAP + TOOLS_H;
        by = Math.round(topZone + Math.max(0, (H - topZone - 20 - s.b - blockH) / 2));
        toolsEl.style.top = (by + B + TOOLS_GAP) + 'px';
      }
      for (const b of toolsEl.children) { b.style.flex = '1 1 0'; b.style.width = ''; }
    }
    const g = Math.max(6, Math.round(B * 0.03));
    geo = { B, g, cs: (B - (N + 1) * g) / N };
    boardEl.style.width = boardEl.style.height = B + 'px';
    boardEl.style.left = bx + 'px';
    boardEl.style.top = by + 'px';
    boardEl.style.setProperty('--cell-size', geo.cs + 'px');
    boardEl.style.setProperty('--radius', Math.max(6, Math.round(geo.cs * 0.12)) + 'px');
    boardEl.style.borderRadius = Math.max(10, Math.round(geo.cs * 0.12) + g) + 'px';
    toastEl.style.top = (by + B - 72) + 'px';
    toastEl.style.left = (bx + 12) + 'px';
    toastEl.style.width = (B - 24) + 'px';
    // celle vuote e tessere
    cellsEl.textContent = '';
    for (let i = 0; i < N * N; i++) {
      const c = document.createElement('div');
      c.className = 'cell';
      const p = pos(i);
      c.style.left = p.x + 'px'; c.style.top = p.y + 'px';
      cellsEl.appendChild(c);
    }
    tilesEl.classList.add('still');
    cells.forEach((t, i) => { const el = t && els.get(t.id); if (el) place(el, i); });
    void tilesEl.offsetWidth;
    tilesEl.classList.remove('still');
  }

  // ── salvataggio su file: un'immagine PNG del tabellone con la partita dentro (blocco tEXt) ──
  const CRC_TABLE = (() => {
    const t = new Uint32Array(256);
    for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; }
    return t;
  })();
  function crc32(bytes) { let c = 0xffffffff; for (let i = 0; i < bytes.length; i++) c = CRC_TABLE[(c ^ bytes[i]) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; }
  const ascii = s => { const a = new Uint8Array(s.length); for (let i = 0; i < s.length; i++) a[i] = s.charCodeAt(i) & 255; return a; };
  const PNG_SIG = [137, 80, 78, 71, 13, 10, 26, 10];
  function chunks(png, fn) {
    const dv = new DataView(png.buffer, png.byteOffset, png.byteLength);
    for (let i = 0; i < 8; i++) if (png[i] !== PNG_SIG[i]) return false;
    let p = 8;
    while (p + 12 <= png.length) {
      const len = dv.getUint32(p);
      const type = String.fromCharCode(png[p + 4], png[p + 5], png[p + 6], png[p + 7]);
      if (p + 12 + len > png.length) return false;
      if (fn(type, p, len) === false) return true;
      p += 12 + len;
    }
    return true;
  }
  function withText(png, keyword, text) {
    const data = ascii(keyword + '\0' + text);
    const chunk = new Uint8Array(12 + data.length);
    const dv = new DataView(chunk.buffer);
    dv.setUint32(0, data.length);
    chunk.set(ascii('tEXt'), 4);
    chunk.set(data, 8);
    dv.setUint32(8 + data.length, crc32(chunk.subarray(4, 8 + data.length)));
    let at = -1;
    chunks(png, (type, p) => { if (type === 'IEND') { at = p; return false; } });
    if (at < 0) return null;
    const out = new Uint8Array(png.length + chunk.length);
    out.set(png.subarray(0, at), 0);
    out.set(chunk, at);
    out.set(png.subarray(at), at + chunk.length);
    return out;
  }
  function readText(png, keyword) {
    let found = null;
    chunks(png, (type, p, len) => {
      if (type !== 'tEXt') return;
      let s = '';
      for (let i = 0; i < len; i++) s += String.fromCharCode(png[p + 8 + i]);
      const z = s.indexOf('\0');
      if (z > 0 && s.slice(0, z) === keyword) { found = s.slice(z + 1); return false; }
    });
    return found;
  }
  function roundRect(ctx, x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
  }
  function drawPicture() {
    const P = PAL[theme()], W = 560, H = 660, pad = 28, B = W - pad * 2, g = 14, cs = (B - 5 * g) / 4;
    const cv = document.createElement('canvas');
    cv.width = W; cv.height = H;
    const ctx = cv.getContext('2d');
    ctx.fillStyle = P.bg; ctx.fillRect(0, 0, W, H);
    ctx.textBaseline = 'middle';
    ctx.fillStyle = P.text; ctx.textAlign = 'left';
    ctx.font = '800 30px system-ui, -apple-system, "Segoe UI", Roboto, sans-serif';
    ctx.fillText('2048 with Save', pad, 52);
    ctx.textAlign = 'right';
    ctx.font = '700 15px system-ui, -apple-system, "Segoe UI", Roboto, sans-serif';
    ctx.fillStyle = P.text2; ctx.fillText('SCORE', W - pad, 38);
    ctx.font = '800 24px system-ui, -apple-system, "Segoe UI", Roboto, sans-serif';
    ctx.fillStyle = P.text; ctx.fillText(score.toLocaleString('en-US'), W - pad, 64);
    const by = 100;
    ctx.fillStyle = P.board; roundRect(ctx, pad, by, B, B, 22); ctx.fill();
    ctx.textAlign = 'center';
    for (let i = 0; i < N * N; i++) {
      const x = pad + g + (i % N) * (cs + g), y = by + g + Math.floor(i / N) * (cs + g), t = cells[i];
      const c = t ? look(t.v) : [P.cell];
      ctx.fillStyle = c[0]; roundRect(ctx, x, y, cs, cs, 12); ctx.fill();
      if (t) {
        const d = String(t.v).length;
        ctx.fillStyle = c[1];
        ctx.font = '800 ' + Math.round(cs * (d <= 2 ? 0.42 : d === 3 ? 0.36 : d === 4 ? 0.29 : 0.23)) + 'px system-ui, -apple-system, "Segoe UI", Roboto, sans-serif';
        ctx.fillText(String(t.v), x + cs / 2, y + cs / 2 + 2);
      }
    }
    return cv;
  }
  function saveFile() {
    if (state === 'menu') return;
    const cv = drawPicture();
    const data = JSON.stringify({ app: GAME_ID, v: 1, cells: values(), score, moves, won, at: new Date().toISOString().slice(0, 10) });
    const name = '2048-save-' + score + '.png';
    cv.toBlob(blob => {
      if (!blob) { toast('Sorry, this browser could not make the picture.'); return; }
      blob.arrayBuffer().then(buf => {
        const out = withText(new Uint8Array(buf), SAVE_KEY, data);
        if (!out) { toast('Sorry, this browser could not make the picture.'); return; }
        const url = URL.createObjectURL(new Blob([out], { type: 'image/png' }));
        const a = document.createElement('a');
        a.href = url; a.download = name;
        document.body.appendChild(a); a.click(); a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 5000);
        sfx.save();
        toast('Saved ' + name + '. Load it any time to continue.');
      });
    }, 'image/png');
  }
  let openingFile = false;
  function openFile() { openingFile = true; fileEl.value = ''; fileEl.click(); setTimeout(() => { openingFile = false; }, 60000); }
  function loadFile(file) {
    if (!file) return;
    file.arrayBuffer().then(buf => {
      let o = null;
      try { const txt = readText(new Uint8Array(buf), SAVE_KEY); o = txt && JSON.parse(txt); } catch (e) { o = null; }
      if (!o || o.app !== GAME_ID || !validState(o)) { toast('This file is not a 2048 with Save picture.'); sfx.bump(); return; }
      settle();
      fromValues(o.cells);
      score = o.score; moves = Number(o.moves) || 0; won = !!o.won || o.cells.some(v => v >= 2048);
      undoSnap = null;
      rebuild('spawn');
      updateHud();
      state = 'playing';
      hideAll();
      persist();
      sfx.save();
      toast('Game loaded. Score ' + score.toLocaleString('en-US') + '.');
      if (!canMove()) { state = 'over'; persist(); setTimeout(showOver, 400); }
    }).catch(() => toast('Could not read that file.'));
  }

  let toastTimer = 0;
  function toast(msg) {
    toastEl.textContent = msg;
    toastEl.classList.remove('hidden');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => toastEl.classList.add('hidden'), 3200);
  }

  // ── audio (WebAudio, parte dopo il primo tocco) ──
  let ac = null;
  function audio() {
    if (!ac) { try { ac = new (window.AudioContext || window.webkitAudioContext)(); } catch (e) { ac = null; } }
    if (ac && ac.state === 'suspended') ac.resume().catch(() => {});
  }
  function tone(f, d, type, vol, when, to) {
    if (!soundOn || !ac) return;
    const t = ac.currentTime + (when || 0);
    const o = ac.createOscillator(), gn = ac.createGain();
    o.type = type || 'sine';
    o.frequency.setValueAtTime(f, t);
    if (to) o.frequency.exponentialRampToValueAtTime(to, t + d);
    gn.gain.setValueAtTime(0.0001, t);
    gn.gain.exponentialRampToValueAtTime(vol || 0.06, t + 0.01);
    gn.gain.exponentialRampToValueAtTime(0.0001, t + d);
    o.connect(gn); gn.connect(ac.destination);
    o.start(t); o.stop(t + d + 0.03);
  }
  const sfx = {
    slide() { tone(260, 0.07, 'triangle', 0.035, 0, 200); },
    merge(v) { const f = 280 * Math.pow(1.09, Math.log2(v)); tone(f, 0.12, 'triangle', 0.07); tone(f * 1.5, 0.1, 'sine', 0.03, 0.04); },
    bump() { tone(140, 0.12, 'sine', 0.05, 0, 110); },
    click() { tone(620, 0.04, 'sine', 0.03); },
    undo() { tone(420, 0.08, 'triangle', 0.04, 0, 300); },
    save() { tone(520, 0.07, 'sine', 0.05); tone(780, 0.1, 'sine', 0.05, 0.07); },
    win() { [523, 659, 784, 1047].forEach((f, i) => tone(f, 0.22, 'triangle', 0.07, i * 0.09)); },
    over() { [392, 330, 262].forEach((f, i) => tone(f, 0.25, 'sine', 0.06, i * 0.12)); }
  };
  let soundReady = false;
  function setSound(on) {
    soundOn = on; store.set('sound', on);
    if (soundReady) announce(on ? 'Sound on.' : 'Sound off.');
    btnSound.setAttribute('aria-pressed', String(on));
    btnSound.setAttribute('aria-label', on ? 'Sound on' : 'Sound off');
  }

  // ── pannelli: inizio, pausa, vittoria, fine ──
  function showPanel(eyebrow, text, buttons) {
    ovTitle.textContent = eyebrow;
    ovText.textContent = text;
    actionsEl.textContent = '';
    panelPrimary = null; panelPrimaryEl = null;
    buttons.forEach(b => {
      const el = document.createElement('button');
      el.type = 'button';
      el.className = 'pp-btn' + (b.primary ? ' primary' : '');
      el.textContent = b.label;
      press(el, b.fn);
      if (b.primary) { panelPrimary = b.fn; panelPrimaryEl = el; }
      actionsEl.appendChild(el);
    });
    overlay.classList.remove('hidden');
    if (panelPrimaryEl) panelPrimaryEl.focus();
  }
  function hideAll() { overlay.classList.add('hidden'); startEl.classList.add('hidden'); }
  function pause() {
    if (state !== 'playing') return;
    state = 'paused';
    announce('Paused. Score ' + score.toLocaleString('en-US') + '. Your game is saved on this device.');
    showPanel('Paused', 'Score ' + score.toLocaleString('en-US') + '. Your game is saved on this device.', [
      { label: 'Resume', primary: true, fn: resume },
      { label: 'New game', fn: newGame },
      { label: 'Main menu', fn: openMenu }
    ]);
  }
  function resume() { if (state === 'paused') { state = 'playing'; hideAll(); announce('Resumed. Score ' + score.toLocaleString('en-US') + ', largest tile ' + maxTile() + '.'); } }
  function showWin() {
    if (state !== 'won') return;
    sfx.win();
    announce('You win. You built the 2048 tile in ' + moves + ' moves. Score ' + score.toLocaleString('en-US') + '.');
    showPanel('You win', 'You built the 2048 tile in ' + moves + ' moves. Keep going for a bigger score, or keep this board as a picture.', [
      { label: 'Keep going', primary: true, fn: () => { state = 'playing'; hideAll(); } },
      { label: 'Save picture', fn: saveFile },
      { label: 'Main menu', fn: () => { state = 'playing'; openMenu(); } }
    ]);
  }
  function showOver() {
    if (state !== 'over') return;
    sfx.over();
    announce('No moves left. Final score ' + score.toLocaleString('en-US') + '.');
    const rec = score > 0 && score >= best ? ' New best!' : ' Best ' + best.toLocaleString('en-US') + '.';
    const list = [{ label: 'Play again', primary: true, fn: newGame }];
    if (undoSnap) list.push({ label: 'Undo last move', fn: undo });
    list.push({ label: 'Save picture', fn: saveFile }, { label: 'Main menu', fn: openMenu });
    showPanel('Game over', 'No moves left. Score ' + score.toLocaleString('en-US') + '.' + rec, list);
  }
  function openMenu() {
    if (state === 'playing' || state === 'paused' || state === 'won') persist();
    state = 'menu';
    overlay.classList.add('hidden');
    const g = savedGame();
    $('card-continue').classList.toggle('hidden', !g);
    if (g) {
      const top = Math.max(...g.cells);
      $('continue-text').textContent = 'Score ' + g.score.toLocaleString('en-US') + ' · best tile ' + top + '. Pick up where you left off.';
      $('new-text').textContent = 'Start over on a fresh 4×4 board. It replaces the game above.';
    } else {
      $('new-text').textContent = 'A fresh 4×4 board. Your game saves itself after every move.';
    }
    drawArts();
    recordEl.textContent = best ? 'Best score: ' + best.toLocaleString('en-US') : '';
    startEl.classList.remove('hidden');
    startEl.scrollTop = 0;
    announce('Main menu.' + (g ? ' Continue your saved game, score ' + g.score.toLocaleString('en-US') + ', best tile ' + Math.max(...g.cells) + '.' : '') + (best ? ' Best score ' + best.toLocaleString('en-US') + '.' : ''));
  }

  // ── disegnini delle schede (SVG, colori del tema) ──
  function miniBoard(vals, x, y, size, numbers) {
    const P = PAL[theme()], g = size * 0.045, cs = (size - 5 * g) / 4;
    let s = '<rect x="' + x + '" y="' + y + '" width="' + size + '" height="' + size + '" rx="' + (size * 0.09).toFixed(1) + '" fill="' + P.board + '"/>';
    vals.forEach((v, i) => {
      const cx = x + g + (i % 4) * (cs + g), cy = y + g + Math.floor(i / 4) * (cs + g);
      const c = v ? look(v) : [P.cell];
      s += '<rect x="' + cx.toFixed(1) + '" y="' + cy.toFixed(1) + '" width="' + cs.toFixed(1) + '" height="' + cs.toFixed(1) + '" rx="' + (cs * 0.16).toFixed(1) + '" fill="' + c[0] + '"/>';
      if (v && numbers) {
        const d = String(v).length, fs = cs * (d <= 2 ? 0.5 : d === 3 ? 0.4 : 0.3);
        s += '<text x="' + (cx + cs / 2).toFixed(1) + '" y="' + (cy + cs / 2 + fs * 0.36).toFixed(1) + '" text-anchor="middle" font-family="system-ui,sans-serif" font-weight="800" font-size="' + fs.toFixed(1) + '" fill="' + c[1] + '">' + v + '</text>';
      }
    });
    return s;
  }
  function drawArts() {
    const P = PAL[theme()];
    const g = savedGame();
    if (g) $('art-continue').innerHTML = miniBoard(g.cells, 39, 4, 82, true);
    $('art-new').innerHTML = miniBoard([0, 0, 0, 0, 0, 2, 0, 0, 0, 0, 0, 0, 0, 0, 2, 0], 39, 4, 82, true);
    $('art-load').innerHTML =
      '<g transform="rotate(-6 48 45)"><rect x="18" y="14" width="60" height="62" rx="8" fill="' + P.bg + '" stroke="' + P.cell + '" stroke-width="2"/>' +
      miniBoard([2, 4, 8, 0, 16, 32, 0, 0, 64, 0, 0, 0, 0, 0, 0, 2], 26, 24, 44, false) + '</g>' +
      '<path d="M86 45h16m-6-6 6 6-6 6" fill="none" stroke="#147a6b" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/>' +
      miniBoard([2, 4, 8, 0, 16, 32, 0, 0, 64, 0, 0, 0, 0, 0, 0, 2], 108, 23, 44, false);
  }

  // ── comandi ──
  const KEYS = { ArrowUp: 0, KeyW: 0, ArrowRight: 1, KeyD: 1, ArrowDown: 2, KeyS: 2, ArrowLeft: 3, KeyA: 3 };
  document.addEventListener('keydown', e => {
    const onButton = e.target && e.target.tagName === 'BUTTON';
    if (e.code === 'Escape' && fsElement()) return; // Esc esce dal fullscreen, niente pausa
    if (e.code === 'KeyM' && !e.ctrlKey && !e.metaKey && !e.altKey && !e.repeat) { setSound(!soundOn); return; }
    if (!startEl.classList.contains('hidden')) return;          // schermata iniziale: tastiera ai pulsanti
    if ((e.code === 'Escape' || e.code === 'KeyP') && !e.repeat) {
      e.preventDefault();
      if (state === 'playing') pause(); else if (state === 'paused') resume();
      return;
    }
    if (!overlay.classList.contains('hidden')) {
      if ((e.code === 'Enter' || e.code === 'Space') && !onButton && !e.repeat) { e.preventDefault(); if (panelPrimary) panelPrimary(); }
      return;
    }
    if (e.code in KEYS || e.code === 'Space') e.preventDefault();
    if (onButton) e.target.blur();
    if (e.code in KEYS && !e.altKey && !e.ctrlKey && !e.metaKey) { audio(); doMove(KEYS[e.code]); return; }
    if ((e.code === 'KeyZ' && (e.ctrlKey || e.metaKey)) || e.code === 'KeyU' || e.code === 'Backspace') { e.preventDefault(); undo(); }
  });

  // swipe o trascinamento con il mouse, ovunque tranne sui pulsanti
  let swipe = null;
  app.addEventListener('pointerdown', e => {
    audio();
    if (state !== 'playing' || e.target.closest('button, .pp-start, .pp-overlay')) return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    swipe = { id: e.pointerId, x: e.clientX, y: e.clientY, done: false };
    try { app.setPointerCapture(e.pointerId); } catch (err) { /* ignora */ }
  });
  function swipeCheck(e, min) {
    if (!swipe || swipe.id !== e.pointerId || swipe.done) return;
    const dx = e.clientX - swipe.x, dy = e.clientY - swipe.y;
    if (Math.max(Math.abs(dx), Math.abs(dy)) < min) return;
    swipe.done = true;
    doMove(Math.abs(dx) > Math.abs(dy) ? (dx > 0 ? 1 : 3) : (dy > 0 ? 2 : 0));
  }
  app.addEventListener('pointermove', e => swipeCheck(e, 34));
  app.addEventListener('pointerup', e => { swipeCheck(e, 18); swipe = null; });
  app.addEventListener('pointercancel', () => { swipe = null; });
  app.addEventListener('contextmenu', e => e.preventDefault());

  function press(btn, fn) { btn.addEventListener('click', e => { audio(); sfx.click(); btn.blur(); fn(e); }); }
  press($('btn-continue'), resumeSaved);
  press($('btn-new'), newGame);
  press($('btn-open'), openFile);
  press(btnUndo, undo);
  press(btnSave, saveFile);
  press(btnLoad, openFile);
  press(btnPause, () => { if (state === 'playing') pause(); else if (state === 'paused') resume(); });
  press(btnSound, () => setSound(!soundOn));

  // ── fullscreen: pulsante rosso dentro il gioco, anche in menu ──
  // Safari iPhone non ha il fullscreen degli elementi: pulsante nascosto.
  // Se la richiesta viene rifiutata (iframe senza allowfullscreen) si nasconde.
  function fsElement() { return document.fullscreenElement || document.webkitFullscreenElement || null; }
  function fsSupported() {
    const el = document.documentElement;
    return !!((document.fullscreenEnabled || document.webkitFullscreenEnabled) &&
              (el.requestFullscreen || el.webkitRequestFullscreen));
  }
  let fsChangingUntil = 0;
  function syncFs() {
    fsChangingUntil = Date.now() + 800;   // il blur del cambio fullscreen non deve mettere in pausa
    btnFs.setAttribute('aria-label', fsElement() ? 'Exit fullscreen' : 'Enter fullscreen');
    layout();
  }
  if (!fsSupported()) btnFs.classList.add('hidden');
  document.addEventListener('fullscreenchange', syncFs);
  document.addEventListener('webkitfullscreenchange', syncFs);
  press(btnFs, () => {
    fsChangingUntil = Date.now() + 800;
    try {
      let pr;
      if (fsElement()) pr = document.exitFullscreen ? document.exitFullscreen() : document.webkitExitFullscreen();
      else {
        const el = document.documentElement;
        pr = el.requestFullscreen ? el.requestFullscreen() : el.webkitRequestFullscreen();
      }
      if (pr && pr.catch) pr.catch(() => btnFs.classList.add('hidden'));
    } catch (err) { btnFs.classList.add('hidden'); }
  });
  for (const b of [btnPause, btnSound, btnFs]) b.addEventListener('pointerdown', e => e.stopPropagation());
  fileEl.addEventListener('change', () => { openingFile = false; loadFile(fileEl.files && fileEl.files[0]); });

  // trascina un file salvato sulla pagina per caricarlo
  let dragDepth = 0;
  const hasFiles = e => e.dataTransfer && Array.prototype.indexOf.call(e.dataTransfer.types || [], 'Files') >= 0;
  window.addEventListener('dragenter', e => { if (!hasFiles(e)) return; e.preventDefault(); dragDepth++; if (state !== 'menu') dropEl.classList.remove('hidden'); });
  window.addEventListener('dragover', e => { if (hasFiles(e)) e.preventDefault(); });
  window.addEventListener('dragleave', () => { if (--dragDepth <= 0) { dragDepth = 0; dropEl.classList.add('hidden'); } });
  window.addEventListener('drop', e => {
    if (!hasFiles(e)) return;
    e.preventDefault();
    dragDepth = 0;
    dropEl.classList.add('hidden');
    loadFile(e.dataTransfer.files[0]);
  });

  document.addEventListener('visibilitychange', () => { if (document.hidden) { if (state !== 'menu') persist(); pause(); } });
  window.addEventListener('blur', () => { if (!openingFile && Date.now() > fsChangingUntil) pause(); });
  window.addEventListener('focus', () => { setTimeout(() => { openingFile = false; }, 300); });
  window.addEventListener('pagehide', () => { if (state !== 'menu') persist(); });
  window.addEventListener('resize', layout);
  window.addEventListener('pewplay-theme', () => { repaintTiles(); if (state === 'menu') drawArts(); });

  // disposizioni deterministiche per screenshot e prove headless: non toccano record né salvataggio
  const ARRANGE = {
    1: { score: 1240, moves: 64, cells: [2,4,8,2, 4,16,32,4, 2,8,64,16, 0,4,128,256] },
    2: { score: 9860, moves: 212, cells: [2,4,8,16, 32,64,128,256, 512,256,128,64, 0,8,4,1024] },
    3: { score: 17420, moves: 301, cells: [1024,1024,4,2, 512,256,128,64, 32,16,8,4, 2,0,4,8] }
  };
  window.__2048WithSave = {
    arrange(n) {
      const a = ARRANGE[n]; if (!a) return false;
      settle(); fromValues(a.cells.slice());
      score = a.score; moves = a.moves; won = a.cells.some(v => v >= 2048); undoSnap = null;
      state = 'playing'; hideAll(); rebuild(null); layout();
      scoreEl.textContent = score.toLocaleString('en-US');
      bestEl.textContent = Math.max(best, score).toLocaleString('en-US');
      btnUndo.disabled = true;
      updateMode();
      return true;
    },
    state() {
      return { cells: values(), score, best, moves, state, won, soundOn, undo: !!undoSnap };
    }
  };

  // ── avvio ──
  setSound(soundOn); soundReady = true;
  layout();
  updateHud();
  openMenu();
})();
