// VOLTA · 下一次抬头 — VR participant page (Meta Quest 3 through WebXR; a flat-screen preview for researchers).
//
// Same order of operations as the browser page (app/main.mjs), enforced by core/volta.mjs:
//   cue (createTrial) → room A (startA, inspect*) → confirm = seal() → threshold → enterB() → room B
//   (silent; pictures painted only now) → confirm = chooseB() → unseal → reveal() → showGuide() → decide()
// The forecast is never read before trial.reveal(). Room-B actions are never passed to the predictor.
// Nothing about the body is recorded: no head, hand or controller poses, no gaze, no pointing or dwell times.
import * as THREE from '../vendor/three/three.module.js';
import {createTrial, layoutFor, forecastRules02} from '../../core/volta.mjs';
import {LEAD, GUIDES, CHOICE, SLOTS, ATLAS} from '../../core/stimuli.mjs';
import {parseCondition, encodeCondition} from '../condition.mjs';
import {UI, BASIS, TILE, XR_UI, XR_COPY_VERSION, phrase} from '../copy.mjs';
import {TIMING} from '../timing.mjs';
import {createSound} from '../ui/sound.mjs';
import {createStage, EASE} from './stage.mjs';
import {createVault3D, orientTo} from './vault3d.mjs';
import {createCard3D, createEnvelope, drawTile} from './card3d.mjs';
import {TextPanel, Button, CanvasPlane, buttonWidth, COLOR, FONT, fillText, layoutText, drawLines, roundRect,
  setTextLog, textLog} from './ui3d.mjs';
import {ANCHORS, facing, tileUV, XR_LAYOUT_VERSION} from './layout.mjs';
import {buildXRRecord, MEDIA, XR_APP_VERSION} from './record.mjs';

// The sealed forecast: illustrative-rules-02, as on the browser page (researchers' decision of 2026-12-17).
const PREDICTOR = forecastRules02;
const SCENE = Object.freeze({id: 'xr-schematic-hall-01+atlas-2x4-illustration', synthetic: true});
// Set only by the end-to-end tests (Playwright init script) before this module loads.
const TEST = window.__VOLTA_TEST__ === true;
if (TEST) setTextLog(true);                  // tests read every string ever drawn, from the first panel on

const $ = id => document.getElementById(id);
const fmt = ms => {
  const s = Math.max(0, Math.round(ms / 1000));
  return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
};

const sound = createSound({onVoiceChange: () => syncSoundUI()});
const S = {
  condition: null, layout: null, trial: null, run: 0,
  phase: 'entrance',        // entrance | start | lookup | cue | A | threshold | B | reveal | done
  overlay: null,            // null | detail | confirm | basis | options | restart
  room: null, openedA: [], savedA: null, savedB: null, t0: 0, tSeal: 0, tChoose: 0,
  cueSpeech: 'off', motionAtCue: false, reduced: false,
  busy: false, pending: null, cardStage: 'sealed', reveal: null, basisViewed: false,
  medium: null, interruptions: [], decision: null, picked: null
};
const reduced = () => S.reduced;

// ───────────────────────── scene (built once, on first entry) ─────────────────────────
let stage = null, vault = null, card = null, atlas = null;
const P = {};                 // panels and buttons, by name

async function ensureScene() {
  if (stage) return;
  stage = createStage({
    canvas: $('xr-canvas'),
    onSessionEnd: () => leftRooms('session-ended'),
    onVisibility: state => noteInterruption(state),
    onPlaced: ({eyeHeight}) => vault?.setFloor(eyeHeight)
  });
  atlas = await loadAtlas();
  vault = createVault3D({stage, atlas, labels: {keep: UI.zoomKeep, back: UI.zoomBack}, blocked: () => S.busy || !!S.overlay});
  vault.onActivate = (slot, mode) => (mode === 'choose' ? askConfirm(slot) : openDetail(slot));
  vault.setFieldVisible(false);
  buildPanels();
  if (TEST) exposeTestHook();
}

async function loadAtlas() {
  const image = new Image();
  image.src = ATLAS;
  await image.decode();
  const texture = new THREE.Texture(image);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = stage.renderer.capabilities.getMaxAnisotropy();
  texture.needsUpdate = true;
  return {image, texture};
}

function anchored(name, anchor) {
  const g = new THREE.Group();
  g.name = name;
  orientTo(THREE, g, facing(anchor));
  g.visible = false;
  stage.world.add(g);
  return g;
}
function addButton(parent, {id, label, kind = 'ghost', size = 0.027, width, x = 0, y = 0, enabled = () => true, onSelect}) {
  const b = new Button({id, label, kind, size, width: width ?? buttonWidth(label, {kind, size})});
  b.mesh.position.set(x, y, 0.004);
  parent.add(b.mesh);
  b.target = stage.addTarget({id, mesh: b.mesh, enabled: () => b.enabled && enabled(),
    onHover: on => b.set({hover: on}), onSelect: () => onSelect(b)});
  return b;
}
function addText(parent, opts) {
  const t = new TextPanel(opts);
  parent.add(t.mesh);
  return t;
}
// Lay out items top-down. Each item: {obj, height(), visible(), gap, x}. Returns the bottom y.
function stackItems(items, top) {
  let y = top;
  for (const it of items) {
    const on = it.visible ? it.visible() : true;
    it.obj.visible = on;
    if (!on) continue;
    const h = it.height();
    it.obj.position.y = y - h / 2;
    if (it.x !== undefined) it.obj.position.x = it.x;
    y -= h + (it.gap ?? 0.02);
  }
  return y;
}
// Stack items centred on the panel and size its backing to fit them, with pad above and below.
function fitPanel(back, items, {pad = 0.06} = {}) {
  let total = 0, prevGap = null;
  for (const it of items) {
    if (it.visible && !it.visible()) continue;
    total += (prevGap ?? 0) + it.height();
    prevGap = it.gap ?? 0.02;
  }
  stackItems(items, total / 2);
  back.resize(back.width, total + 2 * pad);
  return total + 2 * pad;
}
function backing(parent, w, h, {z = -0.004, alpha = 0.95} = {}) {
  const b = new CanvasPlane({width: w, height: h, ppm: 500, renderOrder: 8, name: 'backing', paint: ctx => {
    const W = ctx.canvas.width, H = ctx.canvas.height;
    roundRect(ctx, 2, 2, W - 4, H - 4, 0.022 * 500);
    ctx.fillStyle = `rgba(28, 23, 18, ${alpha})`; ctx.fill();
    ctx.strokeStyle = 'rgba(216, 186, 120, 0.35)'; ctx.lineWidth = 2; ctx.stroke();
  }});
  b.mesh.position.z = z;
  parent.add(b.mesh);
  return b;
}

function buildPanels() {
  // ── start (inside the headset, before the trial exists) ──
  const start = P.start = anchored('start', ANCHORS.start);
  P.startText = addText(start, {width: 1.6, blocks: [
    {text: XR_UI.kicker, size: 0.03, color: COLOR.paperFaint, tracking: 0.3, gap: 0.035},
    {text: UI.title, size: 0.13, font: 'serif', tracking: 0.14, lh: 1.3, gap: 0.035},
    {text: UI.invitation, size: 0.05, font: 'serif', color: COLOR.paperDim, tracking: 0.12, gap: 0.06},
    {text: XR_UI.startBody, size: 0.04, color: COLOR.paperDim, lh: 1.7, gap: 0.02}
  ]});
  P.startGo = addButton(start, {id: 'start-go', label: XR_UI.startGo, kind: 'primary', size: 0.042, width: 0.36,
    enabled: () => S.phase === 'start' && !S.busy && !S.overlay, onSelect: startRooms});
  P.startFine = addText(start, {width: 1.7, blocks: [{text: XR_UI.fineprint[0], size: 0.03, color: COLOR.paperFaint, tracking: 0.06}]});
  stackItems([
    {obj: P.startText.mesh, height: () => P.startText.height, gap: 0.05},
    {obj: P.startGo.mesh, height: () => P.startGo.height, gap: 0.08},
    {obj: P.startFine.mesh, height: () => P.startFine.height}
  ], 0.5);

  // ── cue caption (fixed for every arm except the guide sentence itself) ──
  const cap = P.caption = anchored('caption', ANCHORS.caption);
  P.capLead = addText(cap, {width: 1.8, blocks: [{text: LEAD, size: 0.062, font: 'serif', color: COLOR.goldBright, lh: 1.6, tracking: 0.04}]});
  P.capGuide = addText(cap, {width: 1.75, blocks: [{text: ' ', size: 0.058, font: 'serif', lh: 1.7, tracking: 0.04}]});
  P.breath = new THREE.Mesh(new THREE.PlaneGeometry(0.3, 0.0035), new THREE.MeshBasicMaterial({color: 0xb8954f, transparent: true, opacity: 0.6, depthWrite: false}));
  P.breathPivot = new THREE.Group();
  P.breath.position.x = 0.15;
  P.breathPivot.add(P.breath);
  cap.add(P.breathPivot);

  // ── room prompt ──
  const pr = P.prompt = anchored('prompt', ANCHORS.caption);
  P.promptText = addText(pr, {width: 1.8, blocks: []});
  P.choose = addButton(pr, {id: 'choose-toggle', label: UI.chooseStart, size: 0.044, width: 0.5,
    enabled: () => (S.phase === 'A' || S.phase === 'B') && !S.busy && !S.overlay,
    onSelect: () => setChoosing(vault.mode !== 'choose')});
  P.optionsRoom = addButton(pr, {id: 'options-room', label: XR_UI.options, kind: 'text', size: 0.036, width: 0.22,
    enabled: () => (S.phase === 'A' || S.phase === 'B') && !S.busy && !S.overlay, onSelect: openOptions});

  // ── confirmation ──
  const cf = P.confirm = anchored('confirm', ANCHORS.confirm);
  P.confirmBack = backing(cf, 0.8, 0.8);
  P.confirmPic = new THREE.Mesh(new THREE.PlaneGeometry(0.24, 0.24), new THREE.MeshBasicMaterial({toneMapped: false}));
  P.confirmPic.renderOrder = 9;
  cf.add(P.confirmPic);
  P.confirmText = addText(cf, {width: 0.68, blocks: [
    {text: UI.confirmTitle, size: 0.046, font: 'serif', tracking: 0.08, lh: 1.5, gap: 0.014},
    {text: UI.confirmBody, size: 0.031, color: COLOR.paperDim, lh: 1.7}
  ]});
  P.confirmYes = addButton(cf, {id: 'confirm-yes', label: UI.confirmYes, kind: 'primary', size: 0.031, width: 0.3,
    enabled: () => S.overlay === 'confirm' && !S.busy, onSelect: commitChoice});
  P.confirmNo = addButton(cf, {id: 'confirm-no', label: UI.confirmNo, size: 0.031, width: 0.3,
    enabled: () => S.overlay === 'confirm' && !S.busy, onSelect: cancelConfirm});
  const cfRow = new THREE.Group();
  cf.add(cfRow);
  cfRow.add(P.confirmYes.mesh, P.confirmNo.mesh);
  P.confirmYes.mesh.position.x = -0.165;
  P.confirmNo.mesh.position.x = 0.165;
  fitPanel(P.confirmBack, [
    {obj: P.confirmPic, height: () => 0.24, gap: 0.03},
    {obj: P.confirmText.mesh, height: () => P.confirmText.height, gap: 0.035},
    {obj: cfRow, height: () => P.confirmYes.height}
  ]);

  // ── threshold ──
  const th = P.threshold = anchored('threshold', ANCHORS.threshold);
  P.thresholdEnv = createEnvelope(stage, {width: 0.4});
  P.thresholdEnv.group.rotation.x = -0.32;
  th.add(P.thresholdEnv.group);
  P.thresholdText = addText(th, {width: 1.7, blocks: []});
  P.thresholdGo = addButton(th, {id: 'threshold-go', label: UI.thresholdGo, kind: 'primary', size: 0.04, width: 0.44,
    enabled: () => S.phase === 'threshold' && !S.busy && !S.overlay, onSelect: startRoomB});
  P.optionsThreshold = addButton(th, {id: 'options-threshold', label: XR_UI.options, kind: 'text', size: 0.032, width: 0.2,
    enabled: () => S.phase === 'threshold' && !S.busy && !S.overlay, onSelect: openOptions});
  P.doorlight = new CanvasPlane({width: 3.0, height: 4.4, ppm: 120, renderOrder: 1, name: 'doorlight', paint: ctx => {
    const W = ctx.canvas.width, H = ctx.canvas.height;
    const g = ctx.createLinearGradient(0, 0, 0, H);
    g.addColorStop(0, 'rgba(255, 236, 196, 0)'); g.addColorStop(0.45, 'rgba(255, 236, 196, 0.09)'); g.addColorStop(1, 'rgba(255, 236, 196, 0.16)');
    ctx.beginPath(); ctx.moveTo(W * 0.15, H); ctx.lineTo(W * 0.15, H * 0.3); ctx.arc(W / 2, H * 0.3, W * 0.35, Math.PI, 0); ctx.lineTo(W * 0.85, H); ctx.closePath();
    ctx.fillStyle = g; ctx.fill();
    ctx.strokeStyle = 'rgba(216, 186, 120, 0.45)'; ctx.lineWidth = 3; ctx.stroke();
  }});
  P.doorlight.mesh.position.set(0, 0.3, -3.2);                 // the door stands on the floor behind the threshold
  th.add(P.doorlight.mesh);

  // ── reveal column (to the right of the light table) ──
  const col = P.column = anchored('column', ANCHORS.column);
  const CW = P.CW = 0.74;
  P.line = addText(col, {width: CW, blocks: []});
  P.sub = addText(col, {width: CW, blocks: []});
  P.next = addButton(col, {id: 'card-next', label: UI.unseal, kind: 'primary', size: 0.029,
    enabled: () => S.phase === 'reveal' && !S.busy && !S.overlay && S.cardStage !== 'free', onSelect: advanceCard});
  P.layerRow = new THREE.Group();
  col.add(P.layerRow);
  P.layers = {};
  let x = -CW / 2;
  for (const n of ['mine', 'guess', 'said']) {
    const w = buttonWidth(UI.layerName[n], {kind: 'toggle', size: 0.023, min: 0.1});
    P.layers[n] = addButton(P.layerRow, {id: `layer-${n}`, label: UI.layerName[n], kind: 'toggle', size: 0.023, width: w, x: x + w / 2,
      enabled: () => S.cardStage === 'free' && !S.overlay, onSelect: () => card?.setLayer(n, !card.state[n].on)});
    x += w + 0.012;
  }
  P.help = addText(col, {width: CW, blocks: [{text: XR_UI.layerHelp, size: 0.023, color: COLOR.paperFaint, align: 'left', lh: 1.7}]});
  P.toolRow = new THREE.Group();
  col.add(P.toolRow);
  P.toolRow2 = new THREE.Group();
  col.add(P.toolRow2);
  const tool = (row, id, label, onSelect, enabled, kind = 'text') => {
    const w = buttonWidth(label, {kind, size: 0.024, min: 0.1});
    return addButton(row, {id, label, kind, size: 0.024, width: w, enabled, onSelect});
  };
  P.stackAll = tool(P.toolRow, 'layer-all', UI.stackAll, () => card?.stackAll(), () => S.cardStage === 'free' && !S.overlay, 'ghost');
  P.basisOpen = tool(P.toolRow, 'basis-open', UI.basisOpen, openBasis, () => S.cardStage === 'free' && !S.overlay);
  P.replay = tool(P.toolRow2, 'replay', UI.replay, () => sound.speak(LEAD + GUIDES[S.condition.arm]), () => S.cardStage === 'free' && !S.overlay);
  P.optionsReveal = tool(P.toolRow2, 'options-reveal', XR_UI.options, openOptions, () => (S.phase === 'reveal' || S.phase === 'done') && !S.busy && !S.overlay);
  // decision: three equal options, no default, then 确定
  P.decision = new THREE.Group();
  col.add(P.decision);
  P.keepNote = addText(P.decision, {width: CW, blocks: [{text: UI.keepNote, size: 0.023, color: COLOR.paperDim, align: 'left', lh: 1.7}]});
  P.useQ = addText(P.decision, {width: CW, blocks: [{text: UI.useQuestion, size: 0.033, font: 'serif', align: 'left', lh: 1.6}]});
  P.options = {};
  for (const v of ['allow', 'decline', 'later']) {
    P.options[v] = addButton(P.decision, {id: `use-${v}`, label: UI.use[v], kind: 'option', size: 0.027, width: 0.52,
      enabled: () => S.trial?.phase === 'decision' && !S.overlay && !S.decision,
      onSelect: () => { S.picked = v; for (const k in P.options) P.options[k].set({selected: k === v}); syncSubmit(); }});
  }
  P.submit = addButton(P.decision, {id: 'use-submit', label: UI.useSubmit, kind: 'primary', size: 0.029, width: 0.22,
    enabled: () => !!S.picked && S.trial?.phase === 'decision' && !S.overlay && !S.busy && !S.decision, onSelect: submitDecision});
  const dItems = [
    {obj: P.keepNote.mesh, height: () => P.keepNote.height, gap: 0.016},
    {obj: P.useQ.mesh, height: () => P.useQ.height, gap: 0.014},
    ...['allow', 'decline', 'later'].map(v => ({obj: P.options[v].mesh, height: () => P.options[v].height, gap: 0.012, x: -CW / 2 + 0.26})),
    {obj: P.submit.mesh, height: () => P.submit.height, gap: 0, x: -CW / 2 + 0.11, visible: () => !S.decision}
  ];
  P.decisionHeight = () => -stackItems(dItems, 0);
  // after the answer, still in the headset
  P.after = new THREE.Group();
  col.add(P.after);
  P.afterText = addText(P.after, {width: CW, blocks: []});
  P.leave = addButton(P.after, {id: 'leave-vr', label: XR_UI.leaveVR, size: 0.029, width: 0.26,
    enabled: () => S.phase === 'done' && !S.overlay, onSelect: leaveRooms});
  P.afterHeight = () => -stackItems([
    {obj: P.afterText.mesh, height: () => P.afterText.height, gap: 0.035},
    {obj: P.leave.mesh, height: () => P.leave.height, x: -CW / 2 + 0.13}
  ], 0);

  // ── overlays: basis, options, restart ──
  P.basis = anchored('basis', ANCHORS.overlay);
  P.optionsPanel = anchored('options', ANCHORS.overlay);
  P.optBack = backing(P.optionsPanel, 0.74, 0.8);
  P.optTitle = addText(P.optionsPanel, {width: 0.6, blocks: [{text: UI.menuTitle, size: 0.042, font: 'serif', tracking: 0.2}]});
  const opt = (id, label, onSelect, kind = 'ghost') => addButton(P.optionsPanel, {id, label, kind, size: 0.03, width: 0.58,
    enabled: () => S.overlay === 'options', onSelect});
  P.optSound = opt('opt-sound', XR_UI.sound(false), () => { sound.setEnabled(!sound.enabled); syncSoundUI(); }, 'toggle');
  P.optMotion = opt('opt-motion', XR_UI.motion(false), () => { setReduced(!S.reduced); }, 'toggle');
  P.optRestart = opt('opt-restart', UI.restart, () => { closeOverlay(); openRestart(); });
  P.optLeave = opt('opt-leave', XR_UI.leaveVR, () => { closeOverlay(); leaveRooms(); });
  P.optClose = opt('opt-close', UI.close, closeOverlay, 'text');
  fitPanel(P.optBack, [P.optTitle, P.optSound, P.optMotion, P.optRestart, P.optLeave, P.optClose].map((o, i) => ({obj: o.mesh, height: () => o.height, gap: i === 0 ? 0.034 : 0.016})));

  P.restartPanel = anchored('restart', ANCHORS.overlay);
  P.restartBack = backing(P.restartPanel, 0.84, 0.5);
  P.restartText = addText(P.restartPanel, {width: 0.72, blocks: [
    {text: UI.restartTitle, size: 0.044, font: 'serif', tracking: 0.08, gap: 0.014},
    {text: UI.restartBody, size: 0.029, color: COLOR.paperDim, lh: 1.7}
  ]});
  const rsRow = new THREE.Group();
  P.restartPanel.add(rsRow);
  P.restartYes = addButton(rsRow, {id: 'restart-yes', label: UI.restartYes, kind: 'primary', size: 0.03, x: -0.17,
    enabled: () => S.overlay === 'restart', onSelect: () => { closeOverlay(); resetAll(); }});
  P.restartNo = addButton(rsRow, {id: 'restart-no', label: UI.restartNo, size: 0.03, x: 0.19, width: 0.24,
    enabled: () => S.overlay === 'restart', onSelect: closeOverlay});
  fitPanel(P.restartBack, [
    {obj: P.restartText.mesh, height: () => P.restartText.height, gap: 0.04},
    {obj: rsRow, height: () => P.restartYes.height}
  ]);
}

// ───────────────────────── helpers ─────────────────────────
function later(fn, ms) {
  const run = S.run;
  return stage.later(() => { if (run === S.run) fn(); }, ms);
}
function veil(to, ms, done) {
  const from = stage.veilOpacity;
  stage.tween(reduced() ? Math.min(ms, 150) : ms, p => stage.setVeil(from + (to - from) * p), {ease: EASE.inOut, done});
}
function showOnly(obj, on = true) { obj.visible = on; obj.userData.opacity = on ? 1 : 0; obj.traverse(o => { if (o.material?.transparent) o.material.opacity = on ? 1 : 0; }); }
// Ignore presses briefly after the scene changes, so a press meant for the last panel cannot land on the next.
function settle() {
  stage.inputLocked = true;
  later(() => { stage.inputLocked = false; }, TIMING.settleMs);
}
function setLine(text, ask = '') {
  const body = ask && text.endsWith(ask) ? text.slice(0, -ask.length) : text;
  const b = {size: 0.036, font: 'serif', align: 'left', lh: 1.75, tracking: 0.03};
  P.line.setBlocks([{...b, text: body}, ask ? {...b, text: ask} : null]);
  layoutColumn();
}
function setReduced(on) {
  S.reduced = !!on;
  $('pref-motion').checked = S.reduced;
  P.optMotion?.set({label: XR_UI.motion(S.reduced), selected: S.reduced});
}
function syncSoundUI() {
  $('pref-sound').checked = sound.enabled;
  const note = sound.enabled && !sound.voiceAvailable;
  $('voice-note').textContent = UI.noVoice;
  $('voice-note').hidden = !note;
  P.optSound?.set({label: XR_UI.sound(sound.enabled), selected: sound.enabled});
  if (S.phase === 'reveal' || S.phase === 'done') layoutColumn();
}
function noteInterruption(kind) {
  if (S.trial && S.phase !== 'done') S.interruptions.push({phase: S.phase === 'reveal' ? `reveal-${S.cardStage}` : S.phase, kind});
}

// ───────────────────────── 0 · inside the headset: start ─────────────────────────
function hideAll() {
  for (const k of ['start', 'caption', 'prompt', 'confirm', 'threshold', 'column', 'basis', 'optionsPanel', 'restartPanel']) P[k].visible = false;
}
function showStart() {
  S.phase = 'start';
  S.busy = false;
  hideAll();
  vault.setFieldVisible(false);
  showOnly(P.start);
  veil(0, 1200);
  settle();
}
function startRooms() {
  if (S.busy || S.phase !== 'start') return;
  S.busy = true;
  S.phase = 'lookup';
  S.room = 'A';
  S.layout = layoutFor(S.condition.layoutId);
  vault.clear();
  vault.load(S.layout.A);
  vault.setMode('locked');
  // Look up: the field lights up over the same 2.4 s as the browser page's look-up, then the cue begins.
  veil(1, 600, () => {
    P.start.visible = false;
    vault.setFieldVisible(true);
    veil(0, TIMING.lookUpMs - 600, beginCue);
  });
}

function beginCue() {
  const {arm, layoutId} = S.condition;
  // The trial starts exactly when the cue is presented (docs/03_Engineering.md).
  S.trial = createTrial({arm, layoutId, predictor: PREDICTOR});
  S.t0 = performance.now();
  S.motionAtCue = reduced();
  S.phase = 'cue';
  vault.setMode('cue');
  vault.setCue(S.layout.A.indexOf('A0'));
  P.capGuide.setBlocks([{text: GUIDES[arm], size: 0.058, font: 'serif', lh: 1.7, tracking: 0.04}]);
  stackItems([
    {obj: P.capLead.mesh, height: () => P.capLead.height, gap: 0.01},
    {obj: P.capGuide.mesh, height: () => P.capGuide.height, gap: 0.04},
    {obj: P.breathPivot, height: () => 0.003}
  ], 0.2);
  P.breathPivot.position.x = -0.15;
  P.breathPivot.scale.x = 0.0001;
  P.caption.visible = true;
  P.caption.userData.opacity = 1;
  P.capLead.opacity = 0;
  P.capGuide.opacity = 0;
  P.breath.material.opacity = 0.6;
  stage.tween(reduced() ? 0 : 900, p => { P.capLead.opacity = p; });
  later(() => stage.tween(reduced() ? 0 : 1100, p => { P.capGuide.opacity = p; }), TIMING.guideDelayMs);
  stage.tween(TIMING.cueMs, p => { P.breathPivot.scale.x = Math.max(0.0001, p); }, {ease: EASE.linear});
  S.cueSpeech = sound.speak(LEAD + GUIDES[arm]);
  later(() => {
    stage.tween(reduced() ? 0 : 600, p => { P.capLead.opacity = 1 - p; P.capGuide.opacity = 1 - p; P.breath.material.opacity = 0.6 * (1 - p); });
    vault.setCue(null);
  }, TIMING.cueMs - TIMING.cueFadeMs);
  later(openRoomA, TIMING.cueMs);
}

function openRoomA() {
  P.caption.visible = false;
  S.trial.startA();
  S.phase = 'A';
  vault.setMode('look');
  showPrompt('look');
  S.busy = false;
  settle();
}

// ───────────────────────── 1 · rooms ─────────────────────────
function showPrompt(mode) {
  const choosing = mode === 'choose';
  P.promptText.setBlocks([
    {text: UI.roomName[S.room], size: 0.038, color: COLOR.gold, tracking: 0.4, gap: 0.018},
    {text: choosing ? XR_UI.chooseHint : XR_UI.lookHint, size: 0.045, color: COLOR.paperDim, tracking: 0.1, gap: 0.014},
    {text: CHOICE, size: 0.062, font: 'serif', color: choosing ? COLOR.goldBright : COLOR.paper, tracking: 0.05, lh: 1.6}
  ]);
  P.choose.set({label: choosing ? UI.chooseCancel : UI.chooseStart, selected: choosing});
  stackItems([
    {obj: P.promptText.mesh, height: () => P.promptText.height, gap: 0.03},
    {obj: P.choose.mesh, height: () => P.choose.height, gap: 0.012, x: 0},
    {obj: P.optionsRoom.mesh, height: () => P.optionsRoom.height, x: 0}
  ], 0.26);
  showOnly(P.prompt);
}
function setChoosing(on) {
  if (vault.mode !== 'look' && vault.mode !== 'choose') return;
  vault.setMode(on ? 'choose' : 'look');
  showPrompt(on ? 'choose' : 'look');
}

function openDetail(slot) {
  if (S.busy || S.overlay) return;
  const tile = vault.tileAt(slot);
  S.trial.inspect(tile);                     // a visitor's own press: logged as an inspection
  if (S.room === 'A') S.openedA.push(tile);
  S.overlay = 'detail';
  P.prompt.visible = false;
  vault.openDetail(slot, {reduced: reduced(),
    onKeep: () => { closeDetail({prompt: false}); askConfirm(slot); },
    onBack: () => closeDetail()});
  settle();
}
function closeDetail({prompt = true} = {}) {
  vault.closeDetail();
  S.overlay = null;
  if (prompt) showOnly(P.prompt);
  settle();
}

function askConfirm(slot) {
  if (S.busy || S.overlay) return;
  const tile = vault.tileAt(slot);
  S.pending = {slot, tile, room: S.room};
  const {u0, u1, v0, v1} = tileUV(tile);
  const uv = P.confirmPic.geometry.attributes.uv;
  uv.setXY(0, u0, v1); uv.setXY(1, u1, v1); uv.setXY(2, u0, v0); uv.setXY(3, u1, v0);
  uv.needsUpdate = true;
  P.confirmPic.material.map = atlas.texture;
  P.confirmPic.material.needsUpdate = true;
  P.confirmYes.set({enabled: true});
  S.overlay = 'confirm';
  vault.setDim(true);
  P.prompt.visible = false;
  showOnly(P.confirm);
  settle();
}
function cancelConfirm() {
  if (S.overlay !== 'confirm') return;
  P.confirm.visible = false;
  S.pending = null;
  S.overlay = null;
  vault.setDim(false);
  showOnly(P.prompt);
  settle();
}
function commitChoice() {
  const p = S.pending;
  if (!p || S.busy) return;                  // a second press lands here
  S.busy = true;
  P.confirmYes.set({enabled: false});
  S.pending = null;
  P.confirm.visible = false;
  S.overlay = null;
  vault.setDim(false);
  vault.setMode('locked');
  P.prompt.visible = false;
  if (p.room === 'A') {
    S.trial.seal(p.tile);                    // both forecasts are locked at this exact moment
    S.savedA = p.tile;
    S.tSeal = performance.now() - S.t0;
    sound.chime('keep');
    showThreshold();
  } else {
    S.trial.chooseB(p.tile);
    S.savedB = p.tile;
    S.tChoose = performance.now() - S.t0;
    sound.chime('keep');
    startReveal();
  }
}

// ───────────────────────── 2 · threshold ─────────────────────────
function showThreshold() {
  veil(1, 700, () => {
    vault.setFieldVisible(false);
    S.phase = 'threshold';
    const withCard = S.condition.card === 'threshold';
    P.thresholdEnv.group.visible = withCard;
    P.thresholdText.setBlocks([{text: withCard ? UI.thresholdCard : UI.thresholdPlain, size: 0.052, font: 'serif', tracking: 0.1, lh: 1.7}]);
    stackItems([
      {obj: P.thresholdEnv.group, height: () => P.thresholdEnv.H * Math.cos(0.32), gap: 0.07, visible: () => withCard},
      {obj: P.thresholdText.mesh, height: () => P.thresholdText.height, gap: 0.05},
      {obj: P.thresholdGo.mesh, height: () => P.thresholdGo.height, gap: 0.014, x: 0},
      {obj: P.optionsThreshold.mesh, height: () => P.optionsThreshold.height, x: 0}
    ], withCard ? 0.42 : 0.14);
    P.thresholdGo.set({enabled: true});
    showOnly(P.threshold);
    if (withCard && !reduced()) {
      const y = P.thresholdEnv.group.position.y;
      stage.tween(1200, p => { P.thresholdEnv.group.position.y = y - 0.012 * (1 - p); P.thresholdEnv.setOpacity(p); }, {ease: EASE.out});
    }
    veil(0, 1000);
    S.busy = false;
    settle();
  });
}

// ───────────────────────── 3 · room B (silent) ─────────────────────────
function startRoomB() {
  if (S.busy || S.phase !== 'threshold') return;
  S.busy = true;
  P.thresholdGo.set({enabled: false});
  veil(1, 600, () => {
    P.threshold.visible = false;
    S.room = 'B';
    vault.clear();
    vault.setMode('locked');
    S.trial.enterB();                        // only now are the second-room pictures painted
    vault.load(S.layout.B);
    vault.setFieldVisible(true);
    S.phase = 'B';
    veil(0, TIMING.lookUpMs - 600, () => {
      vault.setMode('look');
      showPrompt('look');
      S.busy = false;
      settle();
    });
  });
}

// ───────────────────────── 4 · the card ─────────────────────────
function startReveal() {
  veil(1, 700, () => {
    vault.setFieldVisible(false);
    vault.clear();
    S.phase = 'reveal';
    S.cardStage = 'sealed';
    card = createCard3D({stage, atlas, layout: S.layout, isReduced: reduced,
      blocked: () => S.busy || !!S.overlay,
      onUnsealRequest: () => advanceCard(),
      onLayerChange: () => syncLayerButtons()});
    stage.world.add(card.group);
    card.setSealNote(`封于开始后 ${fmt(S.tSeal)}`);
    setLine(UI.revealAsk);
    P.sub.setBlocks([{text: UI.revealSealedNote(fmt(S.tSeal)), size: 0.025, color: COLOR.paperDim, align: 'left', lh: 1.8}]);
    P.next.set({label: UI.unseal, enabled: true});
    P.next.resize(buttonWidth(UI.unseal, {kind: 'primary', size: P.next.size}), P.next.height);
    layoutColumn();
    showOnly(P.column);
    veil(0, 1000);
    S.busy = false;
    settle();
  });
}

function layoutColumn() {
  const CW = P.CW, free = S.cardStage === 'free';
  P.replay.mesh.visible = free && sound.enabled && sound.voiceAvailable;
  for (const row of [[P.stackAll, P.basisOpen], [P.replay, P.optionsReveal]]) {
    let tx = -CW / 2;
    for (const b of row) {
      if (!b.mesh.visible) continue;
      b.mesh.position.x = tx + b.width / 2;
      tx += b.width + 0.014;
    }
  }
  stackItems([
    {obj: P.line.mesh, height: () => P.line.height, gap: 0.02},
    {obj: P.sub.mesh, height: () => P.sub.height, gap: 0.03, visible: () => S.cardStage === 'sealed' || S.cardStage === 'opening'},
    {obj: P.next.mesh, height: () => P.next.height, gap: 0.03, x: -CW / 2 + P.next.width / 2, visible: () => !free},
    {obj: P.layerRow, height: () => P.layers.mine.height, gap: 0.012, visible: () => free},
    {obj: P.help.mesh, height: () => P.help.height, gap: 0.012, visible: () => free},
    {obj: P.toolRow, height: () => P.basisOpen.height, gap: 0.008, visible: () => free},
    {obj: P.toolRow2, height: () => P.optionsReveal.height, gap: 0.035, visible: () => free},
    {obj: P.decision, height: () => P.decisionHeight(), gap: 0.03, visible: () => free && !!S.trial && (S.trial.phase === 'decision' || S.trial.phase === 'done') && !S.decision},
    {obj: P.after, height: () => P.afterHeight(), gap: 0, visible: () => !!S.decision}
  ], 0.5);
  // decision and after groups are laid out from their own top: shift them so their top sits at the slot
  for (const g of [P.decision, P.after]) {
    if (!g.visible) continue;
    const h = g === P.decision ? P.decisionHeight() : P.afterHeight();
    g.position.y += h / 2;
  }
}

function beat() {
  S.busy = true;
  P.next.set({enabled: false});
  later(() => { S.busy = false; P.next.set({enabled: true}); }, reduced() ? 200 : TIMING.layerBeatMs);
}

function advanceCard() {
  if (S.busy || S.overlay) return;
  if (S.cardStage === 'sealed') {
    S.busy = true;
    S.cardStage = 'opening';
    P.next.set({enabled: false});
    sound.chime('open');
    const run = S.run;
    card.open().then(() => {
      if (run !== S.run || !card) return;    // restarted while the card was opening
      card.showMine({savedA: S.savedA, savedB: S.savedB});
      S.cardStage = 'mine';
      setLine(UI.mineLine(TILE[S.savedA].title, TILE[S.savedB].title));
      setNext(UI.nextGuess);
      beat();
    });
  } else if (S.cardStage === 'mine') {
    S.reveal = S.trial.reveal();             // first and only read of the sealed forecast
    const top = S.reveal.prediction.context.top;
    card.showGuess({top, meta: UI.guessMeta(fmt(S.tSeal), fmt(S.tChoose))});
    S.cardStage = 'guess';
    setLine(top === S.savedB ? UI.hit(phrase(top)) : UI.miss(phrase(top), phrase(S.savedB)), UI.guessAsk);
    setNext(UI.nextSaid);
    beat();
  } else if (S.cardStage === 'guess') {
    S.trial.showGuide();
    const slot = S.layout.A.indexOf('A0');
    card.showSaid({lead: LEAD, guide: GUIDES[S.condition.arm], slot});
    S.cardStage = 'free';
    setLine(UI.saidLine(SLOTS[slot]));
    syncLayerButtons();
    syncSubmit();
    layoutColumn();
    settle();                                // the controls have just moved under the pointer
  }
}
function setNext(label) {
  const w = buttonWidth(label, {kind: 'primary', size: P.next.size});
  P.next.set({label});
  P.next.resize(w, P.next.height);
  layoutColumn();
}
function syncLayerButtons() {
  if (!card) return;
  const st = card.state;
  for (const n of ['mine', 'guess', 'said']) P.layers[n].set({selected: st[n].revealed && st[n].on});
  P.stackAll.set({enabled: !['mine', 'guess', 'said'].every(n => st[n].on)});
}
function syncSubmit() { P.submit.set({enabled: !!S.picked && S.trial?.phase === 'decision'}); }

function submitDecision() {
  if (!S.picked || S.busy || S.trial.phase !== 'decision') return;
  S.busy = true;
  S.trial.decide(S.picked);
  S.decision = S.picked;
  P.afterText.setBlocks([
    {text: UI.useDone[S.decision], size: 0.033, font: 'serif', align: 'left', lh: 1.6, gap: 0.014},
    {text: UI.noProfile, size: 0.023, color: COLOR.paperDim, align: 'left', lh: 1.7, gap: 0.014},
    {text: XR_UI.doneVR, size: 0.025, align: 'left', lh: 1.7},
    {text: XR_UI.exportInPage, size: 0.023, color: COLOR.paperFaint, align: 'left', lh: 1.7}
  ]);
  S.phase = 'done';
  layoutColumn();
  S.busy = false;
  settle();
}

// ───────────────────────── overlays ─────────────────────────
// An overlay hides the panels it could collide with (room prompt, threshold, reveal column) until it closes.
function cover() {
  S.covered = ['prompt', 'threshold', 'column'].filter(k => P[k].visible);
  for (const k of S.covered) P[k].visible = false;
}
function uncover() {
  for (const k of S.covered ?? []) P[k].visible = true;
  S.covered = [];
}
function openOptions() {
  if (S.overlay || S.busy) return;
  cover();
  S.overlay = 'options';
  syncSoundUI();
  setReduced(S.reduced);
  vault.setDim(vault.mode !== 'locked');
  showOnly(P.optionsPanel);
  settle();
}
function openRestart() {
  cover();
  S.overlay = 'restart';
  vault.setDim(vault.mode !== 'locked');
  showOnly(P.restartPanel);
  settle();
}
function closeOverlay() {
  const was = S.overlay;
  S.overlay = null;
  for (const k of ['basis', 'optionsPanel', 'restartPanel']) P[k].visible = false;
  if (was && was !== 'detail' && was !== 'confirm') vault.setDim(false);
  uncover();
  settle();
}

function openBasis() {
  if (S.overlay || !S.reveal) return;
  const pred = S.reveal.prediction;
  const g = P.basis;
  clearBasis();
  const W = 1.6, colW = 0.72, pad = 0.06;
  const cueTarget = pred.cueTarget && TILE[pred.cueTarget] ? TILE[pred.cueTarget].title : '—';
  const counts = {};
  for (const t of S.openedA) counts[t] = (counts[t] ?? 0) + 1;
  const zoomList = Object.entries(counts).map(([t, n]) => `${SLOTS[S.layout.A.indexOf(t)]} ${n} 次`).join('、');
  const body = {size: 0.026, color: COLOR.paperDim, align: 'left', lh: 1.75};
  const head = {size: 0.03, font: 'serif', color: COLOR.paper, align: 'left', lh: 1.6, tracking: 0.12};
  const left = new TextPanel({width: colW, blocks: [
    {text: BASIS.title, size: 0.044, font: 'serif', align: 'left', tracking: 0.08, lh: 1.5, gap: 0.016},
    {...body, text: BASIS.ruleNote, gap: 0.02}
  ]});
  // the two rules, side by side, each with the picture it chose
  const pairH = 0.42;
  const pair = new CanvasPlane({width: colW, height: pairH, ppm: 1100, renderOrder: 11, name: 'basis-pair', paint: ctx => {
    const k = 1100, fw = (colW - 0.03) / 2;
    [['behavior', BASIS.behaviorLabel], ['context', BASIS.contextLabel]].forEach(([key, label], i) => {
      const x = i * (fw + 0.03) * k, thumb = 0.2 * k;
      drawTile(ctx, atlas.image, pred[key].top, x, 0, thumb, thumb);
      ctx.strokeStyle = 'rgba(242, 235, 220, 0.3)'; ctx.lineWidth = 2; ctx.strokeRect(x, 0, thumb, thumb);
      const lay = layoutText([
        {text: `「${TILE[pred[key].top].title}」`, size: 0.027, font: 'serif', align: 'left', lh: 1.6},
        {text: label, size: 0.024, color: COLOR.paperDim, align: 'left', lh: 1.6},
        key === 'context' ? {text: BASIS.usedOnCard, size: 0.024, color: COLOR.goldBright, align: 'left', lh: 1.6} : null
      ].filter(Boolean), fw * k, k, ctx);
      drawLines(ctx, lay, x, fw * k, thumb + 0.012 * k, k);
    });
  }});
  const same = new TextPanel({width: colW, blocks: [{...body, color: COLOR.paper, text: pred.behavior.top === pred.context.top ? BASIS.same : BASIS.differ}]});
  const right = new TextPanel({width: colW, blocks: [
    {...head, text: BASIS.readHead, gap: 0.006},
    ...[BASIS.readKept(SLOTS[S.layout.A.indexOf(S.savedA)]), BASIS.readZoom(zoomList), BASIS.readGuide(cueTarget)].map(t => ({...body, text: `· ${t}`})),
    {text: '', gap: 0.018},
    {...head, text: BASIS.notHead, gap: 0.006},
    ...BASIS.notRead.map(t => ({...body, text: `· ${t}`})),
    {text: '', gap: 0.018},
    {...head, text: BASIS.howHead, gap: 0.006},
    {...body, text: BASIS.how(pred.version)}
  ]});
  const leftH = left.height + pairH + same.height + 0.04;
  const H = Math.max(leftH, right.height) + 2 * pad + 0.12;
  const back = backing(g, W, H);
  back.mesh.position.set(0, 0, -0.004);
  const topY = H / 2 - pad;
  const lx = -W / 2 + pad + colW / 2, rx = W / 2 - pad - colW / 2;
  for (const p of [left, pair, same, right]) g.add(p.mesh);
  stackItems([
    {obj: left.mesh, height: () => left.height, gap: 0.0, x: lx},
    {obj: pair.mesh, height: () => pairH, gap: 0.02, x: lx},
    {obj: same.mesh, height: () => same.height, x: lx}
  ], topY);
  stackItems([{obj: right.mesh, height: () => right.height, x: rx}], topY);
  P.basisClose = addButton(g, {id: 'basis-close', label: UI.close, size: 0.03, width: 0.24, x: 0, y: -H / 2 + pad + 0.04,
    enabled: () => S.overlay === 'basis', onSelect: closeOverlay});
  cover();
  S.overlay = 'basis';
  S.basisViewed = true;
  showOnly(g);
  settle();
}

function clearBasis() {
  if (P.basisClose) { stage.removeTarget(P.basisClose.target); P.basisClose = null; }
  P.basis.traverse(o => { o.geometry?.dispose(); o.material?.map?.dispose(); o.material?.dispose(); });
  P.basis.clear();
}

// ───────────────────────── leaving and coming back ─────────────────────────
function leaveRooms() {
  if (stage.mode === 'xr') { stage.exitXR(); return; }     // continues in leftRooms('session-ended')
  if (stage.mode === 'preview') { stage.stopPreview(); leftRooms('preview-exited'); }
}
function leftRooms(kind) {
  sound.stopSpeech();
  if (S.phase === 'done') { showAfterPage(); return; }
  if (S.trial) {
    noteInterruption(kind);
    showWait('paused');
  } else {
    // Left before the trial began (start panel or look-up): nothing to resume. Drop the pending look-up.
    S.run++;
    stage.clearAll();
    S.busy = false;
    vault.clear();
    vault.setFieldVisible(false);
    S.phase = 'entrance';
    showPage('entrance');
  }
}

async function enterRooms(medium) {
  if (S.medium && S.medium !== medium) return;             // one medium per trial
  $('enter-vr').disabled = true;
  $('resume').disabled = true;
  try {
    sound.setEnabled($('pref-sound').checked);
    await ensureScene();
    stage.setVeil(1);
    if (medium === MEDIA.immersive) await stage.enterXR();
    else { stage.startPreview(); showPage('preview'); }
  } catch (err) {
    console.warn(err);
    $('xr-status').textContent = XR_UI.sessionError;
    $('xr-status').classList.add('is-problem');
    $('enter-vr').disabled = false;
    $('resume').disabled = false;
    return;
  }
  S.medium = medium;
  $('enter-vr').disabled = false;
  $('resume').disabled = false;
  if (medium === MEDIA.immersive) showWait('inVR');
  if (S.phase === 'entrance') { showStart(); return; }
  // Coming back: the rooms are placed again in front of the visitor, and the paused clock runs on.
  veil(0, 1000);
  settle();
}

// ───────────────────────── the flat page ─────────────────────────
function showPage(name) {
  for (const id of ['entrance', 'wait', 'error']) $(id).hidden = id !== name;
  const preview = name === 'preview';
  $('xr-canvas').hidden = !preview;
  $('preview-bar').hidden = !preview;
  $('app').dataset.screen = name;
  if (preview) stage.resize();
}
function showWait(kind) {
  showPage('wait');
  $('after').hidden = true;
  $('resume').hidden = kind !== 'paused';
  $('wait-restart').hidden = kind !== 'paused';
  $('wait-title').textContent = kind === 'paused' ? XR_UI.paused : XR_UI.inVR;
  $('wait-body').textContent = kind === 'paused' ? XR_UI.pausedBody : '';
  $('resume').textContent = S.medium === MEDIA.preview ? XR_UI.preview : XR_UI.resume;
  $('wait-title').focus({preventScroll: true});
}
function showAfterPage() {
  showPage('wait');
  $('resume').hidden = true;
  $('wait-restart').hidden = true;
  $('wait-title').textContent = '';
  $('wait-body').textContent = '';
  $('after').hidden = false;
  $('done-line').textContent = UI.useDone[S.decision];
  $('no-profile').textContent = UI.noProfile;
  $('export-status').textContent = '';
  $('done-line').focus({preventScroll: true});
}

function buildRecord() {
  return buildXRRecord({
    core: S.trial.exportDemo(), condition: S.condition, conditionCode: encodeCondition(S.condition), scene: SCENE,
    timing: TIMING, presentation: {cueSpeech: S.cueSpeech, reducedMotion: S.motionAtCue}, basisViewed: S.basisViewed,
    copyVersion: XR_COPY_VERSION,
    xr: {medium: S.medium, layoutVersion: XR_LAYOUT_VERSION, referenceSpace: stage.referenceSpace,
      inputs: stage.inputsSeen, sessions: stage.sessions, interruptions: S.interruptions}
  });
}
function downloadRecord() {
  const record = buildRecord();
  const blob = new Blob([JSON.stringify(record, null, 2)], {type: 'application/json'});
  const url = URL.createObjectURL(blob);
  const rand = crypto.getRandomValues(new Uint16Array(1))[0].toString(16).padStart(4, '0');
  const a = document.createElement('a');
  a.href = url;
  a.download = `volta-xr-demo-${record.app.conditionCode}-${rand}.json`;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}

function resetAll() {
  S.run++;
  stage?.clearAll();
  sound.stopSpeech();
  card?.destroy();
  card = null;
  if (vault) { vault.clear(); vault.setMode('locked'); vault.setFieldVisible(false); }
  if (P.start) {
    hideAll();
    for (const v in P.options) P.options[v].set({selected: false});
    clearBasis();
  }
  const keepMedium = stage?.mode === 'xr' ? MEDIA.immersive : stage?.mode === 'preview' ? MEDIA.preview : null;
  Object.assign(S, {
    trial: null, phase: 'entrance', overlay: null, room: null, openedA: [], savedA: null, savedB: null,
    t0: 0, tSeal: 0, tChoose: 0, cueSpeech: 'off', busy: false, pending: null, cardStage: 'sealed',
    reveal: null, basisViewed: false, medium: keepMedium, interruptions: [], decision: null, picked: null, covered: []
  });
  if (stage) stage.inputLocked = false;
  // A researcher-set condition stays (the address bar holds its opaque code); a page-drawn one is redrawn.
  assign(location.search);
  if (keepMedium) { stage.setVeil(1); showStart(); return; }
  showPage('entrance');
  $('enter-vr').focus({preventScroll: true});
}

function assign(search) {
  const r = parseCondition(search);
  if (!r.ok) return r;
  S.condition = {arm: r.arm, layoutId: r.layoutId, card: r.card, assignment: r.assignment};
  if (r.assignment === 'url') {
    try { history.replaceState(null, '', `${location.pathname}?c=${encodeCondition(S.condition)}`); } catch { /* ignore */ }
  }
  return r;
}

async function checkSupport() {
  const status = $('xr-status');
  status.textContent = XR_UI.checking;
  let ok = false;
  if (!window.isSecureContext) {
    status.textContent = XR_UI.insecure;
  } else if (!navigator.xr) {
    status.textContent = XR_UI.unsupported;
  } else {
    try { ok = await navigator.xr.isSessionSupported('immersive-vr'); } catch { ok = false; }
    status.textContent = ok ? XR_UI.ready : XR_UI.unsupported;
  }
  status.classList.toggle('is-problem', !ok);
  $('enter-vr').disabled = !ok;
  $('preview').hidden = ok;
}

function wirePage() {
  $('kicker').textContent = XR_UI.kicker;
  $('entrance-title').textContent = UI.title;
  $('invitation').textContent = UI.invitation;
  $('pref-sound-label').textContent = UI.soundLabel;
  $('pref-motion-label').textContent = UI.motionLabel;
  $('fineprint').replaceChildren(XR_UI.fineprint[0], document.createElement('br'), XR_UI.fineprint[1]);
  $('enter-vr').textContent = XR_UI.enterVR;
  $('preview').textContent = XR_UI.preview;
  $('preview-note').textContent = XR_UI.previewNote;
  $('preview-exit').textContent = XR_UI.previewExit;
  $('wait-restart').textContent = UI.restart;
  $('export').textContent = UI.exportBtn;
  $('again').textContent = UI.restart;
  $('export-note').textContent = UI.exportNote;
  $('restart-title').textContent = UI.restartTitle;
  $('restart-body').textContent = UI.restartBody;
  $('restart-yes').textContent = UI.restartYes;
  $('restart-no').textContent = UI.restartNo;

  $('enter-vr').addEventListener('click', () => enterRooms(MEDIA.immersive));
  $('preview').addEventListener('click', () => enterRooms(MEDIA.preview));
  $('resume').addEventListener('click', () => enterRooms(S.medium ?? MEDIA.immersive));
  $('preview-exit').addEventListener('click', () => leaveRooms());
  $('pref-sound').addEventListener('change', e => { sound.setEnabled(e.target.checked); syncSoundUI(); });
  $('pref-motion').addEventListener('change', e => setReduced(e.target.checked));
  const askRestart = () => { $('restart').showModal(); $('restart-title').focus({preventScroll: true}); };
  $('wait-restart').addEventListener('click', askRestart);
  $('again').addEventListener('click', askRestart);
  $('restart-yes').addEventListener('click', () => { $('restart').close(); resetAll(); });
  $('restart-no').addEventListener('click', () => $('restart').close());
  let exporting = false;                     // one file per deliberate click
  $('export').addEventListener('click', () => {
    if (exporting) return;
    exporting = true;
    $('export').setAttribute('aria-disabled', 'true');
    downloadRecord();
    $('export-status').textContent = UI.exported;
    setTimeout(() => { exporting = false; $('export').removeAttribute('aria-disabled'); }, 1200);
  });
}

function exposeTestHook() {
  // Read-only view for tests/e2e/xr.e2e.mjs. It never exposes the forecast: tests read it from the exported record.
  window.__voltaXR = Object.freeze({
    state: () => ({phase: S.phase, overlay: S.overlay, cardStage: S.cardStage, busy: S.busy, mode: stage.mode,
      locked: stage.inputLocked, decision: S.decision, interruptions: S.interruptions.slice()}),
    layout: () => S.layout,
    targets: () => stage.debug.targets(),
    pointers: () => stage.debug.pointers(),
    screenOf: id => stage.debug.screenOf(id),
    look: (yaw, pitch) => stage.debug.look(yaw, pitch),
    texts: () => textLog(),
    recordPreview: () => (S.trial?.phase === 'done' ? buildRecord() : null)
  });
}

function boot() {
  wirePage();
  setReduced(window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false);
  syncSoundUI();
  const r = assign(location.search);
  if (!r.ok) {
    $('error-title').textContent = UI.errorTitle;
    $('error-body').textContent = UI.errorBody;
    $('error-detail').textContent = r.error;
    showPage('error');
    return;
  }
  showPage('entrance');
  checkSupport();
  if (TEST) window.__voltaXRBoot = {ensureScene: () => ensureScene().then(() => true)};
}

boot();
