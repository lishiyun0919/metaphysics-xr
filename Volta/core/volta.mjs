// Offline logic for a SOLO design rehearsal. No learned parameters, no participant database.
import { ARMS, ASSET_VERSION, GUIDES, LEAD } from './stimuli.mjs';
export const VERSION = 'volta-0.1.0';
export const B_IDS = Object.freeze(['B0','B1','B2','B3']);
const allOrders = xs => xs.length === 0 ? [[]] :
  xs.flatMap(x => allOrders(xs.filter(y => y!==x)).map(rest => [x,...rest]));
const orders = allOrders(B_IDS);
function freeze(o) {
  if (o && typeof o==='object' && !Object.isFrozen(o)) {
    Object.values(o).forEach(freeze);
    Object.freeze(o);
  }
  return o;
}
export function layoutFor(layoutId) {
  if (!Number.isInteger(layoutId) || layoutId<0 || layoutId>=96) throw new RangeError('layoutId 0..95');
  const anchor = Math.floor(layoutId/24);
  const a = Array.from({length:4}, (_,i) => 'A'+((4+i-anchor)%4));
  return freeze({A:a, B:[...orders[layoutId%24]]});
}
function ranked(scores) {
  const values = scores.map(s => Math.exp(s-Math.max(...scores)));
  const total = values.reduce((x,y)=>x+y,0);
  return {top: B_IDS[scores.indexOf(Math.max(...scores))],
          p: Object.fromEntries(B_IDS.map((x,i)=>[x,values[i]/total]))};
}
// Handcrafted, uncalibrated illustration only. Inputs deliberately omit ALL room-B actions.
export function forecast({arm, layoutId, savedA, openedA}) {
  const l = layoutFor(layoutId);
  if (!ARMS.includes(arm) || !l.A.includes(savedA) || !Array.isArray(openedA) ||
      !openedA.every(x=>l.A.includes(x))) throw new TypeError('Invalid first-room inputs');
  const prior = B_IDS.map(b => {
    const a = l.A[l.B.indexOf(b)];
    return (a===savedA ? 1 : 0) + 0.6*openedA.filter(x=>x===a).length/Math.max(1,openedA.length);
  });
  const cueTarget = {SPACE:l.B[l.A.indexOf('A0')],BODY:'B1',STORY:'B2'}[arm];
  return freeze({version:'illustrative-rules-01', learned:false, cueTarget,
    behavior:ranked(prior),
    context:ranked(prior.map((s,i)=>s+(B_IDS[i]===cueTarget ? 1.15 : 0)))});
}
// Rule versions. rules-01 is the frozen v0.1 illustration above (unchanged, and still createTrial's
// default so the v0.1 tests keep their meaning). rules-02 is the researchers' decision of 2026-12-17:
// same inputs, same behaviour rule, same cue targets; only the guide bonus of the context rule rises
// from 1.15 to 1.75. Because 1.75 exceeds the largest behaviour score any second-room picture can reach
// (1 + 0.6 = 1.6), the rules-02 context rule picks the cue target for EVERY first-room input: its top
// choice depends on arm and layout only (a guide-only rule, MG in docs/02_Study.md), and behaviour moves
// only its softmax values. Both are handcrafted and uncalibrated.
export const RULE_PARAMS = Object.freeze({
  'illustrative-rules-01': Object.freeze({sameSlot: 1, zoom: 0.6, cueBonus: 1.15}),
  'illustrative-rules-02': Object.freeze({sameSlot: 1, zoom: 0.6, cueBonus: 1.75})
});
// Generic form of the illustrative rules. forecastWith('illustrative-rules-01') reproduces forecast()
// exactly (tests/rules02.test.mjs checks this over every arm, layout and choice).
export function forecastWith(version) {
  const params = RULE_PARAMS[version];
  if (!params) throw new RangeError('Unknown rule version');
  return function ({arm, layoutId, savedA, openedA}) {
    const {cueTarget} = forecast({arm, layoutId, savedA, openedA});   // validates the first-room inputs
    const l = layoutFor(layoutId);
    const prior = B_IDS.map(b => {
      const a = l.A[l.B.indexOf(b)];
      return (a===savedA ? params.sameSlot : 0) + params.zoom*openedA.filter(x=>x===a).length/Math.max(1,openedA.length);
    });
    return freeze({version, learned:false, cueTarget,
      behavior:ranked(prior),
      context:ranked(prior.map((s,i)=>s+(B_IDS[i]===cueTarget ? params.cueBonus : 0)))});
  };
}
export const forecastRules02 = forecastWith('illustrative-rules-02');
// Predictor seam (app round 1). A future model replaces `predictor`; it is called exactly once, inside
// seal(), with a frozen snapshot of first-room inputs only, so it cannot see any room-B action.
// It must return {version, learned, behavior:{top,p}, context:{top,p}} with tops in B0..B3:
// behavior = behaviour-only model (MB), context = behaviour + guide record (MBG). Default is unchanged.
export function createTrial({arm,layoutId,now=()=>performance.now(),predictor=forecast}) {
  const layout=layoutFor(layoutId);
  if (!ARMS.includes(arm)) throw new TypeError('Use SPACE, BODY or STORY');
  if (typeof predictor!=='function') throw new TypeError('predictor must be a function');
  const guide=LEAD+GUIDES[arm], start=now(), events=[], openedA=[];
  let phase='cue', savedA=null, savedB=null, prediction=null, permission=null, last=0;
  function expect(want) { if (phase!==want) throw new Error('Expected '+want+', got '+phase); }
  function log(kind, fields={}) {
    last=Math.max(last,Math.round(now()-start));
    events.push(freeze({seq:events.length+1, ms:last, kind,...fields}));
  }
  function validate(room,tile) {
    expect(room);
    if(!layout[room].includes(tile)) throw new RangeError('Wrong room or unknown tile');
  }
  log('cue_shown',{arm,anchorSlot:layout.A.indexOf('A0')});
  return Object.freeze({
    get phase(){return phase}, get layout(){return layout}, get guide(){return guide},
    startA(){expect('cue');phase='A';log('room_open',{room:'A'});},
    inspect(tile){
      if(phase!=='A' && phase!=='B') throw new Error('Not exploring');
      validate(phase,tile);
      if(phase==='A') openedA.push(tile);
      log('inspect',{room:phase,tile,slot:layout[phase].indexOf(tile)});
    },
    seal(tile){
      validate('A',tile);
      // Compute first: a rejected predictor output leaves the trial untouched in room A.
      const locked=freeze(predictor(Object.freeze({arm,layoutId,savedA:tile,openedA:Object.freeze([...openedA])})));
      if(!locked || !B_IDS.includes(locked.behavior?.top) || !B_IDS.includes(locked.context?.top))
        throw new TypeError('Predictor must return behavior.top and context.top in B0..B3');
      savedA=tile;log('save',{room:'A',tile,slot:layout.A.indexOf(tile)});
      prediction=locked;
      phase='sealed';log('forecast_locked',{ruleVersion:prediction.version});
    },
    enterB(){expect('sealed');phase='B';log('room_open',{room:'B'});},
    chooseB(tile){
      validate('B',tile);savedB=tile;phase='chosen';
      log('save',{room:'B',tile,slot:layout.B.indexOf(tile)});
    },
    reveal(){
      expect('chosen');phase='reveal';log('forecast_shown');
      return freeze({savedA,savedB,prediction});
    },
    showGuide(){expect('reveal');phase='decision';log('guide_shown');return guide;},
    decide(choice){
      expect('decision');
      if(!['allow','decline','later'].includes(choice)) throw new RangeError('Invalid decision');
      permission=choice;phase='done';log('choice_use',{permission});
    },
    exportDemo(){
      expect('done');
      return freeze({version:VERSION,mode:'demo',assetVersion:ASSET_VERSION,
        arm,guide,layoutId,layout,savedA,savedB,prediction,permission,
        flags:{sameAnchorSlot:layout.B.indexOf(savedB)===layout.A.indexOf('A0'),
               pose:savedB==='B1',veil:savedB==='B2'},
        events:[...events]});
    }
  });
}
