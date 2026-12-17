// Scripted QA actions only. This command never collects data or trains a model.
import {createTrial} from '../core/volta.mjs';
import {ARMS} from '../core/stimuli.mjs';
console.log('DEMO • scripted software check, not visitor data');
for(const arm of ARMS){
  const t = createTrial({arm, layoutId:0});
  console.log(arm, t.guide);
  t.startA();t.inspect('A0');t.inspect('A2');t.seal('A0');
  console.log('locked, phase =',t.phase);
  t.enterB();t.inspect('B2');t.chooseB('B2');t.reveal();t.showGuide();t.decide('decline');
  const {prediction,savedB,permission} = t.exportDemo();
  console.log({behavior:prediction.behavior.top,context:prediction.context.top,savedB,permission});
}
