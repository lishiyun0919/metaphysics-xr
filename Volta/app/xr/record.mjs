// The exported demo record of the VR page: the core record (core/volta.mjs exportDemo) plus an `app` section.
// Same fields as the browser page, plus `app.xr`, which says HOW the session ran — never what the body did.
// No head, hand or controller poses, no gaze or pointing direction, no hover or dwell times, no device
// identifiers: tests/xr-record.test.mjs fails if any such key appears.
export const XR_APP_VERSION = 'volta-xr-0.1.0';

export const MEDIA = Object.freeze({immersive: 'webxr-immersive-vr', preview: 'webxr-preview'});

export function buildXRRecord({core, condition, conditionCode, scene, timing, presentation, basisViewed, xr, copyVersion}) {
  if (!core || core.mode !== 'demo') throw new TypeError('A finished demo trial is required');
  if (!Object.values(MEDIA).includes(xr?.medium)) throw new RangeError('Unknown medium');
  const inputs = [...new Set(xr.inputs ?? [])].filter(x => x === 'controller' || x === 'hand').sort();
  const interruptions = (xr.interruptions ?? []).map(({phase, kind}) => ({phase: String(phase), kind: String(kind)}));
  return {
    ...core,
    app: {
      version: XR_APP_VERSION, copyVersion,
      scene: scene.id, sceneSynthetic: scene.synthetic,
      cardMode: condition.card, assignment: condition.assignment,
      conditionCode,
      timing: {cueMs: timing.cueMs, guideDelayMs: timing.guideDelayMs},
      presentation: {cueSpeech: presentation.cueSpeech, reducedMotion: presentation.reducedMotion},
      basisViewed: !!basisViewed,
      xr: {
        medium: xr.medium,
        layoutVersion: xr.layoutVersion,
        referenceSpace: xr.referenceSpace ?? null,
        inputs,
        sessions: xr.sessions ?? 0,
        interruptions
      },
      note: xr.medium === MEDIA.preview
        ? 'DEMO · VR page previewed on a flat screen by a researcher. Not participant data; never pool with research samples or with headset sessions.'
        : 'DEMO · software rehearsal output from the VR page. Not participant data; never pool with research samples or with the browser page.'
    }
  };
}
