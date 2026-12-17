// Researcher page: reproducible condition links, layout preview and a machine walk-through of the
// illustrative rule. It imports the same core the participant page uses, so nothing is re-implemented.
import {layoutFor, forecastWith, RULE_PARAMS, B_IDS} from '../core/volta.mjs';
import {ARMS, SLOTS, TILES} from '../core/stimuli.mjs';
import {conditionLinks} from './condition.mjs';
import {createAtlasScene} from './scene/atlas.mjs';

const $ = id => document.getElementById(id);
const el = (tag, cls, text) => {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text !== undefined) n.textContent = text;
  return n;
};
const scene = createAtlasScene();
const title = Object.fromEntries(TILES.map(t => [t.id, t.title]));
const link = href => { const a = el('a', '', href); a.href = href; return a; };

function current() {
  const raw = Number($('layout').value);
  const layoutId = Number.isInteger(raw) ? Math.min(95, Math.max(0, raw)) : 0;
  return {arm: $('arm').value, layoutId, card: $('card').value};
}

function renderLinks() {
  const c = current();
  const {readable, opaque} = conditionLinks(c);
  $('readable').textContent = readable; $('readable').href = readable;
  $('opaque').textContent = opaque; $('opaque').href = opaque;
  const xr = conditionLinks(c, '/xr').opaque;
  $('opaque-xr').textContent = xr; $('opaque-xr').href = xr;
}

function renderQuick() {
  const rows = [
    ['SPACE · 布局 0', {arm: 'SPACE', layoutId: 0}],
    ['BODY · 布局 0', {arm: 'BODY', layoutId: 0}],
    ['STORY · 布局 0', {arm: 'STORY', layoutId: 0}],
    ['验收：SPACE · 布局 24（A0 在右上）', {arm: 'SPACE', layoutId: 24}],
    ['评估模式：STORY · 布局 0 · 卡片延后', {arm: 'STORY', layoutId: 0, card: 'deferred'}]
  ];
  const body = $('quick').querySelector('tbody');
  body.replaceChildren();
  for (const [label, c] of rows) {
    const {readable, opaque} = conditionLinks(c);
    const tr = el('tr');
    const code = el('td'); code.append(link(opaque));
    const read = el('td'); read.append(link(readable));
    tr.append(el('td', '', label), read, code);
    body.append(tr);
  }
}

function room(name, tiles, markId) {
  const box = el('figure', 'room');
  box.append(el('figcaption', '', name));
  const grid = el('div', 'grid');
  tiles.forEach((id, slot) => {
    const cell = el('div', 'cell' + (id === markId ? ' mark' : ''));
    const pic = el('span', 'pic');
    scene.paint(pic, id);
    cell.append(pic, el('span', 'tag', `${SLOTS[slot]} · ${id} ${title[id]}`));
    grid.append(cell);
  });
  box.append(grid);
  return box;
}

function renderLayout() {
  const {layoutId} = current();
  const l = layoutFor(layoutId);
  $('rooms').replaceChildren(room('第一厅 A', l.A, 'A0'), room('第二厅 B', l.B, null));
  const sameSlot = l.B[l.A.indexOf('A0')];
  $('cue-targets').textContent = `A0 在第一厅${SLOTS[l.A.indexOf('A0')]}。规则中的提示相符目标：SPACE → ${sameSlot}（与 A0 同槽），BODY → B1，STORY → B2。` +
    `布局 ${layoutId} = A0 锚点 ${Math.floor(layoutId / 24)} × B 排列 ${layoutId % 24}。`;
}

function renderWalkForm() {
  const {layoutId} = current();
  const l = layoutFor(layoutId);
  const f = $('walk');
  const keep = f.querySelector('select')?.value;
  // Counts follow the picture, not the slot, so changing the layout keeps "zoomed A0 once" on A0.
  const counts = Object.fromEntries([...f.querySelectorAll('input')].map(i => [i.dataset.tile, Number(i.value) || 0]));
  f.replaceChildren();
  const sel = el('select');
  sel.id = 'savedA';
  for (const id of l.A) { const o = el('option', '', `${id} · ${SLOTS[l.A.indexOf(id)]}`); o.value = id; sel.append(o); }
  sel.value = l.A.includes(keep) ? keep : 'A0';
  const lab = el('label', '', '第一厅留下的画 ');
  lab.append(sel);
  f.append(lab);
  l.A.forEach((id, slot) => {
    const i = el('input');
    i.type = 'number'; i.min = '0'; i.max = '9'; i.step = '1';
    i.value = String(counts[id] ?? (id === 'A0' ? 1 : 0));
    i.dataset.tile = id;
    const lb = el('label', '', `放大 ${SLOTS[slot]}（${id}）次数 `);
    lb.append(i);
    f.append(lb);
  });
}

function renderWalk() {
  const {layoutId} = current();
  const version = $('rules').value;
  const rule = forecastWith(version);
  const {sameSlot, zoom, cueBonus} = RULE_PARAMS[version];
  const savedA = $('savedA').value;
  const openedA = [];
  for (const i of $('walk').querySelectorAll('input')) {
    const n = Math.max(0, Math.min(9, Number(i.value) || 0));
    for (let k = 0; k < n; k++) openedA.push(i.dataset.tile);
  }
  const body = $('result').querySelector('tbody');
  body.replaceChildren();
  const tops = [];
  for (const arm of ARMS) {
    const p = rule({arm, layoutId, savedA, openedA});
    tops.push(p);
    const tr = el('tr');
    tr.append(el('td', '', arm), el('td', '', p.cueTarget), el('td', '', p.behavior.top),
      el('td', p.context.top === p.cueTarget ? 'hit' : '', p.context.top),
      el('td', 'num', B_IDS.map(b => p.context.p[b].toFixed(3)).join(' · ')));
    body.append(tr);
  }
  // context adds a bonus only to the cue target, so context.top is either behavior.top or the cue target.
  const notes = ARMS.map((arm, i) => {
    const p = tops[i];
    if (p.context.top !== p.behavior.top) return `${arm}：导览加分把答案从 ${p.behavior.top} 改到提示目标 ${p.cueTarget}，两条规则可区分`;
    if (p.context.top === p.cueTarget) return `${arm}：两条规则都给 ${p.cueTarget}，且它就是提示目标，这组输入无法区分“跟随提示”与“同槽延续”`;
    return `${arm}：导览加分（${cueBonus}）没有压过同槽与放大分数，情境规则退化为只看行为的规则（${p.behavior.top}）`;
  });
  const ceiling = sameSlot + zoom;
  const scope = cueBonus > ceiling
    ? `${version}：导览加分 ${cueBonus} 大于任何画格能从动作得到的最高分 ${ceiling}，所以情境规则的首选对任何输入都是提示目标，只由组别和布局决定（首选相当于 docs/02 的 MG），动作只改变 softmax 数值。`
    : `${version}：导览加分 ${cueBonus} 不超过动作最高分 ${ceiling}，情境规则会被认真看 A0 的行为压过。`;
  $('audit').textContent = `${scope} ${notes.join('；')}。见 HANDOFF.md 的“规则审计”。`;
}

function renderAll() { renderLinks(); renderLayout(); renderWalkForm(); renderWalk(); }

$('cond').addEventListener('input', renderAll);
$('walk').addEventListener('input', renderWalk);
$('rules').addEventListener('change', renderWalk);
renderQuick();
renderAll();
