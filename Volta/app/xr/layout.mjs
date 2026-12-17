// Geometry of the VR rooms, in metres, relative to the visitor's eyes at the moment the rooms are placed.
// "Room frame": x to the right, y up, z towards the visitor (the visitor looks down −z), origin between the eyes.
// Pure functions, no three.js: the arm-independent symmetry of the picture field is unit-tested in Node
// (tests/xr-layout.test.mjs). Change a number here only together with docs/03_Engineering.md and HANDOFF.md:
// every value below is part of the stimulus.
import {TILES} from '../../core/stimuli.mjs';

export const XR_LAYOUT_VERSION = 'xr-layout-01';

// The painted field: four equal compartments (slot order 左上, 右上, 左下, 右下, as in core/volta.mjs) on one
// flat panel set into the vault, centred straight ahead at 40° above eye level and turned to face the eyes.
// Facing the eyes makes the four pictures subtend exactly equal angles; the upper pair still sits higher
// (more neck extension) than the lower pair, which layout counterbalancing (layoutFor) spreads over slots.
export const FIELD = Object.freeze({elevationDeg: 40, azimuthDeg: 0, distance: 3.0, size: 1.9, gap: 0.05});

// Where everything else hangs. Elevation and azimuth in degrees (azimuth > 0 is to the visitor's right).
export const ANCHORS = Object.freeze({
  start: Object.freeze({elevationDeg: 2, azimuthDeg: 0, distance: 2.1}),
  caption: Object.freeze({elevationDeg: 11, azimuthDeg: 0, distance: 2.6}),    // cue caption and room prompt
  detail: Object.freeze({elevationDeg: 9, azimuthDeg: 0, distance: 1.75}),     // an inspected picture, brought down
  confirm: Object.freeze({elevationDeg: 2, azimuthDeg: 0, distance: 1.6}),
  threshold: Object.freeze({elevationDeg: 3, azimuthDeg: 0, distance: 2.0}),
  overlay: Object.freeze({elevationDeg: -3, azimuthDeg: 8, distance: 1.5}),    // basis, options, restart (over the table)
  column: Object.freeze({elevationDeg: -6, azimuthDeg: 24, distance: 1.38})    // reveal text column (its middle)
});

// The light table for the card, below eye level and slightly to the left of the text column, tilted towards
// the visitor like a lectern. Sheet and rack sizes in metres; the aside scale is close to the browser page's (0.26–0.3).
export const TABLE = Object.freeze({
  azimuthDeg: -13, drop: 0.5, reach: 0.64, tiltDeg: 30,
  sheetW: 0.46, sheetH: 0.43, tabH: 0.03, margin: 0.035, gap: 0.035, asideScale: 0.28
});

const rad = d => d * Math.PI / 180;
export const add = (...vs) => vs.reduce((s, v) => [s[0] + v[0], s[1] + v[1], s[2] + v[2]], [0, 0, 0]);
export const scale = (v, k) => [v[0] * k, v[1] * k, v[2] * k];
export const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
export const norm = v => Math.hypot(v[0], v[1], v[2]);
export const unit = v => scale(v, 1 / norm(v));

// A point at the given elevation, azimuth and distance from the eyes, with a frame that faces the eyes:
// right (horizontal), up (towards higher elevation), normal (back towards the eyes).
export function facing({elevationDeg, azimuthDeg = 0, distance}) {
  const e = rad(elevationDeg), a = rad(azimuthDeg);
  const dir = [Math.sin(a) * Math.cos(e), Math.sin(e), -Math.cos(a) * Math.cos(e)];
  const normal = scale(dir, -1);
  const right = [Math.cos(a), 0, Math.sin(a)];
  return {center: scale(dir, distance), right, up: cross(normal, right), normal};
}

// Centres of the four compartments in slot order, and the side of one square compartment.
export function fieldCells(field = FIELD) {
  const frame = facing(field);
  const cell = (field.size - field.gap) / 2;
  const off = (cell + field.gap) / 2;
  const signs = [[-1, 1], [1, 1], [-1, -1], [1, -1]];          // 左上, 右上, 左下, 右下
  const centers = signs.map(([sx, sy]) => add(frame.center, scale(frame.right, sx * off), scale(frame.up, sy * off)));
  return {frame, cell, centers};
}

// Corners of a square of side `side` centred at `c` in the plane spanned by right/up (counter-clockwise).
export function squareCorners(c, right, up, side) {
  const h = side / 2;
  return [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([sx, sy]) => add(c, scale(right, sx * h), scale(up, sy * h)));
}

// Solid angle (steradians) of a planar polygon seen from the origin (sum of Van Oosterom–Strackee triangles).
export function solidAngle(corners) {
  let total = 0;
  for (let i = 1; i < corners.length - 1; i++) {
    const [a, b, c] = [corners[0], corners[i], corners[i + 1]];
    const la = norm(a), lb = norm(b), lc = norm(c);
    const num = dot(a, cross(b, c));
    const den = la * lb * lc + dot(a, b) * lc + dot(a, c) * lb + dot(b, c) * la;
    total += 2 * Math.atan2(num, den);
  }
  return Math.abs(total);
}

export const elevationOf = p => Math.atan2(p[1], Math.hypot(p[0], p[2])) * 180 / Math.PI;
export const azimuthOf = p => Math.atan2(p[0], -p[2]) * 180 / Math.PI;

// The visitor's heading (yaw, radians, counter-clockwise about +y) from a head orientation quaternion
// [x, y, z, w]: the direction the face points, flattened onto the floor. Rooms are turned to this heading
// once, when they are placed; afterwards they stay fixed in the world (no head-locked content).
export function headingOf([x, y, z, w]) {
  // Forward = q · (0, 0, −1)
  const fx = -(2 * (x * z + w * y));
  const fz = -(1 - 2 * (x * x + y * y));
  if (Math.hypot(fx, fz) < 1e-6) return 0;                    // looking straight up or down: keep north
  return Math.atan2(-fx, -fz);
}

// Atlas crop of a tile, as texture coordinates (u right, v up, image top at v = 1). The atlas is 4 columns
// × 2 rows (core/stimuli.mjs); this is the same crop as atlasStyle()'s CSS background, shrunk by `inset`
// pixels so that mipmapping never bleeds a neighbouring picture into the edge of a compartment.
export const ATLAS_PX = Object.freeze({w: 1774, h: 887});
export function tileUV(id, {inset = 3, atlas = ATLAS_PX} = {}) {
  const t = TILES.find(x => x.id === id);
  if (!t) throw new RangeError('Unknown tile');
  const iu = inset / atlas.w, iv = inset / atlas.h;
  return {u0: t.col / 4 + iu, u1: (t.col + 1) / 4 - iu, v0: 1 - (t.row + 1) / 2 + iv, v1: 1 - t.row / 2 - iv};
}

// The light table: centre, in-plane axes and the stack / aside positions of the card sheets, in the room
// frame. "along" points away from the visitor across the tilted surface; "normal" points up out of it.
export function tableFrame(t = TABLE) {
  const a = rad(t.azimuthDeg), tilt = rad(t.tiltDeg);
  const fwd = [Math.sin(a), 0, -Math.cos(a)];                 // horizontal, away from the visitor
  const right = [Math.cos(a), 0, Math.sin(a)];
  const center = add([0, -t.drop, 0], scale(fwd, t.reach));
  const along = add(scale([0, 1, 0], Math.sin(tilt)), scale(fwd, Math.cos(tilt)));
  const normal = add(scale([0, 1, 0], Math.cos(tilt)), scale(fwd, -Math.sin(tilt)));
  const asideW = t.sheetW * t.asideScale, asideH = t.sheetH * t.asideScale;
  const width = t.margin * 2 + t.sheetW + t.gap + asideW;
  const depth = t.margin * 2 + t.sheetH + t.tabH;             // room for the sheet tabs
  // Positions in table coordinates (x along `right`, y along `along`), origin at the table centre.
  const stack = [-width / 2 + t.margin + t.sheetW / 2, -0.02];
  const asideX = width / 2 - t.margin - asideW / 2;
  const pitch = t.sheetH / 3;                                 // three rows; each label sits above its sheet
  const aside = [0, 1, 2].map(i => [asideX, stack[1] + t.sheetH / 2 - pitch * (i + 0.5) - 0.008]);
  return {center, right, along, normal, width, depth, stack, aside, asideW, asideH, pitch};
}
