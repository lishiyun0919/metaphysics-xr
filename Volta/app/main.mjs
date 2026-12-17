// VOLTA · 下一次抬头 — participant page controller (solo, two rooms, one sealed card).
//
// The order of operations is the research contract, enforced by core/volta.mjs and respected here:
//   cue (createTrial) → room A (startA, inspect*) → confirm = seal() → threshold → enterB() → room B
//   (silent; pictures painted only now) → confirm = chooseB() → unseal → reveal() → showGuide() → decide()
// The forecast is never read before trial.reveal(). Room-B actions are never passed to the predictor.
import {createTrial, layoutFor, forecastRules02} from '../core/volta.mjs';
import {LEAD, GUIDES, CHOICE, SLOTS} from '../core/stimuli.mjs';
import {parseCondition, encodeCondition} from './condition.mjs';
import {UI, BASIS, TILE, APP_VERSION, COPY_VERSION, phrase, splitPhrases} from './copy.mjs';
import {createAtlasScene} from './scene/atlas.mjs';
import {createVaultView} from './ui/vault.mjs';
import {createCardTable} from './ui/card.mjs';
import {createSound} from './ui/sound.mjs';

// The sealed forecast: illustrative-rules-02 (researchers' decision of 2026-12-17; see core/volta.mjs).
// Its version is written into the record (prediction.version and the forecast_locked event).
const PREDICTOR = forecastRules02;

// One constant for every arm: the cue is a fixed-length, identical presentation (docs/02_Study.md).
export const TIMING = Object.freeze({cueMs: 11000, guideDelayMs: 1200, cueFadeMs: 700, lookUpMs: 2400, settleMs: 450,
  layerBeatMs: 800});

const $ = id => document.getElementById(id);
const el = (tag, cls, text) => {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text !== undefined && text !== null) n.textContent = text;
  return n;
};
// Sets a reveal line phrase by phrase (see splitPhrases); textContent stays exactly the copy string. A trailing
// question (UI.guessAsk) starts its own line.
function setLine(line, text, ask = '') {
  const pieces = s => splitPhrases(s).map(p => el('span', 'phrase', p));
  const body = ask && text.endsWith(ask) ? text.slice(0, -ask.length) : text;
  line.replaceChildren(...pieces(body));
  if (ask) {
    const q = el('span', 'reveal-ask');
    q.append(...pieces(ask));
    line.append(q);
  }
}
const fmt = ms => {
  const s = Math.max(0, Math.round(ms / 1000));
  return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
};
const reduced = () => document.documentElement.classList.contains('reduce-motion');

const scene = createAtlasScene();
const sound = createSound({onVoiceChange: () => syncSoundUI()});

const S = {
  condition: null, layout: null, trial: null,
  run: 0, timers: new Set(),
  room: null, openedA: [], savedA: null, savedB: null,
  t0: 0, tSeal: 0, tChoose: 0,
  cueSpeech: 'off', motionAtCue: false,
  busy: false, pending: null, zoomSlot: null, zoomOpenedAt: 0,
  card: null, cardStage: 'sealed', reveal: null, basisViewed: false,
};

// ───────────────────────── helpers ─────────────────────────
function later(fn, ms) {
  const run = S.run;
  const id = setTimeout(() => { S.timers.delete(id); if (run === S.run) fn(); }, ms);
  S.timers.add(id);
  return id;
}
function clearTimers() { for (const id of S.timers) clearTimeout(id); S.timers.clear(); }
function announce(text) {
  const a = $('announce');
  a.textContent = '';
  later(() => { a.textContent = text; }, 60);
}
function setReduced(on) {
  document.documentElement.classList.toggle('reduce-motion', !!on);
  $('pref-motion').checked = !!on;
  $('menu-motion').checked = !!on;
}
function syncSoundUI() {
  $('pref-sound').checked = sound.enabled;
  $('menu-sound').checked = sound.enabled;
  const note = sound.enabled && !sound.voiceAvailable;
  for (const id of ['voice-note', 'menu-voice-note']) {
    $(id).textContent = UI.noVoice;
    $(id).hidden = !note;
  }
  const replay = document.getElementById('replay');
  if (replay) replay.hidden = !(sound.enabled && sound.voiceAvailable);
}
function closeDialogs() {
  for (const d of document.querySelectorAll('dialog')) if (d.open) d.close();
}

const SCREENS = ['entrance', 'room', 'threshold', 'reveal', 'error'];
function show(name, {mark = ''} = {}) {
  for (const s of SCREENS) $(s).hidden = s !== name;
  $('app').dataset.screen = name;
  $('topbar').hidden = name === 'entrance' || name === 'error';
  $('room-mark-text').textContent = mark;
  document.querySelector('.room-mark').hidden = !mark;
  window.scrollTo(0, 0);
  settle();
}
// Settling: ignore pointer input briefly so a fast double click cannot carry into whatever now sits
// under the pointer (the next screen, or controls that moved up when a button disappeared).
function settle() {
  const stage = $('stage');
  stage.style.pointerEvents = 'none';
  later(() => { stage.style.pointerEvents = ''; }, TIMING.settleMs);
}
// A short beat after a card layer lands, so a double click cannot skip past it. aria-disabled (not
// disabled) keeps keyboard focus on the button.
function beat(button) {
  S.busy = true;
  button?.setAttribute('aria-disabled', 'true');
  later(() => { S.busy = false; button?.removeAttribute('aria-disabled'); }, reduced() ? 200 : TIMING.layerBeatMs);
}

// ───────────────────────── vault ─────────────────────────
const vault = createVaultView({
  vault: $('vault'), scene,
  labelFor: id => scene.label(id),
  onActivate: (slot, mode) => (mode === 'choose' ? askConfirm(slot) : openZoom(slot))
});

function setRoomPrompt(mode) {
  const choosing = mode === 'choose';
  $('room').classList.toggle('is-choosing', choosing);
  $('room-hint').textContent = choosing ? UI.chooseHint : UI.lookHint;
  $('room-question').textContent = CHOICE;
  $('choose-toggle').textContent = choosing ? UI.chooseCancel : UI.chooseStart;
}
function setChoosing(on) {
  if (vault.mode !== 'look' && vault.mode !== 'choose') return;
  vault.setMode(on ? 'choose' : 'look');
  setRoomPrompt(on ? 'choose' : 'look');
  announce(on ? UI.chooseHint : UI.lookHint);
}

function lookUp(then) {
  const v = $('vault');
  v.classList.remove('is-looking-up');
  if (reduced()) { later(then, 300); return; }
  void v.offsetWidth;
  v.classList.add('is-looking-up');
  later(() => { v.classList.remove('is-looking-up'); then(); }, TIMING.lookUpMs);
}

// ───────────────────────── 0 · entrance → room A ─────────────────────────
function enter() {
  if (S.busy) return;
  S.busy = true;
  sound.setEnabled($('pref-sound').checked);
  S.room = 'A';
  S.layout = layoutFor(S.condition.layoutId);
  vault.clear();
  vault.load(S.layout.A);
  vault.setMode('locked');
  $('caption').replaceChildren();
  $('room-prompt').hidden = true;
  $('room-title').textContent = UI.roomName.A;
  show('room', {mark: UI.roomName.A});
  $('room-title').focus({preventScroll: true});
  lookUp(beginCue);
}

function beginCue() {
  const {arm, layoutId} = S.condition;
  // The trial starts exactly when the cue is presented (docs/03_Engineering.md).
  S.trial = createTrial({arm, layoutId, predictor: PREDICTOR});
  S.t0 = performance.now();
  S.motionAtCue = reduced();
  vault.setMode('cue');
  vault.setCue(S.layout.A.indexOf('A0'));
  const cap = $('caption');
  cap.classList.remove('is-leaving');
  const lead = el('span', 'cue-lead', LEAD), guide = el('span', 'cue-guide', GUIDES[arm]);
  const breath = el('span', 'cue-breath');
  breath.setAttribute('aria-hidden', 'true');
  breath.style.animationDuration = `${TIMING.cueMs}ms`;
  cap.replaceChildren(lead, guide, breath);
  requestAnimationFrame(() => { lead.classList.add('is-in'); breath.classList.add('is-running'); });
  later(() => guide.classList.add('is-in'), TIMING.guideDelayMs);
  S.cueSpeech = sound.speak(LEAD + GUIDES[arm]);
  later(() => { cap.classList.add('is-leaving'); vault.setCue(null); }, TIMING.cueMs - TIMING.cueFadeMs);
  later(openRoomA, TIMING.cueMs);
}

function openRoomA() {
  $('caption').replaceChildren();
  S.trial.startA();
  vault.setMode('look');
  setRoomPrompt('look');
  $('room-prompt').hidden = false;
  S.busy = false;
  announce(UI.opened);
}

// ───────────────────────── zoom and confirmation ─────────────────────────
function openZoom(slot) {
  if (S.busy || $('zoom').open || $('confirm').open) return;
  const tile = vault.tileAt(slot);
  const from = vault.cellRect(slot);
  S.trial.inspect(tile);                       // a visitor's own action: logged as an inspection
  if (S.room === 'A') S.openedA.push(tile);
  S.zoomSlot = slot;
  scene.paint($('zoom-pic'), tile);
  $('zoom-title').textContent = `${UI.roomName[S.room]}，${SLOTS[slot]}，放大的画面：${scene.label(tile)}`;
  $('zoom').showModal();
  S.zoomOpenedAt = performance.now();
  $('zoom-title').focus({preventScroll: true});
  const frame = $('zoom-frame');
  const to = frame.getBoundingClientRect();
  if (!reduced() && frame.animate && from.width && to.width) {
    frame.animate([
      {transform: `translate(${from.left - to.left}px, ${from.top - to.top}px) scale(${from.width / to.width})`},
      {transform: 'none'}
    ], {duration: 560, easing: 'cubic-bezier(.16, 1, .3, 1)'});
  }
}
function closeZoom({restoreFocus = true} = {}) {
  if (!$('zoom').open) return;
  $('zoom').close();
  const slot = S.zoomSlot;
  S.zoomSlot = null;
  if (restoreFocus && slot !== null) vault.focusSlot(slot);
}

function askConfirm(slot) {
  if (S.busy || $('confirm').open) return;
  const tile = vault.tileAt(slot);
  S.pending = {slot, tile, room: S.room};
  scene.paint($('confirm-pic'), tile);
  $('confirm-yes').disabled = false;
  $('confirm').showModal();
  $('confirm-title').focus({preventScroll: true});
}
function cancelConfirm() {
  if (!$('confirm').open) return;
  $('confirm').close();
  const p = S.pending;
  S.pending = null;
  if (p) vault.focusSlot(p.slot);
}

function commitChoice() {
  const p = S.pending;
  if (!p || S.busy) return;                    // a second click of a double click lands here
  S.busy = true;
  $('confirm-yes').disabled = true;
  S.pending = null;
  $('confirm').close();
  vault.setMode('locked');
  $('room-prompt').hidden = true;
  if (p.room === 'A') {
    S.trial.seal(p.tile);                      // both forecasts are locked at this exact moment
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
function staticEnvelope(width) {
  const env = el('div', 'envelope is-static');
  env.style.setProperty('--W', `${width}px`);
  env.setAttribute('aria-hidden', 'true');
  env.append(el('div', 'env-back'), el('span', 'env-crease'), el('div', 'env-flap'), el('span', 'env-seal', '封'));
  return env;
}
function showThreshold() {
  const arch = $('threshold-arch');
  arch.replaceChildren();
  const withCard = S.condition.card === 'threshold';
  arch.classList.toggle('is-plain', !withCard);
  if (withCard) {
    const env = staticEnvelope(Math.min(220, Math.round(window.innerWidth * .52)));
    env.classList.add('is-entering');
    arch.append(env);
  }
  $('threshold-title').textContent = withCard ? UI.thresholdCard : UI.thresholdPlain;
  $('threshold-go').textContent = UI.thresholdGo;
  $('threshold-go').disabled = false;
  show('threshold');
  $('threshold-title').focus({preventScroll: true});
  S.busy = false;
}

// ───────────────────────── 3 · room B (silent) ─────────────────────────
function startRoomB() {
  if (S.busy) return;
  S.busy = true;
  $('threshold-go').disabled = true;
  S.room = 'B';
  vault.clear();
  vault.setMode('locked');
  S.trial.enterB();                            // only now are the second-room pictures rendered
  vault.load(S.layout.B);
  $('caption').replaceChildren();
  $('room-prompt').hidden = true;
  $('room-title').textContent = UI.roomName.B;
  show('room', {mark: UI.roomName.B});
  $('room-title').focus({preventScroll: true}); // never a picture: no slot is pre-selected
  lookUp(() => {
    vault.setMode('look');
    setRoomPrompt('look');
    $('room-prompt').hidden = false;
    S.busy = false;
    announce(UI.opened);
  });
}

// ───────────────────────── 4 · the card ─────────────────────────
function startReveal() {
  const root = $('reveal');
  root.replaceChildren();
  const host = el('div', 'table-host');
  const text = el('div', 'reveal-text');
  const title = el('h2', 'reveal-title sr-only', UI.revealMark);
  title.id = 'reveal-title';
  title.tabIndex = -1;
  const line = el('p', 'reveal-line');
  setLine(line, UI.revealAsk);
  line.id = 'reveal-line';
  line.tabIndex = -1;
  line.setAttribute('aria-live', 'polite');
  const sub = el('p', 'reveal-sub', UI.revealSealedNote(fmt(S.tSeal)));
  sub.id = 'reveal-sub';
  const actions = el('div', 'reveal-actions next-actions');
  const next = el('button', 'primary-btn', UI.unseal);
  next.type = 'button';
  next.id = 'card-next';
  actions.append(next);
  const bar = el('div', 'layer-bar');
  bar.id = 'layer-bar';
  bar.setAttribute('role', 'group');
  bar.setAttribute('aria-label', '卡片的三层');
  bar.hidden = true;
  const help = el('p', 'layer-help', UI.layerHelp);
  help.id = 'layer-help';
  help.hidden = true;
  const tools = el('div', 'reveal-actions');
  tools.id = 'card-tools';
  tools.hidden = true;
  const basisBtn = el('button', 'text-btn', UI.basisOpen);
  basisBtn.type = 'button';
  basisBtn.id = 'basis-open';
  const replay = el('button', 'text-btn', UI.replay);
  replay.type = 'button';
  replay.id = 'replay';
  replay.hidden = true;
  tools.append(basisBtn, replay);
  text.append(title, line, sub, actions, bar, help, tools);
  root.append(host, text);

  S.cardStage = 'sealed';
  S.card = createCardTable({
    host, bar, scene, layout: S.layout, isReduced: reduced,
    onUnsealRequest: () => advanceCard(),
    onLayerChange: (n, on) => announce(`${UI.layerName[n]}：${on ? '已叠回灯箱' : '已移开'}`)
  });
  S.card.setSealNote(`封于开始后 ${fmt(S.tSeal)}`);
  next.addEventListener('click', () => advanceCard());
  basisBtn.addEventListener('click', openBasis);
  replay.addEventListener('click', () => sound.speak(LEAD + GUIDES[S.condition.arm]));

  show('reveal', {mark: UI.revealMark});
  title.focus({preventScroll: true});
  S.busy = false;
}

function advanceCard() {
  if (S.busy) return;
  const line = $('reveal-line'), sub = $('reveal-sub'), next = $('card-next');
  if (S.cardStage === 'sealed') {
    S.busy = true;
    S.cardStage = 'opening';
    next.setAttribute('aria-disabled', 'true');   // not .disabled: keyboard focus stays on the button
    sound.chime('open');
    const run = S.run;
    S.card.open().then(() => {
      if (run !== S.run || !S.card) return;    // restarted while the card was opening
      S.card.showMine({savedA: S.savedA, savedB: S.savedB});
      setLine(line, UI.mineLine(TILE[S.savedA].title, TILE[S.savedB].title));
      sub.textContent = '';
      sub.hidden = true;
      next.textContent = UI.nextGuess;
      S.cardStage = 'mine';
      beat(next);
    });
  } else if (S.cardStage === 'mine') {
    S.reveal = S.trial.reveal();               // first and only read of the sealed forecast
    const top = S.reveal.prediction.context.top;
    S.card.showGuess({top, meta: UI.guessMeta(fmt(S.tSeal), fmt(S.tChoose))});
    setLine(line, top === S.savedB ? UI.hit(phrase(top)) : UI.miss(phrase(top), phrase(S.savedB)), UI.guessAsk);
    next.textContent = UI.nextSaid;
    S.cardStage = 'guess';
    beat(next);
  } else if (S.cardStage === 'guess') {
    S.trial.showGuide();
    const slot = S.layout.A.indexOf('A0');
    S.card.showSaid({lead: LEAD, guide: GUIDES[S.condition.arm], slot});
    setLine(line, UI.saidLine(SLOTS[slot]));
    $('card-next').parentElement.hidden = true;
    $('layer-bar').hidden = false;
    $('layer-help').hidden = false;
    $('card-tools').hidden = false;
    syncSoundUI();
    S.cardStage = 'free';
    buildDecision();
    settle();                                  // the layer bar has just moved up under the pointer
    line.focus({preventScroll: true});         // the button that had focus is gone
  }
}

function openBasis() {
  const pred = S.reveal.prediction;
  const d = $('basis');
  d.replaceChildren();
  const h = el('h2', '', BASIS.title);
  h.id = 'basis-title';
  h.tabIndex = -1;
  const note = el('p', '', BASIS.ruleNote);
  const pair = el('div', 'basis-pair');
  for (const [key, label] of [['behavior', BASIS.behaviorLabel], ['context', BASIS.contextLabel]]) {
    const fig = el('figure');
    const thumb = el('div', 'thumb');
    const pic = el('span', 'pic');
    scene.paint(pic, pred[key].top);
    thumb.append(pic);
    const cap = el('figcaption');
    cap.append(el('strong', '', `「${TILE[pred[key].top].title}」`), document.createTextNode(label));
    if (key === 'context') { cap.append(el('br')); cap.append(el('span', 'used', BASIS.usedOnCard)); }
    fig.append(thumb, cap);
    pair.append(fig);
  }
  const same = el('p', '', pred.behavior.top === pred.context.top ? BASIS.same : BASIS.differ);
  const counts = {};
  for (const t of S.openedA) counts[t] = (counts[t] ?? 0) + 1;
  const zoomList = Object.entries(counts).map(([t, n]) => `${SLOTS[S.layout.A.indexOf(t)]} ${n} 次`).join('、');
  const read = el('ul');
  const cueTarget = pred.cueTarget && TILE[pred.cueTarget] ? TILE[pred.cueTarget].title : '—';
  for (const t of [BASIS.readKept(SLOTS[S.layout.A.indexOf(S.savedA)]), BASIS.readZoom(zoomList), BASIS.readGuide(cueTarget)]) read.append(el('li', '', t));
  const notRead = el('ul');
  for (const t of BASIS.notRead) notRead.append(el('li', '', t));
  const close = el('button', 'ghost-btn', UI.close);
  close.type = 'button';
  close.addEventListener('click', () => d.close());
  const actions = el('div', 'panel-actions');
  actions.append(close);
  d.append(h, note, pair, same, el('h3', '', BASIS.readHead), read, el('h3', '', BASIS.notHead), notRead,
    el('h3', '', BASIS.howHead), el('p', '', BASIS.how(pred.version)), actions);
  d.showModal();
  h.focus({preventScroll: true});
  S.basisViewed = true;
}

function buildDecision() {
  const text = $('reveal').querySelector('.reveal-text');
  const form = el('form', 'decision');
  form.id = 'decision';
  form.noValidate = true;
  const keep = el('p', 'keep-note', UI.keepNote);
  const fs = el('fieldset');
  const legend = el('legend', '', UI.useQuestion);
  legend.id = 'use-question';
  fs.append(legend);
  for (const value of ['allow', 'decline', 'later']) {         // equal weight, no default
    const label = el('label', 'choice');
    const input = el('input');
    input.type = 'radio';
    input.name = 'use';
    input.value = value;
    label.append(input, el('span', '', UI.use[value]));
    fs.append(label);
  }
  const submit = el('button', 'primary-btn', UI.useSubmit);
  submit.type = 'submit';
  submit.id = 'use-submit';
  submit.disabled = true;
  form.append(keep, fs, submit);
  form.addEventListener('change', () => { submit.disabled = !form.querySelector('input:checked') || S.trial.phase !== 'decision'; });
  form.addEventListener('submit', e => {
    e.preventDefault();
    const picked = form.querySelector('input:checked');
    if (!picked || S.busy || S.trial.phase !== 'decision') return;
    S.busy = true;
    S.trial.decide(picked.value);
    form.classList.add('is-locked');
    for (const i of form.querySelectorAll('input')) i.disabled = true;
    submit.hidden = true;
    showAfter(picked.value);
    S.busy = false;
  });
  text.append(form);
}

function showAfter(choice) {
  const text = $('reveal').querySelector('.reveal-text');
  const after = el('div', 'after');
  after.id = 'after';
  const done = el('p', 'done-line', UI.useDone[choice]);
  done.tabIndex = -1;
  const keep = el('p', '', UI.noProfile);
  const actions = el('div', 'reveal-actions');
  const exp = el('button', 'ghost-btn', UI.exportBtn);
  exp.type = 'button';
  exp.id = 'export';
  const again = el('button', 'text-btn', UI.restart);
  again.type = 'button';
  again.id = 'again';
  actions.append(exp, again);
  const note = el('p', '', UI.exportNote);
  const status = el('p', '', '');
  status.id = 'export-status';
  status.setAttribute('role', 'status');
  after.append(done, keep, actions, note, status);
  text.append(after);
  let exporting = false;                       // one file per deliberate click, not two for a double click
  exp.addEventListener('click', () => {
    if (exporting) return;
    exporting = true;
    exp.setAttribute('aria-disabled', 'true');
    downloadRecord();
    status.textContent = UI.exported;
    later(() => { exporting = false; exp.removeAttribute('aria-disabled'); }, 1200);
  });
  again.addEventListener('click', askRestart);
  done.focus({preventScroll: false});
}

// ───────────────────────── export (only on an explicit click) ─────────────────────────
function buildRecord() {
  const core = S.trial.exportDemo();
  return {
    ...core,
    app: {
      version: APP_VERSION, copyVersion: COPY_VERSION,
      scene: scene.id, sceneSynthetic: scene.synthetic,
      cardMode: S.condition.card, assignment: S.condition.assignment,
      conditionCode: encodeCondition(S.condition),
      timing: {cueMs: TIMING.cueMs, guideDelayMs: TIMING.guideDelayMs},
      presentation: {cueSpeech: S.cueSpeech, reducedMotion: S.motionAtCue},
      basisViewed: S.basisViewed,
      note: 'DEMO · software rehearsal output. Not participant data; never pool with research samples.'
    }
  };
}
function downloadRecord() {
  const record = buildRecord();
  const blob = new Blob([JSON.stringify(record, null, 2)], {type: 'application/json'});
  const url = URL.createObjectURL(blob);
  const rand = crypto.getRandomValues(new Uint16Array(1))[0].toString(16).padStart(4, '0');
  const a = el('a');
  a.href = url;
  a.download = `volta-demo-${record.app.conditionCode}-${rand}.json`;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}

// ───────────────────────── restart ─────────────────────────
function askRestart() {
  closeDialogs();
  $('restart').showModal();
  $('restart-title').focus({preventScroll: true});
}
function resetAll() {
  S.run++;
  clearTimers();
  sound.stopSpeech();
  closeDialogs();
  S.card?.destroy();
  $('reveal').replaceChildren();
  $('threshold-arch').replaceChildren();
  vault.clear();
  vault.setMode('locked');
  $('caption').replaceChildren();
  $('room-prompt').hidden = true;
  $('stage').style.pointerEvents = '';
  Object.assign(S, {
    trial: null, room: null, openedA: [], savedA: null, savedB: null, t0: 0, tSeal: 0, tChoose: 0,
    cueSpeech: 'off', busy: false, pending: null, zoomSlot: null, card: null, cardStage: 'sealed',
    reveal: null, basisViewed: false
  });
  // A researcher-set condition stays (the address bar holds its opaque code); a page-drawn one is redrawn.
  assign(location.search);
  show('entrance');
  $('enter').focus({preventScroll: true});
}

// ───────────────────────── condition & boot ─────────────────────────
function assign(search) {
  const r = parseCondition(search);
  if (!r.ok) return r;
  S.condition = {arm: r.arm, layoutId: r.layoutId, card: r.card, assignment: r.assignment};
  // A readable researcher link is swapped for its opaque code, so the arm name never sits in the
  // visitor's address bar and a refresh keeps the same condition. A page-drawn (random) condition
  // leaves the address untouched: a refresh is a fresh, new draw.
  if (r.assignment === 'url') {
    try { history.replaceState(null, '', `${location.pathname}?c=${encodeCondition(S.condition)}`); } catch { /* ignore */ }
  }
  return r;
}

function wireStatic() {
  $('kicker').textContent = UI.kicker;
  $('entrance-title').textContent = UI.title;
  $('invitation').textContent = UI.invitation;
  $('pref-sound-label').textContent = UI.soundLabel;
  $('pref-motion-label').textContent = UI.motionLabel;
  $('fineprint').replaceChildren(UI.fineprint[0], el('br'), UI.fineprint[1]);
  $('enter').textContent = UI.enter;
  $('zoom-keep').textContent = UI.zoomKeep;
  $('zoom-back').textContent = UI.zoomBack;
  $('confirm-title').textContent = UI.confirmTitle;
  $('confirm-body').textContent = UI.confirmBody;
  $('confirm-yes').textContent = UI.confirmYes;
  $('confirm-no').textContent = UI.confirmNo;
  $('menu-title').textContent = UI.menuTitle;
  $('menu-restart').textContent = UI.restart;
  $('menu-close').textContent = UI.close;
  $('restart-title').textContent = UI.restartTitle;
  $('restart-body').textContent = UI.restartBody;
  $('restart-yes').textContent = UI.restartYes;
  $('restart-no').textContent = UI.restartNo;

  $('enter').addEventListener('click', enter);
  $('pref-sound').addEventListener('change', e => { sound.setEnabled(e.target.checked); syncSoundUI(); });
  $('menu-sound').addEventListener('change', e => { sound.setEnabled(e.target.checked); syncSoundUI(); });
  $('pref-motion').addEventListener('change', e => setReduced(e.target.checked));
  $('menu-motion').addEventListener('change', e => setReduced(e.target.checked));

  $('choose-toggle').addEventListener('click', () => setChoosing(vault.mode !== 'choose'));
  $('zoom-back').addEventListener('click', () => closeZoom());
  $('zoom-keep').addEventListener('click', () => {
    const slot = S.zoomSlot;
    closeZoom({restoreFocus: false});
    if (slot !== null) askConfirm(slot);
  });
  $('zoom').addEventListener('cancel', e => { e.preventDefault(); closeZoom(); });
  $('zoom').addEventListener('click', e => {
    // Clicking the dark surround returns to the vault; ignore the tail of the opening click.
    if (e.target === $('zoom') && performance.now() - S.zoomOpenedAt > 400) closeZoom();
  });
  $('confirm-yes').addEventListener('click', commitChoice);
  $('confirm-no').addEventListener('click', cancelConfirm);
  $('confirm').addEventListener('cancel', e => { e.preventDefault(); cancelConfirm(); });
  $('threshold-go').addEventListener('click', startRoomB);

  $('menu-open').addEventListener('click', () => {
    syncSoundUI();
    $('menu-motion').checked = reduced();
    $('menu').showModal();
    $('menu-title').focus({preventScroll: true});
  });
  $('menu-close').addEventListener('click', () => $('menu').close());
  $('menu-restart').addEventListener('click', askRestart);
  $('restart-yes').addEventListener('click', resetAll);
  $('restart-no').addEventListener('click', () => $('restart').close());

  document.addEventListener('keydown', e => {
    if (e.key === 'Escape' && !document.querySelector('dialog[open]') && vault.mode === 'choose') {
      e.preventDefault();
      setChoosing(false);
      $('choose-toggle').focus();
    }
  });
}

function boot() {
  wireStatic();
  setReduced(window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false);
  syncSoundUI();
  const r = assign(location.search);
  if (!r.ok) {
    $('error-title').textContent = UI.errorTitle;
    $('error-body').textContent = UI.errorBody;
    $('error-detail').textContent = r.error;
    show('error');
    return;
  }
  $('enter').disabled = false;
  show('entrance');
}

boot();
