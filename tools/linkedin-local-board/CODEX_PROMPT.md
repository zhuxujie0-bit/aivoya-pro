# 交给 Codex 主控的提示词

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

## 第一动作：先把 localhost 页面打开

不要先做架构设计，也不要接 Electron/Web。先执行：

```bash
cd tools/linkedin-local-board
node --check server.mjs
node --check public/app.js
node --test
node server.mjs
```

打开：

```text
http://127.0.0.1:3377
```

先让铭哥看到页面，再对着页面讨论：页面区块、单个/批量输入、任务阶段、结果证据、错误、阻断和人工接管。优先修“马上能看、能理解、状态诚实”的问题，不为了未来集成提前做重架构。

## 当前任务，原封不动保留

### A. 目标客户职能

候选：采购与交付、技术与质量、经营与决策、渠道与增长。默认只显示名称；hover/focus/移动端 `i` 展示说明。尚未最终确认，不改正式代码。

### B. 多渠道触达多附件

真实缺口在 Campaign，不在 Inbox。Inbox 已支持 5 个附件（单个 50MB、总计 250MB）；Campaign send-now 仍无附件字段。尚未实施，先与铭哥确认渠道能力矩阵。

### C. LinkedIn 本地验证

旧 MCP 方案已淘汰。长期方向是 Electron 本地可见会话，但铭哥最新要求先做独立、轻量、快速可见的 localhost 功能原型，不考虑客户端或 Web 耦合。

当前看板只能显示：

```text
SYNTHETIC_REPLAY / LIVE_DISABLED
```

未来真实采集器只需原子替换 `data/runtime-snapshot.json`；看板保持只读、无耦合。

### D. HSCOD

只需知道已经确认完成：PR #72 的有效能力已以 commit `8e4e213` 合入 main 并部署，不要重提 PR。

## 硬边界

- 未经铭哥确认，不启用真实 LinkedIn 自动化；
- 不上传密码、Cookie、CSRF Token、验证码、完整浏览器存储或不必要的完整 Profile；
- 不绕过 CAPTCHA/checkpoint，不使用代理、指纹伪造或账号池；
- 不发消息、加好友、点赞、评论或发帖；
- `UNKNOWN` 不能变成 `FALSE`；
- `Present` 只能写“资料声明当前任职”；
- 合成快照不得称为真实抓取结果；
- 不干预另一个“数字人产品讲解”线程；
- 不推公开 GitHub，本轮只维护 Local Forge PR #12；
- 不自动 merge PR，等铭哥审核。

## 当前代码证据

交接时已验证：

- `node --check server.mjs` 通过；
- `node --check public/app.js` 通过；
- Node 内置测试全部通过；
- `/`、`/app.js`、`/styles.css`、`/api/state` 均返回 HTTP 200。

Workflow 原实现代理曾在回传时断流，但文件已经落盘并完成二次验证。不要因断流重新推翻已有实现；先运行测试和打开页面，以实际结果为准。

## 汇报方式

给铭哥只讲：

1. 页面现在能看到什么；
2. 哪项是真实、哪项是合成；
3. 当前卡点与原因；
4. 下一步建议；
5. 需要铭哥选择什么。

技术细节、路径、测试命令与边界写进 Local Forge PR #12。

---
