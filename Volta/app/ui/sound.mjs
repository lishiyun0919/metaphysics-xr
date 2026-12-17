// Sound is optional and off by default. Captions always carry the cue, so the experience completes
// with no audio at all. Speech uses LOCAL voices only (voice.localService === true): no network TTS.
// Formal studies need one recorded voice for all participants; synthesis voices differ by machine.
export function createSound({onVoiceChange = () => {}} = {}) {
  const synth = typeof window !== 'undefined' && 'speechSynthesis' in window ? window.speechSynthesis : null;
  let enabled = false, voice = null, ctx = null, ambient = null;

  function pickVoice() {
    if (!synth) return null;
    let voices = [];
    try { voices = synth.getVoices(); } catch { return null; }
    const local = voices.filter(v => v.localService && /^zh/i.test(v.lang));
    return local.find(v => /^zh[-_]CN/i.test(v.lang)) || local[0] || null;
  }
  voice = pickVoice();
  if (synth && typeof synth.addEventListener === 'function') {
    synth.addEventListener('voiceschanged', () => { voice = pickVoice(); onVoiceChange(!!voice); });
  }

  function audioContext() {
    if (ctx) return ctx;
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return null;
    try { ctx = new AC(); } catch { ctx = null; }
    return ctx;
  }

  // A quiet, slowly breathing room tone: looped brown noise through a drifting low-pass filter.
  // Identical in every room and condition; it carries no guidance.
  function startAmbient() {
    const ac = audioContext();
    if (!ac || ambient) return;
    if (ac.state === 'suspended') ac.resume().catch(() => {});
    const seconds = 6, fade = Math.floor(ac.sampleRate * 0.5);
    const len = Math.floor(ac.sampleRate * seconds), raw = new Float32Array(len + fade);
    let last = 0;
    for (let i = 0; i < raw.length; i++) { last = (last + 0.02 * (Math.random() * 2 - 1)) / 1.02; raw[i] = last * 3.2; }
    const buf = ac.createBuffer(1, len, ac.sampleRate), data = buf.getChannelData(0);
    for (let i = 0; i < len; i++) data[i] = raw[i];
    for (let i = 0; i < fade; i++) { const t = i / fade; data[i] = raw[i] * t + raw[len + i] * (1 - t); } // seamless loop
    const src = ac.createBufferSource(); src.buffer = buf; src.loop = true;
    const lp = ac.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 380; lp.Q.value = 0.4;
    const lfo = ac.createOscillator(); lfo.frequency.value = 0.045;
    const depth = ac.createGain(); depth.gain.value = 110;
    lfo.connect(depth).connect(lp.frequency);
    const gain = ac.createGain();
    gain.gain.setValueAtTime(0.0001, ac.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.05, ac.currentTime + 3);
    src.connect(lp).connect(gain).connect(ac.destination);
    src.start(); lfo.start();
    ambient = {src, lfo, gain};
  }
  function stopAmbient() {
    if (!ambient || !ctx) return;
    const {src, lfo, gain} = ambient; ambient = null;
    const t = ctx.currentTime;
    gain.gain.cancelScheduledValues(t); gain.gain.setValueAtTime(Math.max(gain.gain.value, 0.0001), t);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.6);
    src.stop(t + 0.7); lfo.stop(t + 0.7);
  }

  return {
    get enabled() { return enabled; },
    get voiceAvailable() { return !!voice; },
    get speechSupported() { return !!synth; },
    setEnabled(on) {
      enabled = !!on;
      if (enabled) startAmbient(); else { stopAmbient(); this.stopSpeech(); }
    },
    /** @returns {'spoken'|'off'|'unavailable'} what actually happened, for the record */
    speak(text) {
      if (!enabled) return 'off';
      if (!synth || !voice) return 'unavailable';
      try {
        synth.cancel();
        const u = new SpeechSynthesisUtterance(text);
        u.voice = voice; u.lang = voice.lang; u.rate = 0.92; u.pitch = 1;
        synth.speak(u);
        return 'spoken';
      } catch { return 'unavailable'; }
    },
    stopSpeech() { try { synth?.cancel(); } catch { /* ignore */ } },
    /** Soft bell. 'keep' is identical in both rooms; 'open' marks unsealing the card. */
    chime(kind = 'keep') {
      if (!enabled) return;
      const ac = audioContext();
      if (!ac) return;
      const t = ac.currentTime + 0.02;
      const partials = kind === 'open' ? [[659.25, 0.05], [987.77, 0.025], [1318.5, 0.012]]
                                       : [[523.25, 0.05], [783.99, 0.024], [1046.5, 0.01]];
      for (const [f, peak] of partials) {
        const o = ac.createOscillator(), g = ac.createGain();
        o.type = 'sine'; o.frequency.value = f;
        g.gain.setValueAtTime(0.0001, t);
        g.gain.exponentialRampToValueAtTime(peak, t + 0.015);
        g.gain.exponentialRampToValueAtTime(0.0001, t + 2.8);
        o.connect(g).connect(ac.destination); o.start(t); o.stop(t + 2.9);
      }
    },
    destroy() { this.setEnabled(false); }
  };
}
