# LinkedIn 剩余功能节点实施计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. 本计划已按功能节点合并粒度；每个节点完成独立 review、commit、push 后才能进入下一节点。

**Goal:** 在同一个可见 Electron LinkedIn 会话中交付一次人工发起、连续只读白名单算子执行、可暂停接管、可恢复且先本地暂存的 LinkedIn 采集器，并把结果投影到既有“领英获客”列表。

**Architecture:** 主进程独占持久 `WebContentsView`、串行任务队列和本地 v3 事件/记录存储；不可变任务计划驱动版本化只读算子，renderer 仅通过受控 preload/IPC 发起四个产品意图。事件链与记录文件是恢复事实源，runtime projection 只服务 UI；页面驱动不接受任意 URL、selector、脚本或坐标。

**Tech Stack:** Node.js 24、Electron 43、React 19、TypeScript 5.9、Vite 7、原生 Node `node:test`、Vitest 4、Testing Library、原子 JSON 文件、SHA-256、macOS electron-builder。

**Spec:** `docs/superpowers/specs/2026-09-02-linkedin-user-triggered-operator-collector-design.md`

> **2026-09-02 Session 纠偏：** 本计划的已完成节点和历史保留；公司资料节点收尾后，剩余顺序由 `docs/superpowers/plans/2026-09-02-linkedin-visible-delivery-correction.md` 接管。原 Node 5+6 合并为优先交付的“可见采集工作台＋连续任务”，剩余收敛为四个大功能块；不再为每轮小修新建 Agent。

## Global Constraints

- 只实现 `schemaVersion: 3` 新任务；任务计划不可变，`planHash` 为规范 JSON 的 SHA-256。
- 运行状态仅为 `IDLE | RUNNING | PAUSED | BLOCKED | COMPLETED | CANCELLED`；阶段仅为 `SEARCH | RESULTS | PROFILE_ENTRY | PROFILE_SECTION | COMPANY | COMMIT | ADVANCE`。
- `UNKNOWN` 不等于 `FALSE`；身份字段非 `OBSERVED` 或任何字段为 `BLOCKED` 必须阻断，可选字段的 `NOT_PUBLIC | NOT_LOADED | UNKNOWN` 可继续。
- 每个实际动作必须对应冻结的版本化 registry ID，安全分类只能是 `READ` 或 `NAVIGATE_READONLY`；禁止写操作不注册。
- 自动测试只使用本地 DOM/快照夹具、fake `WebContentsView/webContents` 和可控时钟，不访问真实 LinkedIn，不调用 sidecar、WebBridge 或 Playwright。
- 不保存密码、Cookie、Token、验证码、完整 HTML 或长期 CDN URL；数据目录 `0700`，任务/记录/事件/头像文件 `0600`。
- localhost 预览继续只读、无 preload、控制按钮禁用；正式 Electron 使用当前实例独占的系统 loopback 端口并校验准确 origin。
- 真实批量任务只能由用户在应用内明确点击发起；自动测试和安装验证不得替用户启动真实采集。
- Goal/PK、`docs/superpowers/specs/2026-09-02-linkedin-user-triggered-operator-collector-design.md` 和旧详细计划保留历史，不删除、不迁移、不改写。

---

### Task 1: 节点 1 — 搜索发现算子收口（当前 partial）

**目标：** 在一次功能节点内收口 `page/session/search/results/navigation/events` 全部边界，让页面快照、会话门、搜索提交、候选发现、翻页、恢复和 native driver 的事件/超时/取消语义一致；当前未提交 partial 只能作为待审查输入，不能直接视为完成。

**主要文件边界：** `tools/linkedin-local-board/native-page-driver.mjs`；`tools/linkedin-local-board/operators/{page,session,search,results}-operators.mjs`；对应 `test/native-page-driver.test.mjs`、`test/operators-{page,session,search-results}.test.mjs`；`test/fixtures/dom/{search-results,login}.html`。先审查 `git diff b4bcb954..` 与当前 working-tree diff，只保留与本节点合同一致的改动。

**RED 行为门：** 先运行：

```bash
scripts/use-node24 node --test tools/linkedin-local-board/test/native-page-driver.test.mjs tools/linkedin-local-board/test/operators-page.test.mjs tools/linkedin-local-board/test/operators-search-results.test.mjs tools/linkedin-local-board/test/operators-session.test.mjs
git diff --check
```

当前已观测为 35 pass、`native abort stops the page exactly once and emits no success finish` 失败；必须把它和下列四个 open boundary 一并补齐，而不是改测试使其通过：①初始 `executeJavaScript` 永不返回时的 deadline、abort exactly-once、无未处理 rejection、`STARTED/FINISHED` 成对；②唯一 `main`/结果列表锚点、有限页面快照、session/login gate 和单视口无进展；③搜索提交后必须等待真实异步导航并清理监听器、验证搜索后置条件；④翻页/`restore-results` 必须验证唯一入口、候选排除/规范 URL、10 页与候选上限、无进展和 no-op 的 truthful target URL。夹具必须证明没有网络请求。

**GREEN 验收命令：**

```bash
scripts/use-node24 node --test tools/linkedin-local-board/test/native-page-driver.test.mjs tools/linkedin-local-board/test/operators-page.test.mjs tools/linkedin-local-board/test/operators-search-results.test.mjs tools/linkedin-local-board/test/operators-session.test.mjs
scripts/use-node24 node --test tools/linkedin-local-board/test/*.test.mjs
git diff --check
```

**完成定义：** partial 中正确的实现已保留并有清晰 diff；四个 open boundary 均有行为测试；driver/native operators 只使用冻结 registry 和本地固定脚本，事件成对、超时/取消可恢复；候选发现输出完整保留规范主页、来源和证据，但不在本节点修改任务队列，队列持久化由节点 5 统一拥有；聚焦测试与现有 Node 回归全绿，且未触碰真实 LinkedIn。

**commit 建议：** review 后 `fix(linkedin-board): close native operator boundaries`，再 push；未通过 review/commit/push 不得进入节点 2。

### Task 2: 节点 2 — 人员资料算子

**目标：** 实现从规范主页进入并校验身份，读取顶部资料及 `about | experience | education | skills`，为姓名、标题、地区、关注者/联系人、当前任职、多值经历、教育和技能生成逐字段证据。

**主要文件边界：** `tools/linkedin-local-board/operators/profile-operators.mjs`、`tools/linkedin-local-board/profile-page-parser-v3.mjs`、`tools/linkedin-local-board/native-page-driver.mjs`；`test/operators-profile.test.mjs`；`test/fixtures/dom/profile-sections.html`。现有 `profile-page-parser.mjs` 的账号资料解析保持兼容，不与人员 v3 parser 混用；不得把每个区块拆成独立任务，区块选择只接受 registry 枚举。

**RED 行为门：** 本地夹具测试必须先覆盖规范主页/姓名不一致、区块唯一性、`Present | 至今 | 目前 | 当前` 才能认定 current role、历史任职不得冒充当前、字段缺失/歧义/未加载状态，以及证据 URL/摘录/置信度合同；运行 `scripts/use-node24 node --test tools/linkedin-local-board/test/operators-profile.test.mjs`，新增行为在实现前失败。

**GREEN 验收命令：**

```bash
scripts/use-node24 node --test tools/linkedin-local-board/test/operators-profile.test.mjs tools/linkedin-local-board/test/collector-v3-contract.test.mjs
scripts/use-node24 node --test tools/linkedin-local-board/test/operator-registry.test.mjs tools/linkedin-local-board/test/native-page-driver.test.mjs
```

**完成定义：** 所有人员字段都绑定来源 URL、区块、观察时间、算子版本、摘录和状态；多 current role 全量保留，单值投影规则不被绕过；不保存完整 HTML、Cookie 或 CDN 长期 URL；driver 分派通过后续节点可直接消费。

**commit 建议：** `feat(linkedin-board): add evidence backed profile operators`，review、commit、push 后进入节点 3。

### Task 3: 节点 3 — 联系方式与动态算子

**目标：** 在同一资料会话中实现只读联系方式视图和任务限额内动态读取；明确可见的邮箱、电话、网站和动态观察逐字段保存，未公开、未加载、歧义和阻断不被压成空字符串。

**主要文件边界：** `tools/linkedin-local-board/operators/contact-activity-operators.mjs`、`tools/linkedin-local-board/profile-page-parser-v3.mjs`、`tools/linkedin-local-board/native-page-driver.mjs`；`test/operators-contact-activity.test.mjs`；`test/fixtures/dom/{profile-contact-info,profile-activity}.html`。联系方式与动态共用受控页面读取/证据机制，不复制每个字段的运行机制。

**RED 行为门：** 本地夹具先证明联系方式必须来自明确可见视图、动态数量不超过任务 `0–5`（默认 3）、打开/读取入口唯一且可验证；缺失字段分别产生 `NOT_PUBLIC | NOT_LOADED | UNKNOWN`，验证码/安全挑战/身份不一致进入 `BLOCKED`，禁止任何网络补全或写操作。

**GREEN 验收命令：**

```bash
scripts/use-node24 node --test tools/linkedin-local-board/test/operators-contact-activity.test.mjs tools/linkedin-local-board/test/collector-v3-contract.test.mjs
scripts/use-node24 node --test tools/linkedin-local-board/test/native-page-driver.test.mjs tools/linkedin-local-board/test/operator-registry.test.mjs
```

**完成定义：** 联系方式和动态均有受控 parser、稳定 operator event、证据引用和限额；可选范围未启用时 workflow 不调用这些算子；测试证明没有真实 LinkedIn 网络、隐藏接口或推断事实。

**commit 建议：** `feat(linkedin-board): add readonly contact and activity operators`，review、commit、push 后进入节点 4。

### Task 4: 节点 4 — 公司资料算子

**目标：** 仅从明确的当前任职证据进入匹配公司页，读取公司名称、LinkedIn URL、行业、规模、总部、官网、简介和关注者数量，并为每个字段保存证据。

**主要文件边界：** `tools/linkedin-local-board/operators/company-operators.mjs`、`tools/linkedin-local-board/native-page-driver.mjs`；`test/operators-company.test.mjs`；`test/fixtures/dom/company-overview.html`；复用节点 2 的 current-role/evidence contract，不直接写 Prisma。

**RED 行为门：** 夹具先覆盖无明确 current role、公司 URL/名称不匹配、唯一入口缺失、官网 query/fragment/tracking 参数剥离、概览字段未公开/未加载；未选公司范围的任务不得调用 driver。运行 `scripts/use-node24 node --test tools/linkedin-local-board/test/operators-company.test.mjs`，实现前应因缺模块或行为缺失失败。

**GREEN 验收命令：**

```bash
scripts/use-node24 node --test tools/linkedin-local-board/test/operators-company.test.mjs tools/linkedin-local-board/test/operators-profile.test.mjs tools/linkedin-local-board/test/collector-v3-contract.test.mjs
scripts/use-node24 node --test tools/linkedin-local-board/test/native-page-driver.test.mjs
```

**完成定义：** 公司入口只接受明确当前任职关联的规范 LinkedIn URL；公司观察、关系和字段证据可供 workflow 原子提交；不猜测公司信息，不绕过现有 store，不影响未选择公司范围的任务。

**commit 建议：** `feat(linkedin-board): add readonly company operator`，review、commit、push 后进入节点 5。

### Task 5: 节点 5 — 连续任务编排

**目标：** 将搜索、候选持久化、逐人资料/公司/动态采集、逐人 commit、推进、暂停接管、规范主页重跑和崩溃恢复串成一个确定性 workflow；任务达到目标、结果耗尽、取消或阻断时形成明确终态。

**主要文件边界：** `tools/linkedin-local-board/continuous-collection-workflow.mjs`；`test/continuous-collection-workflow.test.mjs`；节点 1–4 operator、`collection-controller.mjs`、`collector-task-store.mjs`、`collector-event-store.mjs` 的必要接口扩展；只有新 workflow 和替代覆盖测试 GREEN 后，才删除 `collection-runner.mjs`、`webbridge-client.mjs` 及其专用测试。

**RED 行为门：** 用 fake operators + real local task/event store 先证明：候选先落盘再选择；一次开始后不逐人等待；每次导航后有 stable snapshot；每人 commit 后才 advance；pause 在算子边界生效且旧 epoch 不再发命令；takeover 后从规范主页 rerun；重启不自动执行；重复幂等键不重复记录；登录/验证码/限流/歧义/存储失败/写风险立即阻断。运行 `scripts/use-node24 node --test tools/linkedin-local-board/test/continuous-collection-workflow.test.mjs`。

**GREEN 验收命令：**

```bash
scripts/use-node24 node --test tools/linkedin-local-board/test/continuous-collection-workflow.test.mjs tools/linkedin-local-board/test/collection-controller.test.mjs tools/linkedin-local-board/test/collector-task-store.test.mjs tools/linkedin-local-board/test/collector-event-store.test.mjs
scripts/use-node24 node --test tools/linkedin-local-board/test/operator-registry.test.mjs tools/linkedin-local-board/test/collector-v3-contract.test.mjs tools/linkedin-local-board/test/*.test.mjs
```

**完成定义：** 队列、checkpoint、epoch、事件链、逐人记录和 recovery 的事实源一致；已完成联系人在 takeover/recovery 后保留；搜索/资料/公司/可选联系方式动态路径按不可变 scope 执行；生产依赖图不再需要 WebBridge/旧 runner，自动测试零真实网络。

**commit 建议：** `feat(linkedin-board): run continuous readonly collection workflow`，review、commit、push 后进入节点 6。

### Task 6: 节点 6 — 采集工作台 UI 与 runtime projection

**目标：** 把 renderer 从旧“等待 AI 任务”改为用户可发起的采集工作台：输入条件、一次开始、当前联系人、中文当前算子、字段证据、暂停并接管、规范主页重跑、结束任务；runtime projection 从事件/记录恢复并在 localhost 无 preload 时禁用控制。

**主要文件边界：** `tools/linkedin-local-board/runtime-projection.mjs`、`runtime-store.mjs`；`src/renderer/App.tsx`、`CollectionWorkspace.tsx`、`board-state.ts`、`view-model.ts` 及 action bridge/tests；`collector-preload.cjs` 仅暴露四个产品意图；必要的 `server.mjs` 只读状态投影和 `desktop-layout.mjs` 视图连接；对应 runtime/UI/renderer tests。结果表本身留给节点 7。

**RED 行为门：** 先让测试覆盖关键词/职位/地区/target/scope 合同、唯一主按钮、中文状态和 `currentOperatorLabel`、字段证据状态、控制按钮 task/epoch、localhost 无 preload 禁用且解释原因、事件恢复不信任 runtime snapshot、collector/results 往返保留同一 view/session；运行 `scripts/use-node24 npm run test:renderer --workspace @aivoya/linkedin-collector` 与 runtime projection Node tests，新增断言应在实现前失败。

**GREEN 验收命令：**

```bash
scripts/use-node24 npm run test:renderer --workspace @aivoya/linkedin-collector
scripts/use-node24 npm run typecheck --workspace @aivoya/linkedin-collector
scripts/use-node24 npm run build:renderer --workspace @aivoya/linkedin-collector
scripts/use-node24 node --test tools/linkedin-local-board/test/runtime-projection.test.mjs tools/linkedin-local-board/test/collector-ipc-contract.test.mjs tools/linkedin-local-board/test/server.test.mjs
```

**完成定义：** UI 只知道结构化产品意图和中文投影，不暴露 registry ID/selector/script；状态、字段和证据来自同一 Electron 会话的 runtime projection；localhost 控制保持禁用；四个 IPC 意图没有越权写入口。

**commit 建议：** `feat(linkedin-board): add user triggered collector workspace`，review、commit、push 后进入节点 7。

### Task 7: 节点 7 — 结果列表投影与导入预览

**目标：** 将 v2 legacy 与 v3 本地观察统一投影为既有“领英获客”列表，并提供可审阅的字段/证据/警告预览；正式导入或 canonical 提交在专用适配器完成前保持禁用。

**主要文件边界：** `tools/linkedin-local-board/results-projection.mjs`；`test/results-projection.test.mjs`；`server.mjs` 的 `/api/records` 只读读取；renderer `CollectionResults.tsx`、`view-model.ts` 及测试。不得调用 `/api/v1/linkedin/search/save`，不得改写 legacy SQLite/Prisma。

**RED 行为门：** 先覆盖五字段 v2 兼容、v3 单/多 current role、非 Present 任职不进入当前职位/公司、邮箱/电话验证未知、证据/source URL 保留、稳定排序、冲突警告和“汇入线索池”禁用说明；运行 `scripts/use-node24 node --test tools/linkedin-local-board/test/results-projection.test.mjs`。

**GREEN 验收命令：**

```bash
scripts/use-node24 node --test tools/linkedin-local-board/test/results-projection.test.mjs tools/linkedin-local-board/test/server.test.mjs tools/linkedin-local-board/test/data-contract.test.mjs
scripts/use-node24 npm run test:renderer --workspace @aivoya/linkedin-collector
```

**完成定义：** 结果页能读取 v2/v3 投影，未知语义不伪装为空值；多 current role 输出未知 title/company 与 `MULTIPLE_CURRENT_ROLES`；导入按钮明确 disabled 并说明需人工确认及未来专用适配器；任意 POST 仍被拒绝。

**commit 建议：** `feat(linkedin-board): project local observations to results`，review、commit、push 后进入节点 8。

### Task 8: 节点 8 — Electron lifecycle、package、install 与 upgrade

**目标：** 完成 graceful close、任务暂停持久化、重启不自动控制、单实例、动态可信 origin，以及可签名 Electron 构建、安装、备份迁移和升级兼容，确保登录 session、tasks、records、events、avatars 不丢失。

**主要文件边界：** `desktop.mjs`、`server.mjs`、`runtime-store.mjs`、`single-instance.mjs`；`package.json`、`electron-builder.yml`、`build-macos.mjs`、`install-macos.mjs`、`README.md`；`test/runtime-projection.test.mjs`、`test/server.test.mjs`、`test/single-instance.test.mjs`、新增 `test/package-install.test.mjs`。生命周期和打包放在同一节点，避免产生未签名/不可升级的中间交付物。

**RED 行为门：** 先证明 close 被拦截并等待 `pauseForShutdown()` 的 task/event fsync、失败时窗口保持、重启不自动 rerun、第二实例不创建新 view/controller、3377 不被正式 Electron 复用；再检查 builder/preload/main/renderer/production modules 清单、staging+backup+atomic rename、旧 app 不留在 `~/Applications`、数据目录和 partition 不变。运行 `scripts/use-node24 node --test tools/linkedin-local-board/test/package-install.test.mjs tools/linkedin-local-board/test/runtime-projection.test.mjs tools/linkedin-local-board/test/server.test.mjs tools/linkedin-local-board/test/single-instance.test.mjs`，实现前必须失败。

**GREEN 验收命令：**

```bash
scripts/use-node24 node --test tools/linkedin-local-board/test/package-install.test.mjs tools/linkedin-local-board/test/runtime-projection.test.mjs tools/linkedin-local-board/test/server.test.mjs tools/linkedin-local-board/test/single-instance.test.mjs
scripts/use-node24 npm run test --workspace @aivoya/linkedin-collector
scripts/use-node24 npm run typecheck --workspace @aivoya/linkedin-collector
scripts/use-node24 npm run build:linkedin-board:mac
```

**完成定义：** graceful close 只产生 `PAUSED/HUMAN` 并在 fsync 后销毁视图；正式 server 使用本实例随机端口和同源 IPC 校验，localhost 仍只读；签名构建含当前源码 SHA/版本，安装脚本可回滚并把旧 app 备份到应用数据目录，升级后 session 与本地事实完整保留。

**commit 建议：** `build(linkedin-board): package recoverable signed collector`，review、commit、push 后进入节点 9。

### Task 9: 节点 9 — 全量 fixture 行为、安装、视觉 QA 与最终审查

**目标：** 用非生产 fixture、全量自动测试、安装验证和同尺寸视觉证据完成最终审查；记录源码 SHA、包版本、行为结果、安装回滚路径和残余风险，不替用户启动真实批量任务。

**主要文件边界：** `test/fixtures/workflows/{complete-readonly-task,blocked-task}.json`；`verification/2026-09-02-{automated-verification,visual-qa}.md`；`README.md` 的运行/恢复/接管/安全说明；必要的最终覆盖测试。历史 UI 参考仍来自 `.project-knowledge/framework/source/handoffs/linkedin-local-client-2026-09-01/ui-qa-2026-09-01/`。

**RED 行为门：** 先运行 lint、typecheck、renderer build/tests、全部 Node tests、语法检查和 `git diff --check`；fixture 必须覆盖 target=2 的完整只读路径、blocked checkpoint/rate-limit/身份不一致、pause/takeover/rerun/recovery、端口/IPC 安全，并静态证明 production dependency graph 不含 sidecar、WebBridge、Playwright 或真实网络测试入口。任一失败都不得进入视觉门。

**GREEN 验收命令：**

```bash
scripts/use-node24 npm run lint --workspace @aivoya/linkedin-collector
scripts/use-node24 npm run typecheck --workspace @aivoya/linkedin-collector
scripts/use-node24 npm run test --workspace @aivoya/linkedin-collector
scripts/use-node24 node --test tools/linkedin-local-board/test/*.test.mjs
scripts/use-node24 node --check tools/linkedin-local-board/desktop.mjs
scripts/use-node24 node --check tools/linkedin-local-board/server.mjs
scripts/use-node24 npm run install:linkedin-board:mac
codesign --verify --deep --strict --verbose=2 "$HOME/Applications/Aivoya LinkedIn 采集.app"
git diff --check
```

**完成定义：** complete/blocked fixture 与全量自动验证全绿；固定 `1280×800` 采集工作台/结果页截图和 localhost 禁用控制截图已记录；安装包签名、版本 SHA、数据迁移、登录 session 保留和回滚路径已记录；真实 Electron 只验证可见页面、账号和空闲态，真实批量仅保留给用户应用内明确点击；最终文档写入实际输出、截图路径、残余风险和 `final result: passed`。

**commit 建议：** `docs(linkedin-board): record final collector verification and visual QA`，review、commit、push 后才可对 Goal 做最终完成审查。
