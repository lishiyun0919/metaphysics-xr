// The line shown with the guess layer (copy-zh-03, researchers' decision 2026-12-17). Whether or not the card
// matched, the visitor is asked the same neutral question, so visitors who followed the cue and those who did
// not are not steered toward different readings right before the permission choice (RQ3).
import test from 'node:test';
import assert from 'node:assert/strict';
import {B_IDS} from '../core/volta.mjs';
import {TILES, SLOTS} from '../core/stimuli.mjs';
import {UI, TILE, phrase, splitPhrases} from '../app/copy.mjs';

test('hit and miss end with the same neutral question; only the factual statement differs', () => {
  const ask = UI.guessAsk;
  assert.ok(ask.endsWith('？'));
  assert.doesNotMatch(ask, /听|那句话|导览|提示|停下来|我们|猜中|猜对|猜错|说中/,
    'the question points neither to the guide nor to one outcome');
  for (const g of B_IDS) {
    const hit = UI.hit(phrase(g));
    assert.equal(hit, `卡片里是${phrase(g)}，你留下的也是这一幅。${ask}`);
    for (const m of B_IDS.filter(b => b !== g)) {
      assert.equal(UI.miss(phrase(g), phrase(m)), `卡片里是${phrase(g)}，你留下了${phrase(m)}。${ask}`);
    }
  }
});

test('the statements are parallel and neither speaks as "we"', () => {
  for (const line of [UI.hit(phrase('B2')), UI.miss(phrase('B1'), phrase('B3'))]) {
    assert.ok(line.startsWith('卡片里是'));
    assert.equal(line.split('。').length, 2, 'one statement, then the question');
    assert.doesNotMatch(line, /我们|这次/);
  }
});

test('every reveal line splits into phrases that join back exactly and fit a phone column', () => {
  const A = TILES.filter(t => t.id.startsWith('A')), B = TILES.filter(t => t.id.startsWith('B'));
  const lines = [UI.revealAsk, UI.guessAsk, ...SLOTS.map(s => UI.saidLine(s))];
  for (const a of A) for (const b of B) lines.push(UI.mineLine(TILE[a.id].title, TILE[b.id].title));
  for (const g of B_IDS) {
    lines.push(UI.hit(phrase(g)));
    for (const m of B_IDS.filter(b => b !== g)) lines.push(UI.miss(phrase(g), phrase(m)));
  }
  let longest = 0;
  for (const line of lines) {
    const parts = splitPhrases(line);
    assert.equal(parts.join(''), line, 'nothing is dropped or reordered');
    for (const p of parts) {
      assert.equal((p.match(/「/g) ?? []).length, (p.match(/」/g) ?? []).length, `「」 stay together: ${p}`);
      longest = Math.max(longest, [...p].length);
    }
  }
  // 13 characters at 17 px with the line's letter spacing is about 230 px: well inside a 390 px phone column.
  assert.ok(longest <= 13, `longest phrase has ${longest} characters`);
  assert.deepEqual(splitPhrases('甲，，乙'), ['甲，', '，', '乙'], 'repeated punctuation is kept');
  assert.deepEqual(splitPhrases(''), []);
});
