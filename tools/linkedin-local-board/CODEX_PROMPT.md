# 交给 Codex 主控的提示词

> 历史提示：下面源自 2026-09-01 初始接手文本；SYNTHETIC_REPLAY 和“Electron 为主路径”均已被后续决策取代。继续工作前必须以 README、CODEX_HANDOFF 顶部状态、实施计划/设计和 Local Forge PR #12 最新状态为准：localhost + Microsoft Edge + Kimi WebBridge 是最快主路径，Electron/个人签名版仅为已验证可选回退。

下面整段直接粘贴到**独立 Codex 会话**。Codex 是后续主控，不通过 Claude Code 调用。

---

你现在是 Aivoya 以下任务的唯一主控。不要调用 Claude Code，不要依赖任何旧聊天上下文；Git、Local Forge、Project Knowledge 和交接文件是事实源。

## 先恢复上下文

当前项目根：

```text
/Users/eric-mingle-69/Documents/Local send/NB引擎数智/00_Aivoya
```

先在项目根召回 Project Knowledge：

```bash
/Users/eric-mingle-69/.cc-switch/skills/managing-project-knowledge/scripts/project-knowledge --json recall \
  --query "LinkedIn localhost task board Codex handoff standalone" --top-k 5
```

必须命中并读取：

```text
AIVOYA-STATUS-20260901-LINKEDIN-CODEX-HANDOFF-004
AIVOYA-DECISION-20260901-LINKEDIN-LOCAL-CLIENT-003
```

再从头读取：

```text
.project-knowledge/framework/source/handoffs/linkedin-local-client-2026-09-01/START_HERE.md
tools/linkedin-local-board/CODEX_HANDOFF.md
tools/linkedin-local-board/README.md
```

Local Forge checkpoint：

```text
remote: http://127.0.0.1:3000/owner/aivoya-pro.git
branch: handoff/linkedin-local-board-codex-20260901
PR: http://localhost:3000/owner/aivoya-pro/pulls/12
```

不要在现有脏工作树开发。使用上述分支的独立 worktree；保留已有 commit 历史，小步提交并持续推送同一个 Local Forge PR。

## 第一动作：从 localhost 主路径恢复

不要先扩展 Electron，也不要启用生产采集。在项目根先执行：

```bash
scripts/use-node24 node --test tools/linkedin-local-board/test/*.test.mjs
scripts/use-node24 node --check tools/linkedin-local-board/localhost.mjs
scripts/use-node24 npm run dev:linkedin-board:web
```

启动器默认用 Microsoft Edge 打开：

```text
http://127.0.0.1:3377
```

服务守护场景可用 `scripts/use-node24 npm run dev:linkedin-board:web -- --no-open`。先确认页面读取个人数据目录且状态诚实，再继续客户资料界面探索地图；不为了未来集成提前做重架构。

## 当前任务，原封不动保留

### A. 目标客户职能

候选：采购与交付、技术与质量、经营与决策、渠道与增长。默认只显示名称；hover/focus/移动端 `i` 展示说明。尚未最终确认，不改正式代码。

### B. 多渠道触达多附件

真实缺口在 Campaign，不在 Inbox。Inbox 已支持 5 个附件（单个 50MB、总计 250MB）；Campaign send-now 仍无附件字段。尚未实施，先与铭哥确认渠道能力矩阵。

### C. LinkedIn 本地验证

旧 MCP 方案已淘汰。Electron 双视图、动态账号和个人签名版已完成真实验证，但最新方向是把它们保留为可选回退；最快主路径使用 localhost 看板、用户日常 Microsoft Edge 登录会话和 Kimi WebBridge 只读观察。

当前登录者身份直接复用：

```text
runtime.account
```

不要再为登录者建立 WebBridge 采集。当前任务是面向未来目标联系人绘制 LinkedIn 客户资料界面地图，并严格分成：

- 现场实测；
- 官方资料；
- 待验证；
- 留痕证据；
- 禁止动作。

主控完成最终现场验证前，Task 7 保持进行中。看板和 WebBridge 底座保持只读、默认 live disabled；界面探索不等于生产采集授权。

### D. HSCOD

只需知道已经确认完成：PR #72 的有效能力已以 commit `8e4e213` 合入 main 并部署，不要重提 PR。

## 硬边界

- 未经铭哥确认，不启用真实 LinkedIn 自动化；
- 不上传密码、Cookie、CSRF Token、验证码、完整浏览器存储或不必要的完整 Profile；
- 不绕过 CAPTCHA/checkpoint，不使用代理、指纹伪造或账号池；
- 不发消息、加好友、点赞、评论或发帖；
- 不在当前阶段使用 click/fill/cdp 写动作，不启用生产采集；
- `UNKNOWN` 不能变成 `FALSE`；
- `Present` 只能写“资料声明当前任职”；
- 合成快照不得称为真实抓取结果；
- 地图必须区分现场/官方/待验证/留痕/禁止，推断不得冒充事实；
- 不干预另一个“数字人产品讲解”线程；
- 不推公开 GitHub，本轮只维护 Local Forge PR #12；
- 不自动 merge PR，等铭哥审核。

## 当前代码证据

当前已验证：

- localhost 启动器复用个人数据目录，只监听 `127.0.0.1:3377`，默认用 Edge 打开并支持 `--no-open`；
- Electron 双视图、动态 `runtime.account` 和个人签名安装版作为回退可用；
- WebBridge 只读底座默认关闭 live，执行单 session/单标签/单并发和严格 snapshot/证据合同；
- `node --check server.mjs` 通过；
- `node --check public/app.js` 通过；
- Node 内置测试 80/80 通过；
- `/`、`/app.js`、`/styles.css`、`/api/state` 均返回 HTTP 200。

Workflow 原实现代理曾在回传时断流，但文件已经落盘并完成多轮验证。不要因历史断流重新推翻已有实现；先运行测试、打开 localhost 页面并核对最新地图状态，以实际结果为准。

## 汇报方式

给铭哥只讲：

1. 页面现在能看到什么；
2. 哪项是真实、哪项是合成；
3. 当前卡点与原因；
4. 下一步建议；
5. 需要铭哥选择什么。

技术细节、路径、测试命令与边界写进 Local Forge PR #12。

---
