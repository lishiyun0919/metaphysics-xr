#!/usr/bin/env node
// VOLTA · check exported demo records on their own (browser page or VR page), for example one pulled from a
// Meta Quest 3 after a pilot run:
//
//   node scripts/check-record.mjs exports/quest/volta-xr-demo-7VD-1a2b.json [more.json …]
//
// Every check is recomputed from the record itself with the same core, script and rules the pages use: the
// forecast must follow from the first room alone and be sealed before the second room opens. Nothing is sent
// anywhere. Exit code 0 when every record passes, 1 when any check fails, 2 for a usage error.
// The output is for researchers: it names the prediction and the choices, so never show it to a visitor.
import {readFile} from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {isDeepStrictEqual} from 'node:util';
import {layoutFor, forecastWith, RULE_PARAMS, B_IDS} from '../core/volta.mjs';
import {ARMS, LEAD, GUIDES, TILES} from '../core/stimuli.mjs';
import {encodeCondition, CARD_MODES, LAYOUT_COUNT} from '../app/condition.mjs';
import {TIMING} from '../app/timing.mjs';
import {MEDIA} from '../app/xr/record.mjs';

// Keys that would describe the body or the device (the list tests/e2e/xr.e2e.mjs uses). Scanned in `app` and in
// the events; the core's own fields are checked by name instead (its flags.pose means "kept B1", not a pose).
const BODY_KEY = /pose|position|orientation|quaternion|matrix|gaze|eye|head|ray|direction|point(er|ing)|hover|dwell|joint|finger|velocity|device|agent|serial|fingerprint|screen|viewport|locale|timezone/i;
const CORE_KEYS = ['version', 'mode', 'assetVersion', 'arm', 'guide', 'layoutId', 'layout', 'savedA', 'savedB',
  'prediction', 'permission', 'flags', 'events'];
const EVENT_KEYS = ['seq', 'ms', 'kind', 'room', 'tile', 'slot', 'arm', 'anchorSlot', 'ruleVersion', 'permission'];
// Sealed at the first-room confirmation, before the second room opens; revealed only after the second choice.
const ORDER = /^cue_shown room_open:A( inspect:A)* save:A forecast_locked room_open:B( inspect:B)* save:B forecast_shown guide_shown choice_use$/;
const CUE_TOLERANCE_MS = 30;
const PERMISSION = Object.freeze({allow: '可以', decline: '只收藏，不用于推荐', later: '以后再说'});
const CARD = Object.freeze({threshold: '门槛处出现卡片（默认）', deferred: '卡片延后（card=deferred）'});
const named = id => `${id} ${TILES.find(t => t.id === id)?.title ?? '?'}`;
const plain = x => JSON.parse(JSON.stringify(x));

export function checkRecord(rec) {
  const checks = [];
  // fn returns nothing (or true) when the check passes, or a sentence saying what is wrong.
  const check = (label, fn) => {
    let problem;
    try { problem = fn(); } catch (e) { problem = `无法检查（${e.message}）`; }
    checks.push(problem === undefined || problem === true ? {ok: true, label} : {ok: false, label, detail: String(problem)});
  };
  const ev = Array.isArray(rec?.events) ? rec.events : [];
  const kinds = ev.map(e => e?.kind + (e?.room ? `:${e.room}` : ''));
  const first = k => ev[kinds.indexOf(k)];
  const app = rec?.app && typeof rec.app === 'object' ? rec.app : null;
  const xr = app?.xr && typeof app.xr === 'object' ? app.xr : null;
  const isXR = !!xr || /^volta-xr-/.test(app?.version ?? '');

  check('演示记录（demo）', () => {
    if (!rec || typeof rec !== 'object') return '不是一份记录';
    if (rec.mode !== 'demo') return `mode 是 ${JSON.stringify(rec.mode)}，应为 "demo"`;
  });

  check('组别、布局与条件码一致', () => {
    if (!ARMS.includes(rec.arm)) return `未知的组别 ${JSON.stringify(rec.arm)}`;
    if (!Number.isInteger(rec.layoutId) || rec.layoutId < 0 || rec.layoutId >= LAYOUT_COUNT) return `布局编号 ${rec.layoutId} 不在 0–${LAYOUT_COUNT - 1} 之间`;
    if (!isDeepStrictEqual(rec.layout, plain(layoutFor(rec.layoutId)))) return '记录中的布局与布局编号不符';
    if (!app) return '缺少 app 部分';
    if (!CARD_MODES.includes(app.cardMode)) return `未知的卡片模式 ${JSON.stringify(app.cardMode)}`;
    const code = encodeCondition({arm: rec.arm, layoutId: rec.layoutId, card: app.cardMode});
    if (app.conditionCode !== code) return `条件码 ${app.conditionCode} 与组别、布局和卡片模式不符（应为 ${code}）`;
  });

  check('提示文本与冻结的脚本一致', () => {
    if (rec.guide !== LEAD + GUIDES[rec.arm]) return '提示文本与 core/stimuli.mjs 中这一组的脚本不同';
  });

  check('事件完整，时间不倒退', () => {
    if (!ev.length) return '没有事件';
    for (const [i, e] of ev.entries()) {
      if (!e || typeof e !== 'object') return `第 ${i + 1} 个事件不是对象`;
      const extra = Object.keys(e).filter(k => !EVENT_KEYS.includes(k));
      if (extra.length) return `第 ${i + 1} 个事件有多出的字段：${extra.join('、')}`;
      if (e.seq !== i + 1) return `第 ${i + 1} 个事件的序号是 ${e.seq}`;
      if (!Number.isInteger(e.ms) || e.ms < 0) return `第 ${i + 1} 个事件的时间无效`;
      if (i && e.ms < ev[i - 1].ms) return `第 ${i + 1} 个事件的时间早于前一个`;
    }
    if (ev[0].kind !== 'cue_shown') return '第一个事件不是 cue_shown';
    if (ev[0].arm !== rec.arm) return 'cue_shown 的组别与记录不符';
    if (ev[0].anchorSlot !== rec.layout.A.indexOf('A0')) return 'cue_shown 的画格与 A0 的位置不符';
  });

  check('先封存，后选择，再揭晓', () => {
    if (!ORDER.test(kinds.join(' '))) return `事件顺序是：${kinds.join(' → ')}`;
    if (first('forecast_locked').ruleVersion !== rec.prediction?.version) return 'forecast_locked 的规则版本与卡片上的预测不符';
  });

  check('收藏、放大和许可与事件一致', () => {
    const sA = first('save:A'), sB = first('save:B'), use = first('choice_use');
    if (!sA || !sB || !use) return '缺少收藏或许可事件';
    if (rec.savedA !== sA.tile || sA.slot !== rec.layout.A.indexOf(sA.tile)) return '第一厅的收藏与事件不符';
    if (rec.savedB !== sB.tile || sB.slot !== rec.layout.B.indexOf(sB.tile)) return '第二厅的收藏与事件不符';
    for (const e of ev.filter(x => x.kind === 'inspect')) {
      const slot = rec.layout[e.room]?.indexOf(e.tile) ?? -1;
      if (slot < 0 || e.slot !== slot) return `放大事件 ${e.tile} 不在第${e.room === 'A' ? '一' : '二'}厅的这个画格`;
    }
    if (!Object.hasOwn(PERMISSION, rec.permission) || use.permission !== rec.permission) return '推荐许可与事件不符';
    const flags = {sameAnchorSlot: rec.layout.B.indexOf(rec.savedB) === rec.layout.A.indexOf('A0'),
      pose: rec.savedB === 'B1', veil: rec.savedB === 'B2'};
    if (!isDeepStrictEqual(rec.flags, flags)) return 'flags 与第二厅的收藏不符';
  });

  check('预测只由第一厅的行为算出', () => {
    const p = rec.prediction;
    if (!p || typeof p !== 'object') return '缺少预测';
    if (!Object.hasOwn(RULE_PARAMS, p.version)) return `未知的规则版本 ${JSON.stringify(p.version)}`;
    const openedA = ev.filter(e => e.kind === 'inspect' && e.room === 'A').map(e => e.tile);
    const want = forecastWith(p.version)({arm: rec.arm, layoutId: rec.layoutId, savedA: rec.savedA, openedA});
    if (!isDeepStrictEqual(Object.keys(p).sort(), Object.keys(want).sort())) return '预测的字段与规则的输出不同';
    for (const k of ['version', 'learned', 'cueTarget']) {
      if (p[k] !== want[k]) return `${k} 是 ${JSON.stringify(p[k])}，按第一厅复算应为 ${JSON.stringify(want[k])}`;
    }
    for (const rule of ['behavior', 'context']) {
      if (p[rule]?.top !== want[rule].top) return `${rule}.top 是 ${p[rule]?.top}，按第一厅复算应为 ${want[rule].top}`;
      for (const b of Object.keys(want[rule].p)) {
        if (!(Math.abs(p[rule].p?.[b] - want[rule].p[b]) < 1e-12)) return `${rule}.p.${b} 与复算不符`;
      }
    }
  });

  check('提示没有被缩短', () => {
    const cue = first('cue_shown'), roomA = first('room_open:A');
    if (!cue || !roomA) return '缺少提示或第一厅事件';
    if (app?.timing?.cueMs !== TIMING.cueMs) return `记录中的提示时长设定是 ${app?.timing?.cueMs} ms，当前代码是 ${TIMING.cueMs} ms`;
    const d = roomA.ms - cue.ms;
    if (d < TIMING.cueMs - CUE_TOLERANCE_MS) return `从提示开始到第一厅只有 ${(d / 1000).toFixed(2)} s，少于 ${TIMING.cueMs / 1000} s`;
  });

  check('没有身体或设备数据', () => {
    const extra = Object.keys(rec).filter(k => !CORE_KEYS.includes(k) && k !== 'app');
    if (extra.length) return `记录多出的字段：${extra.join('、')}`;
    const hits = [];
    const walk = (v, where) => {
      if (Array.isArray(v)) v.forEach((x, i) => walk(x, `${where}[${i}]`));
      else if (v && typeof v === 'object') {
        for (const [k, x] of Object.entries(v)) { if (BODY_KEY.test(k)) hits.push(`${where}.${k}`); walk(x, `${where}.${k}`); }
      }
    };
    walk(app, 'app');
    if (hits.length) return `发现：${hits.join('、')}`;
  });

  if (isXR) check('VR 会话信息完整', () => {
    if (!xr) return '缺少 app.xr';
    if (!Object.values(MEDIA).includes(xr.medium)) return `未知的媒介 ${JSON.stringify(xr.medium)}`;
    if (!Array.isArray(xr.inputs) || xr.inputs.some(x => x !== 'controller' && x !== 'hand')) return '输入方式只能是 controller 或 hand';
    const minSessions = xr.medium === MEDIA.immersive ? 1 : 0;
    if (!Number.isInteger(xr.sessions) || xr.sessions < minSessions) return `进入 VR 的次数是 ${xr.sessions}`;
    if (!Array.isArray(xr.interruptions) || xr.interruptions.some(i => !i || typeof i.phase !== 'string'
      || typeof i.kind !== 'string' || Object.keys(i).length !== 2)) return '中断记录的格式不对';
    if (xr.medium === MEDIA.immersive && typeof xr.referenceSpace !== 'string') return '缺少参考空间';
  });

  const p = rec?.prediction, cue = first('cue_shown'), roomA = first('room_open:A');
  const summary = {
    page: app?.version ?? '?', medium: xr?.medium ?? (isXR ? '?' : 'browser'),
    inputs: xr?.inputs ?? [], sessions: xr?.sessions ?? null, interruptions: xr?.interruptions ?? [],
    code: app?.conditionCode ?? '?', arm: rec?.arm, layoutId: rec?.layoutId, card: app?.cardMode,
    openedA: ev.filter(e => e?.kind === 'inspect' && e.room === 'A').map(e => e.tile),
    savedA: rec?.savedA, savedB: rec?.savedB, permission: rec?.permission,
    rule: p?.version, context: p?.context?.top, behavior: p?.behavior?.top,
    cueSeconds: cue && roomA ? (roomA.ms - cue.ms) / 1000 : null
  };
  return {ok: checks.every(c => c.ok), checks, summary};
}

// A few lines a researcher can read; the record itself stays as it is.
export function describe(name, {ok, checks, summary: s}) {
  const out = [name];
  if (s.medium === 'browser') out.push(`  页面 ${s.page} · 浏览器`);
  else {
    const where = s.medium === MEDIA.immersive ? '头显' : s.medium === MEDIA.preview ? '屏幕预览（不是头显记录，不与头显记录合并）' : s.medium;
    const breaks = s.interruptions.length ? `中断 ${s.interruptions.length} 次（${s.interruptions.map(i => `${i.phase} ${i.kind}`).join('；')}）` : '没有中断';
    out.push(`  页面 ${s.page} · ${where} · 输入 ${s.inputs.join('、') || '无'} · 进入 VR ${s.sessions ?? '?'} 次 · ${breaks}`);
  }
  out.push(`  条件 ${s.code}：${s.arm} · 布局 ${s.layoutId} · ${CARD[s.card] ?? s.card}`);
  out.push(`  第一厅：放大 ${s.openedA.map(named).join('、') || '无'} → 收藏 ${named(s.savedA)}`);
  out.push(`  第二厅：收藏 ${named(s.savedB)} · 推荐许可：${PERMISSION[s.permission] ?? s.permission}`);
  out.push(`  封存的预测（${s.rule}）：情境规则 ${named(s.context)} · 行为规则 ${named(s.behavior)}`);
  if (s.cueSeconds !== null) out.push(`  提示 ${s.cueSeconds.toFixed(2)} s（从提示开始到第一厅，含暂停）`);
  for (const c of checks) out.push(`  ${c.ok ? '✓' : '✗'} ${c.label}${c.ok ? '' : `：${c.detail}`}`);
  out.push(`  ${ok ? '全部通过' : '未通过'}（${checks.filter(c => c.ok).length}/${checks.length}）`);
  return out.join('\n');
}

async function main(files) {
  if (!files.length) {
    console.error('用法：node scripts/check-record.mjs 记录.json [更多记录.json]');
    return 2;
  }
  let failed = 0;
  for (const file of files) {
    let rec;
    try { rec = JSON.parse(await readFile(file, 'utf8')); } catch (e) {
      console.log(`${path.basename(file)}\n  ✗ 无法读取为 JSON（${e.message}）`);
      failed += 1;
      continue;
    }
    const result = checkRecord(rec);
    console.log(describe(path.basename(file), result));
    if (!result.ok) failed += 1;
  }
  if (files.length > 1) console.log(failed ? `${failed} 份记录未通过。` : `${files.length} 份记录全部通过。`);
  return failed ? 1 : 0;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = await main(process.argv.slice(2));
}
