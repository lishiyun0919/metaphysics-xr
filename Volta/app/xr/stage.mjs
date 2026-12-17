// Renderer, room placement, input and clock of the VR page.
//
// * Placement: the rooms are hung from `world`, whose origin is the visitor's eyes and whose −z is the way they
//   faced when the rooms were placed (session start, re-entry, or a recentre from the headset menu). Nothing is
//   head-locked except a fade veil; nothing moves the visitor (no locomotion).
// * Input: Quest controllers (trigger) and tracked hands (pinch) both arrive as WebXR "select"; a flat-screen
//   preview uses the mouse. A target is activated only by a deliberate press and release on it. Pointing
//   (hover) only lights a target up: it is never reported to the trial or written anywhere.
// * Clock: timers and animations advance only while the visitor can see the rooms (headset view visible, or
//   the preview tab visible), so a lifted headset or an open system menu pauses the cue instead of eating it.
import * as THREE from '../vendor/three/three.module.js';
import {headingOf} from './layout.mjs';
import {setAnisotropy} from './ui3d.mjs';

const easeOut = p => 1 - Math.pow(1 - p, 3);
const easeInOut = p => (p < 0.5 ? 4 * p * p * p : 1 - Math.pow(-2 * p + 2, 3) / 2);
export const EASE = Object.freeze({out: easeOut, inOut: easeInOut, linear: p => p});

const JOINTS = ['wrist', 'thumb-metacarpal', 'thumb-phalanx-proximal', 'thumb-phalanx-distal', 'thumb-tip',
  'index-finger-metacarpal', 'index-finger-phalanx-proximal', 'index-finger-phalanx-intermediate',
  'index-finger-phalanx-distal', 'index-finger-tip', 'middle-finger-metacarpal', 'middle-finger-phalanx-proximal',
  'middle-finger-phalanx-intermediate', 'middle-finger-phalanx-distal', 'middle-finger-tip',
  'ring-finger-metacarpal', 'ring-finger-phalanx-proximal', 'ring-finger-phalanx-intermediate',
  'ring-finger-phalanx-distal', 'ring-finger-tip', 'pinky-finger-metacarpal', 'pinky-finger-phalanx-proximal',
  'pinky-finger-phalanx-intermediate', 'pinky-finger-phalanx-distal', 'pinky-finger-tip'];

export function createStage({canvas, onSessionEnd, onVisibility, onPlaced}) {
  const renderer = new THREE.WebGLRenderer({canvas, antialias: true, powerPreference: 'high-performance'});
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.xr.enabled = true;
  renderer.xr.setReferenceSpaceType('local-floor');
  renderer.setClearColor(0x0a0806, 1);
  setAnisotropy(renderer.capabilities.getMaxAnisotropy());

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(72, 1, 0.03, 90);
  camera.rotation.order = 'YXZ';
  camera.position.set(0, 1.6, 0);
  scene.add(camera);
  const world = new THREE.Group();
  world.name = 'world';
  scene.add(world);

  // A dark veil just around the eyes, for fades between rooms.
  const veil = new THREE.Mesh(new THREE.SphereGeometry(0.22, 24, 16),
    new THREE.MeshBasicMaterial({color: 0x070504, side: THREE.BackSide, transparent: true, opacity: 1,
      depthTest: false, depthWrite: false}));
  veil.renderOrder = 10000;
  veil.frustumCulled = false;
  camera.add(veil);

  const S = {
    mode: 'idle',                  // idle | xr | preview
    session: null, visibility: 'hidden', refType: null, sessions: 0,
    placePending: false, eyeHeight: 1.6, lastTime: 0,
    clock: 0, inputLocked: false, inputs: new Set(),
    yaw: 0, pitch: 0.32
  };
  const timers = new Set();
  const tweens = new Set();
  const frameHooks = new Set();

  // ───────────── clock ─────────────
  function canSee() {
    if (S.mode === 'xr') return S.visibility === 'visible';
    if (S.mode === 'preview') return document.visibilityState === 'visible';
    return false;
  }
  function later(fn, ms) { const t = {at: S.clock + Math.max(0, ms), fn}; timers.add(t); return t; }
  function cancel(t) { if (t) { timers.delete(t); tweens.delete(t); } }
  function tween(ms, update, {ease = easeOut, done} = {}) {
    if (!(ms > 0)) { update(1); done?.(); return null; }
    const tw = {t0: S.clock, ms, update, ease, done};
    tweens.add(tw);
    update(0);
    return tw;
  }
  function clearAll() { timers.clear(); tweens.clear(); }
  function step(dt) {
    S.clock += Math.min(dt, 100);                      // after a pause, resume where it stopped
    for (const tw of [...tweens]) {
      const p = Math.min(1, (S.clock - tw.t0) / tw.ms);
      tw.update(tw.ease(p));
      if (p >= 1) { tweens.delete(tw); tw.done?.(); }
    }
    const due = [...timers].filter(t => t.at <= S.clock).sort((a, b) => a.at - b.at);
    for (const t of due) { if (timers.delete(t)) t.fn(); }
  }

  // ───────────── targets ─────────────
  const targets = new Map();                            // mesh → target
  function addTarget(t) {
    const target = {enabled: () => true, onSelect: null, onHover: null, draggable: false, ...t};
    targets.set(target.mesh, target);
    return target;
  }
  function removeTarget(t) { if (t) targets.delete(t.mesh); }
  function shown(obj) {
    let o = obj;
    for (; o.parent; o = o.parent) if (!o.visible) return false;
    if (o !== scene) return false;                      // detached from the rooms
    const m = obj.material;
    return !m || m.opacity === undefined || m.opacity > 0.05;
  }
  const isActive = t => t && targets.has(t.mesh) && shown(t.mesh) && t.enabled();

  // ───────────── inputs ─────────────
  const raycaster = new THREE.Raycaster();
  const rayGeo = new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(0, 0, 0), new THREE.Vector3(0, 0, -1)]);
  rayGeo.setAttribute('color', new THREE.Float32BufferAttribute([0.96, 0.9, 0.76, 0.7, 0.96, 0.9, 0.76, 0.0], 4));
  const rayMat = new THREE.LineBasicMaterial({vertexColors: true, transparent: true, depthWrite: false});
  const cursorGeo = new THREE.RingGeometry(0.55, 1, 32);
  const cursorMat = new THREE.MeshBasicMaterial({color: 0xf2ebdc, transparent: true, opacity: 0.9, depthTest: false,
    depthWrite: false});
  const bodyGeo = new THREE.CapsuleGeometry(0.017, 0.075, 4, 12).rotateX(Math.PI / 2);
  const bodyMat = new THREE.MeshBasicMaterial({color: 0x2c241c});
  const tipGeo = new THREE.TorusGeometry(0.017, 0.0022, 8, 24);
  const tipMat = new THREE.MeshBasicMaterial({color: 0xb8954f});
  const jointGeo = new THREE.SphereGeometry(1, 10, 8);
  const jointMat = new THREE.MeshBasicMaterial({color: 0xd9cfbd, transparent: true, opacity: 0.85});

  function makePointer(name) {
    const line = new THREE.Line(rayGeo, rayMat);
    line.name = `${name}-ray`;
    line.frustumCulled = false;
    const cursor = new THREE.Mesh(cursorGeo, cursorMat);
    cursor.renderOrder = 9000;
    cursor.visible = false;
    scene.add(cursor);
    return {name, line, cursor, hovered: null, pressed: null, drag: null, kind: null, handedness: null,
      origin: new THREE.Vector3(), dir: new THREE.Vector3(), connected: false};
  }

  const xrInputs = [0, 1].map(index => {
    const ray = renderer.xr.getController(index);
    const grip = renderer.xr.getControllerGrip(index);
    const hand = renderer.xr.getHand(index);
    const p = makePointer(`xr${index}`);
    ray.add(p.line);
    const body = new THREE.Group();
    body.add(new THREE.Mesh(bodyGeo, bodyMat));
    const tip = new THREE.Mesh(tipGeo, tipMat);
    tip.position.z = -0.055;
    body.add(tip);
    grip.add(body);
    const joints = new THREE.InstancedMesh(jointGeo, jointMat, JOINTS.length);
    joints.frustumCulled = false;
    joints.visible = false;
    scene.add(ray, grip, hand, joints);
    Object.assign(p, {index, ray, grip, hand, body, joints});
    ray.addEventListener('connected', e => {
      p.connected = true;
      p.kind = e.data?.hand ? 'hand' : 'controller';
      p.handedness = e.data?.handedness ?? null;
      S.inputs.add(p.kind);
      body.visible = p.kind === 'controller';
    });
    ray.addEventListener('disconnected', () => { release(p); p.connected = false; p.kind = null; joints.visible = false; });
    ray.addEventListener('selectstart', () => press(p));
    ray.addEventListener('selectend', () => release(p, true));
    return p;
  });

  const mouse = makePointer('mouse');
  mouse.ndc = new THREE.Vector2(0, 0);
  mouse.inside = false;

  function press(p) {
    if (S.inputLocked) { p.pressed = null; return; }
    const t = p.hovered;
    if (!isActive(t)) { p.pressed = null; return; }
    p.pressed = t;
    if (t.draggable) {
      const plane = t.dragPlane?.();
      const hit = plane ? pointOnPlane(p, plane) : null;
      if (hit) { p.drag = {target: t, plane, start: hit.clone(), moved: false}; t.dragStart?.(hit); }
    }
  }
  function release(p, fire = false) {
    const pressed = p.pressed, drag = p.drag;
    p.pressed = null;
    p.drag = null;
    if (drag) {
      if (drag.moved) { drag.target.dragEnd?.(pointOnPlane(p, drag.plane), false); return; }
      drag.target.dragEnd?.(null, true);              // not moved: treat as a press on the target
    }
    if (!fire || !pressed || S.inputLocked) return;
    if (pressed === p.hovered && isActive(pressed)) pressed.onSelect?.(p);
  }
  function pointOnPlane(p, plane) {
    raycaster.ray.origin.copy(p.origin);
    raycaster.ray.direction.copy(p.dir);
    return raycaster.ray.intersectPlane(plane, new THREE.Vector3());
  }

  const pickList = [];
  function aim(p) {
    raycaster.ray.origin.copy(p.origin);
    raycaster.ray.direction.copy(p.dir);
    pickList.length = 0;
    for (const t of targets.values()) if (isActive(t)) pickList.push(t.mesh);
    const hit = raycaster.intersectObjects(pickList, false)[0] ?? null;
    p.hovered = hit ? targets.get(hit.object) : null;
    if (p.drag) {
      const pt = pointOnPlane(p, p.drag.plane);
      if (pt) {
        if (!p.drag.moved && pt.distanceTo(p.drag.start) > 0.012) p.drag.moved = true;
        if (p.drag.moved) p.drag.target.dragMove?.(pt, p.drag.start);
      }
    }
    const len = hit ? hit.distance : 1.4;
    p.line.scale.set(1, 1, len);
    if (hit && !p.drag) {
      p.cursor.visible = true;
      p.cursor.position.copy(hit.point);
      const n = hit.face ? hit.face.normal.clone().transformDirection(hit.object.matrixWorld) : p.dir.clone().negate();
      p.cursor.position.addScaledVector(n, 0.003);
      p.cursor.lookAt(p.cursor.position.clone().add(n));
      const s = Math.max(0.006, hit.distance * 0.0105);
      p.cursor.scale.setScalar(s);
    } else {
      p.cursor.visible = false;
    }
  }

  const _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _s = new THREE.Vector3(), _v = new THREE.Vector3();
  function updateHand(p) {
    const joints = p.hand?.joints;
    if (p.kind !== 'hand' || !joints || !joints['index-finger-tip']) { p.joints.visible = false; return; }
    let n = 0;
    for (const name of JOINTS) {
      const j = joints[name];
      if (!j || !j.visible) continue;
      j.matrixWorld.decompose(_v, _q, _s);
      _m.compose(_v, _q, _s.setScalar(Math.max(0.004, (j.jointRadius ?? 0.008) * 0.8)));
      p.joints.setMatrixAt(n++, _m);
    }
    p.joints.count = n;
    p.joints.instanceMatrix.needsUpdate = true;
    p.joints.visible = n > 0;
  }

  function updateInputs() {
    const hovered = new Set();
    if (S.mode === 'xr') {
      for (const p of xrInputs) {
        p.line.visible = p.connected;
        if (!p.connected) { p.cursor.visible = false; p.hovered = null; continue; }
        p.ray.updateMatrixWorld();
        p.origin.setFromMatrixPosition(p.ray.matrixWorld);
        p.dir.set(0, 0, -1).transformDirection(p.ray.matrixWorld);
        aim(p);
        updateHand(p);
        if (p.hovered) hovered.add(p.hovered);
      }
    } else if (S.mode === 'preview' && mouse.inside) {
      camera.updateMatrixWorld();
      raycaster.setFromCamera(mouse.ndc, camera);
      mouse.origin.copy(raycaster.ray.origin);
      mouse.dir.copy(raycaster.ray.direction);
      aim(mouse);
      mouse.cursor.visible = false;
      if (mouse.hovered) hovered.add(mouse.hovered);
      canvas.style.cursor = mouse.hovered ? 'pointer' : mouse.look ? 'grabbing' : 'grab';
    }
    for (const t of targets.values()) {
      const on = hovered.has(t) && !S.inputLocked;
      if (t._hover !== on) { t._hover = on; t.onHover?.(on); }
    }
  }

  // ───────────── preview (flat screen, mouse) ─────────────
  function setNdc(e) {
    const r = canvas.getBoundingClientRect();
    mouse.ndc.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
  }
  canvas.addEventListener('pointerdown', e => {
    if (S.mode !== 'preview' || e.button > 0) return;
    setNdc(e);
    mouse.inside = true;
    updateInputs();
    canvas.setPointerCapture?.(e.pointerId);
    mouse.down = {x: e.clientX, y: e.clientY, yaw: S.yaw, pitch: S.pitch};
    if (mouse.hovered) press(mouse);
    else mouse.look = true;
  });
  canvas.addEventListener('pointermove', e => {
    if (S.mode !== 'preview') return;
    setNdc(e);
    mouse.inside = true;
    if (mouse.look && mouse.down) {
      S.yaw = mouse.down.yaw + (e.clientX - mouse.down.x) * 0.0042;
      S.pitch = Math.max(-1.2, Math.min(1.35, mouse.down.pitch + (e.clientY - mouse.down.y) * 0.0042));
    }
  });
  const endMouse = fire => {
    if (S.mode !== 'preview') return;
    mouse.look = false;
    mouse.down = null;
    if (mouse.pressed || mouse.drag) { updateInputs(); release(mouse, fire); }
  };
  canvas.addEventListener('pointerup', () => endMouse(true));
  canvas.addEventListener('pointercancel', () => endMouse(false));
  canvas.addEventListener('pointerleave', () => { if (!mouse.down) mouse.inside = false; });

  function resize() {
    if (S.mode === 'xr') return;
    const w = window.innerWidth, h = window.innerHeight;
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
  }
  window.addEventListener('resize', resize);

  // ───────────── placement ─────────────
  function place(position, heading, eyeHeight) {
    world.position.copy(position);
    world.rotation.set(0, heading, 0);
    world.updateMatrixWorld(true);
    S.eyeHeight = eyeHeight;
    S.placePending = false;
    onPlaced?.({eyeHeight});
  }
  function placeFromFrame(frame) {
    const ref = renderer.xr.getReferenceSpace();
    const pose = ref && frame?.getViewerPose(ref);
    if (!pose) return;
    const p = pose.transform.position, o = pose.transform.orientation;
    const floor = S.refType === 'local-floor';
    place(new THREE.Vector3(p.x, p.y, p.z), headingOf([o.x, o.y, o.z, o.w]), floor ? Math.max(0.8, p.y) : 1.5);
  }

  // ───────────── frame loop ─────────────
  function frame(time, xrFrame) {
    // In VR only the headset's frames drive the rooms. A second caller (the page's own animation frames) has
    // timestamps from another clock; interleaving the two made the stage clock run about 10 % fast in the
    // emulator, which shortened the 11-second cue. The clock also never steps backwards.
    if (S.mode === 'xr' && !xrFrame) return;
    const dt = S.lastTime ? Math.max(0, time - S.lastTime) : 16;
    S.lastTime = Math.max(S.lastTime, time);
    if (S.mode === 'xr' && S.placePending && xrFrame) placeFromFrame(xrFrame);
    if (S.mode === 'preview') camera.rotation.set(S.pitch, S.yaw, 0);
    if (canSee() && !S.placePending) step(dt);
    updateInputs();
    for (const f of frameHooks) f(dt);
    renderer.render(scene, camera);
  }

  // ───────────── sessions ─────────────
  async function enterXR() {
    if (S.mode === 'xr') return;
    const session = await navigator.xr.requestSession('immersive-vr', {optionalFeatures: ['local-floor', 'hand-tracking']});
    const floor = !session.enabledFeatures || session.enabledFeatures.includes('local-floor');
    S.refType = floor ? 'local-floor' : 'local';
    renderer.xr.setReferenceSpaceType(S.refType);
    try {
      const native = globalThis.XRWebGLLayer?.getNativeFramebufferScaleFactor?.(session);
      // Sharper text than the default buffer, without asking a mobile GPU for the full native resolution.
      renderer.xr.setFramebufferScaleFactor(native ? Math.min(native, 1.4) : 1);
    } catch { /* keep the default */ }
    S.visibility = session.visibilityState ?? 'visible';
    session.addEventListener('visibilitychange', () => {
      const was = S.visibility;
      S.visibility = session.visibilityState;
      if (was === 'visible' && S.visibility !== 'visible') onVisibility?.(S.visibility);
    });
    session.addEventListener('end', () => {
      for (const p of [...xrInputs, mouse]) release(p);
      S.session = null;
      S.mode = 'idle';
      S.lastTime = 0;
      renderer.setAnimationLoop(null);
      onSessionEnd?.();
    });
    if (S.mode === 'preview') stopPreview();
    S.lastTime = 0;
    // Set the loop before the session starts: three.js then stops its page loop on 'sessionstart', so the
    // headset's frames are the only ones.
    renderer.setAnimationLoop(frame);
    await renderer.xr.setSession(session);
    try { renderer.xr.setFoveation(0.4); } catch { /* optional */ }
    renderer.xr.getReferenceSpace()?.addEventListener?.('reset', () => { S.placePending = true; });
    S.session = session;
    S.sessions += 1;
    S.mode = 'xr';
    S.placePending = true;
    S.lastTime = 0;
  }
  function exitXR() { return S.session?.end().catch(() => {}); }

  function startPreview() {
    S.mode = 'preview';
    S.refType = null;
    S.yaw = 0;
    S.pitch = 0.32;
    camera.position.set(0, 1.6, 0);
    resize();
    place(new THREE.Vector3(0, 1.6, 0), 0, 1.6);
    S.lastTime = 0;
    renderer.setAnimationLoop(frame);
  }
  function stopPreview() {
    if (S.mode !== 'preview') return;
    for (const p of [mouse]) release(p);
    S.mode = 'idle';
    renderer.setAnimationLoop(null);
  }

  return {
    THREE, renderer, scene, camera, world, veil,
    get mode() { return S.mode; },
    get eyeHeight() { return S.eyeHeight; },
    get referenceSpace() { return S.refType; },
    get sessions() { return S.sessions; },
    get inputsSeen() { return [...S.inputs]; },
    get clock() { return S.clock; },
    set inputLocked(v) { S.inputLocked = !!v; },
    get inputLocked() { return S.inputLocked; },
    later, cancel, tween, clearAll,
    addTarget, removeTarget, isActive,
    onFrame(f) { frameHooks.add(f); return () => frameHooks.delete(f); },
    setVeil(opacity) { veil.material.opacity = opacity; veil.visible = opacity > 0.002; },
    get veilOpacity() { return veil.material.opacity; },
    enterXR, exitXR, startPreview, stopPreview, resize,
    replace() { if (S.mode === 'xr') S.placePending = true; },
    // Test support (read only): where things are, what each pointer is on. Never includes a forecast.
    debug: {
      targets() {
        const v = new THREE.Vector3();
        return [...targets.values()].map(t => ({id: t.id, active: isActive(t), pos: t.mesh.getWorldPosition(v).toArray()}));
      },
      pointers() {
        return [...xrInputs, mouse].map(p => ({name: p.name, kind: p.kind, handedness: p.handedness,
          connected: p.connected, origin: p.origin.toArray(), hovered: p.hovered?.id ?? null}));
      },
      screenOf(id) {
        const t = [...targets.values()].find(x => x.id === id);
        if (!t) return null;
        camera.updateMatrixWorld();
        const v = t.mesh.getWorldPosition(new THREE.Vector3()).project(camera);
        const r = canvas.getBoundingClientRect();
        return {x: r.left + (v.x + 1) / 2 * r.width, y: r.top + (1 - v.y) / 2 * r.height, inView: Math.abs(v.x) < 1 && Math.abs(v.y) < 1 && v.z < 1};
      },
      look(yaw, pitch) { S.yaw = yaw; S.pitch = pitch; }
    }
  };
}
