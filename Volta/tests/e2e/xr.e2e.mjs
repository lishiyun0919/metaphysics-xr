// Browser end-to-end tests for the VR page (/xr) on an EMULATED Meta Quest 3.
//
//   node --test tests/e2e/xr.e2e.mjs
//
// IWER (Meta's Immersive Web Emulation Runtime, MIT, vendored in tests/vendor/iwer and injected by the test
// only — the server never serves tests/) stands in for the headset: it provides navigator.xr, a Quest 3 head,
// two Touch Plus controllers or two tracked hands, whose poses, triggers and pinches the tests set. WebGL runs
// on SwiftShader. The suite starts scripts/serve.py on a free port. Without Playwright it is SKIPPED, never
// counted as passed. Set VOLTA_SCREENS=<dir> to also save headset-view screenshots (xr-*.jpg).
//
// These are software checks in an emulator. They say nothing about comfort, legibility, tracking or frame
// rate on a real Quest 3, and nothing about how people will behave.
import {test, describe, before, after} from 'node:test';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {createRequire} from 'node:module';
import {readFile, writeFile, mkdir} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import path from 'node:path';
import {forecastRules02, layoutFor} from '../../core/volta.mjs';
import {LEAD, GUIDES} from '../../core/stimuli.mjs';
import {UI, XR_UI, TILE, phrase} from '../../app/copy.mjs';
import {encodeCondition} from '../../app/condition.mjs';
import {checkRecord as standalone} from '../../scripts/check-record.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const require = createRequire(import.meta.url);
function loadPlaywright() {
  for (const id of [process.env.PLAYWRIGHT_MODULE, 'playwright', 'playwright-core', '@playwright/test']) {
    if (!id) continue;
    try { return require(id); } catch { /* try the next one */ }
  }
  return null;
}
const pw = loadPlaywright();
const SKIP = pw ? false : 'Playwright 未安装：见 HANDOFF.md 的“浏览器测试”。本套件未运行，不算通过。';
const SCREENS = process.env.VOLTA_SCREENS ? path.resolve(process.env.VOLTA_SCREENS) : null;
const GL = ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'];
const VIEW = {width: 1280, height: 800};
// Keys the VR layer must never add to the record (the core record's own fields are pinned by its tests).
const BODY_KEY = /pose|position|orientation|quaternion|matrix|gaze|eye|head|ray|direction|point(er|ing)|hover|dwell|joint|finger|velocity|device|agent|serial|fingerprint|screen|viewport|locale|timezone/i;
const squash = s => s.replace(/\s+/g, '');

let server, base, IWER;

function startServer() {
  return new Promise((resolve, reject) => {
    const child = spawn('python3', [path.join(ROOT, 'scripts/serve.py'), '0'], {cwd: ROOT, stdio: ['ignore', 'pipe', 'ignore']});
    let out = '';
    const timer = setTimeout(() => reject(new Error(`serve.py did not report a port: ${out}`)), 15000);
    child.stdout.on('data', d => {
      out += d;
      const m = out.match(/http:\/\/127\.0\.0\.1:(\d+)\//);
      if (m) { clearTimeout(timer); resolve({child, base: `http://127.0.0.1:${m[1]}`}); }
    });
    child.on('exit', code => { clearTimeout(timer); reject(new Error(`serve.py exited (${code}): ${out}`)); });
  });
}

// The emulated headset, installed before any page script runs. The session handle is kept so that a test
// can end the session the way the headset's system menu would.
function headsetScript({hands}) {
  return `window.__VOLTA_TEST__ = true;
${IWER}
window.__iwer = new IWER.XRDevice(IWER.metaQuest3);
${hands ? "window.__iwer.primaryInputMode = 'hand';" : ''}
window.__iwer.installRuntime({forceInstall: true});
{ const request = navigator.xr.requestSession.bind(navigator.xr);
  navigator.xr.requestSession = async (...a) => (window.__xrSession = await request(...a)); }`;
}

// Every visit gets its own browser: under software GL, closing a page that was still in an XR session can
// stall the next page's animation frames for seconds, which would make the tests depend on their order.
async function open(query, {headset = true, hands = false} = {}) {
  const browser = await pw.chromium.launch({args: GL});
  const context = await browser.newContext({viewport: VIEW, acceptDownloads: true, locale: 'zh-CN'});
  await context.addInitScript({content: headset ? headsetScript({hands}) : 'window.__VOLTA_TEST__ = true;'});
  const page = await context.newPage();
  const errors = [], foreign = [];
  page.on('console', m => { if (m.type() === 'error') errors.push(`console: ${m.text()}`); });
  page.on('pageerror', e => errors.push(`pageerror: ${e.message}`));
  page.on('request', r => { if (!r.url().startsWith(base) && !/^(data|blob):/.test(r.url())) foreign.push(r.url()); });
  await page.goto(`${base}/${query}`);
  const v = headset ? new Headset(page, {hands}) : new Preview(page);
  return {context, page, errors, foreign, v, close: () => browser.close()};
}

// Shared driving for both media: wait until a target can be used, then use it.
class Driver {
  constructor(page) { this.page = page; }
  frames(n = 3) {
    return this.page.evaluate(n => new Promise(r => { let i = 0; const f = () => (++i >= n ? r() : requestAnimationFrame(f)); requestAnimationFrame(f); }), n);
  }
  state() { return this.page.evaluate(() => window.__voltaXR.state()); }
  texts() { return this.page.evaluate(() => window.__voltaXR.texts()); }
  target(id) { return this.page.evaluate(id => window.__voltaXR.targets().find(t => t.id === id) ?? null, id); }
  async phase(ph, timeout = 30000) {
    await this.page.waitForFunction(ph => window.__voltaXR && window.__voltaXR.state().phase === ph, ph, {timeout});
  }
  async until(fn, arg, timeout = 20000) { await this.page.waitForFunction(fn, arg, {timeout}); }
  async ready(id, timeout = 25000) {
    await this.page.waitForFunction(id => {
      const s = window.__voltaXR.state();
      const t = window.__voltaXR.targets().find(x => x.id === id);
      return t && t.active && !s.locked && !s.busy;
    }, id, {timeout});
  }
  async press(id) { await this.ready(id); await this.aim(id); await this.pull(); }
  async shot(name) {
    if (!SCREENS) return;
    await this.frames(3);
    const data = await this.page.evaluate(() => document.getElementById('xr-canvas').toDataURL('image/jpeg', 0.9));
    await writeFile(path.join(SCREENS, `xr-${name}.jpg`), Buffer.from(data.split(',')[1], 'base64'));
  }
}

// Quest 3 controllers or hands: point the right one at the target's centre, then trigger or pinch.
// The same view of the vault from the eyes: every compartment within 0.05° of the reference elevation.
function sameView(got, want, what) {
  assert.equal(got.length, 4, `${what}: four compartments`);
  got.forEach((x, i) => assert.ok(Math.abs(x - want[i]) < 0.05, `${what}: cell-${i} at ${x.toFixed(2)}°, expected ${want[i].toFixed(2)}°`));
}

class Headset extends Driver {
  constructor(page, {hands}) { super(page); this.hands = hands; }
  async aim(id) {
    const {t, p} = await this.page.evaluate(id => ({
      t: window.__voltaXR.targets().find(x => x.id === id),
      p: window.__voltaXR.pointers().find(x => x.handedness === 'right')
    }), id);
    const d = t.pos.map((x, i) => x - p.origin[i]);
    const n = Math.hypot(...d), v = d.map(x => x / n);
    // shortest rotation from the pointer's rest direction (0, 0, −1) to v
    const dotp = -v[2];
    let q = [v[1], -v[0], 0, 1 + dotp];                          // (0,0,−1) × v, and 1 + cos
    if (dotp < -0.999999) q = [0, 1, 0, 0];
    const l = Math.hypot(...q);
    q = q.map(x => x / l);
    await this.page.evaluate(([q, hands]) => (hands ? window.__iwer.hands : window.__iwer.controllers).right.quaternion.set(...q), [q, this.hands]);
    await this.frames(3);
    const hovered = await this.page.evaluate(() => window.__voltaXR.pointers().find(x => x.handedness === 'right').hovered);
    assert.equal(hovered, id, `the right ${this.hands ? 'hand' : 'controller'} points at ${id}`);
  }
  async pull() {
    const set = v => this.page.evaluate(([v, hands]) => hands ? window.__iwer.hands.right.updatePinchValue(v)
      : window.__iwer.controllers.right.updateButtonValue('trigger', v), [v, this.hands]);
    await set(1); await this.frames(this.hands ? 6 : 3);
    await set(0); await this.frames(this.hands ? 6 : 3);
  }
  // Elevation (degrees) of the four compartments, cell-0 to cell-3, as seen from the emulated eyes.
  elevations() {
    return this.page.evaluate(() => {
      const h = window.__iwer.position;
      return window.__voltaXR.targets().filter(t => /^cell-\d$/.test(t.id)).sort((a, b) => a.id.localeCompare(b.id))
        .map(({pos: p}) => Math.atan2(p[1] - h.y, Math.hypot(p[0] - h.x, p[2] - h.z)) * 180 / Math.PI);
    });
  }
  // A posture change: the visitor's eyes move to this height (metres above the floor).
  async eyeHeight(y) {
    await this.page.evaluate(y => { const p = window.__iwer.position; p.set(p.x, y, p.z); }, y);
    await this.frames(4);
  }
  // Turn the emulated head (degrees; yaw > 0 turns left, as a counter-clockwise turn about +y).
  async look(pitch, yaw = 0) {
    await this.page.evaluate(([p, y]) => {
      const cy = Math.cos(y / 2), sy = Math.sin(y / 2), cp = Math.cos(p / 2), sp = Math.sin(p / 2);
      window.__iwer.quaternion.set(cy * sp, sy * cp, -sy * sp, cy * cp);      // yaw, then pitch
    }, [pitch * Math.PI / 180, yaw * Math.PI / 180]);
    await this.frames(3);
  }
}

// The researcher preview on a flat screen: turn the view towards the target, then click it with the mouse.
class Preview extends Driver {
  async aim(id) {
    const t = await this.target(id);
    const d = [t.pos[0], t.pos[1] - 1.6, t.pos[2]];               // the preview eye is at (0, 1.6, 0)
    const yaw = Math.atan2(-d[0], -d[2]), pitch = Math.atan2(d[1], Math.hypot(d[0], d[2]));
    await this.page.evaluate(([y, p]) => window.__voltaXR.look(y, p), [yaw, pitch]);
    await this.frames(3);
    this.at = await this.page.evaluate(id => window.__voltaXR.screenOf(id), id);
    assert.ok(this.at.inView, `${id} is on screen`);
  }
  async pull() {
    await this.page.mouse.click(this.at.x, this.at.y);
    await this.frames(3);
  }
}

async function exportRecord(page) {
  await page.locator('#after').waitFor({state: 'visible', timeout: 20000});
  const [download] = await Promise.all([page.waitForEvent('download'), page.click('#export')]);
  assert.match(download.suggestedFilename(), /^volta-xr-demo-[0-9A-HJKMNP-TV-Z]{3}-[0-9a-f]{4}\.json$/);
  return JSON.parse(await readFile(await download.path(), 'utf8'));
}

function checkRecord(rec, {arm, layoutId, card, savedA, openedA, savedB, permission}) {
  // The standalone checker for records pulled from a headset accepts what the page really exports.
  assert.deepEqual(standalone(rec).checks.filter(c => !c.ok), []);
  assert.equal(rec.mode, 'demo');
  assert.equal(rec.arm, arm);
  assert.equal(rec.layoutId, layoutId);
  assert.deepEqual(rec.layout, JSON.parse(JSON.stringify(layoutFor(layoutId))));
  assert.equal(rec.savedA, savedA);
  assert.equal(rec.savedB, savedB);
  assert.equal(rec.permission, permission);
  assert.equal(rec.app.cardMode, card);
  assert.equal(rec.app.conditionCode, encodeCondition({arm, layoutId, card}));
  // The card holds the rules-02 forecast of the FIRST room only (tops are plain sums; p values through Math.exp
  // may differ in the last bit between Node and Chromium).
  const want = forecastRules02({arm, layoutId, savedA, openedA});
  for (const k of ['version', 'learned', 'cueTarget']) assert.equal(rec.prediction[k], want[k], k);
  for (const rule of ['behavior', 'context']) {
    assert.equal(rec.prediction[rule].top, want[rule].top, `${rule}.top`);
    for (const b of Object.keys(want[rule].p)) assert.ok(Math.abs(rec.prediction[rule].p[b] - want[rule].p[b]) < 1e-12);
  }
  // Sealed at the first-room confirmation: forecast_locked comes right after the first-room save, before room B.
  const kinds = rec.events.map(e => e.kind + (e.room ? `:${e.room}` : ''));
  const lock = kinds.indexOf('forecast_locked');
  assert.equal(kinds[lock - 1], 'save:A');
  assert.ok(lock < kinds.indexOf('room_open:B'));
  assert.equal(kinds.filter(k => k === 'forecast_locked').length, 1);
  assert.equal(kinds.filter(k => k === 'cue_shown').length, 1);
  assert.ok(kinds.indexOf('forecast_shown') > kinds.indexOf('save:B'));
  // The VR layer adds how the session ran, never what the body did.
  const walk = (v, where) => {
    if (Array.isArray(v)) v.forEach((x, i) => walk(x, `${where}[${i}]`));
    else if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) { assert.doesNotMatch(k, BODY_KEY, `${where}.${k}`); walk(x, `${where}.${k}`); }
  };
  walk(rec.app, 'app');
  assert.match(rec.app.note, /^DEMO/);
  return kinds;
}

describe('VOLTA VR page on an emulated Meta Quest 3 (browser end to end)', {skip: SKIP}, () => {
  before(async () => {
    IWER = await readFile(path.join(ROOT, 'tests/vendor/iwer/iwer.min.js'), 'utf8');
    ({child: server, base} = await startServer());
    if (SCREENS) await mkdir(SCREENS, {recursive: true});
  });
  after(() => server?.kill());

  test('server: /xr is served with the strict CSP; three.js is local; IWER and the rest of tests/ are never served', async () => {
    const xr = await fetch(`${base}/xr`);
    assert.equal(xr.status, 200);
    assert.match(xr.headers.get('content-security-policy'), /script-src 'self';/);
    assert.equal((await fetch(`${base}/app/vendor/three/three.module.js`)).status, 200);
    for (const p of ['/tests/vendor/iwer/iwer.min.js', '/tests/e2e/xr.e2e.mjs', '/reference/', '/private/', '/docs/02_Study.md', '/HANDOFF.md'])
      assert.equal((await fetch(base + p)).status, 404, p);
  });

  test('without a headset: the page says so, offers the researcher preview, rewrites the link, loads nothing from elsewhere', async () => {
    const s = await open('xr?arm=BODY&layout=0&card=deferred', {headset: false});
    try {
      await s.page.waitForFunction(t => document.getElementById('xr-status').textContent === t, XR_UI.unsupported);
      assert.equal(await s.page.isDisabled('#enter-vr'), true);
      assert.equal(await s.page.isVisible('#preview'), true);
      assert.equal(new URL(s.page.url()).search, `?c=${encodeCondition({arm: 'BODY', layoutId: 0, card: 'deferred'})}`);
      const body = await s.page.textContent('body');
      assert.doesNotMatch(body, /SPACE|BODY|STORY|概率|假设|研究问题|Did You Predict|预测|猜/);
      assert.deepEqual(s.foreign, []);
      assert.deepEqual(s.errors, []);
    } finally { await s.close(); }
  });

  test('controllers · STORY · layout 5 · card at the threshold: a full visit; sealed before room B; nothing leaks before its layer', {timeout: 300000}, async () => {
    const s = await open('xr?arm=STORY&layout=5&card=threshold');
    const {page, v} = s;
    try {
      const L = layoutFor(5);
      assert.equal(new URL(page.url()).search, `?c=${encodeCondition({arm: 'STORY', layoutId: 5, card: 'threshold'})}`);
      await page.waitForFunction(t => document.getElementById('xr-status').textContent === t, XR_UI.ready);
      assert.equal(await page.isVisible('#preview'), false, 'the flat-screen preview is not offered where VR works');
      await page.click('#enter-vr');
      await v.phase('start');
      const st = await v.state();
      assert.equal(st.mode, 'xr');
      const pointers = (await page.evaluate(() => window.__voltaXR.pointers())).filter(p => p.connected);
      assert.deepEqual(pointers.map(p => `${p.kind}/${p.handedness}`).sort(), ['controller/left', 'controller/right']);
      await page.waitForTimeout(1200);                            // the rooms fade in
      await v.shot('01-start');
      await v.press('start-go');
      await v.look(38);
      await v.phase('cue', 15000);
      await page.waitForTimeout(2600);
      await v.shot('02-cue');
      await v.phase('A', 20000);
      // the frozen cue was drawn word for word; the layout is the counterbalanced one for this link
      const said = squash((await v.texts()).join(''));
      assert.ok(said.includes(squash(LEAD)) && said.includes(squash(GUIDES.STORY)), 'lead and STORY guide drawn');
      for (const other of [GUIDES.SPACE, GUIDES.BODY]) assert.ok(!said.includes(squash(other)));
      assert.deepEqual(await page.evaluate(() => window.__voltaXR.layout()), JSON.parse(JSON.stringify(L)));
      await page.waitForTimeout(500);
      await v.shot('03-roomA');

      // look closer at A1, step back, then keep A2 from the field
      await v.press(`cell-${L.A.indexOf('A1')}`);
      await v.until(() => window.__voltaXR.state().overlay === 'detail');
      await v.look(10);
      await v.shot('04-detail');
      await v.press('detail-back');
      await v.look(38);
      await v.press('choose-toggle');
      await v.press(`cell-${L.A.indexOf('A2')}`);
      await v.until(() => window.__voltaXR.state().overlay === 'confirm');
      await v.look(4);
      await v.shot('05-confirm');
      await v.press('confirm-yes');
      assert.equal((await v.target('confirm-yes')).active, false, 'a second press cannot land: the dialog is gone');
      await v.phase('threshold', 15000);
      await page.waitForTimeout(1200);
      await v.shot('06-threshold');
      assert.ok((await v.texts()).some(t => squash(UI.thresholdCard).includes(squash(t)) && t.length > 3), 'the sealed card waits at the threshold');

      await v.press('threshold-go');
      await v.phase('B', 15000);
      await v.look(38);
      await page.waitForTimeout(2600);
      await v.shot('07-roomB');
      await v.press('choose-toggle');
      await v.press(`cell-${L.B.indexOf('B0')}`);
      await v.look(4);
      await v.press('confirm-yes');
      await v.phase('reveal', 15000);
      await v.look(-25, -8);
      await page.waitForTimeout(1300);
      await v.shot('08-sealed');

      // The forecast for this path is B2 ("递出白纱"); the visitor kept B0. Until the guess layer opens, no
      // string drawn anywhere names B2 or uses the hit / miss sentence.
      const sealed = forecastRules02({arm: 'STORY', layoutId: 5, savedA: 'A2', openedA: ['A1']});
      assert.equal(sealed.context.top, 'B2');
      const leaks = () => v.texts().then(ts => ts.filter(t => t.includes(TILE.B2.title) || t.includes('卡片里是')));
      assert.deepEqual(await leaks(), [], 'nothing names the forecast before the card is opened');
      await v.press('card-next');
      await v.until(() => window.__voltaXR.state().cardStage === 'mine');
      await page.waitForTimeout(900);
      await v.shot('09-mine');
      assert.deepEqual(await leaks(), [], 'nothing names the forecast on the first layer');
      await v.press('card-next');
      await v.until(() => window.__voltaXR.state().cardStage === 'guess');
      await page.waitForTimeout(900);
      await v.shot('10-guess');
      const line = squash((await v.texts()).join(''));
      assert.ok(line.includes(squash(UI.miss(phrase('B2'), phrase('B0')))), 'the miss line, with the one neutral question');
      await v.press('card-next');
      await v.until(() => window.__voltaXR.state().cardStage === 'free');
      await v.look(-12, -24);
      await v.shot('11-column');
      await v.press('layer-guess');
      await page.waitForTimeout(800);
      await v.look(-25, -8);
      await v.shot('12-guess-aside');
      await v.press('basis-open');
      await v.until(() => window.__voltaXR.state().overlay === 'basis');
      await v.look(-3, -8);
      await page.waitForTimeout(400);
      await v.shot('13-basis');
      await v.press('basis-close');
      await v.press('use-later');
      await v.press('use-submit');
      await v.phase('done');
      await v.look(-12, -24);
      await v.shot('14-done');
      await v.press('leave-vr');
      const rec = await exportRecord(page);
      if (SCREENS) await page.screenshot({path: path.join(SCREENS, 'xr-15-after.jpg'), type: 'jpeg', quality: 90});
      const kinds = checkRecord(rec, {arm: 'STORY', layoutId: 5, card: 'threshold', savedA: 'A2', openedA: ['A1'], savedB: 'B0', permission: 'later'});
      assert.deepEqual(kinds, ['cue_shown', 'room_open:A', 'inspect:A', 'save:A', 'forecast_locked', 'room_open:B', 'save:B',
        'forecast_shown', 'guide_shown', 'choice_use']);
      assert.deepEqual(rec.app.xr, {medium: 'webxr-immersive-vr', layoutVersion: 'xr-layout-01', referenceSpace: 'local-floor',
        inputs: ['controller'], sessions: 1, interruptions: []});
      assert.equal(rec.app.basisViewed, true);
      // The frozen cue lasts its full 11 s: the rooms' clock never runs faster than the wall clock.
      const ms = Object.fromEntries(rec.events.map(e => [e.kind + (e.room ? `:${e.room}` : ''), e.ms]));
      assert.ok(ms['room_open:A'] - ms.cue_shown >= 11000 - 30, `cue lasted ${ms['room_open:A'] - ms.cue_shown} ms`);
      assert.deepEqual(s.foreign, []);
      assert.deepEqual(s.errors, []);
    } finally { await s.close(); }
  });

  test('hands · BODY · layout 24 · card after room B: leaving mid-cue pauses the clock, coming back continues; sitting down or standing up re-places the room at the eyes; interruptions are noted', {timeout: 300000}, async () => {
    const s = await open('xr?arm=BODY&layout=24&card=deferred', {hands: true});
    const {page, v} = s;
    try {
      const L = layoutFor(24);
      await page.waitForFunction(t => document.getElementById('xr-status').textContent === t, XR_UI.ready);
      await page.click('#enter-vr');
      await v.phase('start');
      const pointers = (await page.evaluate(() => window.__voltaXR.pointers())).filter(p => p.connected);
      assert.deepEqual(pointers.map(p => `${p.kind}/${p.handedness}`).sort(), ['hand/left', 'hand/right']);
      await v.press('start-go');                                   // a pinch
      await v.phase('cue', 15000);
      // Standing (the emulator's eyes at 1.6 m): upper compartments at 48.4°, lower at 30.3° above the eyes.
      const standing = await v.elevations();
      sameView(standing, [48.4, 48.4, 30.34, 30.34], 'standing');
      await page.waitForTimeout(1500);

      // The headset's system menu ends the session in the middle of the cue.
      await page.evaluate(() => window.__xrSession.end());
      await page.locator('#resume').waitFor({state: 'visible', timeout: 10000});
      assert.equal(await page.textContent('#wait-title'), XR_UI.paused);
      assert.deepEqual((await v.state()).interruptions, [{phase: 'cue', kind: 'session-ended'}]);
      // Longer than the whole cue: the cue does not run on while the visitor is out of the headset.
      await page.waitForTimeout(12500);
      assert.equal((await v.state()).phase, 'cue');

      // A posture change while out of VR (here the visitor sits down): coming back places the room again at the new eye height.
      await v.eyeHeight(1.15);
      await page.click('#resume');
      await v.until(() => window.__voltaXR.state().mode === 'xr');
      await v.phase('A', 20000);
      sameView(await v.elevations(), standing, 'seated, after coming back');
      // The system menu opens over the rooms for a moment (the session stays, the view is blurred).
      await page.evaluate(() => window.__iwer.updateVisibilityState('visible-blurred'));
      await v.frames(4);
      await page.evaluate(() => window.__iwer.updateVisibilityState('visible'));
      await v.frames(4);
      assert.deepEqual((await v.state()).interruptions, [{phase: 'cue', kind: 'session-ended'}, {phase: 'A', kind: 'visible-blurred'}]);
      // Standing up inside VR leaves the vault lower than intended until the room is recentered (a long press
      // of the Meta button), which places it at the eyes again. Recentering is not an interruption.
      await v.eyeHeight(1.6);
      assert.ok((await v.elevations())[0] < standing[0] - 3, 'without recentering the vault sits lower');
      await page.evaluate(() => window.__iwer.recenter());
      await v.frames(6);
      sameView(await v.elevations(), standing, 'standing again, recentered');
      assert.equal((await v.state()).interruptions.length, 2);

      await v.press('choose-toggle');
      await v.press(`cell-${L.A.indexOf('A0')}`);
      await v.press('confirm-yes');
      await v.phase('threshold', 15000);
      const t = await v.texts();
      assert.ok(t.some(x => x.length > 3 && squash(UI.thresholdPlain).includes(squash(x))), 'no card at the threshold in this mode');
      assert.ok(!t.some(x => x.includes(UI.thresholdCard)));
      await v.press('threshold-go');
      await v.phase('B', 15000);
      await v.press('choose-toggle');
      await v.press(`cell-${L.B.indexOf('B1')}`);
      await v.press('confirm-yes');
      await v.phase('reveal', 15000);
      for (const stage of ['mine', 'guess', 'free']) {
        await v.press('card-next');
        await v.until(st => window.__voltaXR.state().cardStage === st, stage);
      }
      await v.press('use-allow');
      await v.press('use-submit');
      await v.phase('done');
      await v.press('leave-vr');
      const rec = await exportRecord(page);
      checkRecord(rec, {arm: 'BODY', layoutId: 24, card: 'deferred', savedA: 'A0', openedA: [], savedB: 'B1', permission: 'allow'});
      assert.equal(rec.prediction.context.top, 'B1');
      assert.equal(rec.flags.pose, true);
      assert.deepEqual(rec.app.xr, {medium: 'webxr-immersive-vr', layoutVersion: 'xr-layout-01', referenceSpace: 'local-floor',
        inputs: ['hand'], sessions: 2, interruptions: [{phase: 'cue', kind: 'session-ended'}, {phase: 'A', kind: 'visible-blurred'}]});
      // The cue ran for its full length across the two sessions before room A opened.
      const ms = Object.fromEntries(rec.events.map(e => [e.kind + (e.room ? `:${e.room}` : ''), e.ms]));
      assert.ok(ms['room_open:A'] - ms.cue_shown >= 11000 + 12000, `the paused time is part of the trial clock, the cue itself was not shortened: ${JSON.stringify(rec.events.map(e => [e.kind, e.ms]))}`);
      assert.deepEqual(s.foreign, []);
      assert.deepEqual(s.errors, []);
    } finally { await s.close(); }
  });

  test('researcher preview on a flat screen: restart mid-room clears the run; the record is labelled as a preview', {timeout: 300000}, async () => {
    const s = await open('xr?arm=SPACE&layout=24&card=threshold', {headset: false});
    const {page, v} = s;
    try {
      const L = layoutFor(24);
      await page.waitForFunction(t => document.getElementById('xr-status').textContent === t, XR_UI.unsupported);
      await page.click('#preview');
      await v.phase('start');
      assert.equal((await v.state()).mode, 'preview');
      assert.equal(await page.isVisible('#preview-bar'), true);
      await v.press('start-go');
      await v.phase('A', 25000);
      await v.press(`cell-${L.A.indexOf('A3')}`);
      await v.press('detail-back');
      await v.press('options-room');
      await v.press('opt-restart');
      await v.press('restart-yes');
      await v.phase('start');
      assert.equal((await v.state()).mode, 'preview');
      await v.press('start-go');
      await v.phase('A', 25000);
      await v.press('choose-toggle');
      await v.press(`cell-${L.A.indexOf('A0')}`);
      await v.press('confirm-yes');
      await v.phase('threshold', 15000);
      await v.press('threshold-go');
      await v.phase('B', 15000);
      await v.press('choose-toggle');
      await v.press(`cell-${L.B.indexOf('B1')}`);
      await v.press('confirm-yes');
      await v.phase('reveal', 15000);
      for (const stage of ['mine', 'guess', 'free']) {
        await v.press('card-next');
        await v.until(st => window.__voltaXR.state().cardStage === st, stage);
      }
      await v.press('use-decline');
      await v.press('use-submit');
      await v.phase('done');
      await v.press('leave-vr');
      const rec = await exportRecord(page);
      const kinds = checkRecord(rec, {arm: 'SPACE', layoutId: 24, card: 'threshold', savedA: 'A0', openedA: [], savedB: 'B1', permission: 'decline'});
      assert.ok(!kinds.includes('inspect:A'), 'the restarted run left nothing in the new record');
      assert.equal(rec.flags.sameAnchorSlot, true);
      assert.deepEqual(rec.app.xr, {medium: 'webxr-preview', layoutVersion: 'xr-layout-01', referenceSpace: null,
        inputs: [], sessions: 0, interruptions: []});
      assert.match(rec.app.note, /flat screen/);
      assert.deepEqual(s.foreign, []);
      assert.deepEqual(s.errors, []);
    } finally { await s.close(); }
  });
});
