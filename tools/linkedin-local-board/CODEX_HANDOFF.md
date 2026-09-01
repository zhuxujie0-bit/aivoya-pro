# Codex 主控交接｜Aivoya 2026-09-01

## 交接结论

从本文件开始，以下任务由**独立 Codex 会话作为主控**继续；不通过 Claude Code 调用 Codex。Claude 已暂停实施，只负责把现状、证据与边界封存到本分支。

本分支仅承载独立工具 `tools/linkedin-local-board/` 及本交接，不修改 Aivoya Electron/Web 运行代码。

Project Knowledge checkpoint：

```text
AIVOYA-STATUS-20260901-LINKEDIN-CODEX-HANDOFF-004
```

## 当前任务（原封不动）

### 1. 确定目标客户职能

现有 `main` 是：采购负责人、工程师、企业高管、经销商。

与铭哥讨论后，方向改为**不用职位/公司类型，改用职能**。当前候选为：

- 采购与交付；
- 技术与质量；
- 经营与决策；
- 渠道与增长。

正常状态只显示名称；鼠标 hover、键盘 focus、移动端点击 `i` 时显示说明：

- 采购与交付：成本、MOQ、交期、供应稳定；
- 技术与质量：参数、兼容性、性能、检验、认证；
- 经营与决策：投入产出、业务价值、整体风险；
- 渠道与增长：经销利润、市场空间、区域与销售支持。

**未最终确认，不要修改代码。**

### 2. 多渠道触达支持多文件附件

最新 `main` 核对结果：

- 统一收件箱回复已经支持多附件：最多 5 个、单文件 50 MB、总计 250 MB；
- Campaign/多渠道触达的即时发信没有附件选择器，`sendCampaignEmailNow` 仍发纯 JSON、无附件字段。

真正缺口是 Campaign，不是 Inbox。第一期建议只补 Email Campaign 并复用现有附件规则；WhatsApp/LinkedIn 不应伪装成与 Email 相同的附件能力。该任务尚未实施。

### 3. LinkedIn 本地客户端验证

Project Knowledge 活动决策：

```text
AIVOYA-DECISION-20260901-LINKEDIN-LOCAL-CLIENT-003
```

决定：不再做 MCP；正式载体未来是 Aivoya Electron 客户端；用户在可见页面登录自己的账号；密码与 Cookie 只留 Electron Session；不使用账号池、代理轮换或验证码绕过。

完整事实源入口：

```text
.project-knowledge/framework/source/handoffs/linkedin-local-client-2026-09-01/START_HERE.md
```

已核实：

- 最新私有 `main` 核对时为 `605c1bd`；
- LinkedIn 页面壳只存在于 `desktop/channels-login-local-planner@cccce12`；
- 分支落后 main 16 个提交、独有 4 个提交；
- 页面是“关键词/职位/地区 → 潜客列表”的 acquisition 壳；接口固定返回 `CHANNEL_NOT_CONNECTED`；
- 分支引用 3 个未提交文件，Renderer 不能作为绿色基线直接开发；
- 目标验证合同应是“姓名 + 目标公司 + 可选 LinkedIn URL → Profile/Experience 证据 + 可解释 verdict”，不能只替换 stub 内部实现。

铭哥最新要求：**先做功能原型，不考虑与 Electron/Web 耦合；localhost 看板要尽快可用。**

### 4. HSCOD 历史确认

- PR #71 因旧基点夹带 12 个无关提交，被 #72 取代；
- #72 虽关闭，但坚鹏哥已把有效能力以 commit `8e4e213` 合入 main、修过 `.env` 路径并部署；
- 最新 main 中 `scripts/hscode-*.mts`、`examples/hscode/` 和设计/记录文件均存在；
- 准确性门保留：360 水冷为 `NEEDS_REVIEW 847330`，精冲齿板为 `NO_BASIS`，不是所有输入都硬给编码。

结论：**无需重提 HSCOD PR。**

## 独立 localhost 看板当前状态

位置：

```text
tools/linkedin-local-board/
```

目标：零 npm 依赖、Node 原生 HTTP、vanilla HTML/CSS/JS；绑定 `127.0.0.1:3377`；页面每秒读取本地 JSON；与 Electron/Web 完全解耦。

已有：

- `server.mjs`：GET/HEAD only、静态文件 allowlist、CSP/no-store、防路径穿越；
- `data/project-state.json`；
- `data/runtime-snapshot.json`（醒目标记 `SYNTHETIC_REPLAY` / `LIVE_DISABLED`）；
- `public/index.html`、`poll-state.js`、`view-model.js`；
- `public/app.js`、`styles.css`（Claude 在 Workflow 回传断流后补齐，交接前需复测）；
- 5 个 Node 内置测试文件。

Workflow 原实现代理在回传时发生 `Stream error: error decoding response body`，但落盘文件保留。断流前 `node --test` 为 21 条通过；随后补了 app.js/styles.css，因此 Codex 接手第一步必须重跑完整测试与启动 smoke。

## Codex 接手顺序

1. 从本 PR 分支 checkout，不要在其他脏工作树继续；
2. 先读 `README.md`、本文件及 Project Knowledge 的 `START_HERE.md`；
3. 运行：
   ```bash
   cd tools/linkedin-local-board
   node --test
   node --check server.mjs
   node --check public/app.js
   node server.mjs
   ```
4. 浏览器打开 `http://127.0.0.1:3377`，先让铭哥看页面；
5. 只修“页面能用、信息能看懂、状态诚实”的问题，不接 Electron/Web；
6. 和铭哥对着页面讨论单个/批量输入、任务阶段、证据展示、错误与人工接管；
7. 未经确认，不启用真实 LinkedIn 自动化。

## 硬边界

- 不上传密码、Cookie、CSRF Token、验证码、完整浏览器存储或不必要的完整 Profile；
- 不绕过 CAPTCHA/checkpoint，不使用代理、指纹伪造或账号池；
- 不发消息、加好友、点赞、评论、发帖；
- `UNKNOWN` 不得变成 `FALSE`；
- `Present` 只能表述为“资料声明当前任职”；
- 合成快照不得称为真实抓取结果；
- 不干预“数字人产品讲解”线程，其范围是数字人、产品资料自动绑定、图片/ZIP 上传和 Localhost/线上版本一致性。

## Git/协作边界

- 本分支只推 Local Forge，不推公开 GitHub；
- 本 PR 是交接 checkpoint，不声称功能完成；
- 后续 Codex 以本分支为事实源继续小步提交；
- Aivoya 正式代码若后续需要变更，应从最新私有 `main` 另开 worktree/PR，不把此独立工具直接耦合进去。
