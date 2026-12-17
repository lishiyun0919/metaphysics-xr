// Text, buttons and panels for the VR page: drawn on 2D canvases, shown as flat meshes in the room.
// Sizes are in metres. Text wraps only between phrases (splitPhrases, as on the browser page), never inside one.
// Palette and type follow app/style.css: mineral blue, red ochre, paper white, dark gold; the pictures stay the
// brightest, most saturated thing in view.
import * as THREE from '../vendor/three/three.module.js';
import {splitPhrases} from '../copy.mjs';

export const COLOR = Object.freeze({
  ink: '#110e0b', ink2: '#1b1612', ink3: '#251e17', panel: 'rgba(27, 22, 17, 0.95)',
  paper: '#f2ebdc', paperDim: 'rgba(242, 235, 220, 0.72)', paperFaint: 'rgba(242, 235, 220, 0.48)',
  paperLine: 'rgba(242, 235, 220, 0.22)', gold: '#b8954f', goldBright: '#dcc07f',
  goldLine: 'rgba(216, 186, 120, 0.55)', goldDim: 'rgba(184, 149, 79, 0.38)',
  blue: '#3e5f95', ochre: '#b45a30', sheetInk: '#2b2116'
});
// Canvas text falls back glyph by glyph; Quest's browser ships Noto CJK.
export const FONT = Object.freeze({
  serif: '"Noto Serif CJK SC", "Noto Serif SC", "Source Han Serif SC", "Songti SC", "STSong", serif',
  sans: '"Noto Sans CJK SC", "Noto Sans SC", "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", sans-serif',
  kai: '"Kaiti SC", "STKaiti", "KaiTi", "AR PL UKai CN", "Noto Serif CJK SC", "Noto Serif SC", serif'
});

// Test-only record of every string drawn (enabled by the page only under the E2E flag), so the tests can
// prove that no part of the forecast was ever drawn before the visitor opened it.
const log = {on: false, items: []};
export function setTextLog(on) { log.on = !!on; log.items.length = 0; }
export const textLog = () => log.items.slice();
export function fillText(ctx, text, x, y) {
  if (log.on) log.items.push(String(text));
  ctx.fillText(text, x, y);
}

let anisotropy = 4;
export function setAnisotropy(n) { anisotropy = Math.max(1, n | 0); }

function makeTexture(canvas) {
  const t = new THREE.CanvasTexture(canvas);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = anisotropy;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.magFilter = THREE.LinearFilter;
  t.generateMipmaps = true;
  return t;
}

// A flat, canvas-painted rectangle. `paint(ctx, plane)` draws in canvas pixels (plane.ppm pixels per metre).
export class CanvasPlane {
  constructor({width, height, ppm = 1200, paint, renderOrder = 10, depthTest = true, name = ''}) {
    this.ppm = ppm;
    this.paint = paint;
    this.canvas = document.createElement('canvas');
    this.texture = makeTexture(this.canvas);
    this.material = new THREE.MeshBasicMaterial({map: this.texture, transparent: true, depthWrite: false, depthTest,
      toneMapped: false});
    this.mesh = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), this.material);
    this.mesh.renderOrder = renderOrder;
    this.mesh.name = name;
    this.width = 0;
    this.height = 0;
    this.resize(width, height);
  }
  resize(width, height) {
    const w = Math.max(2, Math.round(width * this.ppm)), h = Math.max(2, Math.round(height * this.ppm));
    if (w !== this.canvas.width || h !== this.canvas.height) {
      this.canvas.width = w;
      this.canvas.height = h;
      // A texture keeps the storage it was first uploaded with: a new size needs a new texture.
      this.texture.dispose();
      this.texture = makeTexture(this.canvas);
      this.material.map = this.texture;
      this.material.needsUpdate = true;
    }
    this.width = width;
    this.height = height;
    this.mesh.scale.set(width, height, 1);
    this.redraw();
  }
  redraw() {
    const ctx = this.canvas.getContext('2d');
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
    this.paint?.(ctx, this);
    this.texture.needsUpdate = true;
  }
  set opacity(v) { this.material.opacity = v; this.mesh.visible = v > 0.001; }
  get opacity() { return this.material.opacity; }
  dispose() {
    this.mesh.removeFromParent();
    this.mesh.geometry.dispose();
    this.material.dispose();
    this.texture.dispose();
  }
}

// ───────────────────────── text layout ─────────────────────────
function setFont(ctx, b, ppm) {
  const px = b.size * ppm;
  ctx.font = `${b.weight ?? 400} ${px}px ${FONT[b.font ?? 'sans']}`;
  if ('letterSpacing' in ctx) ctx.letterSpacing = `${((b.tracking ?? 0) * px).toFixed(2)}px`;
  return px;
}

// Lines no wider than maxW (pixels). Breaks between phrases; a phrase longer than a line breaks by character.
export function wrapText(ctx, text, maxW) {
  const lines = [];
  for (const para of String(text).split('\n')) {
    let line = '';
    for (const ph of splitPhrases(para)) {
      if (ctx.measureText(line + ph).width <= maxW) { line += ph; continue; }
      if (line) { lines.push(line); line = ''; }
      if (ctx.measureText(ph).width <= maxW) { line = ph; continue; }
      for (const ch of ph) {
        if (line && ctx.measureText(line + ch).width > maxW) { lines.push(line); line = ''; }
        line += ch;
      }
    }
    lines.push(line);
  }
  return lines;
}

const scratch = document.createElement('canvas').getContext('2d');

// blocks: [{text, size (m), font: 'serif'|'sans'|'kai', color, weight, lh (line height, em), gap (m, after),
//           align: 'center'|'left'|'right', tracking (em)}]. Returns lines with baselines in pixels.
export function layoutText(blocks, maxWpx, ppm, ctx = scratch) {
  let y = 0;
  const lines = [];
  for (const b of blocks) {
    if (!b) continue;
    if (b.text === undefined || b.text === null || b.text === '') { y += (b.gap ?? 0) * ppm; continue; }
    const px = setFont(ctx, b, ppm);
    const lh = px * (b.lh ?? 1.6);
    for (const text of wrapText(ctx, b.text, maxWpx)) {
      lines.push({b, text, y: y + lh / 2});
      y += lh;
    }
    y += (b.gap ?? 0) * ppm;
  }
  return {lines, height: y};
}

export function drawLines(ctx, layout, x0, widthPx, y0, ppm) {
  ctx.textBaseline = 'middle';
  for (const l of layout.lines) {
    setFont(ctx, l.b, ppm);
    ctx.fillStyle = l.b.color ?? COLOR.paper;
    const align = l.b.align ?? 'center';
    ctx.textAlign = align;
    const x = align === 'center' ? x0 + widthPx / 2 : align === 'right' ? x0 + widthPx : x0;
    fillText(ctx, l.text, x, y0 + l.y);
  }
}

export function roundRect(ctx, x, y, w, h, r) {
  const rr = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + rr, y);
  ctx.arcTo(x + w, y, x + w, y + h, rr);
  ctx.arcTo(x + w, y + h, x, y + h, rr);
  ctx.arcTo(x, y + h, x, y, rr);
  ctx.arcTo(x, y, x + w, y, rr);
  ctx.closePath();
}

// A block of text, optionally on a dark panel. Its height follows the text.
export class TextPanel extends CanvasPlane {
  constructor({width, blocks = [], padding = 0, ppm = 1100, background = null, border = null, radius = 0.018,
    minHeight = 0, renderOrder = 10, name = '', extra = null}) {
    super({width, height: 0.01, ppm, renderOrder, name, paint: (ctx, p) => p.paintPanel(ctx)});
    Object.assign(this, {padding, background, border, radius, minHeight, extra, blocks: []});
    this.setBlocks(blocks);
  }
  setBlocks(blocks) {
    this.blocks = blocks.filter(Boolean);
    const inner = (this.width - 2 * this.padding) * this.ppm;
    this.layout = layoutText(this.blocks, inner, this.ppm);
    const extraH = this.extra?.height ?? 0;
    const height = Math.max(this.minHeight, this.layout.height / this.ppm + extraH + 2 * this.padding);
    this.resize(this.width, height);
  }
  paintPanel(ctx) {
    if (!this.layout) return;                           // still constructing
    const W = this.canvas.width, H = this.canvas.height, ppm = this.ppm;
    if (this.background) {
      roundRect(ctx, 1, 1, W - 2, H - 2, this.radius * ppm);
      ctx.fillStyle = this.background;
      ctx.fill();
      if (this.border) { ctx.strokeStyle = this.border; ctx.lineWidth = Math.max(1.5, ppm * 0.0016); ctx.stroke(); }
    }
    const pad = this.padding * ppm;
    drawLines(ctx, this.layout, pad, W - 2 * pad, pad, ppm);
    this.extra?.draw?.(ctx, {x: pad, y: pad + this.layout.height, w: W - 2 * pad, ppm});
  }
}

// ───────────────────────── buttons ─────────────────────────
// kind: primary | ghost | text | option (radio, no default) | toggle (layer on/off)
export class Button extends CanvasPlane {
  constructor({id, label, width, height, kind = 'ghost', size = 0.027, ppm = 1500, renderOrder = 12}) {
    // the pill grows with its label so that larger type keeps the same margins
    super({width, height: height ?? Math.max(0.068, size * 2.4), ppm, renderOrder, name: id, paint: (ctx, p) => p.paintButton(ctx)});
    Object.assign(this, {id, label, kind, size, enabled: true, hover: false, selected: false});
    this.redraw();
  }
  set(props) {
    let dirty = false;
    for (const [k, v] of Object.entries(props)) if (this[k] !== v) { this[k] = v; dirty = true; }
    if (dirty) this.redraw();
    return this;
  }
  paintButton(ctx) {
    if (this.label === undefined) return;               // still constructing
    const W = this.canvas.width, H = this.canvas.height, ppm = this.ppm;
    const lw = Math.max(1.5, ppm * 0.0014);
    const hot = this.hover && this.enabled;
    ctx.globalAlpha = this.enabled ? 1 : 0.38;
    roundRect(ctx, lw, lw, W - 2 * lw, H - 2 * lw, H / 2);
    let text = COLOR.paper;
    if (this.kind === 'primary') {
      ctx.fillStyle = hot ? COLOR.goldBright : COLOR.paper;
      ctx.fill();
      text = COLOR.ink;
    } else if (this.kind === 'text') {
      if (hot) { ctx.strokeStyle = COLOR.paperLine; ctx.lineWidth = lw; ctx.stroke(); }
      text = hot ? COLOR.paper : COLOR.paperDim;
    } else {
      const on = this.selected;
      ctx.fillStyle = on ? 'rgba(242, 235, 220, 0.12)' : hot ? 'rgba(242, 235, 220, 0.07)' : 'rgba(17, 14, 11, 0.55)';
      ctx.fill();
      ctx.strokeStyle = on ? COLOR.goldBright : hot ? COLOR.paper : 'rgba(242, 235, 220, 0.36)';
      ctx.lineWidth = lw * (on ? 1.6 : 1);
      ctx.stroke();
      text = on || hot ? COLOR.paper : COLOR.paperDim;
      if (this.kind === 'ghost') text = COLOR.paper;
    }
    const px = this.size * ppm;
    ctx.font = `400 ${px}px ${FONT.sans}`;
    if ('letterSpacing' in ctx) ctx.letterSpacing = `${(0.16 * px).toFixed(2)}px`;
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'center';
    ctx.fillStyle = text;
    let cx = W / 2;
    if (this.kind === 'option' || this.kind === 'toggle') {
      // A mark before the label: a radio dot, or ▣ / □ for a layer that lies on the stack or aside.
      const m = px * 0.62, gap = px * 0.55;
      const tw = ctx.measureText(this.label).width;
      const x = (W - (m + gap + tw)) / 2, y = H / 2 - m / 2;
      ctx.lineWidth = lw;
      ctx.strokeStyle = this.selected ? COLOR.goldBright : COLOR.paperDim;
      if (this.kind === 'option') {
        ctx.beginPath(); ctx.arc(x + m / 2, H / 2, m / 2, 0, Math.PI * 2); ctx.stroke();
        if (this.selected) { ctx.fillStyle = COLOR.goldBright; ctx.beginPath(); ctx.arc(x + m / 2, H / 2, m * 0.26, 0, Math.PI * 2); ctx.fill(); }
      } else {
        ctx.strokeRect(x, y, m, m);
        if (this.selected) { ctx.fillStyle = COLOR.goldBright; ctx.fillRect(x + m * 0.24, y + m * 0.24, m * 0.52, m * 0.52); }
      }
      ctx.fillStyle = text;
      ctx.textAlign = 'left';
      fillText(ctx, this.label, x + m + gap, H / 2);
    } else {
      fillText(ctx, this.label, cx, H / 2);
    }
    ctx.globalAlpha = 1;
  }
}

// Width for a button that fits its label (metres).
export function buttonWidth(label, {size = 0.027, kind = 'ghost', min = 0.2} = {}) {
  const ppm = 1500, px = size * ppm;
  scratch.font = `400 ${px}px ${FONT.sans}`;
  if ('letterSpacing' in scratch) scratch.letterSpacing = `${(0.16 * px).toFixed(2)}px`;
  const mark = kind === 'option' || kind === 'toggle' ? px * 1.2 : 0;
  return Math.max(min, (scratch.measureText(label).width + mark) / ppm + size * 2.6);
}
