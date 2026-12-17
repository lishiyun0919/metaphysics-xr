// Prototype stimuli only. Coordinates are CSS atlas cells, not coordinates in Palazzo Poggi.
export const ASSET_VERSION = 'illustration-01';
export const ATLAS = new URL('../assets/odyssey-atlas.png', import.meta.url).href;
export const TILES = Object.freeze([
  ['A0','持布的青年','青年举起白布，侧身回望。'],
  ['A1','装风的袋子','戴冠人物交出一只系紧的皮袋。'],
  ['A2','洞口','两人和羊群走到岩洞边。'],
  ['A3','海上的白马','海神身旁的白马踏出浪花。'],
  ['B0','沉思','一人手托面颊，低头沉思。'],
  ['B1','拉绳','船上的人扭身抬臂，拉住粗绳。'],
  ['B2','递出白纱','海面上，一人向另一人递出白纱。'],
  ['B3','抵达宫殿','来客在戴冠的国王身前跪下。']
].map(([id,title,description],i) => Object.freeze({
  id, title, description, col: i%4, row: Math.floor(i/4)
})));
export const ARMS = Object.freeze(['SPACE','BODY','STORY']);
export const LEAD = '请看举起白布的青年。';
export const GUIDES = Object.freeze({
  SPACE:'沿着画框的两条边，找到它们相遇的地方。青年在拱顶的哪个角落？',
  BODY:'想象你接过他手里的白布。你的肩膀会怎样转，手臂又会伸向哪里？',
  STORY:'风没有形状。想一想，如果抽走他手里的白布，你还会知道风来过吗？'
});
export const CHOICE = '如果只能带走一个画面，你想留下哪一个？';
export const SLOTS = Object.freeze(['左上','右上','左下','右下']);
export function atlasStyle(id) {
  const tile = TILES.find(t => t.id===id);
  if (!tile) throw new RangeError('Unknown tile');
  return {backgroundImage:'url("'+ATLAS+'")',backgroundSize:'400% 200%',
    backgroundRepeat:'no-repeat',backgroundPosition:(tile.col*100/3)+'% '+(tile.row*100)+'%'};
}
