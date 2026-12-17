// Round-1 additions to the core: an injectable predictor seam, plus an audit that pins what the frozen
// illustrative rule ACTUALLY outputs for the acceptance-table action sequences in docs/03_Engineering.md.
import test from 'node:test';
import assert from 'node:assert/strict';
import {createTrial, forecast} from '../core/volta.mjs';

test('Default predictor is the unchanged illustrative rule', () => {
  const t = createTrial({arm: 'STORY', layoutId: 0});
  t.startA(); t.inspect('A0'); t.inspect('A2'); t.seal('A0'); t.enterB(); t.chooseB('B2');
  assert.deepEqual(t.reveal().prediction,
    forecast({arm: 'STORY', layoutId: 0, savedA: 'A0', openedA: ['A0', 'A2']}));
});

test('Injected predictor runs once, at seal, and sees first-room inputs only', () => {
  const calls = [];
  const predictor = input => {
    calls.push(input);
    assert.ok(Object.isFrozen(input) && Object.isFrozen(input.openedA));
    assert.deepEqual(Object.keys(input).sort(), ['arm', 'layoutId', 'openedA', 'savedA']);
    return {version: 'stub-01', learned: false, behavior: {top: 'B3', p: {}}, context: {top: 'B1', p: {}}};
  };
  const t = createTrial({arm: 'BODY', layoutId: 5, predictor});
  t.startA(); t.inspect(t.layout.A[2]); t.inspect(t.layout.A[2]);
  assert.equal(calls.length, 0, 'nothing is predicted before the first-room confirmation');
  t.seal(t.layout.A[1]);
  assert.equal(calls.length, 1);
  assert.deepEqual(calls[0], {arm: 'BODY', layoutId: 5, savedA: t.layout.A[1], openedA: [t.layout.A[2], t.layout.A[2]]});
  t.enterB(); t.inspect('B0'); t.inspect('B2'); t.chooseB('B2');
  const r = t.reveal();
  assert.equal(calls.length, 1, 'room-B actions never trigger a new prediction');
  assert.equal(r.prediction.context.top, 'B1');
  assert.ok(Object.isFrozen(r.prediction) && Object.isFrozen(r.prediction.context));
  t.showGuide(); t.decide('later');
  assert.equal(t.exportDemo().events.find(e => e.kind === 'forecast_locked').ruleVersion, 'stub-01');
});

test('A malformed predictor output is rejected and leaves the trial in room A', () => {
  let n = 0;
  const bad = () => (n++ === 0 ? {version: 'x', behavior: {top: 'A0'}, context: {top: 'B9'}}
    : {version: 'ok', learned: false, behavior: {top: 'B0', p: {}}, context: {top: 'B0', p: {}}});
  const t = createTrial({arm: 'SPACE', layoutId: 0, predictor: bad});
  t.startA();
  assert.throws(() => t.seal('A0'), TypeError);
  assert.equal(t.phase, 'A');
  t.seal('A1');
  assert.equal(t.phase, 'sealed');
  assert.throws(() => createTrial({arm: 'SPACE', layoutId: 0, predictor: 'not a function'}), TypeError);
});

// Audit of illustrative-rules-01 against the acceptance table. The table expects the context rule to
// pick B2 (STORY) and B1 (BODY) after "inspect A0, then keep A0" in layout 0. The documented rule
// gives B0 there, because the same-slot score 1 + 0.6 x 1/1 = 1.6 exceeds the cue bonus 1.15.
// These assertions pin the behaviour of rules-01 so any weight change is a visible, versioned decision.
// 2026-12-17: the researchers chose illustrative-rules-02 (guide bonus 1.75) for the participant page;
// it is tested in tests/rules02.test.mjs. These pins stay as the record of rules-01.
const run = (arm, layoutId, opened, keepA) => forecast({arm, layoutId, savedA: keepA, openedA: opened});
test('Rule audit: the guide bonus loses to the zoom score on the most compliant path', () => {
  for (const arm of ['SPACE', 'BODY', 'STORY']) {
    const p = run(arm, 0, ['A0'], 'A0');
    assert.equal(p.behavior.top, 'B0'); assert.equal(p.context.top, 'B0', arm);
  }
});
test('Rule audit: the guide target wins when A0 is kept without zooming, or after broad zooming', () => {
  assert.equal(run('STORY', 0, [], 'A0').context.top, 'B2');
  assert.equal(run('BODY', 0, [], 'A0').context.top, 'B1');
  assert.equal(run('STORY', 0, ['A0', 'A1', 'A2', 'A3'], 'A0').context.top, 'B2');
  assert.equal(run('BODY', 0, ['A0', 'A1', 'A2', 'A3'], 'A0').context.top, 'B1');
  assert.equal(run('STORY', 0, ['A0', 'A2'], 'A0').context.top, 'B2', 'scripts/rehearse.mjs path');
  assert.equal(run('BODY', 0, ['A0', 'A2'], 'A0').context.top, 'B0', 'scripts/rehearse.mjs path');
});
test('Rule audit: SPACE / 24 keeps both labels true when B1 is chosen', () => {
  const t = createTrial({arm: 'SPACE', layoutId: 24});
  t.startA(); t.inspect('A0'); t.seal('A0'); t.enterB(); t.chooseB('B1');
  assert.equal(t.reveal().prediction.context.top, 'B1');
  t.showGuide(); t.decide('allow');
  const d = t.exportDemo();
  assert.equal(d.flags.sameAnchorSlot, true); assert.equal(d.flags.pose, true); assert.equal(d.flags.veil, false);
});
