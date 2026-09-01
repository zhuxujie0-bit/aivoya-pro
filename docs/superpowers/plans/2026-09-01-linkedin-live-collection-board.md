# LinkedIn 实时采集看板实施计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 交付一个无模拟数据、全中文、左侧监控采集进度且右侧显示真实 LinkedIn 页面的独立本地桌面窗口。

**Architecture:** 保留零依赖 Node HTTP 看板作为只读观察面；新增 Electron 启动入口，用一个主窗口展示看板，并用隔离持久会话的 `WebContentsView` 覆盖右侧区域加载 LinkedIn。采集器暂不实现，只保留原子快照输入合同与真实空状态。

**Tech Stack:** Node.js 24、原生 HTTP、HTML/CSS/JavaScript、Electron 43（复用 `@aivoya/desktop` 已锁定依赖）

**Spec:** `docs/superpowers/specs/2026-09-01-linkedin-live-collection-board-design.md`

## Global Constraints

- 所有自有可见文案使用中文，不显示函数名、字段代码或英文状态码。
- 删除全部合成人物、任务、证据和演示事件。
- 密码、Cookie、验证码和浏览器存储不得进入看板、日志或数据文件。
- 不自动执行任何 LinkedIn 写操作，不绕过验证码或检查点。
- 只使用当前数据库可接收的姓名、职位、公司、LinkedIn 主页、来源、采集时间和证据字段。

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

- [ ] 先写测试：空快照没有演示记录，字段集合严格限于姓名、职位、公司、LinkedIn 主页、来源和采集时间。
- [ ] 运行聚焦测试，确认因旧合同而失败。
- [ ] 最小化修改校验器和快照，使测试通过。
- [ ] 运行全部 Node 测试。
- [ ] 小步提交并推送 Local Forge 分支。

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

- [ ] 先写测试：页面只有采集监控所需区域、没有建设里程碑和英文装饰文案。
- [ ] 运行聚焦测试，确认旧页面使测试失败。
- [ ] 最小化重写 HTML、视图模型、渲染和样式。
- [ ] 运行全部 Node 测试及语法检查。
- [ ] 小步提交并推送 Local Forge 分支。

### Task 3: 新增独立桌面窗口

**Files:**
- Create: `tools/linkedin-local-board/desktop.mjs`
- Create: `tools/linkedin-local-board/desktop-layout.mjs`
- Create: `tools/linkedin-local-board/test/desktop-layout.test.mjs`
- Modify: `tools/linkedin-local-board/README.md`

**Interfaces:**
- Consumes: `startBoardServer()` 和 Electron 43
- Produces: 左侧 localhost 看板、右侧隔离 LinkedIn `WebContentsView`、随窗口变化的稳定布局

- [ ] 先写布局测试：窄窗口仍保留最小看板宽度，正常窗口按 38%/62% 分栏。
- [ ] 运行聚焦测试，确认布局模块不存在而失败。
- [ ] 实现纯布局函数和 Electron 入口；LinkedIn 使用专属持久分区，不暴露 Cookie IPC。
- [ ] 启动桌面窗口，人工确认左侧看板和右侧 LinkedIn 登录页可见。
- [ ] 运行全部测试、语法检查、`git diff --check`。
- [ ] 小步提交并推送 Local Forge PR #12，不自动合并。

