// The three-layer card on a light table, in the room. Layers, bottom to top, as on the browser page (app/ui/card.mjs):
//   mine  · 我留下的画   (opaque paper)    both kept pictures, in their own slots
//   guess · 系统的猜测   (vellum)          the forecast sealed at the first-room confirmation
//   said  · 我听过的话   (tracing paper)   the first-room sentence and the compartment it pointed to
// All sheets share one geometry (two 2×2 plans in the same places, registration marks, fixed text bands), so
// stacked they register exactly. A sheet is CREATED only when the visitor opens its layer: before
// trial.reveal() nothing about the forecast exists in the scene.
// A press on a sheet moves it aside or back; a press-and-drag carries it (dropped far from the stack it stays
// aside, dropped on the stack it lies back down). The page's layer buttons do the same.
import {SLOTS} from '../../core/stimuli.mjs';
import {UI, TILE} from '../copy.mjs';
import {TABLE, tableFrame} from './layout.mjs';
import {CanvasPlane, COLOR, FONT, fillText, layoutText, drawLines} from './ui3d.mjs';
import {EASE} from './stage.mjs';

export const LAYERS = Object.freeze(['mine', 'guess', 'said']);
const TAB_X = {mine: 0.03, guess: 0.35, said: 0.67};
const PPM = 2400;

// Sheet geometry in metres, origin at the sheet's top-left corner, y downwards (canvas order).
function sheetGeometry(W, H) {
  const padX = 0.06 * W, top = 0.022, colGap = 0.06 * W;
  const fs = 0.0136, fsSaid = 0.016;
  const saidH = 0.104;
  const planW = (W - 2 * padX - colGap) / 2;
  const labelH = 0.022;
  const grid = Math.min(planW, 0.166);
  const plansY = top + saidH;
  const gridY = plansY + labelH;
  const capY = gridY + grid + 0.006;
  const capH = 0.024;
  const guessY = capY + capH + 0.006;
  const planX = [padX + (planW - grid) / 2, padX + planW + colGap + (planW - grid) / 2];
  const gap = W * 0.012;
  const cellSide = (grid - gap) / 2;
  const cellAt = (plan, slot) => ({x: planX[plan] + (slot % 2) * (cellSide + gap), y: gridY + Math.floor(slot / 2) * (cellSide + gap), s: cellSide});
  return {W, H, padX, top, fs, fsSaid, saidH, planW, labelH, grid, plansY, gridY, capY, capH, guessY, planX, cellAt};
}

export function drawTile(ctx, img, id, x, y, w, h = w, zoom = 1.05) {
  const t = TILE[id];
  const cw = img.naturalWidth / 4, ch = img.naturalHeight / 2, inset = 3;
  const sw = (cw - 2 * inset) / zoom, sh = (ch - 2 * inset) / zoom;
  ctx.drawImage(img, t.col * cw + (cw - sw) / 2, t.row * ch + (ch - sh) / 2, sw, sh, x, y, w, h);
}

// A grain of paper, drawn once and reused.
let grain = null;
function paperGrain() {
  if (grain) return grain;
  grain = document.createElement('canvas');
  grain.width = grain.height = 256;
  const g = grain.getContext('2d');
  const img = g.createImageData(256, 256);
  let seed = 7;
  const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
  for (let i = 0; i < img.data.length; i += 4) {
    const v = rnd();
    img.data[i] = 92; img.data[i + 1] = 69; img.data[i + 2] = 41; img.data[i + 3] = Math.round(v * v * 34);
  }
  g.putImageData(img, 0, 0);
  return grain;
}

export function paintEnvelope(ctx, {note = '', W, H}) {
  const k = ctx.canvas.width / W;
  const w = ctx.canvas.width, h = ctx.canvas.height;
  const g = ctx.createLinearGradient(0, 0, w * 0.2, h);
  g.addColorStop(0, '#efe5d0'); g.addColorStop(1, '#e3d6bb');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, w, h);
  ctx.fillStyle = ctx.createPattern(paperGrain(), 'repeat');
  ctx.fillRect(0, 0, w, h);
  const crease = ctx.createLinearGradient(w * 0.05, 0, w * 0.95, 0);
  crease.addColorStop(0, 'rgba(92, 64, 32, 0)'); crease.addColorStop(0.18, 'rgba(92, 64, 32, 0.3)');
  crease.addColorStop(0.82, 'rgba(92, 64, 32, 0.3)'); crease.addColorStop(1, 'rgba(92, 64, 32, 0)');
  ctx.fillStyle = crease;
  ctx.fillRect(w * 0.05, h * 0.5, w * 0.9, Math.max(1, k * 0.0008));
  if (note) {
    const px = Math.max(10, W * 0.034 * k);
    ctx.font = `400 ${px}px ${FONT.sans}`;
    if ('letterSpacing' in ctx) ctx.letterSpacing = `${(px * 0.14).toFixed(1)}px`;
    ctx.fillStyle = 'rgba(70, 52, 30, 0.75)';
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    fillText(ctx, note, w / 2, h * 0.88);
  }
}
function paintFlap(ctx) {
  const w = ctx.canvas.width, h = ctx.canvas.height;
  const g = ctx.createLinearGradient(0, 0, 0, h);
  g.addColorStop(0, '#e6dac0'); g.addColorStop(1, '#d6c6a5');
  ctx.beginPath(); ctx.moveTo(0, 0); ctx.lineTo(w, 0); ctx.lineTo(w / 2, h); ctx.closePath();
  ctx.fillStyle = g; ctx.fill();
  ctx.fillStyle = ctx.createPattern(paperGrain(), 'repeat'); ctx.fill();
  ctx.strokeStyle = 'rgba(92, 64, 32, 0.18)'; ctx.lineWidth = 2; ctx.stroke();
}
function paintSeal(ctx) {
  const w = ctx.canvas.width, c = w / 2;
  const g = ctx.createRadialGradient(c * 0.72, c * 0.6, 0, c, c, c);
  g.addColorStop(0, '#cfa964'); g.addColorStop(0.36, '#a17536'); g.addColorStop(0.7, '#714b1f'); g.addColorStop(1, '#533513');
  ctx.beginPath(); ctx.arc(c, c, c * 0.96, 0, Math.PI * 2); ctx.fillStyle = g; ctx.fill();
  ctx.strokeStyle = 'rgba(255, 220, 150, 0.25)'; ctx.lineWidth = w * 0.04; ctx.beginPath(); ctx.arc(c, c, c * 0.8, 0, Math.PI * 2); ctx.stroke();
  ctx.font = `400 ${w * 0.4}px ${FONT.serif}`;
  ctx.fillStyle = 'rgba(255, 230, 186, 0.88)'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  fillText(ctx, '封', c, c * 1.04);
}

// A sealed card: back with a crease and a note, a hinged flap, a wax seal. Used on the table and at the threshold.
export function createEnvelope(stage, {width, note = ''}) {
  const {THREE} = stage;
  const W = width, H = width * 0.72;
  const group = new THREE.Group();
  group.name = 'envelope';
  const back = new CanvasPlane({width: W, height: H, ppm: 1600, renderOrder: 30, name: 'envelope-back',
    paint: ctx => paintEnvelope(ctx, {note: group.userData.note ?? note, W, H})});
  back.material.depthWrite = true;
  group.add(back.mesh);
  const hinge = new THREE.Group();
  hinge.position.set(0, H / 2, 0.002);
  group.add(hinge);
  const flap = new CanvasPlane({width: W, height: H * 0.56, ppm: 1200, renderOrder: 31, name: 'envelope-flap', paint: paintFlap});
  flap.mesh.position.set(0, -H * 0.28, 0);
  flap.material.side = THREE.DoubleSide;
  hinge.add(flap.mesh);
  const seal = new CanvasPlane({width: W * 0.14, height: W * 0.14, ppm: 2400, renderOrder: 32, name: 'envelope-seal', paint: paintSeal});
  seal.mesh.position.set(0, H / 2 - H * 0.56, 0.006);
  group.add(seal.mesh);
  // a soft shadow under the card
  const shadow = new CanvasPlane({width: W * 1.16, height: H * 1.22, ppm: 300, renderOrder: 29, name: 'envelope-shadow', paint: ctx => {
    const w = ctx.canvas.width, h = ctx.canvas.height;
    ctx.filter = `blur(${Math.round(w * 0.03)}px)`;
    ctx.fillStyle = 'rgba(20, 12, 4, 0.5)';
    ctx.fillRect(w * 0.08, h * 0.1, w * 0.84, h * 0.84);
  }});
  shadow.mesh.position.set(0.004, -0.008, -0.003);
  group.add(shadow.mesh);
  const parts = [back, flap, seal, shadow];
  return {
    group, back, W, H,
    setNote(text) { group.userData.note = text; back.redraw(); },
    setOpacity(o) { for (const p of parts) p.opacity = o * (p === shadow ? 1 : 1); },
    open({reduced}) {
      return new Promise(resolve => {
        if (reduced) { group.visible = false; resolve(); return; }
        stage.tween(900, p => { hinge.rotation.x = Math.PI * p; }, {ease: EASE.out});
        stage.tween(500, p => { seal.opacity = 1 - p; seal.mesh.scale.setScalar(W * 0.14 * (1 + 0.35 * p)); }, {ease: EASE.out});
        stage.later(() => stage.tween(450, p => { for (const q of parts) if (q !== seal) q.opacity = 1 - p; }, {ease: EASE.linear}), 450);
        stage.later(() => { group.visible = false; resolve(); }, 900);
      });
    },
    dispose() { for (const p of parts) p.dispose(); group.removeFromParent(); }
  };
}

export function createCard3D({stage, atlas, layout, isReduced, onUnsealRequest, onLayerChange, blocked = () => false}) {
  const {THREE} = stage;
  const T = tableFrame(TABLE);
  const geo = sheetGeometry(TABLE.sheetW, TABLE.sheetH);
  const group = new THREE.Group();
  group.name = 'card-table';
  group.position.set(...T.center);
  group.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(
    new THREE.Vector3(...T.right), new THREE.Vector3(...T.along), new THREE.Vector3(...T.normal)));

  const state = Object.fromEntries(LAYERS.map(n => [n, {revealed: false, on: true}]));
  const sheets = {};

  // ───────────── the light table ─────────────
  const slab = new THREE.Mesh(new THREE.BoxGeometry(T.width + 0.05, T.depth + 0.05, 0.045),
    new THREE.MeshBasicMaterial({color: 0x241c15}));
  slab.position.z = -0.024;
  group.add(slab);
  const top = new CanvasPlane({width: T.width, height: T.depth, ppm: 1100, renderOrder: 25, name: 'table-top', paint: ctx => {
    const w = ctx.canvas.width, h = ctx.canvas.height, k = w / T.width;
    const g = ctx.createRadialGradient(w * 0.32, h * 0.4, 0, w * 0.32, h * 0.4, w * 0.8);
    g.addColorStop(0, '#e9dfca'); g.addColorStop(0.55, '#d9ccb0'); g.addColorStop(1, '#bfae8b');
    ctx.fillStyle = g; ctx.fillRect(0, 0, w, h);
    const toPx = ([x, y]) => [(x + T.width / 2) * k, (T.depth / 2 - y) * k];
    ctx.setLineDash([k * 0.006, k * 0.005]);
    ctx.lineWidth = Math.max(1.5, k * 0.0012);
    ctx.strokeStyle = 'rgba(120, 94, 58, 0.3)';
    const [sx, sy] = toPx([T.stack[0] - TABLE.sheetW / 2, T.stack[1] + TABLE.sheetH / 2]);
    ctx.strokeRect(sx, sy, TABLE.sheetW * k, TABLE.sheetH * k);
    LAYERS.forEach((n, i) => {
      if (!state[n].revealed) return;
      const [ax, ay] = toPx([T.aside[i][0] - T.asideW / 2, T.aside[i][1] + T.asideH / 2]);
      if (state[n].on) {
        ctx.strokeStyle = 'rgba(120, 94, 58, 0.24)';
        ctx.strokeRect(ax, ay, T.asideW * k, T.asideH * k);
      }
      ctx.setLineDash([]);
      const px = 0.013 * k;
      ctx.font = `400 ${px}px ${FONT.sans}`;
      if ('letterSpacing' in ctx) ctx.letterSpacing = `${(px * 0.12).toFixed(1)}px`;
      ctx.fillStyle = state[n].on ? 'rgba(64, 47, 28, 0.45)' : 'rgba(64, 47, 28, 0.82)';
      ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
      fillText(ctx, UI.layerName[n], ax, ay - px * 0.45);
      ctx.setLineDash([k * 0.006, k * 0.005]);
    });
  }});
  top.material.depthWrite = true;
  group.add(top.mesh);

  // ───────────── sealed card ─────────────
  const envelope = createEnvelope(stage, {width: TABLE.sheetW * 0.88});
  envelope.group.position.set(T.stack[0], T.stack[1], 0.006);
  group.add(envelope.group);
  const envTarget = stage.addTarget({id: 'envelope', mesh: envelope.back.mesh, enabled: () => envelope.group.visible && !opening && !blocked(),
    onSelect: () => onUnsealRequest?.()});
  let opening = false;

  // ───────────── sheets ─────────────
  function stackPos(n) { return {x: T.stack[0], y: T.stack[1], z: 0.003 + LAYERS.indexOf(n) * 0.0018, s: 1}; }
  function asidePos(n) { const i = LAYERS.indexOf(n); return {x: T.aside[i][0], y: T.aside[i][1], z: 0.003, s: TABLE.asideScale}; }
  const targetOf = n => (state[n].on ? stackPos(n) : asidePos(n));
  // The sheet canvas includes the tab above the paper: the mesh centre sits tabH/2 above the paper centre.
  function apply(n, p) {
    const s = sheets[n];
    s.root.position.set(p.x, p.y + (TABLE.tabH / 2) * p.s, p.z);
    s.root.scale.setScalar(p.s);
  }
  function place(n, {instant = false} = {}) {
    const s = sheets[n];
    if (!s) return;
    const to = targetOf(n);
    const from = {x: s.root.position.x, y: s.root.position.y - (TABLE.tabH / 2) * s.root.scale.x, z: s.root.position.z, s: s.root.scale.x};
    stage.cancel(s.tw);
    if (instant || isReduced()) { apply(n, to); return; }
    s.tw = stage.tween(620, p => apply(n, {x: from.x + (to.x - from.x) * p, y: from.y + (to.y - from.y) * p,
      z: Math.max(from.z, to.z) + Math.sin(Math.PI * p) * 0.025, s: from.s + (to.s - from.s) * p}), {ease: EASE.out});
  }

  function paintSheet(ctx, n, fill) {
    const k = ctx.canvas.width / geo.W;
    const tabH = TABLE.tabH * k, W = geo.W * k, H = geo.H * k;
    const px = v => v * k;
    // tab
    const tabFont = 0.013 * k;
    ctx.font = `400 ${tabFont}px ${FONT.serif}`;
    if ('letterSpacing' in ctx) ctx.letterSpacing = `${(tabFont * 0.18).toFixed(1)}px`;
    const label = UI.layerName[n];
    const tw = ctx.measureText(label).width + tabFont * 1.9;
    const tx = TAB_X[n] * W;
    const tabBg = {mine: '#efe5d1', guess: 'rgba(252, 247, 236, 0.86)', said: 'rgba(255, 255, 250, 0.72)'}[n];
    ctx.beginPath();
    ctx.moveTo(tx, tabH + 1); ctx.lineTo(tx, tabH * 0.25); ctx.arcTo(tx, 0, tx + tabH * 0.25, 0, tabH * 0.25);
    ctx.lineTo(tx + tw - tabH * 0.25, 0); ctx.arcTo(tx + tw, 0, tx + tw, tabH * 0.25, tabH * 0.25); ctx.lineTo(tx + tw, tabH + 1);
    ctx.closePath();
    ctx.fillStyle = tabBg; ctx.fill();
    ctx.strokeStyle = 'rgba(110, 84, 46, 0.3)'; ctx.lineWidth = Math.max(1, k * 0.0008); ctx.stroke();
    ctx.fillStyle = COLOR.sheetInk; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    fillText(ctx, label, tx + tw / 2, tabH * 0.56);
    // paper
    ctx.save();
    ctx.translate(0, tabH);
    if (n === 'mine') {
      ctx.fillStyle = '#efe5d1'; ctx.fillRect(0, 0, W, H);
      ctx.fillStyle = ctx.createPattern(paperGrain(), 'repeat'); ctx.fillRect(0, 0, W, H);
    } else if (n === 'guess') {
      ctx.fillStyle = 'rgba(255, 252, 244, 0.24)'; ctx.fillRect(0, 0, W, H);
      ctx.strokeStyle = 'rgba(110, 84, 46, 0.32)'; ctx.lineWidth = Math.max(1, k * 0.0008); ctx.strokeRect(0.5, 0.5, W - 1, H - 1);
    } else {
      ctx.fillStyle = 'rgba(255, 255, 252, 0.12)'; ctx.fillRect(0, 0, W, H);
      ctx.fillStyle = 'rgba(120, 95, 60, 0.07)';
      for (let y = H; y > 0; y -= W * 0.045) ctx.fillRect(0, y, W, Math.max(1, k * 0.0006));
      ctx.strokeStyle = 'rgba(110, 84, 46, 0.28)'; ctx.lineWidth = Math.max(1, k * 0.0008); ctx.strokeRect(0.5, 0.5, W - 1, H - 1);
    }
    // registration marks: identical on every sheet
    ctx.strokeStyle = 'rgba(80, 58, 30, 0.58)'; ctx.lineWidth = Math.max(1, k * 0.0007);
    const rs = W * 0.034, ri = W * 0.016;
    for (const [cx, cy] of [[ri + rs / 2, ri + rs / 2], [W - ri - rs / 2, ri + rs / 2], [ri + rs / 2, H - ri - rs / 2], [W - ri - rs / 2, H - ri - rs / 2]]) {
      ctx.beginPath(); ctx.moveTo(cx - rs / 2, cy); ctx.lineTo(cx + rs / 2, cy); ctx.moveTo(cx, cy - rs / 2); ctx.lineTo(cx, cy + rs / 2); ctx.stroke();
    }
    fill(ctx, {k, px, W, H});
    ctx.restore();
  }

  function addLayer(n, fill) {
    if (state[n].revealed) throw new Error(`Layer ${n} already open`);
    const plane = new CanvasPlane({width: geo.W, height: geo.H + TABLE.tabH, ppm: PPM, renderOrder: 40 + LAYERS.indexOf(n),
      name: `sheet-${n}`, paint: ctx => paintSheet(ctx, n, fill)});
    const root = new THREE.Group();
    root.add(plane.mesh);
    group.add(root);
    sheets[n] = {root, plane, tw: null};
    state[n].revealed = true;
    state[n].on = true;
    const to = stackPos(n);
    if (isReduced()) apply(n, to);
    else {
      apply(n, {...to, z: to.z + 0.05});
      plane.opacity = 0;
      stage.tween(620, p => { apply(n, {...to, z: to.z + 0.05 * (1 - p)}); plane.opacity = p; }, {ease: EASE.out});
    }
    const t = stage.addTarget({
      id: `sheet-${n}`, mesh: plane.mesh, draggable: true,
      enabled: () => state[n].revealed && group.visible && !blocked(),
      onSelect: () => setLayer(n, !state[n].on),
      dragPlane: () => {
        const normal = new THREE.Vector3(0, 0, 1).transformDirection(group.matrixWorld);
        return new THREE.Plane().setFromNormalAndCoplanarPoint(normal, group.getWorldPosition(new THREE.Vector3()));
      },
      dragStart: () => { stage.cancel(sheets[n].tw); sheets[n].dragFrom = {...targetOf(n)}; plane.mesh.renderOrder = 60; },
      dragMove: (pt, start) => {
        const a = group.worldToLocal(pt.clone()), b = group.worldToLocal(start.clone());
        const f = sheets[n].dragFrom;
        apply(n, {x: f.x + a.x - b.x, y: f.y + a.y - b.y, z: 0.03, s: f.s});
      },
      dragEnd: (pt, notMoved) => {
        plane.mesh.renderOrder = 40 + LAYERS.indexOf(n);
        if (notMoved || !pt) { place(n); return; }
        const local = group.worldToLocal(pt.clone());
        const start = sheets[n].dragFrom;
        if (state[n].on) {
          const dx = sheets[n].root.position.x - start.x, dy = sheets[n].root.position.y - (TABLE.tabH / 2) * start.s - start.y;
          setLayer(n, !(Math.abs(dx) > geo.W * 0.24 || Math.abs(dy) > geo.H * 0.24));
        } else {
          const inside = Math.abs(local.x - T.stack[0]) < geo.W / 2 + 0.02 && Math.abs(local.y - T.stack[1]) < geo.H / 2 + 0.02;
          setLayer(n, inside);
        }
      }
    });
    sheets[n].target = t;
    top.redraw();
  }

  function setLayer(n, on) {
    if (!state[n].revealed || state[n].on === on) { place(n); return; }
    state[n].on = on;
    place(n);
    top.redraw();
    onLayerChange?.(n, on);
  }
  function stackAll() { for (const n of LAYERS) if (state[n].revealed && !state[n].on) setLayer(n, true); }

  function drawPlanCell(ctx, k, plan, slot, id, style) {
    const c = geo.cellAt(plan, slot);
    const x = c.x * k, y = c.y * k, s = c.s * k;
    if (style === 'kept') {
      drawTile(ctx, atlas.image, id, x, y, s);
      ctx.strokeStyle = 'rgba(46, 32, 16, 0.7)'; ctx.lineWidth = Math.max(1, k * 0.0008); ctx.strokeRect(x, y, s, s);
    } else if (style === 'guess') {
      drawTile(ctx, atlas.image, id, x, y, s);
      ctx.strokeStyle = 'rgba(255, 244, 214, 0.9)'; ctx.lineWidth = Math.max(1, k * 0.0008); ctx.strokeRect(x, y, s, s);
      const o = geo.W * 0.006 * k;
      ctx.strokeStyle = '#a7813b'; ctx.lineWidth = Math.max(2, k * 0.0016); ctx.strokeRect(x - o, y - o, s + 2 * o, s + 2 * o);
    } else if (style === 'said') {
      const o = geo.W * 0.009 * k;
      ctx.fillStyle = 'rgba(180, 90, 48, 0.06)'; ctx.fillRect(x - o, y - o, s + 2 * o, s + 2 * o);
      ctx.setLineDash([k * 0.004, k * 0.003]);
      ctx.strokeStyle = COLOR.ochre; ctx.lineWidth = Math.max(1.5, k * 0.0013); ctx.strokeRect(x - o, y - o, s + 2 * o, s + 2 * o);
      ctx.setLineDash([]);
    } else {
      ctx.strokeStyle = 'rgba(70, 50, 28, 0.32)'; ctx.lineWidth = Math.max(1, k * 0.0007); ctx.strokeRect(x, y, s, s);
    }
  }
  function textAt(ctx, k, blocks, x, y, w) {
    const lay = layoutText(blocks, w * k, k, ctx);
    drawLines(ctx, lay, x * k, w * k, y * k, k);
  }

  return {
    group,
    get state() { return JSON.parse(JSON.stringify(state)); },
    setSealNote(text) { envelope.setNote(text); },
    open() {
      opening = true;
      return envelope.open({reduced: isReduced()}).then(() => { opening = false; stage.removeTarget(envTarget); });
    },
    showMine({savedA, savedB}) {
      addLayer('mine', (ctx, {k}) => {
        for (const [plan, room] of [[0, 'A'], [1, 'B']]) {
          textAt(ctx, k, [{text: UI.roomName[room], size: geo.fs, font: 'serif', color: 'rgba(60, 44, 26, 0.8)', align: 'left', tracking: 0.3, lh: 1.5}],
            geo.planX[plan], geo.plansY, geo.grid);
          for (let s = 0; s < 4; s++) drawPlanCell(ctx, k, plan, s, null, 'outline');
        }
        const slotA = layout.A.indexOf(savedA), slotB = layout.B.indexOf(savedB);
        drawPlanCell(ctx, k, 0, slotA, savedA, 'kept');
        drawPlanCell(ctx, k, 1, slotB, savedB, 'kept');
        const cap = text => ({text, size: geo.fs, color: 'rgba(43, 33, 22, 0.9)', align: 'left', tracking: 0.06, lh: 1.5});
        textAt(ctx, k, [cap(`${SLOTS[slotA]} · ${TILE[savedA].title}`)], geo.planX[0], geo.capY, geo.planW + 0.02);
        textAt(ctx, k, [cap(`${SLOTS[slotB]} · ${TILE[savedB].title}`)], geo.planX[1], geo.capY, geo.planW + 0.02);
      });
    },
    showGuess({top: id, meta}) {
      addLayer('guess', (ctx, {k}) => {
        const slot = layout.B.indexOf(id);
        drawPlanCell(ctx, k, 1, slot, id, 'guess');
        textAt(ctx, k, [
          {text: `系统的猜测 · 第二厅${SLOTS[slot]} · 「${TILE[id].title}」`, size: geo.fs * 1.06, font: 'serif', color: '#3a2a1a', align: 'left', tracking: 0.06, lh: 1.55},
          {text: meta, size: geo.fs * 0.92, color: 'rgba(58, 42, 26, 0.78)', align: 'left', lh: 1.5}
        ], geo.padX, geo.guessY, geo.W - 2 * geo.padX);
      });
    },
    showSaid({lead, guide, slot}) {
      addLayer('said', (ctx, {k}) => {
        drawPlanCell(ctx, k, 0, slot, null, 'said');
        textAt(ctx, k, [
          {text: lead, size: geo.fsSaid, font: 'kai', color: '#7d4a22', align: 'left', lh: 1.55},
          {text: guide, size: geo.fsSaid, font: 'kai', color: '#3a2a1a', align: 'left', lh: 1.55, gap: 0.002},
          {text: `第一厅 · 开始时 · 指向${SLOTS[slot]}`, size: geo.fs, color: 'rgba(125, 74, 34, 0.85)', align: 'left', tracking: 0.08, lh: 1.6}
        ], geo.padX, geo.top, geo.W - 2 * geo.padX);
      });
    },
    setLayer, stackAll,
    destroy() {
      stage.removeTarget(envTarget);
      for (const n of LAYERS) if (sheets[n]) { stage.removeTarget(sheets[n].target); stage.cancel(sheets[n].tw); sheets[n].plane.dispose(); }
      envelope.dispose();
      top.dispose();
      slab.geometry.dispose(); slab.material.dispose();
      group.removeFromParent();
    }
  };
}
