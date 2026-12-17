# 开发说明与验收

## 文件和素材

| 路径 | 用途 | 边界 |
| --- | --- | --- |
| `assets/odyssey-atlas.png` | 1774 × 887，4 列 × 2 行，按行编号 | AI 创作的故事示意画。不得标为馆藏、扫描纹理或真实壁画复原 |
| `reference/scan-preview.mp4` | 854 × 480，约 12.44 s，无声。开头可见书柜和局部拱顶，中段为去顶整体视图，末段为长桌与书柜 | 原有扫描动画的私有参考副本，不进入前端或公开仓库。无法由此定位两厅或测量画面质量 |
| `core/stimuli.mjs` | 中英文标识、中文脚本、画格名称与 CSS 裁切函数 | 画格 ID 不等于屏幕位置，更不等于扫描中的坐标 |
| `core/volta.mjs` | 试次状态、预测、匿名演示日志 | 本地可核查的规则。没有模型权重、服务端锁或长期存储 |
| `tests/core.test.mjs` | Node 内置测试，包含所有 4,608 条组合路径 | 代码覆盖与科研样本无关 |
| `scripts/rehearse.mjs` | 打印三组固定的机器走查 | 运行结果不得作为人类数据 |
| `scripts/serve.py` | 仅在 127.0.0.1 服务 app、assets、core 目录 | 入口 app/index.html 待开发。脚本和样式独立文件，不依赖 CDN |

`atlasStyle(id)` 传给正方形元素的 style 即可。八幅图按 A0 持布、A1 风袋、A2 洞口、A3 白马、B0 沉思、B1 拉绳、B2 白纱、B3 王宫排列。图块内部留约 1% 画框遮盖接缝。不要把坐标槽位固定等同于内容 ID。显示文本通过 textContent 设置。

## 最小接线示例

以下是演示流程，不要直接在加载页面时按此顺序自动执行。每个变更由对应的真实用户操作触发。创建试次应发生在 A 厅提示呈现时。

```js
import {createTrial} from '../core/volta.mjs';
import {atlasStyle} from '../core/stimuli.mjs';
const trial = createTrial({arm:'STORY', layoutId:0});
console.log(trial.guide, trial.layout.A, atlasStyle('A0'));
trial.startA();
trial.inspect('A0');       // 只记主动放大，可以多次
trial.seal('A0');          // 在 A 厅确认时同步封存两组预测
trial.enterB();            // 这里才渲染 trial.layout.B
trial.inspect('B2');
trial.chooseB('B2');       // 保存选择后先展示第一层
const card=trial.reveal(); // 第二层，首次允许读取预测
console.log(card.savedA, card.savedB, card.prediction.context.top);
const sentence=trial.showGuide(); // 第三层，首次展开
trial.decide('decline');   // 可选 allow、decline、later
const record=trial.exportDemo();  // 仅点击导出后才下载
```

每个试次阶段依次是 `cue → A → sealed → B → chosen → reveal → decision → done`。反复翻页只改变视图，不要再次提交已锁定的状态。重来销毁实例并停止语音。退出不默认导出。`layout.A` 和 `layout.B` 都按左上、右上、左下、右下排序。示例布局 0 使用图谱原顺序。布局 24 把 A0 移到右上。布局 48 与 72 分别将 A0 移到左下与右下。研究人员可通过 `?arm=STORY&layout=0` 指定条件。缺省可用 crypto.getRandomValues 选组和布局，校验参数取值，正式平衡分配另行管理。

### 规则的计算与边界

- 位置规则 behavior 给与第一厅收藏同槽的 B 图加 1 分，再为每个槽加 0.6 × 该槽主动放大次数占比。零次时占比为 0。
- 情境规则 context 复制上述分数，再对与提示相符的目标加 1.15 分。SPACE 指向 A0 同槽的 B 画，BODY 指向 B1，STORY 指向 B2。若并列，按 B0 至 B3 固定顺序选首位。分数经 softmax 归一化只为软件走查。不能称为校准概率或模型置信度。
- **规则版本（2026-12-17 研究者决定）**　参与者页面封存的是 `illustrative-rules-02`：其余计算与上面相同，只是情境规则的导览加分从 1.15 改为 1.75。任何一幅 B 画从动作能得到的最高分是 1 + 0.6 = 1.6，低于 1.75，所以 rules-02 的 context.top 对任何第一厅输入都是提示目标，只取决于组别和布局，首选相当于 docs/02 中的 MG；动作只改变 softmax 数值。rules-01（加分 1.15）原样保留在 core 中，仍是 `createTrial` 的默认值，用于 v0.1 测试和对照。在“先放大 A0 再收藏 A0”这条路径上，rules-01 给出 B0，与下表第 1、2 行不符，详见 HANDOFF.md 2026-12-17 的规则审计。softmax 要经过 Math.exp，不同 JavaScript 引擎的结果可能在最后一位不同；首选只由原始分数决定，各引擎一致。
- 默认卡片使用 context.top。可在第三层之后并排查看 behavior.top。两者允许同时出错。不能因观众实际选择改变显示的预测器。权重是任意的交互演示参数，需整体替换为独立验证的模型才能研究算法性能。
- 目前的不可变对象和事件序号只防止普通流程意外改写。正式研究需把预测版本、输入快照、输出、时序与数据导出链另行验证。不得声称实现了独立预注册或防篡改审计。

### 导出

`exportDemo()` 返回冻结的可序列化对象。`version / mode / assetVersion` 标记样机，`arm / guide / layoutId / layout` 记录条件，`savedA / savedB` 是最终确认，`prediction` 保存两种规则，`permission` 表示推荐选择。`flags` 三个布尔值允许重叠。`events` 内有递增 seq、从提示开始的相对毫秒 ms、事件 kind 及必要的目标和槽位。没有眼动、真实身体姿态、指针连续轨迹、有效停留时长或长期偏好。演示模式下载只在本机主动发生。不要自动记录身份、设备指纹或自由文本。

## 第一轮交付

1. 用原生 HTML、CSS、ES modules 完成 `app/index.html`、`app/main.mjs`、`app/style.css`。可拆分局部组件。沿用服务端 CSP，不加载网络脚本。先把故事做完整，再谈技术栈迁移。
2. 提供隐藏的研究者入口或 URL 参数、刷新后安全重置、静音、键盘支持、可读焦点、移动端全景与放大、减少动态选项。语音合成仅使用可用的本地声线，若不可用则保留字幕。正式音频需统一录制。不要在屏幕阅读器中暴露尚未开启的卡片。
3. 内容层以 tile ID 为接口。将来切换高分辨率局部或三维热点时，保留试次状态机，另建真实位置映射和可见性校验。真实穹顶不可随意重排，不能直接沿用示意图的 96 布局。
4. 新增至少一个浏览器端端到端测试，继承内核测试。在实际可用浏览器中检查下列场景并如实记录。无法启动时交付可重复运行的测试和准确错误，不可用 Node 测试替代 UI 通过记录。

下表的情境规则预期按 illustrative-rules-02 计算。

| 检查 | 预期 |
| --- | --- |
| STORY / 0，先主动放大 A0 再收藏 A0，第二厅选 B2 | 情境规则选 B2，位置规则选 B0，揭晓前没有结果提示 |
| BODY / 0，先主动放大 A0 再收藏 A0，第二厅选 B3 | 情境规则选 B1，页面允许落空，B3 保留 |
| SPACE / 24，第一厅看 A0 并选 A0，第二厅选 B1 | B1 同时命中位置和姿态，两个标签均为真 |
| 第一厅收藏非 A0，第二厅快速双击确认 | 允许自由选择，只提交一次，预测不重算 |
| 拒绝、暂缓、允许三种决定，重来并导出 | 收藏与推荐许可分别处理，导出仅在主动触发时发生，下一轮无上轮状态 |
| 390 × 844、1440 × 900，静音、无声线、键盘 | 无横向溢出，八幅图裁切不串格，隐藏内容不抢焦点 |

## 实景替换清单

确认模型格式、使用权限和视角，先对照《La Casa di Ulisse》第 132 页平面定位，再核对 65–99 页图版。为每个候选点登记房间、局部编号、网格或坐标、观察姿态、清晰度、可见范围、图像来源、复核人、授权场景。若只有一厅可用，可选两个独立视域做可行性演示，另行判断是否足够检验跨空间迁移。不要把同一图的两次展示宣称为两厅实证。
