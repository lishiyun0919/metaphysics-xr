// Scene adapter: how a tile ID becomes pixels. The trial state machine (core/volta.mjs) only ever speaks
// in tile IDs (A0..A3, B0..B3); every picture in the app is painted through this interface.
//
// Interface (keep it when swapping in real material):
//   id            string   which material set is on screen, exported with the record
//   assetVersion  string   version of the pictures, exported with the record
//   synthetic     boolean  true while pictures are AI illustrations, never museum material
//   paint(el, id)          paint tile `id` into a positioned element (used by rooms, zoom and card)
//   label(id)              accessible description of what the tile shows
//
// Replacing the atlas:
//   * High-resolution crops of a real scan: implement paint() with <img>/background crops per tile and
//     keep IDs stable. Re-run recognisability and salience pre-tests (docs/02_Study.md) first.
//   * 3D hotspots (WebGL / WebXR): implement a room view with the same contract as ui/vault.mjs
//     (load / setMode / setCue / focusTitle, onActivate(slot)) and keep this paint() for the card.
//     A real vault cannot be rearranged: such a scene must declare its fixed slot→tile mapping and
//     the core needs a fixed-layout trial instead of layoutFor()'s 96 permutations.
import {ASSET_VERSION, TILES, atlasStyle} from '../../core/stimuli.mjs';

export function createAtlasScene() {
  const byId = Object.fromEntries(TILES.map(t => [t.id, t]));
  return Object.freeze({
    id: 'atlas-2x4-illustration',
    assetVersion: ASSET_VERSION,
    synthetic: true,
    paint(el, id) {
      const s = atlasStyle(id);                     // throws on unknown IDs
      el.style.backgroundImage = s.backgroundImage;
      el.style.backgroundSize = s.backgroundSize;
      el.style.backgroundRepeat = s.backgroundRepeat;
      el.style.backgroundPosition = s.backgroundPosition;
      el.dataset.tile = id;
    },
    clear(el) {
      el.style.backgroundImage = '';
      delete el.dataset.tile;
    },
    label(id) { return byId[id].description; }
  });
}
