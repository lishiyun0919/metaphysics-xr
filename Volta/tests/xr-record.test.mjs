// The VR page's exported demo record. It may say HOW a session ran (headset or flat-screen preview, which
// inputs were used, how often the visitor left and came back) but never WHAT the body did: no head, hand or
// controller poses, no gaze or pointing directions, no hover or dwell times, no device identifiers.
// These tests check the record builder only; tests/e2e/xr.e2e.mjs checks the file the page really writes.
import test from 'node:test';
import assert from 'node:assert/strict';
import {createTrial, forecastRules02} from '../core/volta.mjs';
import {buildXRRecord, MEDIA, XR_APP_VERSION} from '../app/xr/record.mjs';
import {XR_LAYOUT_VERSION} from '../app/xr/layout.mjs';
import {TIMING} from '../app/timing.mjs';
import {XR_COPY_VERSION, XR_UI, UI} from '../app/copy.mjs';
import {encodeCondition} from '../app/condition.mjs';

export const FORBIDDEN_KEY = /pose|position|orientation|quaternion|matrix|gaze|eye|head|ray|direction|point(er|ing)|hover|dwell|joint|finger|velocity|device|agent|model|serial|ip$|fingerprint|screen|viewport|locale|timezone/i;

function finishedTrial({arm = 'STORY', layoutId = 5} = {}) {
  let t = 0;
  const trial = createTrial({arm, layoutId, now: () => (t += 250), predictor: forecastRules02});
  const {A, B} = trial.layout;
  trial.startA();
  trial.inspect(A[1]);
  trial.seal(A[2]);
  trial.enterB();
  trial.chooseB(B[0]);
  trial.reveal();
  trial.showGuide();
  trial.decide('later');
  return trial.exportDemo();
}
function args(over = {}) {
  const condition = {arm: 'STORY', layoutId: 5, card: 'threshold', assignment: 'url'};
  return {
    core: finishedTrial(), condition, conditionCode: encodeCondition(condition),
    scene: {id: 'xr-schematic-hall-01+atlas-2x4-illustration', synthetic: true},
    timing: TIMING, presentation: {cueSpeech: 'off', reducedMotion: false}, basisViewed: true,
    copyVersion: XR_COPY_VERSION,
    xr: {medium: MEDIA.immersive, layoutVersion: XR_LAYOUT_VERSION, referenceSpace: 'local-floor',
      inputs: ['controller'], sessions: 1, interruptions: []},
    ...over
  };
}
function* keys(value, path = '') {
  if (Array.isArray(value)) { for (const [i, v] of value.entries()) yield* keys(v, `${path}[${i}]`); return; }
  if (value && typeof value === 'object') for (const [k, v] of Object.entries(value)) { yield [k, `${path}.${k}`]; yield* keys(v, `${path}.${k}`); }
}

test('The record keeps the core record intact and adds an app section that says how the session ran', () => {
  const a = args();
  const r = buildXRRecord(a);
  for (const k of Object.keys(a.core)) assert.deepEqual(r[k], a.core[k], k);
  assert.equal(r.mode, 'demo');
  assert.equal(r.app.version, XR_APP_VERSION);
  assert.equal(r.app.copyVersion, XR_COPY_VERSION);
  assert.equal(r.app.conditionCode, a.conditionCode);
  assert.equal(r.app.sceneSynthetic, true);
  assert.deepEqual(r.app.timing, {cueMs: TIMING.cueMs, guideDelayMs: TIMING.guideDelayMs});
  assert.deepEqual(r.app.xr, {medium: 'webxr-immersive-vr', layoutVersion: 'xr-layout-01', referenceSpace: 'local-floor',
    inputs: ['controller'], sessions: 1, interruptions: []});
  assert.match(r.app.note, /^DEMO/);
  assert.match(r.app.note, /never pool/);
  // The sealed forecast is the rules-02 forecast of the first room, untouched by the VR layer.
  assert.equal(r.prediction.version, 'illustrative-rules-02');
  assert.deepEqual(r.prediction, forecastRules02({arm: 'STORY', layoutId: 5, savedA: r.savedA, openedA: [r.layout.A[1]]}));
  JSON.parse(JSON.stringify(r));
});

test('Nothing the VR layer adds could hold a pose, a gaze, a pointing direction, hover time or a device detail', () => {
  const a = args({xr: {medium: MEDIA.immersive, layoutVersion: XR_LAYOUT_VERSION, referenceSpace: 'local-floor',
    inputs: ['hand', 'controller', 'hand'], sessions: 2,
    interruptions: [{phase: 'cue', kind: 'session-ended', headPose: [0, 1.6, 0], at: 1234}]}});
  const r = buildXRRecord(a);
  // The core record's own fields (pinned by tests/core.test.mjs; its flags.pose means "kept B1, the
  // painted pose", not a body pose) come through unchanged; the VR layer adds the app section only.
  assert.deepEqual(Object.keys(r).sort(), [...Object.keys(a.core), 'app'].sort());
  for (const [k, where] of keys(r.app, 'app')) assert.doesNotMatch(k, FORBIDDEN_KEY, `forbidden key at ${where}`);
  // Extra fields given to the builder are dropped, not passed through.
  assert.deepEqual(r.app.xr.interruptions, [{phase: 'cue', kind: 'session-ended'}]);
  assert.deepEqual(r.app.xr.inputs, ['controller', 'hand']);
  assert.deepEqual(Object.keys(r.app.xr).sort(), ['inputs', 'interruptions', 'layoutVersion', 'medium', 'referenceSpace', 'sessions']);
});

test('Inputs are reduced to the two kinds the page supports', () => {
  const r = buildXRRecord(args({xr: {...args().xr, inputs: ['gamepad', 'controller', 'Quest 3 Touch Plus', 'hand', 'controller']}}));
  assert.deepEqual(r.app.xr.inputs, ['controller', 'hand']);
});

test('A medium is required, and a preview is labelled so it can never be pooled with headset sessions', () => {
  assert.throws(() => buildXRRecord(args({xr: {...args().xr, medium: undefined}})), RangeError);
  assert.throws(() => buildXRRecord(args({xr: {...args().xr, medium: 'browser'}})), RangeError);
  assert.throws(() => buildXRRecord(args({core: {...finishedTrial(), mode: 'study'}})), TypeError);
  assert.throws(() => buildXRRecord(args({core: null})), TypeError);
  const preview = buildXRRecord(args({xr: {...args().xr, medium: MEDIA.preview, referenceSpace: null}}));
  const vr = buildXRRecord(args());
  assert.equal(preview.app.xr.medium, 'webxr-preview');
  assert.notEqual(preview.app.note, vr.app.note);
  assert.match(preview.app.note, /flat screen/);
  assert.match(preview.app.note, /never pool .*headset/);
  assert.match(vr.app.note, /never pool .*browser page/);
});

test('VR wording shows no condition, hypothesis, probability or forecast before the card is opened', () => {
  const RESEARCH = /SPACE|BODY|STORY|概率|%|假设|研究问题|Did You Predict|准确率|模型性能|预测|猜/;
  const flat = Object.entries(XR_UI).flatMap(([k, v]) => {
    if (typeof v === 'function') return [[k, v(true)], [k, v(false)]];
    if (Array.isArray(v)) return v.map(s => [k, s]);
    return [[k, v]];
  });
  for (const [k, s] of flat) assert.doesNotMatch(s, RESEARCH, k);
  // Nothing in the headset says that movement is tracked or recorded beyond showing the picture.
  assert.match(XR_UI.fineprint[1], /不会被记录/);
  assert.equal(XR_UI.fineprint[0], UI.fineprint[0]);
  assert.ok(Object.isFrozen(XR_UI));
});
