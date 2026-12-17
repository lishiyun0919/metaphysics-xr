// Room view for the illustration atlas: a vault seen from directly below, four equal compartments in
// slot order 左上, 右上, 左下, 右下 (the order of layout.A / layout.B in core/volta.mjs).
//
// Contract shared with any future room view (real scan crops, WebGL or WebXR hotspots):
//   load(tiles)        tiles in slot order; paints them. Room B must be loaded only after trial.enterB().
//   clear()            remove every picture
//   setMode(mode)      'locked' | 'cue' | 'look' | 'choose'   (only look/choose accept activation)
//   setCue(slot|null)  the single, arm-independent highlight used during the first-room cue
//   cellRect(slot)     screen rectangle, for the zoom transition
//   focusSlot(slot)    return keyboard focus after a dialog closes
//   onActivate(slot, mode) is called for a visitor's own click, tap, Enter or Space. Nothing else
//   may call it: programmatic focus or display never counts as an inspection.
import {SLOTS} from '../../core/stimuli.mjs';

export function createVaultView({vault, scene, labelFor, onActivate}) {
  let mode = 'locked';
  let tiles = [null, null, null, null];
  const cells = SLOTS.map((name, slot) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'cell';
    b.dataset.slot = String(slot);
    const pic = document.createElement('span');
    pic.className = 'pic';
    pic.setAttribute('aria-hidden', 'true');
    const keep = document.createElement('span');
    keep.className = 'cell-keep';
    keep.setAttribute('aria-hidden', 'true');
    keep.textContent = '留下';
    b.append(pic, keep);
    b.addEventListener('click', () => {
      if ((mode === 'look' || mode === 'choose') && tiles[slot]) onActivate(slot, mode);
    });
    vault.append(b);
    return {b, pic};
  });
  const rosette = document.createElement('span');
  rosette.className = 'rosette';
  rosette.setAttribute('aria-hidden', 'true');
  vault.append(rosette);

  // Arrow keys move between compartments spatially; Tab order stays 左上 → 右下.
  vault.addEventListener('keydown', e => {
    const slot = Number(document.activeElement?.dataset?.slot);
    if (!Number.isInteger(slot) || !vault.contains(document.activeElement)) return;
    const next = {ArrowRight: slot % 2 === 0 ? slot + 1 : slot, ArrowLeft: slot % 2 === 1 ? slot - 1 : slot,
      ArrowDown: slot < 2 ? slot + 2 : slot, ArrowUp: slot >= 2 ? slot - 2 : slot}[e.key];
    if (next === undefined) return;
    e.preventDefault();
    cells[next].b.focus();
  });

  function refresh() {
    const active = mode === 'look' || mode === 'choose';
    cells.forEach(({b}, slot) => {
      const id = tiles[slot];
      b.disabled = !active || !id;
      const verb = mode === 'choose' ? '留下' : '放大';
      b.setAttribute('aria-label', id ? `${verb}${SLOTS[slot]}这一幅：${labelFor(id)}` : `${SLOTS[slot]}，空`);
    });
    vault.dataset.mode = mode;
  }
  refresh();

  return {
    load(list) {
      if (!Array.isArray(list) || list.length !== 4) throw new RangeError('Four tiles in slot order');
      tiles = [...list];
      cells.forEach(({pic}, i) => scene.paint(pic, tiles[i]));
      refresh();
    },
    clear() {
      tiles = [null, null, null, null];
      cells.forEach(({pic, b}) => { scene.clear(pic); b.classList.remove('is-cue'); });
      vault.classList.remove('is-cueing');
      refresh();
    },
    setMode(next) { mode = next; refresh(); },
    get mode() { return mode; },
    setCue(slot) {
      cells.forEach(({b}, i) => b.classList.toggle('is-cue', i === slot));
      vault.classList.toggle('is-cueing', slot !== null && slot !== undefined);
    },
    cellRect(slot) { return cells[slot].b.getBoundingClientRect(); },
    focusSlot(slot) { if (!cells[slot].b.disabled) cells[slot].b.focus({preventScroll: true}); },
    tileAt(slot) { return tiles[slot]; }
  };
}
