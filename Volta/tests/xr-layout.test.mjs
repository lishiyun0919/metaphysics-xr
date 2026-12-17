// The VR rooms are part of the stimulus: these tests pin the geometry that docs/03_Engineering.md and the
// paper describe. Pure Node, no browser or headset. Passing says the numbers are what the docs claim; it
// says nothing about comfort, legibility on a real Quest 3, or how anyone will behave.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {TILES, atlasStyle} from '../core/stimuli.mjs';
import {XR_LAYOUT_VERSION, FIELD, ANCHORS, TABLE, ATLAS_PX, facing, fieldCells, squareCorners, solidAngle,
  elevationOf, azimuthOf, headingOf, tileUV, tableFrame, dot, cross, norm} from '../app/xr/layout.mjs';

const near = (a, b, eps, msg = '') => assert.ok(Math.abs(a - b) <= eps, `${msg} ${a} ≠ ${b} (±${eps})`);
const rad = d => d * Math.PI / 180;
const deg = r => r * 180 / Math.PI;
// Hamilton product, [x, y, z, w]
const qmul = ([ax, ay, az, aw], [bx, by, bz, bw]) => [
  aw * bx + ax * bw + ay * bz - az * by,
  aw * by - ax * bz + ay * bw + az * bx,
  aw * bz + ax * by - ay * bx + az * bw,
  aw * bw - ax * bx - ay * by - az * bz
];
const yawQ = d => [0, Math.sin(rad(d) / 2), 0, Math.cos(rad(d) / 2)];     // counter-clockwise about +y (turn left)
const pitchQ = d => [Math.sin(rad(d) / 2), 0, 0, Math.cos(rad(d) / 2)];   // about +x (look up)
const rollQ = d => [0, 0, Math.sin(rad(d) / 2), Math.cos(rad(d) / 2)];

test('Layout version and the stimulus numbers are the ones the docs describe', () => {
  assert.equal(XR_LAYOUT_VERSION, 'xr-layout-01');
  assert.deepEqual({...FIELD}, {elevationDeg: 40, azimuthDeg: 0, distance: 3.0, size: 1.9, gap: 0.05});
  assert.ok(Object.isFrozen(FIELD) && Object.isFrozen(ANCHORS) && Object.isFrozen(TABLE));
  for (const a of Object.values(ANCHORS)) assert.ok(Object.isFrozen(a));
});

test('The four compartments subtend exactly equal solid angles; left and right mirror each other', () => {
  const {frame, cell, centers} = fieldCells();
  const omega = centers.map(c => solidAngle(squareCorners(c, frame.right, frame.up, cell)));
  for (const w of omega) near(w, omega[0], 1e-12, 'solid angle');
  near(omega[0], 0.0863, 5e-4, 'about 0.086 sr each');
  const el = centers.map(elevationOf), az = centers.map(azimuthOf);
  near(az[0], -az[1], 1e-9, 'upper pair azimuth');
  near(az[2], -az[3], 1e-9, 'lower pair azimuth');
  near(el[0], el[1], 1e-9, 'upper pair elevation');
  near(el[2], el[3], 1e-9, 'lower pair elevation');
  // Slot order is 左上, 右上, 左下, 右下 (core/volta.mjs).
  assert.ok(az[0] < 0 && az[1] > 0 && az[2] < 0 && az[3] > 0);
  // The real asymmetry: the upper pair is about 18° higher. It is not equalised by geometry; layoutFor()
  // spreads every picture over every slot, so it is counterbalanced across visitors instead.
  near(el[0], 48.4, 0.1, 'upper pair');
  near(el[2], 30.3, 0.1, 'lower pair');
  // Every compartment is the same square, about 17–18° across.
  const across = deg(2 * Math.atan(cell / 2 / norm(frame.center)));
  assert.ok(across > 16 && across < 19, `compartment ${across.toFixed(1)}°`);
});

test('facing() gives an orthonormal frame whose normal points back at the eyes', () => {
  for (const anchor of [FIELD, ...Object.values(ANCHORS)]) {
    const f = facing(anchor);
    near(norm(f.right), 1, 1e-12); near(norm(f.up), 1, 1e-12); near(norm(f.normal), 1, 1e-12);
    near(dot(f.right, f.up), 0, 1e-12); near(dot(f.right, f.normal), 0, 1e-12); near(dot(f.up, f.normal), 0, 1e-12);
    near(norm(f.center), anchor.distance, 1e-12);
    near(dot(f.normal, f.center), -anchor.distance, 1e-12, 'faces the eyes');
    near(f.right[1], 0, 1e-12, 'right stays horizontal: no roll');
    near(elevationOf(f.center), anchor.elevationDeg, 1e-9);
    near(azimuthOf(f.center), anchor.azimuthDeg ?? 0, 1e-9);
    // right × up = normal: the text on every panel reads left to right, never mirrored
    const n = cross(f.right, f.up);
    for (let i = 0; i < 3; i++) near(n[i], f.normal[i], 1e-12);
  }
});

test('Reading panels sit near eye level at a focusable distance; only the field is overhead', () => {
  for (const [name, a] of Object.entries(ANCHORS)) {
    assert.ok(a.elevationDeg >= -15 && a.elevationDeg <= 15, `${name}: ${a.elevationDeg}°`);
    assert.ok(a.distance >= 1.3 && a.distance <= 3.0, `${name}: ${a.distance} m`);
  }
  // The caption and the room prompt hang below the painted field: its lowest corners are about 21° up.
  const f = facing(FIELD);
  const lower = Math.min(...squareCorners(f.center, f.right, f.up, FIELD.size).map(elevationOf));
  near(lower, 21.4, 0.1, 'lowest corner of the field');
  assert.ok(ANCHORS.caption.elevationDeg + 6 < lower);
});

test('Heading follows the turn of the head and ignores looking up, down or tilting', () => {
  near(headingOf([0, 0, 0, 1]), 0, 1e-12);
  for (const d of [-170, -135, -90, -30, 0, 15, 90, 135, 179]) {
    near(deg(headingOf(yawQ(d))), d, 1e-9, `yaw ${d}`);
    for (const p of [-60, -20, 25, 70]) near(deg(headingOf(qmul(yawQ(d), pitchQ(p)))), d, 1e-9, `yaw ${d} pitch ${p}`);
    near(deg(headingOf(qmul(yawQ(d), rollQ(25)))), d, 1e-9, `yaw ${d} roll 25`);
  }
  // Straight up or straight down has no heading: the rooms keep the default direction.
  assert.equal(headingOf(pitchQ(90)), 0);
  assert.equal(headingOf(pitchQ(-90)), 0);
});

test('Each picture is cropped from the same atlas cell as on the browser page, 3 px inside its edges', async () => {
  const png = await readFile(new URL('../assets/odyssey-atlas.png', import.meta.url));
  assert.equal(png.toString('ascii', 12, 16), 'IHDR');
  assert.deepEqual({w: png.readUInt32BE(16), h: png.readUInt32BE(20)}, {...ATLAS_PX});
  const seen = new Set();
  for (const t of TILES) {
    // CSS: background-size 400% 200%; position p% lines the image's p% point up with the box's p% point,
    // which shows column 3p/100 and row p/100.
    const [px, py] = atlasStyle(t.id).backgroundPosition.split(' ').map(parseFloat);
    const col = px * 3 / 100, row = py / 100;
    near(col, Math.round(col), 1e-9); near(row, Math.round(row), 1e-9);
    const c = Math.round(col), r = Math.round(row);
    const uv = tileUV(t.id);
    near(uv.u0, c / 4 + 3 / ATLAS_PX.w, 1e-12); near(uv.u1, (c + 1) / 4 - 3 / ATLAS_PX.w, 1e-12);
    // texture v runs upwards; the CSS row counts from the top
    near(1 - uv.v1, r / 2 + 3 / ATLAS_PX.h, 1e-12); near(1 - uv.v0, (r + 1) / 2 - 3 / ATLAS_PX.h, 1e-12);
    seen.add(`${c},${r}`);
  }
  assert.equal(seen.size, TILES.length, 'no two pictures share a crop');
  assert.throws(() => tileUV('Z9'), RangeError);
});

test('The light table is below the eyes, within reach, tilted towards the visitor, and holds the stack and three aside slots', () => {
  const f = tableFrame();
  near(f.center[1], -TABLE.drop, 1e-12);
  assert.ok(norm(f.center) < 0.85, `table centre ${norm(f.center).toFixed(2)} m from the eyes`);
  assert.ok(azimuthOf(f.center) < 0, 'to the left of the text column');
  near(norm(f.along), 1, 1e-12); near(norm(f.normal), 1, 1e-12); near(dot(f.along, f.normal), 0, 1e-12);
  near(dot(f.right, f.along), 0, 1e-12); near(dot(f.right, f.normal), 0, 1e-12);
  assert.ok(dot(f.normal, f.center) < 0, 'the top faces the eyes');
  near(deg(Math.acos(f.normal[1])), TABLE.tiltDeg, 1e-9, 'tilt');
  const inside = (x, y, w, h) => Math.abs(x) + w / 2 <= f.width / 2 + 1e-9 && Math.abs(y) + h / 2 <= f.depth / 2 + 1e-9;
  assert.ok(inside(f.stack[0], f.stack[1], TABLE.sheetW, TABLE.sheetH), 'stack');
  assert.equal(f.aside.length, 3);
  for (const [x, y] of f.aside) {
    assert.ok(inside(x, y, f.asideW, f.asideH), 'aside slot');
    assert.ok(x - f.asideW / 2 > f.stack[0] + TABLE.sheetW / 2, 'aside slots never overlap the stack');
  }
  for (let i = 1; i < 3; i++) assert.ok(f.aside[i - 1][1] - f.aside[i][1] >= f.asideH, 'aside slots never overlap each other');
});
