// Scripted QA actions only. This command never collects data or trains a model.
import {createTrial, forecastRules02} from '../core/volta.mjs';
import {ARMS} from '../core/stimuli.mjs';
console.log('DEMO • scripted software check, not visitor data');
console.log('— illustrative-rules-01 (v0.1; createTrial default)');
for(const arm of ARMS){
  const t = createTrial({arm, layoutId:0});
  console.log(arm, t.guide);
  t.startA();t.inspect('A0');t.inspect('A2');t.seal('A0');
  console.log('locked, phase =',t.phase);
  t.enterB();t.inspect('B2');t.chooseB('B2');t.reveal();t.showGuide();t.decide('decline');
  const {prediction,savedB,permission} = t.exportDemo();
  console.log({behavior:prediction.behavior.top,context:prediction.context.top,savedB,permission});
}
// The same scripted actions with the rule the participant page seals since 2026-12-17.
console.log('— illustrative-rules-02 (participant page)');
for(const arm of ARMS){
  const t = createTrial({arm, layoutId:0, predictor:forecastRules02});
  t.startA();t.inspect('A0');t.inspect('A2');t.seal('A0');
  t.enterB();t.inspect('B2');t.chooseB('B2');t.reveal();t.showGuide();t.decide('decline');
  const {prediction,savedB,permission} = t.exportDemo();
  console.log(arm, {version:prediction.version,behavior:prediction.behavior.top,context:prediction.context.top,savedB,permission});
}
