// The three-layer card on a light table. Layers, bottom to top:
//   mine  · 我留下的画   (opaque paper)     both kept pictures, in their own slots
//   guess · 系统的猜测   (vellum)           the forecast sealed at the first-room confirmation
//   said  · 我听过的话   (tracing paper)    the first-room sentence and the compartment it pointed to
// All three share one geometry (two 2×2 plans in the same positions, registration marks, fixed text
// bands), so laying them on top of each other registers them exactly. Each layer is CREATED only when
// the visitor opens it: before trial.reveal() nothing about the forecast exists in the DOM.
// Interaction: drag a sheet aside or back (pointer), tap it, or use the layer buttons (keyboard).
import {SLOTS} from '../../core/stimuli.mjs';
import {UI, TILE} from '../copy.mjs';

export const LAYERS = Object.freeze(['mine', 'guess', 'said']);
const ASIDE_SCALE_WIDE = 0.3, ASIDE_SCALE_NARROW = 0.26;

function el(tag, cls, text) {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text !== undefined && text !== null) n.textContent = text;
  return n;
}

function buildPlan(room) {
  const root = el('div', `plan plan--${room.toLowerCase()}`);
  const label = el('p', 'plan-label', UI.roomName[room]);
  label.setAttribute('aria-hidden', 'true');
  const mini = el('div', 'mini');
  mini.setAttribute('aria-hidden', 'true');
  const cells = SLOTS.map((_, i) => {
    const c = el('span', 'mini-cell');
    c.dataset.slot = String(i);
    const pic = el('span', 'pic');
    c.append(pic);
    mini.append(c);
    return {c, pic};
  });
  root.append(label, mini);
  return {root, label, cells};
}

function buildSheet(name) {
  const root = el('article', `sheet sheet--${name}`);
  root.dataset.layer = name;
  const tab = el('h3', 'sheet-tab', UI.layerName[name] ?? '');
  tab.id = `sheet-${name}-title`;
  root.setAttribute('aria-labelledby', tab.id);
  const regs = ['tl', 'tr', 'bl', 'br'].map(c => {
    const r = el('span', `reg reg--${c}`);
    r.setAttribute('aria-hidden', 'true');
    return r;
  });
  const said = el('div', 'band band--said');
  const planA = buildPlan('A'), planB = buildPlan('B');
  const capA = el('p', 'cap cap--a'), capB = el('p', 'cap cap--b');
  const guess = el('div', 'band band--guess');
  root.append(tab, ...regs, said, planA.root, planB.root, capA, capB, guess);
  return {root, said, planA, planB, capA, capB, guess};
}

export function createCardTable({host, bar, scene, layout, isReduced, onUnsealRequest, onLayerChange}) {
  host.replaceChildren();
  bar.replaceChildren();
  const table = el('div', 'table');
  const spot = el('div', 'stack-spot');
  spot.setAttribute('aria-hidden', 'true');
  const ghost = buildSheet('ghost');
  ghost.root.classList.add('sheet--ghost');
  ghost.root.setAttribute('aria-hidden', 'true');
  ghost.root.removeAttribute('aria-labelledby');
  ghost.root.querySelector('.sheet-tab').textContent = '';

  const asideSlots = Object.fromEntries(LAYERS.map(n => {
    const slot = el('div', 'aside-slot');
    slot.dataset.layer = n;
    slot.setAttribute('aria-hidden', 'true');
    slot.append(el('span', 'aside-label', UI.layerName[n]));
    slot.hidden = true;
    return [n, slot];
  }));

  // Sealed card: a folded card with a wax seal. Pointer users can tap it; keyboard users use the
  // "拆开卡片" button in the text column (the seal is not a second tab stop).
  const envelope = el('div', 'envelope');
  envelope.setAttribute('aria-hidden', 'true');
  const envBack = el('div', 'env-back');
  const envCrease = el('span', 'env-crease');
  const envFlap = el('div', 'env-flap');
  const envSeal = el('span', 'env-seal', '封');
  const envNote = el('p', 'env-note');
  envelope.append(envBack, envCrease, envFlap, envSeal, envNote);
  envelope.addEventListener('click', () => { if (!envelope.classList.contains('is-open')) onUnsealRequest(); });

  table.append(spot, ...Object.values(asideSlots), ghost.root, envelope);
  host.append(table);

  const state = Object.fromEntries(LAYERS.map(n => [n, {revealed: false, on: true}]));
  const sheets = {};
  const buttons = {};
  const geom = {stack: {x: 0, y: 0, s: 1}, aside: {}, W: 0, H: 0};

  // Layer buttons (keyboard and screen reader route; also handy on touch).
  for (const n of LAYERS) {
    const b = el('button', 'layer-btn', UI.layerName[n]);
    b.type = 'button';
    b.dataset.layer = n;
    b.hidden = true;
    b.addEventListener('click', () => setLayer(n, !state[n].on));
    b.addEventListener('keydown', e => {
      if (e.key === 'ArrowRight') { e.preventDefault(); setLayer(n, false); }
      if (e.key === 'ArrowLeft') { e.preventDefault(); setLayer(n, true); }
    });
    buttons[n] = b;
    bar.append(b);
  }
  const allBtn = el('button', 'layer-btn layer-btn--all', UI.stackAll);
  allBtn.type = 'button';
  allBtn.hidden = true;
  allBtn.addEventListener('click', () => stackAll());
  bar.append(allBtn);

  function transformFor(p) { return `translate(${p.x}px, ${p.y}px) scale(${p.s})`; }
  function targetOf(n) { return state[n].on ? geom.stack : geom.aside[n]; }
  function place(n) { if (sheets[n]) sheets[n].root.style.transform = transformFor(targetOf(n)); }

  function measure() {
    const tw = table.clientWidth;
    if (!tw) return;
    const wide = tw >= 620;
    const pad = wide ? 28 : 12;
    const tabH = wide ? 34 : 30;
    const gap = wide ? 28 : 16;
    const labelH = 22;
    const k = wide ? ASIDE_SCALE_WIDE : ASIDE_SCALE_NARROW;
    const W = Math.floor(wide ? (tw - 2 * pad - gap) / (1 + k) : tw - 2 * pad);
    table.style.setProperty('--W', `${W}px`);
    const H = ghost.root.offsetHeight;
    const sw = W * k, sh = H * k;
    geom.W = W; geom.H = H;
    geom.stack = {x: pad, y: pad + tabH, s: 1};
    let height;
    if (wide) {
      const x = pad + W + gap;
      const rowGap = Math.max(12, (H - 3 * (sh + labelH)) / 2);
      LAYERS.forEach((n, i) => { geom.aside[n] = {x, y: pad + tabH + labelH + i * (sh + labelH + rowGap), s: k}; });
      height = pad + tabH + Math.max(H, 3 * (sh + labelH) + 2 * rowGap) + pad;
    } else {
      const gx = (W - 3 * sw) / 2;
      const y = pad + tabH + H + gap + labelH;
      LAYERS.forEach((n, i) => { geom.aside[n] = {x: pad + i * (sw + gx), y, s: k}; });
      height = y + sh + pad;
    }
    table.style.height = `${Math.ceil(height)}px`;
    Object.assign(spot.style, {left: `${pad}px`, top: `${pad + tabH}px`, width: `${W}px`, height: `${H}px`});
    Object.assign(envelope.style, {left: `${pad}px`, top: `${pad + tabH}px`, width: `${W}px`, height: `${H}px`});
    for (const n of LAYERS) {
      const a = geom.aside[n];
      Object.assign(asideSlots[n].style, {left: `${a.x}px`, top: `${a.y - labelH}px`, width: `${sw}px`, height: `${sh + labelH}px`});
    }
    // Resize without animating.
    for (const n of LAYERS) {
      if (!sheets[n]) continue;
      sheets[n].root.classList.add('is-instant');
      place(n);
      void sheets[n].root.offsetWidth;
      sheets[n].root.classList.remove('is-instant');
    }
  }
  const ro = new ResizeObserver(() => measure());
  ro.observe(table);
  measure();

  function syncControls() {
    for (const n of LAYERS) {
      const b = buttons[n];
      b.hidden = !state[n].revealed;
      b.setAttribute('aria-pressed', String(state[n].revealed && state[n].on));
      b.title = state[n].on ? '已叠在灯箱上，按下移开' : '已移开，按下叠回';
      asideSlots[n].hidden = !state[n].revealed;
      asideSlots[n].classList.toggle('is-empty', state[n].on);
      if (sheets[n]) sheets[n].root.classList.toggle('is-aside', !state[n].on);
    }
    allBtn.hidden = !LAYERS.every(n => state[n].revealed);
    allBtn.disabled = LAYERS.every(n => state[n].on);
  }

  function setLayer(n, on) {
    if (!state[n].revealed || state[n].on === on) { place(n); return; }
    state[n].on = on;
    place(n);
    syncControls();
    onLayerChange?.(n, on);
  }
  function stackAll() { for (const n of LAYERS) if (state[n].revealed && !state[n].on) setLayer(n, true); }

  // Pointer dragging. Horizontal drags work on touch (touch-action: pan-y keeps vertical scrolling).
  let drag = null;
  function wireDrag(n) {
    const root = sheets[n].root;
    root.addEventListener('pointerdown', e => {
      if (e.button > 0 || drag) return;
      drag = {n, id: e.pointerId, x0: e.clientX, y0: e.clientY, base: {...targetOf(n)}, moved: false};
      try { root.setPointerCapture(e.pointerId); } catch { /* ignore */ }
    });
    root.addEventListener('pointermove', e => {
      if (!drag || drag.id !== e.pointerId || drag.n !== n) return;
      const dx = e.clientX - drag.x0, dy = e.clientY - drag.y0;
      if (!drag.moved && Math.hypot(dx, dy) < 6) return;
      if (!drag.moved) { drag.moved = true; root.classList.add('is-dragging'); }
      root.style.transform = transformFor({x: drag.base.x + dx, y: drag.base.y + dy, s: drag.base.s});
    });
    const end = (e, cancelled) => {
      if (!drag || drag.id !== e.pointerId || drag.n !== n) return;
      const {moved, x0, y0} = drag;
      drag = null;
      root.classList.remove('is-dragging');
      if (cancelled) { place(n); return; }
      if (!moved) { setLayer(n, !state[n].on); return; }
      const dx = e.clientX - x0, dy = e.clientY - y0;
      if (state[n].on) {
        setLayer(n, !(Math.abs(dx) > geom.W * 0.24 || Math.abs(dy) > geom.H * 0.24));
      } else {
        const r = spot.getBoundingClientRect();
        const inside = e.clientX > r.left - 20 && e.clientX < r.right + 20 && e.clientY > r.top - 20 && e.clientY < r.bottom + 20;
        setLayer(n, inside);
      }
    };
    root.addEventListener('pointerup', e => end(e, false));
    root.addEventListener('pointercancel', e => end(e, true));
    root.addEventListener('lostpointercapture', e => { if (drag && drag.n === n) end(e, true); });
  }

  function addLayer(n, fill) {
    if (state[n].revealed) throw new Error(`Layer ${n} already open`);
    const s = buildSheet(n);
    fill(s);
    sheets[n] = s;
    table.append(s.root);
    state[n].revealed = true;
    state[n].on = true;
    if (isReduced()) {
      place(n);
    } else {
      // Lay the sheet down onto the light table.
      s.root.classList.add('is-instant', 'is-arriving');
      s.root.style.transform = transformFor({x: geom.stack.x, y: geom.stack.y - 26, s: 1});
      void s.root.offsetWidth;
      s.root.classList.remove('is-instant');
      requestAnimationFrame(() => { s.root.classList.remove('is-arriving'); place(n); });
    }
    wireDrag(n);
    syncControls();
  }

  function paintCell(plan, slot, id, cls) {
    const cell = plan.cells[slot];
    scene.paint(cell.pic, id);
    cell.c.classList.add('is-filled', cls);
  }

  return {
    get state() { return JSON.parse(JSON.stringify(state)); },
    setSealNote(text) { envNote.textContent = text; },
    /** Plays the unsealing; resolves when the card is open. */
    open() {
      envelope.classList.add('is-open');
      const ms = isReduced() ? 0 : 900;
      return new Promise(resolve => setTimeout(() => { envelope.hidden = true; resolve(); }, ms));
    },
    showMine({savedA, savedB}) {
      addLayer('mine', s => {
        s.root.classList.add('show-labels');
        for (const plan of [s.planA, s.planB]) plan.cells.forEach(c => c.c.classList.add('is-outlined'));
        const slotA = layout.A.indexOf(savedA), slotB = layout.B.indexOf(savedB);
        paintCell(s.planA, slotA, savedA, 'is-kept');
        paintCell(s.planB, slotB, savedB, 'is-kept');
        s.capA.textContent = `${SLOTS[slotA]} · ${TILE[savedA].title}`;
        s.capB.textContent = `${SLOTS[slotB]} · ${TILE[savedB].title}`;
      });
    },
    showGuess({top, meta}) {
      addLayer('guess', s => {
        const slot = layout.B.indexOf(top);
        paintCell(s.planB, slot, top, 'is-guess');
        const head = el('p', 'guess-head', `系统的猜测 · 第二厅${SLOTS[slot]} · 「${TILE[top].title}」`);
        const sub = el('p', 'guess-meta', meta);
        s.guess.append(head, sub);
      });
    },
    showSaid({lead, guide, slot}) {
      addLayer('said', s => {
        s.planA.cells[slot].c.classList.add('is-said');
        const p = el('p', 'said-text');
        p.append(el('span', 'said-lead', lead), document.createTextNode(guide));
        const where = el('p', 'said-where', `第一厅 · 开始时 · 指向${SLOTS[slot]}`);
        s.said.append(p, where);
      });
    },
    setLayer,
    stackAll,
    destroy() { ro.disconnect(); host.replaceChildren(); bar.replaceChildren(); }
  };
}
