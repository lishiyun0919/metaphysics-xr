// The VR room: a dark hall drawn in a few gold lines, and one painted field set into the vault ahead and above.
// Same contract as the browser room view (app/ui/vault.mjs):
//   load(tiles) · clear() · setMode('locked'|'cue'|'look'|'choose') · setCue(slot|null) · tileAt(slot)
//   onActivate(slot, mode) is called only for a visitor's own press on a compartment (never for pointing).
// Room-B pictures are painted only when load() is called after trial.enterB(); clear() removes every picture.
// The architecture is a schematic line drawing on purpose: no part of it is, or claims to be, Palazzo Poggi.
import {SLOTS} from '../../core/stimuli.mjs';
import {FIELD, fieldCells, facing, tileUV, ANCHORS} from './layout.mjs';
import {CanvasPlane, COLOR, FONT, fillText, roundRect, Button, buttonWidth} from './ui3d.mjs';
import {EASE} from './stage.mjs';

export function createVault3D({stage, atlas, labels, blocked = () => false}) {
  const {THREE, world} = stage;
  const group = new THREE.Group();
  group.name = 'hall';
  world.add(group);

  // ───────────── surroundings ─────────────
  const skyCanvas = document.createElement('canvas');
  skyCanvas.width = 16; skyCanvas.height = 512;
  {
    const g = skyCanvas.getContext('2d');
    const grd = g.createLinearGradient(0, 0, 0, 512);
    grd.addColorStop(0, '#1b1611'); grd.addColorStop(0.42, '#14100c'); grd.addColorStop(0.5, '#100c09');
    grd.addColorStop(0.62, '#0b0907'); grd.addColorStop(1, '#050403');
    g.fillStyle = grd; g.fillRect(0, 0, 16, 512);
  }
  const skyTex = new THREE.CanvasTexture(skyCanvas);
  skyTex.colorSpace = THREE.SRGBColorSpace;
  const sky = new THREE.Mesh(new THREE.SphereGeometry(40, 32, 24),
    new THREE.MeshBasicMaterial({map: skyTex, side: THREE.BackSide, depthWrite: false, toneMapped: false}));
  sky.renderOrder = -10;
  group.add(sky);

  // The pavement repeats the plan of the vault, faintly, with a ring where the visitor stands.
  const floor = new CanvasPlane({width: 9, height: 9, ppm: 120, renderOrder: -5, name: 'floor', paint: ctx => {
    const W = ctx.canvas.width, c = W / 2, m = W / 9;
    const grd = ctx.createRadialGradient(c, c, 0, c, c, c);
    grd.addColorStop(0, 'rgba(64, 51, 38, 0.9)'); grd.addColorStop(0.3, 'rgba(40, 32, 24, 0.75)');
    grd.addColorStop(0.75, 'rgba(20, 16, 12, 0.35)'); grd.addColorStop(1, 'rgba(10, 8, 6, 0)');
    ctx.fillStyle = grd; ctx.fillRect(0, 0, W, W);
    ctx.strokeStyle = 'rgba(216, 186, 120, 0.13)'; ctx.lineWidth = 2;
    const s = 1.35 * m, cy = c - 2.0 * m;           // under the field, two metres ahead
    ctx.strokeRect(c - s, cy - s, 2 * s, 2 * s);
    ctx.beginPath();
    ctx.moveTo(c - s, cy - s); ctx.lineTo(c + s, cy + s);
    ctx.moveTo(c + s, cy - s); ctx.lineTo(c - s, cy + s);
    ctx.moveTo(c, cy - s); ctx.lineTo(c, cy + s);
    ctx.moveTo(c - s, cy); ctx.lineTo(c + s, cy);
    ctx.stroke();
    ctx.strokeStyle = 'rgba(216, 186, 120, 0.22)';
    ctx.beginPath(); ctx.arc(c, c, 0.42 * m, 0, Math.PI * 2); ctx.stroke();
    ctx.strokeStyle = 'rgba(216, 186, 120, 0.1)';
    ctx.beginPath(); ctx.arc(c, c, 0.5 * m, 0, Math.PI * 2); ctx.stroke();
  }});
  floor.mesh.rotation.x = -Math.PI / 2;
  floor.material.depthTest = true;
  group.add(floor.mesh);

  // Ribs of a barrel vault over the visitor, as thin gold lines that fade towards the ground.
  const ribs = new THREE.Group();
  {
    const pts = [], cols = [];
    const R = 3.4, yC = 1.25, span = Math.PI;
    const push = (a, b, ca, cb) => { pts.push(...a, ...b); cols.push(...ca, ...cb); };
    const col = y => { const k = Math.max(0, Math.min(1, (y + 0.6) / 4)); return [0.85, 0.73, 0.47, 0.05 + 0.2 * k]; };
    for (const z of [-4.4, -2.2, 0, 2.2, 4.4]) {
      let prev = null;
      for (let i = 0; i <= 48; i++) {
        const a = Math.PI - span * i / 48;
        const p = [Math.cos(a) * R, yC + Math.sin(a) * R, z];
        if (prev) push(prev, p, col(prev[1]), col(p[1]));
        prev = p;
      }
    }
    for (const a of [Math.PI * 0.18, Math.PI * 0.5, Math.PI * 0.82]) {
      const x = Math.cos(a) * R, y = yC + Math.sin(a) * R;
      push([x, y, -4.4], [x, y, 4.4], col(y), col(y));
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
    geo.setAttribute('color', new THREE.Float32BufferAttribute(cols, 4));
    ribs.add(new THREE.LineSegments(geo, new THREE.LineBasicMaterial({vertexColors: true, transparent: true, depthWrite: false})));
  }
  group.add(ribs);

  function setFloor(eyeHeight) {
    floor.mesh.position.set(0, -eyeHeight, 0);
    ribs.position.set(0, -eyeHeight + 1.6, 0);
  }
  setFloor(1.6);

  // ───────────── the painted field ─────────────
  const {frame, cell, centers} = fieldCells(FIELD);
  const field = new THREE.Group();
  field.name = 'field';
  orient(field, frame);
  group.add(field);

  const plate = new CanvasPlane({width: 2.5, height: 2.5, ppm: 420, renderOrder: 0, name: 'plate', paint: ctx => {
    const W = ctx.canvas.width, c = W / 2, k = W / 2.5;
    const grd = ctx.createRadialGradient(c, c, 0, c, c, c * 1.1);
    grd.addColorStop(0, '#2c231a'); grd.addColorStop(0.6, '#1f1913'); grd.addColorStop(1, 'rgba(18, 14, 10, 0)');
    ctx.fillStyle = grd; ctx.fillRect(0, 0, W, W);
    const gold = a => `rgba(216, 186, 120, ${a})`;
    const sq = (half, a, lw = 2) => { ctx.strokeStyle = gold(a); ctx.lineWidth = lw; ctx.strokeRect(c - half * k, c - half * k, 2 * half * k, 2 * half * k); };
    sq(1.2, 0.5, 2.5); sq(1.165, 0.22); sq(0.99, 0.55, 2);
    // the cross and diagonals of the plan; they show only in the gaps between pictures
    ctx.strokeStyle = gold(0.5); ctx.lineWidth = 3;
    ctx.beginPath(); ctx.moveTo(c, c - 1.2 * k); ctx.lineTo(c, c + 1.2 * k); ctx.moveTo(c - 1.2 * k, c); ctx.lineTo(c + 1.2 * k, c); ctx.stroke();
    ctx.strokeStyle = gold(0.25); ctx.lineWidth = 2;
    ctx.beginPath(); ctx.moveTo(c - 1.2 * k, c - 1.2 * k); ctx.lineTo(c - 0.99 * k, c - 0.99 * k);
    ctx.moveTo(c + 1.2 * k, c - 1.2 * k); ctx.lineTo(c + 0.99 * k, c - 0.99 * k);
    ctx.moveTo(c - 1.2 * k, c + 1.2 * k); ctx.lineTo(c - 0.99 * k, c + 0.99 * k);
    ctx.moveTo(c + 1.2 * k, c + 1.2 * k); ctx.lineTo(c + 0.99 * k, c + 0.99 * k); ctx.stroke();
    // lunettes in the band around the field, two to a side, as on the entrance drawing
    ctx.strokeStyle = gold(0.3); ctx.lineWidth = 2;
    for (let side = 0; side < 4; side++) {
      ctx.save(); ctx.translate(c, c); ctx.rotate(side * Math.PI / 2);
      for (const x0 of [-0.93, 0.07]) {
        ctx.beginPath(); ctx.ellipse((x0 + 0.43) * k, -1.165 * k, 0.43 * k, 0.12 * k, 0, 0, Math.PI); ctx.stroke();
      }
      ctx.strokeRect(-1.165 * k, -1.165 * k, 0.175 * k, 0.175 * k);
      ctx.restore();
    }
  }});
  plate.mesh.position.z = -0.012;
  plate.material.depthWrite = false;
  field.add(plate.mesh);

  const local = centers.map(p => toLocal(p, frame));
  const blank = new THREE.Color(0x1d1712);
  const cellState = SLOTS.map(() => ({hover: false, mode: 'locked', cue: false, loaded: false}));
  const cells = SLOTS.map((name, slot) => {
    const geo = new THREE.PlaneGeometry(cell, cell);
    const mat = new THREE.MeshBasicMaterial({color: blank.clone(), toneMapped: false});
    const pic = new THREE.Mesh(geo, mat);
    pic.position.set(local[slot][0], local[slot][1], 0);
    pic.name = `cell-${slot}`;
    field.add(pic);
    const over = new CanvasPlane({width: cell, height: cell, ppm: 300, renderOrder: 2, name: `cell-${slot}-frame`,
      paint: ctx => paintCellFrame(ctx, cellState[slot])});
    over.mesh.position.set(local[slot][0], local[slot][1], 0.004);
    field.add(over.mesh);
    return {slot, pic, over, tile: null};
  });
  const rosette = new CanvasPlane({width: FIELD.size * 0.088, height: FIELD.size * 0.088, ppm: 1600, renderOrder: 3,
    name: 'rosette', paint: ctx => {
      const W = ctx.canvas.width, c = W / 2;
      const g = ctx.createRadialGradient(c, c, 0, c, c, c);
      g.addColorStop(0, '#6a8cc0'); g.addColorStop(0.22, '#6a8cc0'); g.addColorStop(0.23, '#2b4676'); g.addColorStop(0.44, '#2b4676');
      g.addColorStop(0.45, '#d4b46e'); g.addColorStop(0.5, '#d4b46e'); g.addColorStop(0.51, '#3c3229'); g.addColorStop(0.66, '#3c3229');
      g.addColorStop(0.67, '#c9a65f'); g.addColorStop(0.71, '#c9a65f'); g.addColorStop(0.72, 'rgba(0,0,0,0)');
      ctx.fillStyle = g; ctx.beginPath(); ctx.arc(c, c, c, 0, Math.PI * 2); ctx.fill();
    }});
  rosette.mesh.position.z = 0.01;
  field.add(rosette.mesh);

  function paintCellFrame(ctx, st) {
    if (!st) return;
    const W = ctx.canvas.width;
    // inner shade along the four edges, as the inset shadow of the browser page
    const e = W * 0.07;
    for (const [x0, y0, x1, y1, rx, ry, rw, rh] of [[0, 0, e, 0, 0, 0, e, W], [W, 0, W - e, 0, W - e, 0, e, W],
      [0, 0, 0, e, 0, 0, W, e], [0, W, 0, W - e, 0, W - e, W, e]]) {
      const g = ctx.createLinearGradient(x0, y0, x1, y1);
      g.addColorStop(0, 'rgba(0, 0, 0, 0.3)'); g.addColorStop(1, 'rgba(0, 0, 0, 0)');
      ctx.fillStyle = g; ctx.fillRect(rx, ry, rw, rh);
    }
    const lw = W * 0.004;
    ctx.lineWidth = lw;
    ctx.strokeStyle = st.cue ? COLOR.goldBright : st.hover ? 'rgba(255, 232, 186, 0.75)' : 'rgba(255, 232, 186, 0.28)';
    if (st.cue) ctx.lineWidth = lw * 2.4;
    ctx.strokeRect(ctx.lineWidth / 2, ctx.lineWidth / 2, W - ctx.lineWidth, W - ctx.lineWidth);
    if (st.mode === 'choose' && st.loaded) {
      ctx.strokeStyle = 'rgba(242, 235, 220, 0.16)';
      ctx.lineWidth = W * 0.012;
      ctx.strokeRect(W * 0.012, W * 0.012, W * 0.976, W * 0.976);
    }
    if (st.cue) {
      const g = ctx.createRadialGradient(W / 2, W / 2, W * 0.3, W / 2, W / 2, W * 0.72);
      g.addColorStop(0, 'rgba(255, 236, 196, 0)'); g.addColorStop(1, 'rgba(255, 236, 196, 0.14)');
      ctx.fillStyle = g; ctx.fillRect(0, 0, W, W);
    }
    if (st.mode === 'choose' && st.hover && st.loaded) {
      // the "留下" pill of the browser page
      const px = W * 0.062, label = '留下';
      ctx.font = `400 ${px}px ${FONT.sans}`;
      if ('letterSpacing' in ctx) ctx.letterSpacing = `${(px * 0.3).toFixed(1)}px`;
      const tw = ctx.measureText(label).width, h = px * 2, w = tw + px * 2;
      roundRect(ctx, W / 2 - w / 2, W / 2 - h / 2, w, h, h / 2);
      ctx.fillStyle = 'rgba(17, 13, 9, 0.62)'; ctx.fill();
      ctx.strokeStyle = 'rgba(242, 235, 220, 0.8)'; ctx.lineWidth = W * 0.003; ctx.stroke();
      ctx.fillStyle = COLOR.paper; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      fillText(ctx, label, W / 2 + px * 0.15, W / 2);
    }
  }

  let mode = 'locked', cueSlot = null, dimAll = false, tiles = [null, null, null, null];
  let onActivate = null;
  function refresh() {
    cells.forEach((c, slot) => {
      const st = cellState[slot];
      Object.assign(st, {mode, cue: cueSlot === slot, loaded: !!tiles[slot]});
      c.over.redraw();
      const mat = c.pic.material;
      if (!tiles[slot]) { mat.color.copy(blank); return; }
      // brightness(.36) of the browser page, applied in sRGB like CSS filters
      const dim = dimAll || (cueSlot !== null && cueSlot !== slot);
      const k = dim ? 0.36 : st.hover && (mode === 'look' || mode === 'choose') ? 1.07 : 1;
      mat.color.setRGB(k, k * (dim ? 0.96 : 1), k * (dim ? 0.92 : 1), THREE.SRGBColorSpace);
    });
  }
  const targets = cells.map((c, slot) => stage.addTarget({
    id: `cell-${slot}`, mesh: c.pic,
    enabled: () => (mode === 'look' || mode === 'choose') && !!tiles[slot] && !dimAll && field.visible && !blocked(),
    onHover: on => { cellState[slot].hover = on; refresh(); },
    onSelect: () => onActivate?.(slot, mode)
  }));

  function setUV(mesh, id) {
    const {u0, u1, v0, v1} = tileUV(id);
    const uv = mesh.geometry.attributes.uv;
    // PlaneGeometry vertex order: top-left, top-right, bottom-left, bottom-right
    uv.setXY(0, u0, v1); uv.setXY(1, u1, v1); uv.setXY(2, u0, v0); uv.setXY(3, u1, v0);
    uv.needsUpdate = true;
  }
  function paintPicture(mesh, id) {
    setUV(mesh, id);
    mesh.material.map = atlas.texture;
    mesh.material.color.setRGB(1, 1, 1);
    mesh.material.needsUpdate = true;
    mesh.userData.tile = id;
  }
  function clearPicture(mesh) {
    mesh.material.map = null;
    mesh.material.color.copy(blank);
    mesh.material.needsUpdate = true;
    delete mesh.userData.tile;
  }

  // ───────────── close-up (inspection) ─────────────
  const detailFrame = facing(ANCHORS.detail);
  const DETAIL = 0.92;
  const detail = new THREE.Group();
  detail.name = 'detail';
  detail.visible = false;
  group.add(detail);
  const detailPic = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.MeshBasicMaterial({toneMapped: false}));
  detailPic.renderOrder = 20;
  detail.add(detailPic);
  const detailEdge = new CanvasPlane({width: 1, height: 1, ppm: 600, renderOrder: 21, name: 'detail-frame', paint: ctx => {
    const W = ctx.canvas.width;
    ctx.strokeStyle = 'rgba(255, 232, 186, 0.4)'; ctx.lineWidth = 2; ctx.strokeRect(1, 1, W - 2, W - 2);
  }});
  detailEdge.mesh.position.z = 0.002;
  detail.add(detailEdge.mesh);
  const detailButtons = new THREE.Group();
  orient(detailButtons, facing({...ANCHORS.detail, elevationDeg: ANCHORS.detail.elevationDeg - 18, distance: ANCHORS.detail.distance - 0.1}));
  detailButtons.visible = false;
  group.add(detailButtons);
  const keepW = buttonWidth(labels.keep, {kind: 'primary', size: 0.033}), backW = buttonWidth(labels.back, {size: 0.033});
  const keepBtn = new Button({id: 'detail-keep', label: labels.keep, width: keepW, kind: 'primary', size: 0.033, height: 0.08});
  const backBtn = new Button({id: 'detail-back', label: labels.back, width: backW, size: 0.033, height: 0.08});
  keepBtn.mesh.position.x = -(backW + 0.03) / 2;
  backBtn.mesh.position.x = (keepW + 0.03) / 2;
  detailButtons.add(keepBtn.mesh, backBtn.mesh);
  let detailSlot = null, detailHandlers = {};
  for (const [btn, key] of [[keepBtn, 'keep'], [backBtn, 'back']]) {
    stage.addTarget({id: btn.id, mesh: btn.mesh, enabled: () => detailButtons.visible && detailSlot !== null,
      onHover: on => btn.set({hover: on}), onSelect: () => detailHandlers[key]?.()});
  }

  function openDetail(slot, {reduced, onKeep, onBack}) {
    const id = tiles[slot];
    if (!id) return;
    detailSlot = slot;
    detailHandlers = {keep: onKeep, back: onBack};
    setUV(detailPic, id);
    detailPic.material.map = atlas.texture;
    detailPic.material.needsUpdate = true;
    dimAll = true;
    refresh();
    // From the compartment in the vault to eye level, along the line of sight.
    const fromPos = new THREE.Vector3(...centers[slot]);
    const fromQ = quatOf(frame), toQ = quatOf(detailFrame);
    const toPos = new THREE.Vector3(...detailFrame.center);
    detail.visible = true;
    detailButtons.visible = false;
    const q = new THREE.Quaternion();
    stage.tween(reduced ? 0 : 560, p => {
      detail.position.lerpVectors(fromPos, toPos, p);
      detail.quaternion.copy(q.slerpQuaternions(fromQ, toQ, p));
      const s = cell + (DETAIL - cell) * p;
      detail.scale.set(s, s, 1);
    }, {ease: EASE.out, done: () => { detailButtons.visible = detailSlot !== null; }});
  }
  function closeDetail() {
    if (detailSlot === null) return;
    detailSlot = null;
    detail.visible = false;
    detailButtons.visible = false;
    detailPic.material.map = null;
    dimAll = false;
    refresh();
  }

  return {
    group, field, cells, detail,
    setFloor,
    set onActivate(fn) { onActivate = fn; },
    get mode() { return mode; },
    get detailOpen() { return detailSlot !== null; },
    load(list) {
      if (!Array.isArray(list) || list.length !== 4) throw new RangeError('Four tiles in slot order');
      tiles = [...list];
      cells.forEach((c, i) => paintPicture(c.pic, tiles[i]));
      refresh();
    },
    clear() {
      tiles = [null, null, null, null];
      cells.forEach(c => clearPicture(c.pic));
      cueSlot = null;
      closeDetail();
      refresh();
    },
    setMode(next) { mode = next; refresh(); },
    setCue(slot) { cueSlot = slot ?? null; refresh(); },
    setDim(on) { dimAll = !!on; refresh(); },
    setFieldVisible(on) { field.visible = !!on; },
    tileAt(slot) { return tiles[slot]; },
    openDetail, closeDetail,
    targets
  };

  // ───────────── helpers ─────────────
  function orient(obj, f) {
    obj.position.set(...f.center);
    obj.quaternion.copy(quatOf(f));
  }
  function quatOf(f) {
    const m = new THREE.Matrix4().makeBasis(new THREE.Vector3(...f.right), new THREE.Vector3(...f.up), new THREE.Vector3(...f.normal));
    return new THREE.Quaternion().setFromRotationMatrix(m);
  }
  function toLocal(p, f) {
    const d = [p[0] - f.center[0], p[1] - f.center[1], p[2] - f.center[2]];
    const dt = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
    return [dt(d, f.right), dt(d, f.up), dt(d, f.normal)];
  }
}

// Orient any object to a facing() frame (used by the page for panels).
export function orientTo(THREE, obj, f) {
  obj.position.set(...f.center);
  const m = new THREE.Matrix4().makeBasis(new THREE.Vector3(...f.right), new THREE.Vector3(...f.up), new THREE.Vector3(...f.normal));
  obj.quaternion.setFromRotationMatrix(m);
  return obj;
}
