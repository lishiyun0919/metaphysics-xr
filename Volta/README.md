# VOLTA　下一次抬头
### Did You Predict My Curiosity, or Did You Create It?

**Claude Code 交接包 · 2026 年 12 月 16 日 · v0.1**　｜　**2026 年 12 月 17 日：单人浏览器样机 volta-app-0.3.0（封存 illustrative-rules-02，揭晓时同一句中性提问），以及供 Meta Quest 3 试用的 VR 版 volta-xr-0.1.0（12 月 18 日定为独立试点），详见 HANDOFF.md 最新条目**

导览先把人带向一个细节，随后又用这次选择预测他的兴趣。观众打开预测卡，重听那句提示，再决定是否让这次收藏影响下一次推荐。

## 如何交给 Claude Code

1. 解压后在 Claude Code 中打开整个 `Volta` 目录。若已经在原机器的项目目录内，可直接使用现有副本。只选一个工作目录，避免两份代码分叉。
2. 复制 `ClaudeCode_Start.md` 的完整内容作为第一条消息。也可以直接告诉它“读取并执行 ClaudeCode_Start.md，完成第一轮开发与测试，更新 HANDOFF.md”。
3. 这是研究项目起始包。已经有逻辑、素材和测试，供观众使用的页面是 Claude Code 的第一轮工作。浏览器入口创建后，默认本机地址为 `http://127.0.0.1:8765/`。

## 现在能运行什么

在本目录用 Node.js 20 或兼容版本执行。无需下载包或提供 API 密钥。

```sh
node --test tests/core.test.mjs
node scripts/rehearse.mjs
```

第一条验证状态约束、八幅素材、96 种布局与 4,608 条选择组合。第二条显示三种提示下相同一组脚本操作的规则输出，先列 rules-01，再列参与者页面使用的 rules-02。行为样例由程序指定，没有受试者。

浏览器样机：运行 `python3 scripts/serve.py`，打开 `http://127.0.0.1:8765/`。研究者用 `/?arm=STORY&layout=0` 这类链接复现条件，或打开不对参与者显示的 `/app/research.html`。本地服务仅公开 app、core 和 assets 的必要文件。开发过程建议保持私有。扫描预览只供本地核对，勿公开分发原包。

VR 版（Meta Quest 3）：同一服务的 `/xr`，条件码与浏览器页相同（`/xr?c=…`）。头显只能在 https 或本机 localhost 下进入 VR：用 USB 时在电脑上运行 `adb reverse tcp:8765 tcp:8765`，再在 Quest 浏览器打开 `http://localhost:8765/xr`；或在可信 Wi-Fi 中运行 `python3 scripts/serve.py --lan --https`。步骤见 HANDOFF.md 的“Quest 3 测试”。VR 版是独立试点：两种媒介的记录分别标注，不合并分析。

```sh
node --test tests/*.test.mjs          # 内核、条件码、预测接口、VR 几何与记录，无需安装
node --test tests/e2e/volta.e2e.mjs   # 浏览器端到端，需要 Playwright（见 HANDOFF.md）
node --test tests/e2e/xr.e2e.mjs      # VR 页端到端，在模拟的 Quest 3 上运行（同上）
node scripts/check-record.mjs 记录.json  # 单独检查一份导出记录（浏览器页或 VR 页），输出只给研究者看
python3 scripts/quest.py open 7VD     # Quest 3 用 USB 连接时：打开 VR 页并记录帧率（Windows 用 py）
python3 scripts/quest.py pull         # 取回头显里最新的导出记录并检查
```

## 阅读顺序

| 需要了解 | 查看 |
| --- | --- |
| 可以直接发给 Claude Code 的提示 | ClaudeCode_Start.md |
| 开发约定、当前进度、下一步 | CLAUDE.md、HANDOFF.md |
| 体验情节、艺术史与创作边界 | docs/01_Experience.md |
| 组别、假设、反例、模型比较与来源 | docs/02_Study.md |
| 接口、指标、素材映射与验收清单 | docs/03_Engineering.md |
| 可执行模块、脚本和测试 | core/、scripts/、tests/ |
| 观众页面、研究者页面与界面截图 | app/、app/research.html、docs/screens/（VR 页为 xr-*.jpg） |
| VR 页的结构、几何、输入与记录 | app/xr.html、app/xr/、docs/03_Engineering.md 的“VR 页” |
| 示意画与内部扫描预览 | assets/、reference/ |
| 交付时版本校验 | SHA256SUMS.txt |

## 还不能声称什么

样机使用手写规则。输入只有首厅主动行为、提示和已知画面布局。真实 AI 预测需独立验证。现有影片没有提供可交互的三维模型。画面是 AI 创作的预试素材，研究判断和视觉联想不能等同于馆方解释。正式研究需要另行落实素材复核、研究审批、招募和数据管理。
