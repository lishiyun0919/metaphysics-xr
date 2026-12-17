// Condition assignment for the participant page. DEMO ONLY.
//
// Researchers reproduce a condition with a readable link
//   /?arm=STORY&layout=0              (card defaults to "threshold")
//   /?arm=BODY&layout=24&card=deferred
// or with the equivalent opaque code /?c=XXX, which carries the same information without
// spelling out the arm. After loading, the page rewrites its address to the opaque form so the
// participant does not see the arm name in the address bar.
//
// Without arm/layout the page draws both with crypto.getRandomValues. That is a demo draw, not
// balanced allocation: formal studies must allocate outside the page (docs/02_Study.md).
import {ARMS} from '../core/stimuli.mjs';

export const CARD_MODES = Object.freeze(['threshold', 'deferred']);
export const LAYOUT_COUNT = 96;
export const KNOWN_PARAMS = Object.freeze(['arm', 'layout', 'card', 'c']);

const N = ARMS.length * LAYOUT_COUNT * CARD_MODES.length;   // 576 conditions
const ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';          // Crockford base32: no I, L, O, U
const MUL = 173, ADD = 59;                                    // gcd(173, 576) = 1, so x -> (x*MUL+ADD) mod N is a bijection
const INV = modInverse(MUL, N);

function modInverse(a, m) {
  let [r0, r1, s0, s1] = [a % m, m, 1, 0];
  while (r1) { const q = Math.floor(r0 / r1); [r0, r1] = [r1, r0 - q * r1]; [s0, s1] = [s1, s0 - q * s1]; }
  if (r0 !== 1) throw new Error('not invertible');
  return ((s0 % m) + m) % m;
}
const checkDigit = (d1, d0) => (d1 * 7 + d0 * 3 + 11) % 32;

export function isValidCondition({arm, layoutId, card}) {
  return ARMS.includes(arm) && CARD_MODES.includes(card) &&
    Number.isInteger(layoutId) && layoutId >= 0 && layoutId < LAYOUT_COUNT;
}

export function encodeCondition({arm, layoutId, card = 'threshold'}) {
  if (!isValidCondition({arm, layoutId, card})) throw new RangeError('Invalid condition');
  const index = (ARMS.indexOf(arm) * LAYOUT_COUNT + layoutId) * CARD_MODES.length + CARD_MODES.indexOf(card);
  const x = (index * MUL + ADD) % N;
  const d1 = Math.floor(x / 32), d0 = x % 32;
  return ALPHABET[d1] + ALPHABET[d0] + ALPHABET[checkDigit(d1, d0)];
}

export function decodeCondition(code) {
  if (typeof code !== 'string' || !/^[0-9a-z]{3}$/i.test(code)) throw new RangeError('Code must be 3 characters');
  const s = code.toUpperCase().replace(/O/g, '0').replace(/[IL]/g, '1');
  const [d1, d0, c] = [...s].map(ch => ALPHABET.indexOf(ch));
  if (d1 < 0 || d0 < 0 || c < 0 || checkDigit(d1, d0) !== c) throw new RangeError('Code checksum failed');
  const x = d1 * 32 + d0;
  if (x >= N) throw new RangeError('Code out of range');
  const index = (((x - ADD) % N + N) % N) * INV % N;
  const card = CARD_MODES[index % CARD_MODES.length];
  const rest = Math.floor(index / CARD_MODES.length);
  return {arm: ARMS[Math.floor(rest / LAYOUT_COUNT)], layoutId: rest % LAYOUT_COUNT, card};
}

/** Uniform integer in [0, n) from the platform CSPRNG (rejection sampling, no modulo bias). */
export function cryptoRandomInt(n, cryptoImpl = globalThis.crypto) {
  if (!Number.isInteger(n) || n < 1 || n > 2 ** 32) throw new RangeError('n');
  const limit = Math.floor(2 ** 32 / n) * n, buf = new Uint32Array(1);
  do cryptoImpl.getRandomValues(buf); while (buf[0] >= limit);
  return buf[0] % n;
}

/**
 * Parse a location.search string. Never silently falls back to random assignment when the
 * researcher wrote something: any unknown, duplicated or invalid parameter is an error.
 * @returns {{ok:true, arm, layoutId, card, assignment:'url'|'code'|'random'} | {ok:false, error:string}}
 */
export function parseCondition(search, randomInt = cryptoRandomInt) {
  const q = new URLSearchParams(search);
  const fail = error => ({ok: false, error});
  for (const key of new Set(q.keys())) {
    if (!KNOWN_PARAMS.includes(key)) return fail(`无法识别的参数“${key}”。可用参数：arm、layout、card 或 c。`);
    if (q.getAll(key).length > 1) return fail(`参数“${key}”出现了不止一次。`);
  }
  if (q.has('c')) {
    if (q.has('arm') || q.has('layout') || q.has('card')) return fail('条件码 c 不能与 arm、layout、card 同时使用。');
    try { return {ok: true, ...decodeCondition(q.get('c')), assignment: 'code'}; }
    catch { return fail(`条件码“${q.get('c')}”无效。`); }
  }
  let card = 'threshold';
  if (q.has('card')) {
    card = q.get('card').toLowerCase();
    if (!CARD_MODES.includes(card)) return fail(`card 只能是 threshold 或 deferred，收到“${q.get('card')}”。`);
  }
  if (q.has('arm') !== q.has('layout')) return fail('arm 与 layout 需要同时提供。');
  if (q.has('arm')) {
    const arm = q.get('arm').toUpperCase();
    if (!ARMS.includes(arm)) return fail(`arm 只能是 ${ARMS.join('、')}，收到“${q.get('arm')}”。`);
    const raw = q.get('layout');
    if (!/^\d{1,2}$/.test(raw) || Number(raw) >= LAYOUT_COUNT) return fail(`layout 需要是 0–95 的整数，收到“${raw}”。`);
    return {ok: true, arm, layoutId: Number(raw), card, assignment: 'url'};
  }
  return {ok: true, arm: ARMS[randomInt(ARMS.length)], layoutId: randomInt(LAYOUT_COUNT), card, assignment: 'random'};
}

/** Links for the researcher page. */
export function conditionLinks({arm, layoutId, card = 'threshold'}, base = '/') {
  const readable = new URLSearchParams({arm, layout: String(layoutId)});
  if (card !== 'threshold') readable.set('card', card);
  return {readable: `${base}?${readable}`, opaque: `${base}?c=${encodeCondition({arm, layoutId, card})}`};
}
