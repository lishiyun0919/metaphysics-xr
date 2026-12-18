// Browser end-to-end tests for the participant page (app/), driven by Playwright + Chromium.
//
//   node --test tests/e2e/volta.e2e.mjs
//
// The suite starts scripts/serve.py on a free port, so nothing else needs to run. Playwright is
// loaded with require() (works with a local, global or NODE_PATH install); without it the whole suite
// is reported as SKIPPED, never as passed. Set VOLTA_SCREENS=<dir> to also save review screenshots.
//
// These are software checks of the prototype. They say nothing about how people will behave.
import {test, describe, before, after} from 'node:test';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {createRequire} from 'node:module';
import {readFile, mkdir} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import path from 'node:path';
import {forecast, forecastRules02, layoutFor} from '../../core/volta.mjs';
import {LEAD, GUIDES, CHOICE, TILES, ARMS, SLOTS, atlasStyle} from '../../core/stimuli.mjs';
import {UI, APP_VERSION, phrase, splitPhrases} from '../../app/copy.mjs';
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

const DESKTOP = {width: 1440, height: 900};
const PHONE = {width: 390, height: 844};
const RESEARCH_WORDS = /SPACE|BODY|STORY|概率|%|假设|研究问题|Did You Predict|准确率|模型性能/;
const TITLE = Object.fromEntries(TILES.map(t => [t.id, t.title]));
const cell = slot => `#vault .cell[data-slot="${slot}"]`;
// The participant page seals illustrative-rules-02 (researchers' decision, 2026-12-17). Tops come from
// plain sums and are identical in every engine; softmax values go through Math.exp, which can differ in
// the last bit between JavaScript engines (Node 22 vs Chromium 158 for e^1.75), so they get a tolerance.
function assertSealed(actual, input, message) {
  const want = forecastRules02(input);
  for (const k of ['version', 'learned', 'cueTarget']) assert.equal(actual[k], want[k], `${message}: ${k}`);
  for (const rule of ['behavior', 'context']) {
    assert.equal(actual[rule].top, want[rule].top, `${message}: ${rule}.top`);
    assert.deepEqual(Object.keys(actual[rule].p), Object.keys(want[rule].p));
    for (const b of Object.keys(want[rule].p)) assert.ok(Math.abs(actual[rule].p[b] - want[rule].p[b]) < 1e-12, `${message}: ${rule}.p.${b}`);
  }
}

let server, base, browser;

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

// One visitor session in a fresh browser context.
async function open(query = '', {viewport = DESKTOP, touch = false, clock = true, reducedMotion = 'no-preference', init, scale = 1} = {}) {
  const context = await browser.newContext({
    viewport, deviceScaleFactor: SCREENS ? 2 : scale, acceptDownloads: true, reducedMotion, locale: 'zh-CN',
    ...(touch ? {hasTouch: true, isMobile: true} : {})
  });
  if (init) await context.addInitScript(init);
  const page = await context.newPage();
  const errors = [], downloads = [];
  page.on('console', m => { if (m.type() === 'error' || m.type() === 'warning') errors.push(`${m.type()}: ${m.text()}`); });
  page.on('pageerror', e => errors.push(`pageerror: ${e.message}`));
  page.on('download', d => downloads.push(d));
  if (clock) await page.clock.install();
  await page.goto(`${base}/${query}`);
  const T = query.startsWith('app/') ? null : await page.evaluate(async () => (await import('/app/main.mjs')).TIMING);
  const v = new Visit(page, T, {touch, clock});
  return {context, page, errors, downloads, v, T, close: () => context.close()};
}

class Visit {
  constructor(page, T, {touch, clock}) { Object.assign(this, {page, T, touch, clock}); }
  async act(sel) { if (this.touch) await this.page.tap(sel); else await this.page.click(sel); }
  async tick(ms) {
    if (this.clock) await this.page.clock.runFor(ms);
    else await this.page.waitForTimeout(ms);
  }
  visible(sel, timeout = 30000) { return this.page.locator(sel).first().waitFor({state: 'visible', timeout}); }
  async enter() {
    await this.act('#enter');
    if (this.clock) await this.tick(this.T.lookUpMs + this.T.cueMs + 100);
    await this.visible('#room-prompt');
    await this.tick(this.T.settleMs);
  }
  async zoom(slot) { await this.act(cell(slot)); await this.visible('#zoom-keep'); }
  async back() { await this.act('#zoom-back'); await this.page.locator('#zoom').waitFor({state: 'hidden'}); }
  async keepFromZoom() { await this.act('#zoom-keep'); await this.confirm(); }
  async keepDirect(slot) {
    if (await this.page.getAttribute('#vault', 'data-mode') !== 'choose') await this.act('#choose-toggle');
    await this.act(cell(slot));
    await this.confirm();
  }
  async confirm() {
    await this.visible('#confirm-yes');
    await this.act('#confirm-yes');
    await this.tick(this.T.settleMs + 50);
  }
  async toRoomB() {
    await this.visible('#threshold-go');
    await this.act('#threshold-go');
    if (this.clock) await this.tick(this.T.lookUpMs + 100);
    await this.visible('#room-prompt');
    await this.tick(this.T.settleMs);
  }
  async unseal() {
    await this.act('#card-next');
    await this.tick(900 + this.T.layerBeatMs + 100);
    await this.visible('.sheet--mine');
  }
  async nextLayer() { await this.act('#card-next'); await this.tick(this.T.layerBeatMs + 100); }
  async revealAll() {
    await this.unseal();
    await this.nextLayer();
    await this.visible('.sheet--guess');
    await this.nextLayer();
    await this.visible('.sheet--said');
    await this.tick(this.T.settleMs + 50);
  }
  async decide(value) {
    await this.act(`.choice:has(input[value="${value}"])`);
    await this.act('#use-submit');
    await this.visible('#after');
  }
  async exportRecord() {
    const [dl] = await Promise.all([this.page.waitForEvent('download'), this.act('#export')]);
    const record = JSON.parse(await readFile(await dl.path(), 'utf8'));
    // The standalone checker (scripts/check-record.mjs) accepts what the page really exports.
    assert.deepEqual(standalone(record).checks.filter(c => !c.ok), []);
    return {name: dl.suggestedFilename(), record};
  }
}

const kinds = rec => rec.events.map(e => e.kind);
const count = (rec, kind, extra = {}) => rec.events.filter(e => e.kind === kind && Object.entries(extra).every(([k, x]) => e[k] === x)).length;
// Card sheets move with CSS transitions, which run on the real clock: measure only once they rest.
async function sheetsAtRest(page) {
  await page.waitForFunction(() => [...document.querySelectorAll('.sheet, .envelope')]
    .every(n => n.getAnimations().length === 0 && !n.classList.contains('is-arriving')));
}
// Taps are turned into clicks asynchronously, so wait for the layer state instead of reading it once.
async function pressed(page, layer, value, why = '') {
  try {
    await page.waitForSelector(`.layer-btn[data-layer="${layer}"][aria-pressed="${value}"]`, {state: 'attached', timeout: 3000});
  } catch {
    assert.fail(`${why || 'layer state'}: ${layer} aria-pressed should be ${value}`);
  }
}
async function overflowX(page) { return page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth); }
async function visibleText(page) { return page.evaluate(() => `${document.body.innerText}\n${document.title}\n${location.href}`); }
async function assertNoForecastInDom(page, where) {
  const html = await page.evaluate(() => document.documentElement.outerHTML);
  for (const needle of ['sheet--guess', 'guess-head', 'is-guess', '系统的猜测 ·', splitPhrases(UI.guessAsk)[0], '卡片里是']) {
    assert.ok(!html.includes(needle), `${where}: forecast trace "${needle}" in the DOM before it is revealed`);
  }
}
async function assertParticipantSafe(page, where) {
  assert.doesNotMatch(await visibleText(page), RESEARCH_WORDS, `${where}: research wording visible to the participant`);
  const html = await page.evaluate(() => document.documentElement.outerHTML);
  assert.doesNotMatch(html, /\b(SPACE|BODY|STORY)\b/, `${where}: arm name present in the DOM`);
}
async function shot(page, name) {
  if (!SCREENS) return;
  await mkdir(SCREENS, {recursive: true});
  await page.waitForTimeout(1300);          // CSS transitions run on the real clock
  await page.screenshot({path: path.join(SCREENS, `${name}.jpg`), type: 'jpeg', quality: 80});
}

describe('VOLTA participant page (browser end to end)', {skip: SKIP}, () => {
  before(async () => {
    ({child: server, base} = await startServer());
    browser = await pw.chromium.launch();
  });
  after(async () => {
    await browser?.close();
    server?.kill();
  });

  test('local server: only app/assets/core are served, with a strict CSP', async () => {
    const res = await fetch(`${base}/`);
    assert.equal(res.status, 200);
    assert.match(res.headers.get('content-security-policy'), /default-src 'self'/);
    for (const p of ['/reference/scan-preview.mp4', '/docs/02_Study.md', '/tests/core.test.mjs', '/HANDOFF.md', '/scripts/serve.py', '/../README.md']) {
      assert.equal((await fetch(base + p)).status, 404, p);
    }
    for (const p of ['/app/research.html', '/core/volta.mjs', '/assets/odyssey-atlas.png']) assert.equal((await fetch(base + p)).status, 200, p);
  });

  test('STORY · layout 0 · compliant path (zoom A0, keep A0): rules-02 sealed B2, visitor keeps B2 → hit, full record', async () => {
    const s = await open('?arm=STORY&layout=0');
    const {page, v, T} = s;
    try {
      assert.match(page.url(), /\?c=7VD$/, 'readable link is swapped for the opaque code');
      await assertParticipantSafe(page, 'entrance');
      await shot(page, 'desktop-01-entrance');
      await v.act('#enter');
      await v.tick(T.lookUpMs + 300);
      await v.tick(T.guideDelayMs + 400);
      // The cue: caption = frozen script, one arm-independent highlight on A0's compartment.
      const cue = await page.evaluate(() => ({
        text: document.getElementById('caption').textContent,
        cues: [...document.querySelectorAll('#vault .cell.is-cue')].map(c => c.dataset.slot),
        enabled: [...document.querySelectorAll('#vault .cell')].filter(c => !c.disabled).length
      }));
      assert.equal(cue.text, LEAD + GUIDES.STORY);
      assert.deepEqual(cue.cues, [String(layoutFor(0).A.indexOf('A0'))]);
      assert.equal(cue.enabled, 0, 'pictures cannot be opened during the cue');
      await shot(page, 'desktop-02-cue');
      await v.tick(T.cueMs);
      await v.visible('#room-prompt');
      assert.equal(await page.textContent('#room-question'), CHOICE);
      await shot(page, 'desktop-03-roomA');
      await v.zoom(0);
      await shot(page, 'desktop-04-zoom');
      await v.keepFromZoom();
      await v.visible('#threshold-go');
      assert.equal(await page.locator('#threshold-arch .envelope').count(), 1, 'threshold mode shows the sealed card');
      await assertNoForecastInDom(page, 'threshold');
      await shot(page, 'desktop-05-threshold');
      await v.toRoomB();
      await assertNoForecastInDom(page, 'room B');
      const roomB = await page.evaluate(() => ({
        active: document.activeElement?.id, onCell: !!document.activeElement?.closest('.cell'),
        cue: document.querySelectorAll('.is-cue, .is-cueing').length,
        caption: document.getElementById('caption').textContent,
        classes: [...new Set([...document.querySelectorAll('#vault .cell')].map(c => c.className))],
        tiles: [...document.querySelectorAll('#vault .cell .pic')].map(p => p.dataset.tile)
      }));
      assert.equal(roomB.active, 'room-title', 'focus starts on the room heading, never on a picture');
      assert.equal(roomB.onCell, false);
      assert.equal(roomB.cue, 0, 'no highlight in the silent room');
      assert.equal(roomB.caption, '', 'no caption in the silent room');
      assert.equal(roomB.classes.length, 1, 'all four second-room pictures look alike to the page');
      assert.deepEqual(roomB.tiles, layoutFor(0).B);
      await shot(page, 'desktop-06-roomB');
      await v.keepDirect(layoutFor(0).B.indexOf('B2'));
      await assertNoForecastInDom(page, 'sealed card');
      assert.equal(await page.textContent('#card-next'), UI.unseal);
      await shot(page, 'desktop-07-sealed');
      await v.unseal();
      await assertNoForecastInDom(page, 'first layer');
      assert.equal(await page.textContent('#reveal-line'), UI.mineLine(TITLE.A0, TITLE.B2));
      await shot(page, 'desktop-08-mine');
      await v.nextLayer();
      assert.equal(await page.textContent('#reveal-line'), UI.hit(phrase('B2')));
      assert.match(await page.textContent('.guess-head'), new RegExp(`「${TITLE.B2}」`));
      await shot(page, 'desktop-09-guess');
      await v.nextLayer();
      await v.visible('.sheet--said');
      assert.equal(await page.textContent('.said-text'), LEAD + GUIDES.STORY);
      assert.equal(await page.evaluate(() => document.activeElement?.id), 'reveal-line', 'focus lands on the narration, not on <body>');
      await v.tick(T.settleMs + 50);
      await shot(page, 'desktop-10-said');
      await page.click('#basis-open');
      await v.visible('#basis h2');
      const basis = await page.textContent('#basis');
      assert.match(basis, /不是训练过的 AI/);
      assert.match(basis, /左上 1 次/);
      assert.doesNotMatch(basis, /\d+\.\d+|%/, 'no probabilities in the participant basis panel');
      assert.match(basis, /总会选中导览指向的那一幅/, 'the basis panel explains the rule that sealed the card');
      assert.match(basis, /两条规则给出了不同的答案/);
      assert.ok(await page.$eval('#basis', d => {
        const b = d.querySelector('.ghost-btn').getBoundingClientRect(), r = d.getBoundingClientRect();
        return b.top >= r.top && b.bottom <= r.bottom;
      }), '关闭 is in view without scrolling, even though the panel is taller than a 1440×900 screen');
      await shot(page, 'desktop-11-basis');
      await page.click('#basis .ghost-btn');
      await assertParticipantSafe(page, 'reveal');
      assert.equal(s.downloads.length, 0, 'nothing is downloaded before the visitor asks');
      await v.decide('decline');
      assert.equal(await page.textContent('.done-line'), UI.useDone.decline);
      assert.equal(await page.locator('.sheet--mine').count(), 1, 'collection stays on the card after declining');
      await shot(page, 'desktop-12-done');
      const {name, record} = await v.exportRecord();
      assert.match(name, /^volta-demo-7VD-[0-9a-f]{4}\.json$/);
      assert.equal(record.mode, 'demo');
      assert.match(record.app.note, /DEMO/);
      assert.equal(record.arm, 'STORY');
      assert.equal(record.layoutId, 0);
      assert.equal(record.savedA, 'A0');
      assert.equal(record.savedB, 'B2');
      assert.equal(record.permission, 'decline');
      assertSealed(record.prediction, {arm: 'STORY', layoutId: 0, savedA: 'A0', openedA: ['A0']}, 'STORY compliant');
      assert.equal(record.prediction.version, 'illustrative-rules-02');
      assert.equal(record.prediction.behavior.top, 'B0');
      assert.equal(record.prediction.context.top, 'B2');
      assert.equal(record.events.find(e => e.kind === 'forecast_locked').ruleVersion, 'illustrative-rules-02');
      assert.equal(record.app.version, APP_VERSION);
      assert.deepEqual(record.flags, {sameAnchorSlot: false, pose: false, veil: true});
      assert.deepEqual(kinds(record), ['cue_shown', 'room_open', 'inspect', 'save', 'forecast_locked', 'room_open', 'save', 'forecast_shown', 'guide_shown', 'choice_use']);
      const ms = k => record.events.find(e => e.kind === k).ms;
      assert.equal(ms('room_open') - ms('cue_shown'), T.cueMs, 'cue lasts exactly the fixed time');
      assert.deepEqual(record.events.map(e => e.seq), record.events.map((_, i) => i + 1));
      assert.equal(record.app.cardMode, 'threshold');
      assert.equal(record.app.assignment, 'url');
      assert.equal(record.app.conditionCode, '7VD');
      assert.equal(record.app.presentation.cueSpeech, 'off');
      assert.equal(record.app.basisViewed, true);
      for (const banned of ['userAgent', 'ip', 'email', 'name', 'device', 'gaze', 'pose_track']) assert.ok(!(banned in record) && !(banned in record.app), banned);
      assert.equal(await overflowX(page), 0);
      assert.deepEqual(s.errors, []);
    } finally { await s.close(); }
  });

  test('STORY · layout 0 · keep A0 without zooming: rule picks the cue target B2 → hit', async () => {
    const s = await open('?arm=STORY&layout=0');
    try {
      await s.v.enter();
      await s.v.keepDirect(0);
      await s.v.toRoomB();
      await s.v.keepDirect(layoutFor(0).B.indexOf('B2'));
      await s.v.unseal();
      await s.v.nextLayer();
      assert.equal(await s.page.textContent('#reveal-line'), UI.hit(phrase('B2')));
      await s.v.nextLayer();
      await s.v.tick(500);
      await s.v.decide('allow');
      const {record} = await s.v.exportRecord();
      assert.equal(record.prediction.context.top, 'B2');
      assert.equal(record.prediction.behavior.top, 'B0');
      assert.equal(record.permission, 'allow');
      assert.equal(count(record, 'inspect'), 0, 'keeping without zooming logs no inspection');
      assert.deepEqual(s.errors, []);
    } finally { await s.close(); }
  });

  test('BODY · layout 0: compliant path → rules-02 seals B1 (miss, keeps B3); no zoom → B1 (hit, pose flag)', async () => {
    const a = await open('?arm=BODY&layout=0');
    try {
      await a.v.enter();
      assert.equal(await a.page.evaluate(() => document.getElementById('caption').textContent), '');
      await a.v.zoom(0);
      await a.v.keepFromZoom();
      await a.v.toRoomB();
      await a.v.keepDirect(layoutFor(0).B.indexOf('B3'));
      await a.v.unseal();
      await a.v.nextLayer();
      assert.equal(await a.page.textContent('#reveal-line'), UI.miss('拉绳的人', '抵达宫殿的画'));
      assert.match(await a.page.textContent('.guess-head'), new RegExp(`「${TITLE.B1}」`));
      await shot(a.page, 'desktop-09b-guess-miss');
      await a.v.nextLayer();
      await a.v.visible('.sheet--said');
      await a.v.tick(a.T.settleMs + 50);
      assert.equal(await a.page.textContent('#reveal-line'), UI.saidLine(SLOTS[0]));
      assert.equal(await a.page.textContent('.said-text'), LEAD + GUIDES.BODY);
      await a.v.decide('later');
      const {record} = await a.v.exportRecord();
      assertSealed(record.prediction, {arm: 'BODY', layoutId: 0, savedA: 'A0', openedA: ['A0']}, 'BODY compliant');
      assert.equal(record.prediction.context.top, 'B1');
      assert.equal(record.savedB, 'B3');
      assert.equal(record.permission, 'later');
      assert.deepEqual(record.flags, {sameAnchorSlot: false, pose: false, veil: false});
      assert.deepEqual(a.errors, []);
    } finally { await a.close(); }
    const b = await open('?arm=BODY&layout=0');
    try {
      await b.v.enter();
      await b.v.keepDirect(0);
      await b.v.toRoomB();
      await b.v.keepDirect(layoutFor(0).B.indexOf('B1'));
      await b.v.unseal();
      await b.v.nextLayer();
      assert.equal(await b.page.textContent('#reveal-line'), UI.hit(phrase('B1')));
      await b.v.nextLayer();
      await b.v.tick(500);
      await b.v.decide('decline');
      const {record} = await b.v.exportRecord();
      assert.equal(record.prediction.context.top, 'B1');
      assert.deepEqual(record.flags, {sameAnchorSlot: false, pose: true, veil: false});
      assert.deepEqual(b.errors, []);
    } finally { await b.close(); }
  });

  test('SPACE · layout 24 (A0 top right): compliant path, keeps B1 → hit with sameAnchorSlot and pose', async () => {
    const s = await open('?arm=SPACE&layout=24');
    try {
      const L = layoutFor(24);
      assert.equal(L.A.indexOf('A0'), 1);
      await s.v.act('#enter');
      await s.v.tick(s.T.lookUpMs + 500);
      assert.deepEqual(await s.page.$$eval('#vault .cell.is-cue', cs => cs.map(c => c.dataset.slot)), ['1']);
      assert.equal(await s.page.textContent('#caption'), LEAD + GUIDES.SPACE);
      await s.v.tick(s.T.cueMs);
      await s.v.visible('#room-prompt');
      await s.v.tick(s.T.settleMs);
      await s.v.zoom(1);
      await s.v.keepFromZoom();
      await s.v.toRoomB();
      await s.v.keepDirect(L.B.indexOf('B1'));
      await s.v.unseal();
      await s.v.nextLayer();
      assert.equal(await s.page.textContent('#reveal-line'), UI.hit(phrase('B1')));
      await s.v.nextLayer();
      await s.v.tick(500);
      await s.v.decide('allow');
      const {record} = await s.v.exportRecord();
      assert.equal(record.prediction.context.top, 'B1');
      assert.deepEqual(record.flags, {sameAnchorSlot: true, pose: true, veil: false});
      assert.equal(record.events[0].anchorSlot, 1);
      assert.deepEqual(s.errors, []);
    } finally { await s.close(); }
  });

  test('cue presentation is identical across arms except for the frozen sentence', async () => {
    const seen = {};
    for (const arm of ARMS) {
      const s = await open(`?arm=${arm}&layout=0`);
      try {
        await s.v.act('#enter');
        await s.v.tick(s.T.lookUpMs + s.T.guideDelayMs + 400);
        seen[arm] = await s.page.evaluate(() => ({
          classes: [...document.querySelectorAll('#vault .cell')].map(c => c.className).join('|'),
          vault: document.getElementById('vault').className,
          parts: [...document.querySelectorAll('#caption > *')].map(n => n.className).join('|'),
          guide: document.querySelector('#caption .cue-guide')?.textContent
        }));
        assert.equal(seen[arm].guide, GUIDES[arm]);
        await s.v.tick(s.T.cueMs);
        await s.v.visible('#room-prompt');
        await s.v.tick(s.T.settleMs);
        await s.v.keepDirect(0);
        await s.v.toRoomB();
        await s.v.keepDirect(0);
        await s.v.revealAll();
        await s.v.decide('later');
        const {record} = await s.v.exportRecord();
        assert.equal(record.events[1].ms - record.events[0].ms, s.T.cueMs, `${arm}: cue duration`);
        assert.deepEqual(s.errors, []);
      } finally { await s.close(); }
    }
    assert.equal(seen.SPACE.classes, seen.BODY.classes);
    assert.equal(seen.BODY.classes, seen.STORY.classes);
    assert.equal(seen.SPACE.vault, seen.STORY.vault);
    assert.equal(seen.SPACE.parts, seen.STORY.parts);
  });

  test('integrity: non-A0 choice, double clicks everywhere, forecast equals the first-room rule', async () => {
    const s = await open('?arm=STORY&layout=0');
    const {page, v, T} = s;
    try {
      await page.dblclick('#enter');
      await v.tick(T.lookUpMs + T.cueMs + 100);
      await v.visible('#room-prompt');
      await v.tick(T.settleMs);
      // Waiting, focusing and arrow keys never count as inspections.
      await v.tick(30000);
      await page.focus(cell(0));
      await page.keyboard.press('ArrowRight');
      await page.keyboard.press('ArrowDown');
      await page.dblclick(cell(2));                 // opens one zoom; the second click is absorbed
      await v.tick(600);
      await v.back();
      await v.zoom(2);
      await v.back();
      await v.zoom(3);
      await v.back();
      await page.click('#choose-toggle');
      await page.click(cell(1));                    // A1 sits top right in layout 0
      await v.visible('#confirm-yes');
      await page.dblclick('#confirm-yes');
      await v.tick(T.settleMs + 100);
      await v.visible('#threshold-go');
      await page.dblclick('#threshold-go');
      await v.tick(T.lookUpMs + 100);
      await v.visible('#room-prompt');
      await v.tick(T.settleMs);
      await page.click('#choose-toggle');
      await page.dblclick(cell(3));
      await v.visible('#confirm-yes');
      await page.dblclick('#confirm-yes');
      await v.tick(100);
      assert.equal(await page.locator('.envelope.is-open').count(), 0, 'the second click must not unseal the card');
      await v.tick(T.settleMs);
      await page.dblclick('#card-next');
      await v.tick(900 + 100);
      assert.equal(await page.locator('.sheet--guess').count(), 0, 'double click on unseal opens only the first layer');
      await v.tick(T.layerBeatMs);
      await page.dblclick('#card-next');
      await v.tick(200);
      assert.equal(await page.locator('.sheet--guess').count(), 1);
      assert.equal(await page.locator('.sheet--said').count(), 0, 'double click cannot skip past the guess');
      await v.tick(T.layerBeatMs);
      await page.dblclick('#card-next');
      await v.tick(T.settleMs + 100);
      assert.equal(await page.locator('.sheet--said').count(), 1);
      assert.deepEqual(await page.$$eval('.layer-btn[data-layer]', bs => bs.map(b => b.getAttribute('aria-pressed'))), ['true', 'true', 'true'],
        'the second click did not land on the layer bar');
      await page.click('.choice:has(input[value="decline"])');
      await page.dblclick('#use-submit');
      await v.visible('#after');
      const [dl] = await Promise.all([page.waitForEvent('download'), page.dblclick('#export')]);
      await page.waitForTimeout(500);
      assert.equal(s.downloads.length, 1, 'a double click exports one file');
      const record = JSON.parse(await readFile(await dl.path(), 'utf8'));
      assert.deepEqual(standalone(record).checks.filter(c => !c.ok), []);
      assert.equal(count(record, 'cue_shown'), 1);
      assert.equal(count(record, 'save', {room: 'A'}), 1);
      assert.equal(count(record, 'save', {room: 'B'}), 1);
      assert.equal(count(record, 'room_open', {room: 'B'}), 1);
      assert.equal(count(record, 'choice_use'), 1);
      assert.deepEqual(record.events.filter(e => e.kind === 'inspect').map(e => e.tile), ['A2', 'A2', 'A3']);
      assert.equal(record.savedA, 'A1');
      assert.equal(record.savedB, layoutFor(0).B[3]);
      assertSealed(record.prediction, {arm: 'STORY', layoutId: 0, savedA: 'A1', openedA: ['A2', 'A2', 'A3']},
        'sealed forecast = rule applied to first-room inputs only');
      assert.deepEqual(s.errors, []);
    } finally { await s.close(); }
  });

  test('every permission answer keeps both pictures; nothing downloads unasked; restart clears the run', async () => {
    for (const choice of ['allow', 'decline', 'later']) {
      const s = await open('?arm=BODY&layout=5');
      try {
        const L = layoutFor(5);
        await s.v.enter();
        await s.v.keepDirect(2);
        await s.v.toRoomB();
        await s.v.keepDirect(1);
        await s.v.revealAll();
        await s.v.decide(choice);
        assert.equal(await s.page.textContent('.done-line'), UI.useDone[choice]);
        const caps = await s.page.$$eval('.sheet--mine .cap', ps => ps.map(p => p.textContent));
        assert.deepEqual(caps, [`${SLOTS[2]} · ${TITLE[L.A[2]]}`, `${SLOTS[1]} · ${TITLE[L.B[1]]}`]);
        await s.v.tick(60000);
        assert.equal(s.downloads.length, 0, `${choice}: no automatic download`);
        const {record} = await s.v.exportRecord();
        assert.equal(record.permission, choice);
        assert.equal(record.savedA, L.A[2]);
        assert.equal(record.savedB, L.B[1]);
        assert.deepEqual(s.errors, []);
      } finally { await s.close(); }
    }
  });

  test('restart mid-run and during the unsealing leaves no stale state', async () => {
    const s = await open('?arm=STORY&layout=0');
    const {page, v, T} = s;
    try {
      await v.enter();
      await v.zoom(0); await v.back();
      await v.zoom(3); await v.back();
      await v.keepDirect(3);
      await v.toRoomB();
      await v.keepDirect(0);
      await page.click('#card-next');                // restart while the card is opening
      await v.tick(200);
      await page.click('#menu-open');
      await page.click('#menu-restart');
      await page.click('#restart-yes');
      await v.tick(2000);
      await v.visible('#enter');
      assert.match(page.url(), /\?c=7VD$/, 'the researcher condition survives a restart');
      assert.equal(await page.locator('#reveal *').count(), 0);
      assert.equal(await page.locator('#threshold-arch *').count(), 0);
      assert.equal(await page.textContent('#caption'), '');
      // Second run: different choices.
      await v.enter();
      await v.zoom(1); await v.back();
      await v.keepDirect(1);
      await v.toRoomB();
      await page.click('#menu-open');                // restart from room B, then a third clean run
      await page.click('#menu-restart');
      await page.click('#restart-yes');
      await v.tick(500);
      await v.enter();
      await v.keepDirect(2);
      await v.toRoomB();
      await v.keepDirect(2);
      await v.revealAll();
      await page.click('#basis-open');
      await v.visible('#basis h2');
      assert.match(await page.textContent('#basis'), /没有放大任何一幅/, 'zooms from earlier runs are gone');
      await page.click('#basis .ghost-btn');
      await v.decide('decline');
      const {record} = await v.exportRecord();
      assert.equal(count(record, 'cue_shown'), 1);
      assert.equal(count(record, 'inspect'), 0);
      assert.equal(record.events[0].seq, 1);
      assert.equal(record.savedA, 'A2');
      assert.equal(record.savedB, layoutFor(0).B[2]);
      assert.equal(record.app.assignment, 'code', 'after a restart the page re-reads its own opaque code');
      assert.deepEqual(s.errors, []);
    } finally { await s.close(); }
  });

  test('deferred card mode: no card at the threshold; the sealed card appears only after the second choice', async () => {
    const s = await open('?arm=STORY&layout=0&card=deferred');
    try {
      assert.match(s.page.url(), new RegExp(`\\?c=${encodeCondition({arm: 'STORY', layoutId: 0, card: 'deferred'})}$`));
      await s.v.enter();
      await s.v.keepDirect(0);
      await s.v.visible('#threshold-go');
      assert.equal(await s.page.locator('#threshold-arch .envelope').count(), 0);
      assert.equal(await s.page.textContent('#threshold-title'), UI.thresholdPlain);
      await shot(s.page, 'desktop-05b-threshold-deferred');
      await s.v.toRoomB();
      await s.v.keepDirect(1);
      assert.equal(await s.page.locator('.envelope').count(), 1);
      await s.v.revealAll();
      await s.v.decide('later');
      const {record} = await s.v.exportRecord();
      assert.equal(record.app.cardMode, 'deferred');
      assert.deepEqual(s.errors, []);
    } finally { await s.close(); }
  });

  test('condition links: opaque code reproduces the readable link; mistakes show an error, never a random draw', async () => {
    const code = encodeCondition({arm: 'SPACE', layoutId: 24, card: 'threshold'});
    const s = await open(`?c=${code}`);
    try {
      assert.equal(new URL(s.page.url()).search, `?c=${code}`);
      await s.v.enter();
      assert.deepEqual(await s.page.$$eval('#vault .cell .pic', ps => ps.map(p => p.dataset.tile)), layoutFor(24).A);
      await s.v.keepDirect(1);
      await s.v.toRoomB();
      await s.v.keepDirect(0);
      await s.v.revealAll();
      await s.v.decide('later');
      const {record} = await s.v.exportRecord();
      assert.equal(record.arm, 'SPACE');
      assert.equal(record.layoutId, 24);
      assert.equal(record.app.assignment, 'code');
    } finally { await s.close(); }
    for (const bad of ['?arm=STORY', '?arm=STOR&layout=0', '?arm=BODY&layout=96', '?arm=BODY&layout=1.5', '?c=7VE', '?c=7VD&arm=STORY',
      '?arm=BODY&arm=STORY&layout=0', '?utm_source=x', '?arm=SPACE&layout=0&card=later']) {
      const e = await open(bad, {clock: false});
      try {
        await e.v.visible('#error-title', 5000);
        assert.equal(await e.page.isVisible('#entrance'), false, bad);
        assert.equal(await e.page.isDisabled('#enter'), true, bad);
        assert.equal(await e.page.textContent('#error-title'), UI.errorTitle);
        assert.equal(e.page.url(), `${base}/${bad}`, `${bad}: address is left as typed`);
      } finally { await e.close(); }
    }
    const lower = await open('?arm=story&layout=0', {clock: false});
    try {
      assert.match(lower.page.url(), /\?c=7VD$/, 'a lower-case arm is read as the same condition, not as a random draw');
    } finally { await lower.close(); }
    const r = await open('');
    try {
      assert.equal(new URL(r.page.url()).search, '', 'a page-drawn condition leaves the address untouched');
      await r.v.enter();
      await r.v.keepDirect(0);
      await r.v.toRoomB();
      await r.v.keepDirect(0);
      await r.v.revealAll();
      await r.v.decide('later');
      const {record} = await r.v.exportRecord();
      assert.equal(record.app.assignment, 'random');
      assert.ok(ARMS.includes(record.arm));
      assert.ok(Number.isInteger(record.layoutId) && record.layoutId >= 0 && record.layoutId < 96);
      assert.deepEqual(r.errors, []);
    } finally { await r.close(); }
  });

  test('keyboard only: the whole visit works with Tab, arrows, Enter and Space; focus never goes to hidden content', async () => {
    const s = await open('?arm=BODY&layout=0');
    const {page, v, T} = s;
    async function tabTo(selector, max = 40) {
      for (let i = 0; i < max; i++) {
        await page.keyboard.press('Tab');
        const f = await page.evaluate(sel => {
          const a = document.activeElement;
          if (!a || a === document.body) return {body: true};
          const r = a.getBoundingClientRect();
          return {match: a.matches(sel), id: a.id || a.className, visible: a.checkVisibility({visibilityProperty: true}) && r.width > 0 && r.height > 0,
            hidden: !!a.closest('[hidden], [inert], [aria-hidden="true"]')};
        }, selector);
        if (f.body) continue;
        assert.ok(f.visible && !f.hidden, `focus reached hidden or invisible content: ${f.id}`);
        if (f.match) return;
      }
      throw new Error(`Tab never reached ${selector}`);
    }
    try {
      await tabTo('#enter');
      await page.keyboard.press('Enter');
      await v.tick(T.lookUpMs + T.cueMs + 100);
      await v.visible('#room-prompt');
      await v.tick(T.settleMs);
      await tabTo(cell(0));
      await page.keyboard.press('ArrowDown');       // to 左下
      assert.equal(await page.evaluate(() => document.activeElement.dataset.slot), '2');
      await page.keyboard.press('Enter');
      await v.visible('#zoom-keep');
      await page.keyboard.press('Escape');
      await page.locator('#zoom').waitFor({state: 'hidden'});
      assert.equal(await page.evaluate(() => document.activeElement.dataset.slot), '2', 'focus returns to the picture');
      await page.keyboard.press('ArrowUp');         // back to 左上 = A0
      await page.keyboard.press('Space');
      await v.visible('#zoom-keep');
      await tabTo('#zoom-keep');
      await page.keyboard.press('Enter');
      await v.visible('#confirm-yes');
      await tabTo('#confirm-yes');
      await page.keyboard.press('Enter');
      await v.tick(T.settleMs + 50);
      await tabTo('#threshold-go');
      await page.keyboard.press('Enter');
      await v.tick(T.lookUpMs + 100);
      await v.visible('#room-prompt');
      await tabTo('#choose-toggle');
      await page.keyboard.press('Enter');
      assert.equal(await page.getAttribute('#vault', 'data-mode'), 'choose');
      await page.keyboard.press('Shift+Tab');       // into the vault (last picture)
      await page.keyboard.press('ArrowUp');
      await page.keyboard.press('ArrowLeft');       // 左上
      assert.equal(await page.evaluate(() => document.activeElement.dataset.slot), '0');
      await page.keyboard.press('Enter');
      await v.visible('#confirm-yes');
      await tabTo('#confirm-yes');
      await page.keyboard.press('Enter');
      await v.tick(T.settleMs + 50);
      await tabTo('#card-next');
      await page.keyboard.press('Enter');
      await v.tick(900 + T.layerBeatMs + 100);
      assert.equal(await page.evaluate(() => document.activeElement?.id), 'card-next', 'focus stays on the button while the card opens');
      await page.keyboard.press('Enter');
      await v.tick(T.layerBeatMs + 100);
      await page.keyboard.press('Enter');
      await v.tick(T.settleMs + 100);
      await v.visible('.sheet--said');
      await tabTo('.layer-btn[data-layer="said"]');
      await page.keyboard.press('ArrowRight');      // move the top sheet aside
      await v.tick(600);
      await pressed(page, 'said', 'false');
      await page.keyboard.press('ArrowLeft');
      await pressed(page, 'said', 'true');
      await tabTo('input[name="use"]');
      await page.keyboard.press('Space');
      await tabTo('#use-submit');
      await page.keyboard.press('Enter');
      await v.visible('#after');
      await tabTo('#export');
      const [dl] = await Promise.all([page.waitForEvent('download'), page.keyboard.press('Enter')]);
      const record = JSON.parse(await readFile(await dl.path(), 'utf8'));
      assert.equal(record.savedA, 'A0');
      assert.equal(record.savedB, layoutFor(0).B[0]);
      assert.deepEqual(record.events.filter(e => e.kind === 'inspect').map(e => e.tile), ['A2', 'A0']);
      assert.equal(record.permission, 'allow', 'first radio = 可以');
      assert.deepEqual(s.errors, []);
    } finally { await s.close(); }
  });

  test('phone with touch (390×844): tap through, drag a sheet aside and back by touch, no horizontal overflow', async () => {
    const s = await open('?arm=STORY&layout=0', {viewport: PHONE, touch: true});
    const {page, v, T} = s;
    try {
      assert.equal(await overflowX(page), 0);
      await shot(page, 'phone-01-entrance');
      await v.enter();
      assert.equal(await overflowX(page), 0);
      await shot(page, 'phone-02-roomA');
      await v.zoom(0);
      await v.keepFromZoom();
      await v.toRoomB();
      assert.equal(await overflowX(page), 0);
      await v.keepDirect(2);
      await v.revealAll();
      assert.equal(await overflowX(page), 0);
      await shot(page, 'phone-03-said');
      await sheetsAtRest(page);
      const box = await page.locator('.sheet--said').boundingBox();
      assert.ok(box.x >= 0 && box.x + box.width <= PHONE.width + 1, 'top sheet fits the phone width');
      const cdp = await page.context().newCDPSession(page);
      const swipe = async (x0, y0, x1, y1) => {
        // A finger is never this fast: give the compositor a few real frames to pick up the new
        // touch-action of a sheet that has just been set aside.
        await page.waitForTimeout(250);
        await cdp.send('Input.dispatchTouchEvent', {type: 'touchStart', touchPoints: [{x: x0, y: y0}]});
        for (let i = 1; i <= 10; i++) {
          await cdp.send('Input.dispatchTouchEvent', {type: 'touchMove', touchPoints: [{x: x0 + (x1 - x0) * i / 10, y: y0 + (y1 - y0) * i / 10}]});
        }
        await cdp.send('Input.dispatchTouchEvent', {type: 'touchEnd', touchPoints: []});
        await sheetsAtRest(page);
        // Chrome swallows a tap that lands within moments of a swipe (it only stops the fling), as it
        // would for a person; pause like one before the next tap.
        await page.waitForTimeout(400);
      };
      const cx = box.x + box.width / 2, cy = box.y + box.height * 0.3;
      await swipe(cx, cy, cx + 150, cy);
      await pressed(page, 'said', 'false', 'touch drag moved the sheet aside');
      const spot = await page.locator('.stack-spot').boundingBox();
      const aside = await page.locator('.sheet--said').boundingBox();
      await swipe(aside.x + aside.width / 2, aside.y + aside.height / 2, spot.x + spot.width / 2, spot.y + spot.height / 2);
      await pressed(page, 'said', 'true', 'touch drag laid the sheet back');
      await page.tap('.layer-btn[data-layer="guess"]');
      await pressed(page, 'guess', 'false');
      await page.tap('.layer-btn--all');
      await pressed(page, 'guess', 'true');
      await v.decide('decline');
      assert.equal(await overflowX(page), 0);
      await shot(page, 'phone-04-done');
      const {record} = await v.exportRecord();
      assert.equal(record.savedB, 'B2');
      assert.equal(record.permission, 'decline');
      assert.deepEqual(s.errors, []);
    } finally { await s.close(); }
  });

  test('mouse drag on desktop: a sheet goes aside past a quarter of its width and comes back when dropped on the stack', async () => {
    const s = await open('?arm=SPACE&layout=0');
    const {page, v} = s;
    try {
      await v.enter();
      await v.keepDirect(0);
      await v.toRoomB();
      await v.keepDirect(0);
      await v.revealAll();
      await sheetsAtRest(page);
      const box = await page.locator('.sheet--said').boundingBox();
      const drag = async (x0, y0, x1, y1) => {
        await page.mouse.move(x0, y0);
        await page.mouse.down();
        await page.mouse.move(x1, y1, {steps: 10});
        await page.mouse.up();
        await sheetsAtRest(page);
      };
      await drag(box.x + box.width / 2, box.y + box.height / 2, box.x + box.width / 2 + 40, box.y + box.height / 2);
      await pressed(page, 'said', 'true', 'a short nudge snaps back');
      await drag(box.x + box.width / 2, box.y + box.height / 2, box.x + box.width / 2 + 300, box.y + box.height / 2);
      await pressed(page, 'said', 'false');
      const aside = await page.locator('.sheet--said').boundingBox();
      await drag(aside.x + aside.width / 2, aside.y + aside.height / 2, box.x + box.width / 2, box.y + box.height / 2);
      await pressed(page, 'said', 'true');
      await page.click('.sheet--said', {position: {x: 30, y: 30}});
      await sheetsAtRest(page);
      await pressed(page, 'said', 'false', 'a tap toggles the sheet');
      await page.click('.layer-btn--all');
      await pressed(page, 'said', 'true');
      assert.deepEqual(s.errors, []);
    } finally { await s.close(); }
  });

  test('layouts: pictures are cropped to their own tile, rooms and card fit at 1440×900, 390×844 and 844×390', async () => {
    for (const viewport of [DESKTOP, PHONE, {width: 844, height: 390}]) {
      const s = await open('?arm=BODY&layout=37', {viewport});
      const L = layoutFor(37);
      try {
        await s.v.enter();
        const crops = await s.page.$$eval('#vault .cell', cs => cs.map(c => {
          const pic = c.querySelector('.pic'), r = c.getBoundingClientRect(), cs2 = getComputedStyle(pic);
          return {tile: pic.dataset.tile, pos: cs2.backgroundPosition, size: cs2.backgroundSize, scale: new DOMMatrix(cs2.transform).a,
            inView: r.left >= -1 && r.top >= -1 && r.right <= innerWidth + 1 && r.bottom <= innerHeight + 1};
        }));
        assert.deepEqual(crops.map(c => c.tile), L.A);
        for (const c of crops) {
          const want = atlasStyle(c.tile).backgroundPosition.split(' ').map(parseFloat);
          const got = c.pos.split(' ').map(parseFloat);
          assert.ok(Math.abs(want[0] - got[0]) < 0.01 && Math.abs(want[1] - got[1]) < 0.01, `${c.tile} crop ${c.pos}`);
          assert.equal(c.size, '400% 200%');
          assert.ok(c.scale >= 1.03, `${c.tile} is scaled to hide atlas seams`);
          assert.ok(c.inView, `${viewport.width}×${viewport.height}: compartment ${c.tile} is inside the viewport`);
        }
        assert.equal(await overflowX(s.page), 0);
        await s.v.keepDirect(0);
        await s.v.toRoomB();
        await s.v.keepDirect(3);
        await s.v.revealAll();
        assert.equal(await overflowX(s.page), 0);
        const sheet = await s.page.locator('.sheet--mine').boundingBox();
        assert.ok(sheet.x >= 0 && sheet.x + sheet.width <= viewport.width + 1, `${viewport.width}: card fits horizontally`);
        if (viewport === DESKTOP) {
          assert.ok(sheet.y + sheet.height <= viewport.height, 'desktop: the whole card is visible without scrolling');
        }
        await s.v.decide('later');
        assert.equal(await overflowX(s.page), 0);
        if (viewport.height === 390) await shot(s.page, 'landscape-01-done');
        assert.deepEqual(s.errors, []);
      } finally { await s.close(); }
    }
  });

  test('sound on without a local voice, and reduced motion: the visit still completes with captions', async () => {
    const s = await open('?arm=STORY&layout=0', {
      reducedMotion: 'reduce',
      init: () => { try { delete window.speechSynthesis; } catch { /* ignore */ } Object.defineProperty(window, 'speechSynthesis', {value: undefined}); }
    });
    const {page, v, T} = s;
    try {
      assert.equal(await page.evaluate(() => document.documentElement.classList.contains('reduce-motion')), true);
      assert.equal(await page.isChecked('#pref-motion'), true);
      await page.click('label.switch:has(#pref-sound)');
      await v.visible('#voice-note');
      assert.equal(await page.textContent('#voice-note'), UI.noVoice);
      await page.click('#enter');
      await v.tick(300 + T.guideDelayMs + 300);
      assert.equal(await page.textContent('#caption'), LEAD + GUIDES.STORY, 'captions carry the cue without a voice');
      await v.tick(T.cueMs);
      await v.visible('#room-prompt');
      await v.tick(T.settleMs);
      await v.keepDirect(0);
      await page.click('#threshold-go');
      await v.tick(400);
      await v.visible('#room-prompt');
      await v.tick(T.settleMs);
      await v.keepDirect(1);
      await page.click('#card-next');
      await v.tick(300);
      await v.visible('.sheet--mine');
      await v.nextLayer();
      await v.nextLayer();
      await v.visible('.sheet--said');
      await v.tick(T.settleMs);
      await page.click('#menu-open');
      assert.equal(await page.isChecked('#menu-sound'), true);
      await page.click('label:has(#menu-sound)');    // mute from the menu
      await page.click('#menu-close');
      await v.decide('decline');
      const {record} = await v.exportRecord();
      assert.equal(record.app.presentation.cueSpeech, 'unavailable');
      assert.equal(record.app.presentation.reducedMotion, true);
      assert.deepEqual(s.errors, []);
    } finally { await s.close(); }
  });

  test('real clock (no time control): a full visit with the true 11-second cue', {timeout: 120000}, async () => {
    const s = await open('?arm=SPACE&layout=0', {clock: false});
    const {page, v} = s;
    try {
      await page.click('#enter');
      await page.waitForSelector('#caption .cue-guide.is-in', {timeout: 8000});
      await v.visible('#room-prompt', 25000);
      await page.waitForTimeout(500);
      await v.zoom(0);
      await v.keepFromZoom();
      await v.visible('#threshold-go');
      await page.waitForTimeout(500);
      await page.click('#threshold-go');
      await v.visible('#room-prompt', 10000);
      await page.waitForTimeout(500);
      await v.keepDirect(0);
      await page.waitForTimeout(500);
      await page.click('#card-next');
      await v.visible('.sheet--mine', 5000);
      await page.waitForTimeout(1000);
      await page.click('#card-next');
      await v.visible('.sheet--guess', 5000);
      await page.waitForTimeout(1000);
      await page.click('#card-next');
      await v.visible('.sheet--said', 5000);
      await page.waitForTimeout(600);
      await v.decide('allow');
      const {record} = await v.exportRecord();
      const cue = record.events[1].ms - record.events[0].ms;
      assert.ok(cue >= 11000 && cue < 11600, `real cue lasted ${cue} ms`);
      assert.equal(record.prediction.context.top, record.savedB, 'SPACE layout 0, keep A0 then B0: hit');
      assert.deepEqual(s.errors, []);
    } finally { await s.close(); }
  });

  test('researcher page renders links, layout and the rule walk-through from the same core', async () => {
    const s = await open('app/research.html', {clock: false});
    try {
      const rows = () => s.page.$$eval('#result tbody tr', trs => trs.map(tr => [...tr.children].map(td => td.textContent)));
      for (const [version, rule] of [['illustrative-rules-02', forecastRules02], ['illustrative-rules-01', forecast]]) {
        await s.page.selectOption('#rules', version);
        const got = await rows();
        assert.equal(got.length, 3);
        for (const [i, arm] of ARMS.entries()) {
          const p = rule({arm, layoutId: 0, savedA: 'A0', openedA: ['A0']});
          assert.deepEqual(got[i].slice(0, 4), [arm, p.cueTarget, p.behavior.top, p.context.top], `${version} ${arm}`);
        }
        assert.match(await s.page.textContent('#audit'), new RegExp(version));
      }
      assert.equal(await s.page.textContent('#opaque'), '/?c=7VD');
      assert.equal(await s.page.textContent('#opaque-xr'), '/xr?c=7VD', 'the VR page takes the same condition code');
      assert.deepEqual(s.errors, []);
    } finally { await s.close(); }
  });
});
