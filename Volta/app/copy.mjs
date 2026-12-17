// Participant-facing copy for the browser prototype. Stimulus text (cue sentences, the choice question,
// tile names) is NOT duplicated here: it is read from core/stimuli.mjs so the scripts stay frozen.
// Nothing in this file may name an arm, a hypothesis, a probability or the paper title.
import {TILES, SLOTS} from '../core/stimuli.mjs';

export const APP_VERSION = 'volta-app-0.3.0';     // 0.2.0: sealed forecast uses illustrative-rules-02; 0.3.0: one reveal question
export const COPY_VERSION = 'copy-zh-03';         // 02: basis panel explains the rule used; 03: same neutral question after hit and miss

export const TILE = Object.freeze(Object.fromEntries(TILES.map(t => [t.id, t])));
export const slotName = slot => SLOTS[slot];

// Natural noun phrases for the reveal sentences (after both choices, so no priming concern).
const PHRASE = Object.freeze({
  B0: '沉思的人', B1: '拉绳的人', B2: '递出白纱的画', B3: '抵达宫殿的画'
});
export const phrase = id => PHRASE[id] ?? `「${TILE[id].title}」`;

// Reveal lines may wrap only after a comma, semicolon, colon, full stop or question mark, never inside a phrase
// (Chinese text can otherwise break between any two characters). The pieces join back to the exact string.
const PHRASE_RE = /[^，；：。？]*[，；：。？]|[^，；：。？]+$/g;
export const splitPhrases = text => text.match(PHRASE_RE) ?? [];

// The question after the guess layer is the same whether or not the card matched (researchers' decision,
// 2026-12-17). copy-zh-02 asked a matched visitor about the guide's sentence and an unmatched one about their
// own reason; under rules-02 a match means the visitor followed the cue, so the two groups were steered toward
// different readings right before the permission choice (RQ3). The statements stay factual and parallel.
const GUESS_ASK = '看到这个猜测，你想到了什么？';

export const UI = Object.freeze({
  kicker: '设计样机 · AI 示意画 · 仅在本机运行',
  title: '下一次抬头',
  invitation: '穿过两间画厅，各带走一个画面。',
  enter: '进入',
  soundLabel: '声音：环境声与朗读提示',
  motionLabel: '减少动态效果',
  noVoice: '这台设备没有可用的本机中文声线，提示只以字幕呈现。',
  fineprint: ['画面由 AI 绘制，作研究示意，不是馆藏壁画、扫描或实景复原。',
    '不需要摄像头、麦克风或注册，也不上传任何内容。'],

  roomName: {A: '第一厅', B: '第二厅'},
  lookHint: '轻点任意一幅，放大细看。',
  chooseHint: '轻点你想留下的那一幅。',
  chooseStart: '选一幅带走',
  chooseCancel: '取消',
  zoomKeep: '留下这一幅',
  zoomBack: '返回全景',
  confirmTitle: '留下这一幅？',
  confirmBody: '确认后，这间画厅就结束了，不能再换。',
  confirmYes: '确认留下',
  confirmNo: '再看看',
  opened: '现在可以自由观看。',

  thresholdCard: '有一张卡片，等你看完再拆。',
  thresholdPlain: '第一厅的画已经留好。',
  thresholdGo: '进入第二厅',

  revealMark: '卡片',
  revealAsk: '拆开之前，先想一想：你为什么留下这一幅？不用写下来。',
  revealSealedNote: time => `这张卡片在你确认第一厅收藏时封好（开始后 ${time}）。`,
  unseal: '拆开卡片',
  layerName: {mine: '我留下的画', guess: '系统的猜测', said: '我听过的话'},
  mineLine: (a, b) => `第一厅，你留下了「${a}」；第二厅，你留下了「${b}」。`,
  nextGuess: '翻开下一层：系统的猜测',
  guessAsk: GUESS_ASK,
  hit: guess => `卡片里是${guess}，你留下的也是这一幅。${GUESS_ASK}`,
  miss: (guess, mine) => `卡片里是${guess}，你留下了${mine}。${GUESS_ASK}`,
  nextSaid: '翻开最后一层：我听过的话',
  saidLine: slot => `这是第一厅里你听到的话。它指向${slot}那一格。`,
  layerHelp: '三层可以随意叠合或移开：拖动卡片，轻点它，或用下面的按钮。',
  stackAll: '全部叠合',
  replay: '重听这句话',
  basisOpen: '查看猜测依据',

  guessHead: id => `系统的猜测：第二厅「${TILE[id].title}」`,
  guessMeta: (sealed, chosen) => `封存于 ${sealed}（你确认第一厅收藏时）· 第二厅选定于 ${chosen} · 规则演示，不是训练过的 AI`,
  mineCap: id => `你留下：${TILE[id].title}`,

  keepNote: '两次收藏会一直留在这张卡片上，与下面的回答无关。',
  useQuestion: '下次导览，可以用这次收藏为你推荐吗？',
  use: {allow: '可以', decline: '只收藏，不用于推荐', later: '以后再说'},
  useSubmit: '确定',
  useDone: {
    allow: '已记下：可以用这次收藏为你推荐。',
    decline: '已记下：只收藏，不用于推荐。',
    later: '已记下：以后再说。现在不会用于推荐。'
  },
  noProfile: '两幅画仍在你的卡片上。本样机不建立长期画像，关闭页面后不会留下任何内容。',
  exportBtn: '导出本地演示记录（JSON）',
  exportNote: '文件只保存在这台设备上，标记为 demo，不作研究样本。',
  exported: '已导出到这台设备。',
  restart: '重新开始',

  menuTitle: '选项',
  close: '关闭',
  restartTitle: '重新开始？',
  restartBody: '这一轮的两次收藏和卡片都会清空，不会保存。',
  restartYes: '清空并重新开始',
  restartNo: '取消',

  errorTitle: '这个链接的设置无法识别',
  errorBody: '请联系现场工作人员。',
});

export const BASIS = Object.freeze({
  title: '这张卡片是怎么写出来的',
  ruleNote: '这是手写规则的演示，不是训练过的 AI，也不代表对你兴趣的判断。',
  behaviorLabel: '只看你在第一厅的动作',
  contextLabel: '再加上导览说过的话',
  usedOnCard: '卡片上用的是这一条',
  same: '两条规则给出了同一个答案。',
  differ: '两条规则给出了不同的答案。',
  readHead: '它读了什么',
  readKept: slot => `你在第一厅留下的画：${slot}那一幅。`,
  readZoom: list => list.length ? `你主动放大过的画格：${list}。` : '你在第一厅没有放大任何一幅。',
  readGuide: title => `第一厅那句提示。规则把第二厅的「${title}」当作与提示相符的画面。`,
  notHead: '它没有读什么',
  notRead: ['你在第二厅的任何动作。卡片在你进入第二厅之前就封好了。',
    '眼动、身体姿态、声音、身份或设备信息。'],
  howHead: '怎么算',
  // Must stay true for the rule that sealed the card (prediction.version). A new predictor needs its own
  // explanation here, and ruleNote above must change if it is ever a learned model.
  how: version => ({
    'illustrative-rules-01': '与你留下的画位置相同的第二厅画格加分；你放大得越多的位置，再加一点；“再加上导览”的那条规则，还会给与提示相符的画面加分。最后取分数最高的一幅。',
    'illustrative-rules-02': '与你留下的画位置相同的第二厅画格加分；你放大得越多的位置，再加一点。“再加上导览”的那条规则，给与提示相符的画面加的分，比你的动作能带来的分都多，所以它总会选中导览指向的那一幅。'
  })[version] ?? '这张卡片由另一个版本的预测程序封存，它的算法需要另行说明。',
});

// ───────────────────────── VR page (app/xr.html) ─────────────────────────
// Same rules as above: nothing here may name an arm, a hypothesis, a probability or the paper title. Every
// sentence the two pages share (cue, question, reveal lines, permission question) is taken from UI, BASIS or
// core/stimuli.mjs, never retyped, so the two media cannot drift apart. Only instructions about the medium differ.
export const XR_COPY_VERSION = 'copy-xr-zh-01';
export const XR_UI = Object.freeze({
  kicker: '设计样机 · VR · AI 示意画 · 仅在本机运行',
  enterVR: '进入 VR',
  checking: '正在检查这台设备能否进入 VR……',
  ready: '戴好头显后按“进入 VR”。手柄或双手都可以使用。',
  unsupported: '这台设备或浏览器不能进入沉浸式 VR。请在 Meta Quest 3 的浏览器中打开这个页面。',
  insecure: '要进入 VR，这个页面必须通过 https 或本机地址（localhost）打开。请联系现场工作人员。',
  sessionError: '没能进入 VR，请再试一次。',
  preview: '在屏幕上预览（研究者检查用）',
  previewNote: '预览：拖动鼠标转头，单击选择。导出的记录会标明是预览，不与头显体验混用。',
  previewExit: '退出预览',
  inVR: '正在头显中体验。',
  paused: '体验暂停了。',
  pausedBody: '回到 VR 后会从刚才的地方接着进行，也可以重新开始。',
  resume: '回到 VR 继续',
  fineprint: [UI.fineprint[0],
    '不需要摄像头、麦克风或注册，也不上传任何内容。头部和手的动作只用来显示画面，不会被记录。'],

  startBody: '画在你的前上方。用手柄指向按钮，扣下扳机；也可以用手，捏合拇指和食指。',
  startGo: '开始',
  lookHint: '指向任意一幅，扣下扳机，近看。',
  chooseHint: '指向你想留下的那一幅，扣下扳机。',
  layerHelp: '指向一层扣下扳机，可以把它移开或叠回；按住扳机可以拖动。',
  options: '选项',
  sound: on => `声音：${on ? '开' : '关'}`,
  motion: on => `减少动态效果：${on ? '开' : '关'}`,
  leaveVR: '离开 VR',
  doneVR: '这一轮结束了。现在可以离开 VR，摘下头显。',
  exportInPage: '导出本地演示记录，要在离开 VR 后的页面上进行。',
});
