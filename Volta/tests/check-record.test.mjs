// scripts/check-record.mjs: a finished visit passes; every kind of damage is caught by the check that names it.
// Records are built with the same core and record builders the pages use (no browser needed). The E2E suites
// also run the checker on the records the pages really export.
import test from 'node:test';
import assert from 'node:assert/strict';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {writeFile, mkdtemp, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {createTrial, forecastRules02} from '../core/volta.mjs';
import {encodeCondition} from '../app/condition.mjs';
import {TIMING} from '../app/timing.mjs';
import {buildXRRecord, MEDIA} from '../app/xr/record.mjs';
import {XR_LAYOUT_VERSION} from '../app/xr/layout.mjs';
import {APP_VERSION, COPY_VERSION, XR_COPY_VERSION} from '../app/copy.mjs';
import {checkRecord, describe} from '../scripts/check-record.mjs';

const SCRIPT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'scripts', 'check-record.mjs');
const run = promisify(execFile);

function visit({arm = 'STORY', layoutId = 5, card = 'threshold', opened = ['A2', 'A0'], keepA = 'A0',
  openedB = ['B1'], keepB = 'B2', permission = 'allow', cueMs = TIMING.cueMs} = {}) {
  let t = 1000;
  const trial = createTrial({arm, layoutId, now: () => t, predictor: forecastRules02});
  t += cueMs + 5; trial.startA();
  for (const id of opened) { t += 900; trial.inspect(id); }
  t += 1200; trial.seal(keepA);
  t += 3000; trial.enterB();
  for (const id of openedB) { t += 800; trial.inspect(id); }
  t += 1500; trial.chooseB(keepB);
  t += 2000; trial.reveal();
  t += 4000; trial.showGuide();
  t += 3000; trial.decide(permission);
  return {core: trial.exportDemo(), condition: {arm, layoutId, card, assignment: 'url'}};
}
const json = x => JSON.parse(JSON.stringify(x));
function xrRecord(opts = {}, xr = {}) {
  const {core, condition} = visit(opts);
  return json(buildXRRecord({core, condition, conditionCode: encodeCondition(condition),
    scene: {id: 'schematic-vault-01', synthetic: true}, timing: TIMING,
    presentation: {cueSpeech: false, reducedMotion: false}, basisViewed: true, copyVersion: XR_COPY_VERSION,
    xr: {medium: MEDIA.immersive, layoutVersion: XR_LAYOUT_VERSION, referenceSpace: 'local-floor',
      inputs: ['hand'], sessions: 1, interruptions: [], ...xr}}));
}
function browserRecord(opts = {}) {
  const {core, condition} = visit(opts);
  return json({...core, app: {version: APP_VERSION, copyVersion: COPY_VERSION, scene: 'schematic', sceneSynthetic: true,
    cardMode: condition.card, assignment: condition.assignment, conditionCode: encodeCondition(condition),
    timing: {cueMs: TIMING.cueMs, guideDelayMs: TIMING.guideDelayMs},
    presentation: {cueSpeech: false, reducedMotion: false}, basisViewed: false,
    note: 'DEMO · software rehearsal output. Not participant data; never pool with research samples.'}});
}
const failed = rec => checkRecord(rec).checks.filter(c => !c.ok).map(c => c.label);
const renumber = rec => { rec.events.forEach((e, i) => { e.seq = i + 1; }); return rec; };
const at = (rec, kind, room) => rec.events.findIndex(e => e.kind === kind && (room === undefined || e.room === room));

test('finished visits pass every check: three arms, both card modes, browser page, headset and preview', () => {
  const cases = [];
  for (const arm of ['SPACE', 'BODY', 'STORY']) for (const layoutId of [0, 23, 95]) {
    cases.push(xrRecord({arm, layoutId}), browserRecord({arm, layoutId, card: 'deferred', keepB: 'B1', permission: 'later'}));
  }
  cases.push(xrRecord({opened: [], keepA: 'A3', openedB: [], keepB: 'B0', permission: 'decline'},
    {inputs: ['controller', 'hand'], sessions: 2, interruptions: [{phase: 'cue', kind: 'session-ended'}]}));
  cases.push(xrRecord({}, {medium: MEDIA.preview, referenceSpace: null, inputs: [], sessions: 0}));
  for (const rec of cases) {
    const r = checkRecord(rec);
    assert.deepEqual(r.checks.filter(c => !c.ok), [], `${rec.app.version} ${rec.arm} ${rec.layoutId}`);
    assert.equal(r.checks.some(c => c.label === 'VR 会话信息完整'), rec.app.version.startsWith('volta-xr-'));
  }
  const text = describe('x.json', checkRecord(cases.at(-1)));
  assert.match(text, /屏幕预览（不是头显记录/);
  assert.match(text, /全部通过/);
});

test('the forecast on the card must follow from the first room alone', () => {
  const swapTop = xrRecord();
  swapTop.prediction.context.top = ['B0', 'B1', 'B2', 'B3'].find(b => b !== swapTop.prediction.context.top);
  assert.deepEqual(failed(swapTop), ['预测只由第一厅的行为算出']);

  const nudged = xrRecord();
  nudged.prediction.behavior.p.B0 += 1e-6;
  assert.deepEqual(failed(nudged), ['预测只由第一厅的行为算出']);

  // An inspection removed from the first room: the sealed forecast no longer follows from what is left.
  const fewer = xrRecord({opened: ['A2', 'A0']});
  fewer.events.splice(at(fewer, 'inspect', 'A'), 1);
  assert.deepEqual(failed(renumber(fewer)), ['预测只由第一厅的行为算出']);

  const unknown = xrRecord();
  unknown.prediction.version = 'learned-model-9';
  unknown.events[at(unknown, 'forecast_locked')].ruleVersion = 'learned-model-9';
  assert.deepEqual(failed(unknown), ['预测只由第一厅的行为算出']);
});

test('sealed before the second room opens, revealed only after the second choice', () => {
  const late = xrRecord();
  const [lock] = late.events.splice(at(late, 'forecast_locked'), 1);
  late.events.splice(at(late, 'room_open', 'B') + 1, 0, lock);
  renumber(late);
  late.events.forEach((e, i) => { if (i) e.ms = Math.max(e.ms, late.events[i - 1].ms); });
  assert.deepEqual(failed(late), ['先封存，后选择，再揭晓']);

  const early = browserRecord();
  const [shown] = early.events.splice(at(early, 'forecast_shown'), 1);
  early.events.splice(at(early, 'save', 'B'), 0, shown);
  renumber(early);
  early.events.forEach((e, i) => { if (i) e.ms = Math.max(e.ms, early.events[i - 1].ms); });
  assert.deepEqual(failed(early), ['先封存，后选择，再揭晓']);
});

test('the cue may be paused but not shortened', () => {
  const short = xrRecord();
  short.events[at(short, 'room_open', 'A')].ms = short.events[0].ms + 9900;
  assert.deepEqual(failed(short), ['提示没有被缩短']);
  const paused = xrRecord({cueMs: 25000}, {sessions: 2, interruptions: [{phase: 'cue', kind: 'session-ended'}]});
  assert.deepEqual(failed(paused), []);
  const otherTiming = browserRecord();
  otherTiming.app.timing.cueMs = 8000;
  assert.deepEqual(failed(otherTiming), ['提示没有被缩短']);
});

test('no body or device data anywhere', () => {
  const pose = xrRecord();
  pose.app.xr.headPose = [0, 1.6, 0];
  assert.deepEqual(failed(pose), ['没有身体或设备数据']);
  const agent = browserRecord();
  agent.app.userAgent = 'Quest';
  assert.deepEqual(failed(agent), ['没有身体或设备数据']);
  const top = xrRecord();
  top.device = 'Quest 3';
  assert.deepEqual(failed(top), ['没有身体或设备数据']);
  const gaze = xrRecord();
  gaze.events[at(gaze, 'inspect', 'A')].gazeMs = 1200;
  assert.deepEqual(failed(gaze), ['事件完整，时间不倒退']);
  // The core's own flags.pose ("kept B1") is not body data.
  assert.deepEqual(failed(xrRecord({keepB: 'B1'})), []);
});

test('frozen script, condition code, demo mode, saves, permission and VR session fields', () => {
  const script = xrRecord(); script.guide += '……';
  assert.deepEqual(failed(script), ['提示文本与冻结的脚本一致']);
  const code = xrRecord(); code.app.conditionCode = encodeCondition({arm: 'BODY', layoutId: 5, card: 'threshold'});
  assert.deepEqual(failed(code), ['组别、布局与条件码一致']);
  const mode = browserRecord(); mode.mode = 'study';
  assert.deepEqual(failed(mode), ['演示记录（demo）']);
  const keep = xrRecord(); keep.savedB = 'B3';
  assert.ok(failed(keep).includes('收藏、放大和许可与事件一致'));
  const use = xrRecord(); use.permission = 'later';
  assert.deepEqual(failed(use), ['收藏、放大和许可与事件一致']);
  const media = xrRecord(); media.app.xr.medium = 'phone';
  assert.deepEqual(failed(media), ['VR 会话信息完整']);
  const none = xrRecord(); delete none.app.xr;
  assert.deepEqual(failed(none), ['VR 会话信息完整']);
});

test('broken input never throws', () => {
  for (const rec of [null, 7, {}, {events: 'x'}, {mode: 'demo', events: [null]}, {...xrRecord(), app: null}]) {
    const r = checkRecord(rec);
    assert.equal(r.ok, false);
    assert.doesNotThrow(() => describe('broken.json', r));
  }
});

test('command line: exit 0 when every record passes, 1 when one fails, 2 without files', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'volta-check-'));
  try {
    const good = path.join(dir, 'good.json'), bad = path.join(dir, 'bad.json'), notJson = path.join(dir, 'x.json');
    await writeFile(good, JSON.stringify(xrRecord()));
    const broken = xrRecord(); broken.prediction.behavior.top = broken.prediction.behavior.top === 'B0' ? 'B1' : 'B0';
    await writeFile(bad, JSON.stringify(broken));
    await writeFile(notJson, '{');
    const ok = await run(process.execPath, [SCRIPT, good]);
    assert.match(ok.stdout, /全部通过/);
    await assert.rejects(run(process.execPath, [SCRIPT, good, bad, notJson]), e => e.code === 1 && /2 份记录未通过/.test(e.stdout));
    await assert.rejects(run(process.execPath, [SCRIPT]), e => e.code === 2);
  } finally { await rm(dir, {recursive: true, force: true}); }
});
