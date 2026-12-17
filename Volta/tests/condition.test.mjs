// Condition links are how researchers reproduce a session. These tests make sure a link can never
// silently turn into a random assignment, and that the opaque code is a faithful bijection.
import test from 'node:test';
import assert from 'node:assert/strict';
import {ARMS} from '../core/stimuli.mjs';
import {CARD_MODES, LAYOUT_COUNT, encodeCondition, decodeCondition, parseCondition,
  cryptoRandomInt, conditionLinks} from '../app/condition.mjs';

test('Opaque code round-trips all 576 conditions and every code is distinct', () => {
  const seen = new Set();
  for (const arm of ARMS) for (let layoutId = 0; layoutId < LAYOUT_COUNT; layoutId++) for (const card of CARD_MODES) {
    const code = encodeCondition({arm, layoutId, card});
    assert.match(code, /^[0-9A-HJKMNP-TV-Z]{3}$/);
    assert.deepEqual(decodeCondition(code), {arm, layoutId, card});
    assert.deepEqual(decodeCondition(code.toLowerCase()), {arm, layoutId, card});
    seen.add(code);
  }
  assert.equal(seen.size, 576);
});

test('Opaque code does not spell out the arm and rejects single-character typos', () => {
  const codes = ARMS.map(arm => encodeCondition({arm, layoutId: 0, card: 'threshold'}));
  for (const c of codes) assert.ok(!/SPACE|BODY|STORY/i.test(c));
  const alphabet = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
  for (const code of codes) for (let i = 0; i < 3; i++) for (const ch of alphabet) {
    if (ch === code[i]) continue;
    const typo = code.slice(0, i) + ch + code.slice(i + 1);
    assert.throws(() => decodeCondition(typo), RangeError, `typo ${typo} of ${code} should fail`);
  }
});

test('Readable and opaque links describe the same condition', () => {
  for (const arm of ARMS) for (const layoutId of [0, 24, 48, 72, 95]) for (const card of CARD_MODES) {
    const {readable, opaque} = conditionLinks({arm, layoutId, card});
    const a = parseCondition(readable.slice(1)), b = parseCondition(opaque.slice(1));
    assert.equal(a.ok, true); assert.equal(b.ok, true);
    assert.deepEqual([a.arm, a.layoutId, a.card, a.assignment], [arm, layoutId, card, 'url']);
    assert.deepEqual([b.arm, b.layoutId, b.card, b.assignment], [arm, layoutId, card, 'code']);
  }
});

test('Researcher typos are errors, never a silent random draw', () => {
  const never = () => { throw new Error('random draw must not happen'); };
  for (const search of ['?arms=STORY&layout=0', '?arm=STORY', '?layout=3', '?arm=NEUTRAL&layout=0',
    '?arm=STORY&layout=96', '?arm=STORY&layout=-1', '?arm=STORY&layout=1.5', '?arm=STORY&layout=007',
    '?arm=STORY&layout=0&card=later', '?arm=STORY&arm=BODY&layout=0', '?c=ZZZ', '?c=12',
    '?c=abc&arm=STORY', '?arm=STORY&layout=0&research=1']) {
    const r = parseCondition(search, never);
    assert.equal(r.ok, false, search); assert.equal(typeof r.error, 'string');
  }
  assert.deepEqual(parseCondition('?arm=story&layout=24', never),
    {ok: true, arm: 'STORY', layoutId: 24, card: 'threshold', assignment: 'url'});
});

test('No parameters: arm and layout come from the injected random source', () => {
  const draws = [];
  const fake = n => { draws.push(n); return n - 1; };
  assert.deepEqual(parseCondition('', fake),
    {ok: true, arm: 'STORY', layoutId: 95, card: 'threshold', assignment: 'random'});
  assert.deepEqual(draws, [3, 96]);
  const deferred = parseCondition('?card=deferred', () => 0);
  assert.deepEqual([deferred.arm, deferred.layoutId, deferred.card, deferred.assignment], ['SPACE', 0, 'deferred', 'random']);
});

test('cryptoRandomInt stays in range and rejects the biased tail', () => {
  for (let i = 0; i < 2000; i++) { const x = cryptoRandomInt(3); assert.ok(x >= 0 && x < 3); }
  // A source that first returns a value in the biased tail must be redrawn.
  const seq = [2 ** 32 - 1, 7];
  const fakeCrypto = {getRandomValues(buf) { buf[0] = seq.shift(); return buf; }};
  assert.equal(cryptoRandomInt(96, fakeCrypto), 7);
});
