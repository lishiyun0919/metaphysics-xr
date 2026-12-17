// illustrative-rules-02 (researchers' decision, 2026-12-17): guide bonus 1.15 → 1.75, everything else as in
// rules-01. Independent tests, so rules-01 and its v0.1 tests stay untouched.
import test from 'node:test';
import assert from 'node:assert/strict';
import {ARMS} from '../core/stimuli.mjs';
import {B_IDS, RULE_PARAMS, createTrial, forecast, forecastRules02, forecastWith, layoutFor} from '../core/volta.mjs';

// Every zoom history of up to three active zooms in room A (1 + 4 + 16 + 64 = 85 sequences).
function* histories(tiles, max = 3) {
  let level = [[]];
  for (let n = 0; n <= max; n++) {
    yield* level;
    level = level.flatMap(h => tiles.map(t => [...h, t]));
  }
}
function* allInputs() {
  for (const arm of ARMS) for (let layoutId = 0; layoutId < 96; layoutId++) {
    const A = layoutFor(layoutId).A;
    for (const savedA of A) for (const openedA of histories(A)) yield {arm, layoutId, savedA, openedA};
  }
}

test('The generic rule with the rules-01 parameters reproduces the frozen v0.1 forecast exactly', () => {
  assert.deepEqual(RULE_PARAMS['illustrative-rules-01'], {sameSlot: 1, zoom: 0.6, cueBonus: 1.15});
  const v1 = forecastWith('illustrative-rules-01');
  let n = 0;
  for (const input of allInputs()) { assert.deepEqual(v1(input), forecast(input)); n++; }
  assert.equal(n, 3 * 96 * 4 * 85);
  assert.throws(() => forecastWith('illustrative-rules-99'), RangeError);
});

test('rules-02 keeps the behaviour rule and cue target; its context rule always picks the cue target', () => {
  assert.deepEqual(RULE_PARAMS['illustrative-rules-02'], {sameSlot: 1, zoom: 0.6, cueBonus: 1.75});
  const boost = Math.exp(1.75);
  for (const input of allInputs()) {
    const v1 = forecast(input), v2 = forecastRules02(input);
    assert.equal(v2.version, 'illustrative-rules-02');
    assert.equal(v2.learned, false);
    assert.equal(v2.cueTarget, v1.cueTarget);
    assert.deepEqual(v2.behavior, v1.behavior, 'the behaviour-only rule (MB) is unchanged');
    // 1.75 > 1 + 0.6, the largest behaviour score: the top no longer depends on behaviour at all.
    assert.equal(v2.context.top, v2.cueTarget);
    // Independent oracle: context p is behaviour p with the cue target scaled by e^1.75, renormalised.
    const raw = B_IDS.map(b => v1.behavior.p[b] * (b === v2.cueTarget ? boost : 1));
    const total = raw.reduce((x, y) => x + y, 0);
    B_IDS.forEach((b, i) => assert.ok(Math.abs(v2.context.p[b] - raw[i] / total) < 1e-12));
    assert.ok(Object.isFrozen(v2) && Object.isFrozen(v2.context.p));
  }
  assert.throws(() => forecastRules02({arm: 'STORY', layoutId: 0, savedA: 'B0', openedA: []}), TypeError);
});

test('rules-02 meets the acceptance table of docs/03_Engineering.md', () => {
  const story = forecastRules02({arm: 'STORY', layoutId: 0, savedA: 'A0', openedA: ['A0']});
  assert.equal(story.behavior.top, 'B0');
  assert.equal(story.context.top, 'B2');
  const body = forecastRules02({arm: 'BODY', layoutId: 0, savedA: 'A0', openedA: ['A0']});
  assert.equal(body.behavior.top, 'B0');
  assert.equal(body.context.top, 'B1');
  const space = forecastRules02({arm: 'SPACE', layoutId: 24, savedA: 'A0', openedA: ['A0']});
  assert.equal(space.context.top, 'B1');
});

test('A trial with the rules-02 predictor seals rules-02 and logs its version', () => {
  const t = createTrial({arm: 'BODY', layoutId: 0, predictor: forecastRules02});
  t.startA(); t.inspect('A0'); t.seal('A0'); t.enterB(); t.chooseB('B3');
  const {prediction} = t.reveal();
  assert.equal(prediction.version, 'illustrative-rules-02');
  assert.equal(prediction.context.top, 'B1');
  t.showGuide(); t.decide('decline');
  const record = t.exportDemo();
  assert.equal(record.events.find(e => e.kind === 'forecast_locked').ruleVersion, 'illustrative-rules-02');
  assert.equal(record.savedB, 'B3');
});
