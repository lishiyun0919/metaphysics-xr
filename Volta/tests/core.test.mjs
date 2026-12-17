import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {ARMS,ATLAS,TILES,atlasStyle} from '../core/stimuli.mjs';
import {layoutFor,createTrial,forecast,B_IDS} from '../core/volta.mjs';

test('Atlas and cue inventory',()=>{
  const png=readFileSync(new URL(ATLAS));
  assert.equal(png.toString('ascii',1,4),'PNG');assert.equal(png.readUInt32BE(16),1774);
  assert.equal(png.readUInt32BE(20),887);
  assert.equal(new Set(TILES.map(t=>atlasStyle(t.id).backgroundPosition)).size,8);
  assert.throws(()=>atlasStyle('X'));
  assert.deepEqual(ARMS,['SPACE','BODY','STORY']);
});
test('96 layouts cover every B order within every A0 anchor',()=>{
  for(let corner=0;corner<4;corner++){
    const seen = new Set(), counts=[0,0,0,0];
    for(let i=0;i<24;i++){
      const l=layoutFor(corner*24+i);
      assert.equal(l.A[corner],'A0');
      seen.add(l.B.join(''));counts[B_IDS.indexOf(l.B[corner])]++;
    }
    assert.equal(seen.size,24);assert.deepEqual(counts,[6,6,6,6]);
  }
  for(const x of [-1,96,0.5])assert.throws(()=>layoutFor(x));
});
test('No forecast reveal before choice. No event after completion. Export keeps collection even on decline.',()=>{
  const t=createTrial({arm:'SPACE',layoutId:0});
  assert.throws(()=>t.enterB());assert.throws(()=>t.reveal());t.startA();
  assert.throws(()=>t.inspect('B2'));t.inspect('A0');t.seal('A0');
  assert.throws(()=>t.exportDemo());assert.throws(()=>t.seal('A3'));
  t.enterB();assert.throws(()=>t.reveal());assert.throws(()=>t.chooseB('A0'));
  t.inspect('B3');t.chooseB('B3');assert.throws(()=>t.chooseB('B0'));
  const r=t.reveal();assert.equal(r.prediction.context.top,'B0');
  assert.notEqual(r.savedB,r.prediction.context.top);
  assert.throws(()=>{r.prediction.context.top='B3'});
  assert.throws(()=>t.decide('allow'));t.showGuide();t.decide('decline');
  const log=t.exportDemo();assert.equal(log.savedB,'B3');assert.equal(log.permission,'decline');
  assert.throws(()=>t.decide('allow'));assert.throws(()=>t.inspect('B2'));
  assert.deepEqual(log.events.map(e=>e.kind),['cue_shown','room_open','inspect','save',
    'forecast_locked','room_open','inspect','save','forecast_shown','guide_shown','choice_use']);
  assert.equal(log.mode,'demo');assert.equal(log.prediction.learned,false);
});
test('Exhaustive branch check • 3 arms × 96 layouts × 4 A choices × 4 B choices',()=>{
  let n=0;
  for(let layoutId=0;layoutId<96;layoutId++)for(const a of layoutFor(layoutId).A){
    let baseline;
    for(const arm of ARMS){
      const lock=forecast({arm,layoutId,savedA:a,openedA:['A1',a]});
      baseline??=lock.behavior;assert.deepEqual(lock.behavior,baseline);
      for(const rule of [lock.behavior,lock.context]){
        assert.ok(Math.abs(Object.values(rule.p).reduce((a,b)=>a+b)-1)<1e-10);
        assert.ok(Object.values(rule.p).every(x=>x>0 && x<1));
      }
      for(const b of B_IDS){
        const t=createTrial({arm,layoutId});t.startA();t.inspect('A1');t.inspect(a);t.seal(a);
        t.enterB();t.inspect(b);t.chooseB(b);assert.deepEqual(t.reveal().prediction,lock);
        t.showGuide();t.decide(['allow','decline','later'][n%3]);const d=t.exportDemo();
        assert.equal(d.flags.sameAnchorSlot,d.layout.B.indexOf(b)===d.layout.A.indexOf('A0'));
        assert.equal(d.flags.pose,b==='B1');assert.equal(d.flags.veil,b==='B2');
        assert.ok(d.events.every((e,i)=>e.seq===i+1 && (!i||e.ms>=d.events[i-1].ms)));
        n++;
      }
    }
  }
  assert.equal(n,4608);
});
