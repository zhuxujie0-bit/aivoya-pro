# Codex 主控交接｜Aivoya 2026-09-01

> 2026-09-02 最新状态：本文件的初始合成看板与 `localhost + Edge + Kimi WebBridge` 主路径均已被铭哥后续决策取代。当前事实源是 `USER_TRIGGERED_OPERATOR_COLLECTION_GOAL_2026-09-02.md`、`docs/superpowers/specs/2026-09-02-linkedin-user-triggered-operator-collector-design.md`、`docs/superpowers/plans/2026-09-02-linkedin-operator-functional-nodes.md`、README 和 Local Forge PR #12：用户人工发起一次任务，随后 Electron 原生白名单算子在右侧真实 LinkedIn 会话中持续串行运行；AI 只在白名单内识别和选择，不自由点击；全部 LinkedIn 写操作继续禁止。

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

历史决定是不再做 MCP、以 Aivoya Electron 客户端承载可见会话。Electron 双视图 UI 与 native slot 已完成验证。2026-09-02 铭哥进一步确认：**localhost + Edge 只保留为无特权 renderer 预览；产品控制器采用 Electron 原生白名单算子，用户人工发起一次后持续运行，不逐人确认。** 密码与 Cookie 只留在 Electron 持久 Session；不使用账号池、代理轮换或验证码绕过。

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

铭哥最新要求：**独立 Electron 是产品主路径；先把不同 LinkedIn 页面、资料区块和只读按钮封装为可组合算子，再由单会话串行运行时在一次人工触发后持续执行。人工接管后从当前联系人规范主页重跑，已完成结果保留。Kimi WebBridge、Playwright、sidecar、headless、stealth 和全部 LinkedIn 写操作不进入产品运行时。**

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

目标：零 npm 依赖、Node 原生 HTTP、vanilla HTML/CSS/JS；绑定 `127.0.0.1:3377`；页面每秒读取个人数据目录中的 JSON；默认由 Microsoft Edge 打开；与 Electron/Web 正式应用完全解耦。

已有：

- `localhost.mjs`：复用 `~/Library/Application Support/Aivoya LinkedIn 采集/看板数据`，安全初始化缺失空快照，只监听 loopback，默认用 Edge 打开，支持 `--no-open`；
- `server.mjs`：GET/HEAD only、静态文件 allowlist、CSP/no-store、防路径穿越；
- `data/runtime-snapshot.json`：仓库只保留无人物、无任务、无证据的空模板；
- `public/index.html`、`poll-state.js`、`view-model.js`、`app.js`、`styles.css`：全中文只读监控台；
- WebBridge 只读底座：默认 live disabled、单 session/单标签/单并发、严格 envelope/snapshot/证据合同；
- Electron 双视图、动态 `runtime.account` 和个人签名版：当前 UI 验证主路径；localhost 仅作为 renderer 预览；
- 当前 Node 内置测试基线为 85/85，含 localhost 路径、初始化、loopback、`--no-open`、失败测试和 Electron 当前 UI 验证布局。

## Codex 接手顺序

1. 从本 PR 分支 checkout，不要在其他脏工作树继续；
2. 先读 `README.md`、本文件、实施计划/设计及 Project Knowledge 的 `START_HERE.md`；
3. 在项目根运行：
   ```bash
   scripts/use-node24 node --test tools/linkedin-local-board/test/*.test.mjs
   scripts/use-node24 node --check tools/linkedin-local-board/localhost.mjs
   scripts/use-node24 npm run dev:linkedin-board:web
   ```
4. 在 Edge 中确认 `http://127.0.0.1:3377` 使用个人数据目录且状态诚实；服务守护场景可追加 `-- --no-open`；
5. 优先完成客户资料界面探索地图，逐项区分现场实测、官方资料、待验证、留痕证据和禁止动作；
6. 当前登录者继续复用 `runtime.account`，地图面向未来目标联系人，不重复采集登录者；
7. 主控完成最终现场验证前，不把地图 Task 7 标为完成；未经铭哥确认，不启用生产采集。

## 硬边界

- 不上传密码、Cookie、CSRF Token、验证码、完整浏览器存储或不必要的完整 Profile；
- 不绕过 CAPTCHA/checkpoint，不使用代理、指纹伪造或账号池；
- 不发消息、加好友、点赞、评论、发帖；
- 不在当前阶段使用 click/fill/cdp 写动作，也不把界面探索等同于生产采集授权；
- `UNKNOWN` 不得变成 `FALSE`；
- `Present` 只能表述为“资料声明当前任职”；
- 合成快照不得称为真实抓取结果；
- 研究地图必须把现场实测、官方资料、待验证、留痕证据和禁止动作分栏，推断不得冒充事实；
- 不干预“数字人产品讲解”线程，其范围是数字人、产品资料自动绑定、图片/ZIP 上传和 Localhost/线上版本一致性。

## Git/协作边界

- 本分支只推 Local Forge，不推公开 GitHub；
- 本 PR 是交接 checkpoint，不声称功能完成；
- 后续 Codex 以本分支为事实源继续小步提交；
- Aivoya 正式代码若后续需要变更，应从最新私有 `main` 另开 worktree/PR，不把此独立工具直接耦合进去。
