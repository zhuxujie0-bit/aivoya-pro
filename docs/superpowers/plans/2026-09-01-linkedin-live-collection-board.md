# LinkedIn 实时采集看板实施计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 交付一个无模拟数据、全中文、以 localhost 看板 + Microsoft Edge + Kimi WebBridge 为最快主路径的本地只读观察面，并在启用任何生产采集前完成 LinkedIn 客户资料界面探索地图。

**Architecture:** 零依赖 Node HTTP 启动器只在 `127.0.0.1:3377` 读取个人数据目录并默认用 Microsoft Edge 打开看板；真实 LinkedIn 页面和登录会话留在用户日常 Edge 中，Kimi WebBridge 仅用于可见、只读的界面探索。已完成的 Electron 双视图与个人签名版保留为可选回退，不删除、不再扩展为当前主路径。生产采集器继续关闭。

**Tech Stack:** Node.js 24、原生 HTTP、HTML/CSS/JavaScript、Microsoft Edge、Kimi WebBridge 本地 daemon；Electron 43 仅作为已验证回退

**Spec:** `docs/superpowers/specs/2026-09-01-linkedin-live-collection-board-design.md`

## Global Constraints

- 所有自有可见文案使用中文，不显示函数名、字段代码或英文状态码。
- 删除全部合成人物、任务、证据和演示事件。
- 密码、Cookie、验证码和浏览器存储不得进入看板、日志或数据文件。
- 不自动执行任何 LinkedIn 写操作，不绕过验证码或检查点。
- 只使用当前数据库可接收的姓名、职位、公司、LinkedIn 主页、来源、采集时间和证据字段。
- 当前阶段只做客户资料界面探索与地图，不启用生产采集；WebBridge live 必须保持显式开关与单并发。
- 研究地图必须区分“现场实测、官方资料、待验证、留痕证据、禁止动作”，推断不得冒充事实。

---

### Task 1: 重建真实运行快照合同

**Files:**
- Modify: `tools/linkedin-local-board/data/runtime-snapshot.json`
- Modify: `tools/linkedin-local-board/server.mjs`
- Modify: `tools/linkedin-local-board/test/data-contract.test.mjs`
- Modify: `tools/linkedin-local-board/test/server.test.mjs`

**Interfaces:**
- Consumes: 原子替换的 `runtime-snapshot.json`
- Produces: `/api/state` 返回 `job`、`browser`、`currentRecord`、`recentResults`

- [x] 先写测试：空快照没有演示记录，字段集合严格限于姓名、职位、公司、LinkedIn 主页、来源和采集时间。
- [x] 运行聚焦测试，确认因旧合同而失败。
- [x] 最小化修改校验器和快照，使测试通过。
- [x] 运行全部 Node 测试。
- [x] 小步提交并推送 Local Forge 分支。

### Task 2: 重建中文实时看板

**Files:**
- Modify: `tools/linkedin-local-board/public/index.html`
- Modify: `tools/linkedin-local-board/public/app.js`
- Modify: `tools/linkedin-local-board/public/view-model.js`
- Modify: `tools/linkedin-local-board/public/styles.css`
- Modify: `tools/linkedin-local-board/test/ui-shell.test.mjs`
- Modify: `tools/linkedin-local-board/test/view-model.test.mjs`

**Interfaces:**
- Consumes: `/api/state` 的真实运行快照
- Produces: 中文进度、当前动作、字段状态、最近结果和诚实空状态

- [x] 先写测试：页面只有采集监控所需区域、没有建设里程碑和英文装饰文案。
- [x] 运行聚焦测试，确认旧页面使测试失败。
- [x] 最小化重写 HTML、视图模型、渲染和样式。
- [x] 运行全部 Node 测试及语法检查。
- [x] 小步提交并推送 Local Forge 分支。

### Task 3: 新增独立桌面窗口（历史已完成，现为可选回退）

> 历史说明：该任务及其验收有效，证明 Electron 双视图方案可用；最新决策不删除成果，但不再把它作为最快主路径，也不继续扩展。

**Files:**
- Create: `tools/linkedin-local-board/desktop.mjs`
- Create: `tools/linkedin-local-board/desktop-layout.mjs`
- Create: `tools/linkedin-local-board/test/desktop-layout.test.mjs`
- Modify: `tools/linkedin-local-board/README.md`

**Interfaces:**
- Consumes: `startBoardServer()` 和 Electron 43
- Produces: 左侧 localhost 看板、右侧隔离 LinkedIn `WebContentsView`、随窗口变化的稳定布局

- [x] 先写布局测试：窄窗口仍保留最小看板宽度，正常窗口按 38%/62% 分栏。
- [x] 运行聚焦测试，确认布局模块不存在而失败。
- [x] 实现纯布局函数和 Electron 入口；LinkedIn 使用专属持久分区，不暴露 Cookie IPC。
- [x] 启动桌面窗口，人工确认左侧看板和右侧 LinkedIn 登录页可见。
- [x] 运行全部测试、语法检查、`git diff --check`。
- [x] 小步提交并推送 Local Forge PR #12，不自动合并。

### Task 4: 动态同步当前登录账号（历史已完成，供 Electron 回退复用）

**Files:**
- Create: `tools/linkedin-local-board/account-profile.mjs`
- Create: `tools/linkedin-local-board/profile-page-parser.mjs`
- Create: `tools/linkedin-local-board/runtime-store.mjs`
- Modify: `tools/linkedin-local-board/desktop.mjs`
- Modify: `tools/linkedin-local-board/public/*`
- Test: `tools/linkedin-local-board/test/*account*`、`profile-page-parser.test.mjs`

- [x] 登录状态依据 LinkedIn 应用导航自动更新，只有 checkpoint/challenge 才要求人工处理。
- [x] 动态定位当前用户 `/in/.../` 资料页，不写死账号。
- [x] 保存姓名、头像、资料声明职位/公司、地区、来源和观察时间。
- [x] 头像只保存本地字节，不保存 CDN URL。
- [x] 切换账号或清除会话时替换/清空账号数据，保留采集结果。

### Task 5: 个人长期 macOS 安装版（历史已完成，现为可选回退）

**Files:**
- Create: `tools/linkedin-local-board/electron-builder.yml`
- Create: `tools/linkedin-local-board/build-macos.mjs`
- Create: `tools/linkedin-local-board/install-macos.mjs`
- Create: `tools/linkedin-local-board/entitlements.mac*.plist`
- Create: `tools/linkedin-local-board/macos-signing/*`

- [x] Xcode 自动准备固定 bundle ID 的个人开发 Profile。
- [x] 使用本机 Apple Development 身份签名，签名前绕开 FileProvider 扩展属性。
- [x] 安装时保留 Electron 相对符号链接，安装后深度签名验证通过。
- [x] 安装到 `~/Applications`，会话与数据存放在固定个人目录。
- [x] 安装版真实启动并显示动态账号卡片。

### Task 6: 新增 localhost 最快启动器

**Files:**
- Create: `tools/linkedin-local-board/localhost.mjs`
- Create: `tools/linkedin-local-board/test/localhost.test.mjs`
- Modify: `package.json`
- Modify: `AGENTS.md`
- Modify: `tools/linkedin-local-board/README.md`

**Interfaces:**
- Consumes: 与个人应用相同的 `~/Library/Application Support/Aivoya LinkedIn 采集/看板数据`
- Produces: 仅监听 `127.0.0.1:3377` 的 localhost 看板，并默认用 Microsoft Edge 打开

- [x] 先写测试并确认启动器缺失导致 RED。
- [x] 安全创建个人数据目录和缺失的空快照，不覆盖已有个人快照。
- [x] 默认执行 `open -a "Microsoft Edge" http://127.0.0.1:3377`，支持 `--no-open`。
- [x] 测试覆盖个人路径、模板初始化、loopback、`--no-open` 和启动失败。
- [x] 聚焦测试 8/8、全部 Node 测试 80/80、语法和 diff 检查通过。

### Task 7: LinkedIn 客户资料界面探索地图（已完成）

> 完成门：主控已于 2026-09-01 完成现场验证；本任务不构成生产采集授权。

**Produces:**
- 客户资料页的只读界面地图、页面状态门、证据来源与禁止动作边界
- 面向未来目标联系人的读取路径；当前登录者身份继续复用 `runtime.account`，不重复采集

- [x] **现场实测**：记录 Edge 当前会话中客户资料页可见结构、页面状态和只读导航路径。
- [x] **官方资料**：把 Kimi WebBridge/LinkedIn 官方可确认行为与现场观察分开列出并标明来源。
- [x] **待验证**：单列地区、语言、页面版本、折叠区和动态加载差异，不用推断补齐。
- [x] **留痕证据**：只保存最小 snapshot 摘要、观察时间和来源 URL，不保存完整 HTML、Cookie、浏览器存储或不必要完整 Profile。
- [x] **禁止动作**：明确禁止 click/fill/cdp 写动作、发消息、加好友、关注、点赞、评论、发帖、验证码绕过、代理/指纹/账号池。
- [x] 主控完成最终现场验证，确认地图足以指导下一轮只读实现，再决定是否进入生产采集审批边界。
