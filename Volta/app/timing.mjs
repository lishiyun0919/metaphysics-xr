// Presentation timing shared by the browser page (app/main.mjs) and the VR page (app/xr/main.mjs).
// One constant for every arm and every medium: the cue is a fixed-length, identical presentation
// (docs/02_Study.md). Change it here only, and record the change in HANDOFF.md.
export const TIMING = Object.freeze({cueMs: 11000, guideDelayMs: 1200, cueFadeMs: 700, lookUpMs: 2400, settleMs: 450,
  layerBeatMs: 800});
