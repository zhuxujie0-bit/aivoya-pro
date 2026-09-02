# LinkedIn 人工触发连续算子采集器实施计划

> 2026-09-02 执行粒度已调整：本文件保留为详细技术拆解与历史依据；剩余实现的执行事实源改为 `docs/superpowers/plans/2026-09-02-linkedin-operator-functional-nodes.md`，Goal 不变。

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 在同一个可见 Electron LinkedIn 会话中交付一次人工发起、连续只读白名单算子执行、可暂停接管、可恢复且先本地暂存的 LinkedIn 采集器，并把结果投影到既有“领英获客”列表。

**Architecture:** 主进程独占一个持久 `WebContentsView`、一个串行任务队列和本地 v3 事件/记录存储；不可变任务计划驱动版本化白名单算子，renderer 只能通过受控 preload/IPC 发起四个产品意图。事件链和记录文件是恢复事实源，`runtime-snapshot.json` 只是由它们派生的 UI 投影；页面驱动接收结构化意图和有限快照，不接受任意 URL、selector、脚本或坐标。

**Tech Stack:** Node.js 24、Electron 43、React 19、TypeScript 5.9、Vite 7、原生 Node `node:test`、Vitest 4、Testing Library、原子 JSON 文件、SHA-256、macOS electron-builder。

**Spec:** `docs/superpowers/specs/2026-09-02-linkedin-user-triggered-operator-collector-design.md`

## Global Constraints

- 新任务只写 `schemaVersion: 3`；任务计划创建后不可修改，`planHash` 为规范 JSON 的 SHA-256。
- 关键词长度为 1–200，职位和地区各为 0–120；目标数量为 1–100，UI 只提供 20、50、100；动态上限为每人 0–5，默认 3；搜索最多 10 页；候选队列最多 `min(200, targetCount × 2)` 位。
- 运行状态只允许 `IDLE | RUNNING | PAUSED | BLOCKED | COMPLETED | CANCELLED`，阶段只允许 `SEARCH | RESULTS | PROFILE_ENTRY | PROFILE_SECTION | COMPANY | COMMIT | ADVANCE`。
- 当前联系人稳定键为 `taskId + canonicalProfileUrl`；提交幂等键为 `taskId + canonicalProfileUrl + planHash + recordSchemaVersion`。
- `UNKNOWN` 不等于 `FALSE`；可选字段的 `NOT_PUBLIC | NOT_LOADED | UNKNOWN` 允许继续，身份字段非 `OBSERVED` 以及任意字段 `BLOCKED` 必须阻断。
- 每个实际动作必须对应冻结的版本化 registry ID；安全分类只能是 `READ` 或 `NAVIGATE_READONLY`，禁止动作不注册。
- 每个算子最多一次初始尝试和一次相同前置条件的确定性重试；连续两次页面 URL、可见内容和候选游标均不变即 `BLOCKED`。
- 自动测试只使用本地 DOM/快照夹具、fake `WebContentsView/webContents` 和可控时钟；不得访问真实 LinkedIn，不调用 sidecar、Kimi WebBridge 或 Playwright。
- 不读取/保存密码、Cookie、CSRF Token、验证码、完整 HTML、完整浏览器存储或长期 CDN URL；目录 `0700`，任务/记录/事件/头像文件 `0600`。
- 不实现连接、关注、消息、点赞、评论、分享、发帖、编辑资料、设置变更、验证码绕过、代理、指纹、账号池、随机鼠标或隐藏接口。
- localhost 预览继续只读且使用 `127.0.0.1:3377`；正式 Electron 实例必须拥有系统分配的独占 loopback 端口并校验准确 origin，端口被占用时不得复用未知服务。
- `.project-knowledge/framework/source/handoffs/linkedin-local-client-2026-09-01/USER_TRIGGERED_OPERATOR_COLLECTION_GOAL_2026-09-02.md`、`knowledge/pending` 相关 Goal/前置文档和本次设计 spec 已在前置 commit 完成；实施任务不重复创建、修改或迁移它们。

## 文件地图与执行顺序

先创建 v3 合同和 v2 夹具，再创建 crash-safe 事件/记录存储，再冻结 registry，再实现 epoch/controller/takeover；只有这四个基础层通过后，才能实现 IPC/preload/driver、会话/搜索/资料/公司算子、连续 workflow、React UI、结果投影、端口/打包/安装和视觉验证。现有 `collection-contract.mjs`、`collection-store.mjs` 和 v2 `runtime-snapshot.json` 作为历史只读兼容资产保留；未接线的 `collection-runner.mjs` 与 `webbridge-client.mjs` 在原生连续 workflow 通过覆盖测试后删除，历史由 Git 保留。

---

### Task 1: v3 task/record/evidence schema 与 v2 fixtures

**Files:**
- Create: `tools/linkedin-local-board/collector-v3-contract.mjs`
- Create: `tools/linkedin-local-board/test/collector-v3-contract.test.mjs`
- Create: `tools/linkedin-local-board/test/fixtures/v2/runtime-snapshot.json`
- Create: `tools/linkedin-local-board/test/fixtures/v2/collection-record.json`
- Create: `tools/linkedin-local-board/test/fixtures/v2/account.json`

**Interfaces:**
- Consumes: 现有 `collection-contract.mjs` 的 LinkedIn URL 规范化规则和 v2 文件形状。
- Produces: `createTaskPlan(input, { now })`、`validateTask(task)`、`computePlanHash(plan)`、`createCollectorRecord(input)`、`validateCollectorRecord(record)`、`createEvidence(input)`、`validateEvidence(evidence)`、`sanitizeEvidenceUrl(value)`、`projectV3RecordToLegacy(record)`。
- `createTaskPlan` 返回不可变 `TaskV3`：`{ schemaVersion: 3, taskId, plan, planHash, search, scope, status, controlOwner, epoch, phase, candidateQueue, currentContact, currentOperator, checkpoint, counts, blockedReason, safeNextStep }`；`plan` 固化搜索/范围/限额，`candidateQueue` 上限为 `min(200,targetCount*2)`。
- `createCollectorRecord` 返回 `RecordV3`：`{ recordSchemaVersion: 3, recordId, taskId, canonicalProfileUrl, identity, currentRoles, experiences, education, skills, certifications, languages, contacts, activities, companies, evidenceRefs, operatorEventRefs, contentHash, observedAt }`；`currentRoles` 保留多条明确当前任职。
- `EvidenceV3` 必须含 `subjectType`, `subjectKey`, `fieldPath`, `value`, `sourceUrl`, `pageType`, `section`, `observedAt`, `operatorVersion`, `excerpt`, `contentHash`, `confidence`, `status`。

- [ ] **Step 1: 写失败测试和 v2 夹具**

将当前空 `data/runtime-snapshot.json` 与现有五字段记录合同的最小有效样本复制为三个 v2 fixture；在 `collector-v3-contract.test.mjs` 写以下断言：关键词超长、target 0/101、动态 6、未知 scope、修改 plan 后 hash 不符均抛错；同一规范计划 hash 稳定；多 current role 全部保留；`UNKNOWN`、`NOT_PUBLIC`、`NOT_LOADED`、`BLOCKED`、`OBSERVED` 状态严格区分；`projectV3RecordToLegacy` 对多 current role 输出 `null` 并产生 `MULTIPLE_CURRENT_ROLES`；人员、公司、联系方式和动态来源 URL 均统一移除 query、fragment 与跟踪参数，非 LinkedIn/明确官网的来源 URL 被拒绝。

- [ ] **Step 2: 运行 RED 验证**

运行：

```bash
scripts/use-node24 node --test tools/linkedin-local-board/test/collector-v3-contract.test.mjs
```

预期：FAIL，`ERR_MODULE_NOT_FOUND`（`collector-v3-contract.mjs` 尚不存在）。

- [ ] **Step 3: 写最小合同实现**

在单一模块中使用 `assertPlainObject`、规范 JSON 序列化、递归 `deepFreeze` 和 `createHash('sha256')`；将所有枚举、长度、数量、时间、URL、证据状态和 exact keys 固定为运行时校验，所有嵌套对象和数组一并冻结，并在运行前重新校验 `planHash`。所有 evidence/source URL 统一经过 `sanitizeEvidenceUrl`，删除 query、fragment 和已知 tracking 参数。只读识别 v2 fixture，不把 v2 文件改写为 v3。

- [ ] **Step 4: 运行 GREEN 验证**

运行：

```bash
scripts/use-node24 node --test tools/linkedin-local-board/test/collector-v3-contract.test.mjs
scripts/use-node24 node --test tools/linkedin-local-board/test/collection-contract.test.mjs tools/linkedin-local-board/test/data-contract.test.mjs
```

预期：新增合同测试全部 PASS；既有 v2 合同测试全部 PASS。

- [ ] **Step 5: 提交检查点**

```bash
git add tools/linkedin-local-board/collector-v3-contract.mjs tools/linkedin-local-board/test/collector-v3-contract.test.mjs tools/linkedin-local-board/test/fixtures/v2
git commit -m "feat(linkedin-board): add v3 collector contracts"
```

### Task 2: crash-safe immutable event files、幂等与恢复

**Files:**
- Create: `tools/linkedin-local-board/collector-event-store.mjs`
- Create: `tools/linkedin-local-board/collector-task-store.mjs`
- Create: `tools/linkedin-local-board/test/collector-event-store.test.mjs`
- Create: `tools/linkedin-local-board/test/collector-task-store.test.mjs`

**Interfaces:**
- Consumes: Task 1 的 `TaskV3`、`RecordV3`、`validate*` 和 plan/idempotency key。
- Produces: `createCollectorEventStore(dataDir)`，其 `append(taskId, event)`、`readVerified(taskId)`、`recover(taskId)`；`createCollectorTaskStore(dataDir,eventStore)`，其 `createTask(task)`、`commitContact({ task, record })`、`readTask(taskId)`、`writeCheckpoint(task)`、`deriveRuntimeSnapshot(taskId)`。
- 事件文件路径固定为 `tasks/<taskId>/events/<sequence>-<eventId>.json`，事件含 `sequence`, `eventId`, `previousHash`, `eventHash`, `type`, `payload`, `occurredAt`；记录版本写入 `records/<recordId>.json`，事件目录 append-only。
- `commitContact` 严格执行 record temp write → flush/fsync → atomic rename → `CONTACT_COMMITTED` event fsync/rename → task checkpoint/cursor atomic update → runtime projection；重复幂等键返回已有 commit，不新增记录/计数。

- [ ] **Step 1: 写失败测试**

覆盖：目录权限 `0700`、事件/记录 `0600`；序号从 1 连续、哈希链连续；临时文件被忽略但产生恢复 warning；缺序号、重复序号、前哈希/当前哈希错误、记录缺失/哈希不符进入 storage block；record 无 commit event 作为孤儿不计数；重复幂等键不重复计数；提交顺序在注入故障时可观察。

- [ ] **Step 2: 运行 RED 验证**

运行：

```bash
scripts/use-node24 node --test tools/linkedin-local-board/test/collector-event-store.test.mjs tools/linkedin-local-board/test/collector-task-store.test.mjs
```

预期：FAIL，`ERR_MODULE_NOT_FOUND`（事件/任务存储模块不存在）。

- [ ] **Step 3: 实现 crash-safe 存储**

使用 `open(tempPath,'wx',0o600)` 写临时文件，`handle.sync()` 后 `rename`，再打开父目录执行 `sync`；事件 hash 对规范 JSON（不含 `eventHash`）计算；所有写操作通过单任务内存队列和跨进程 lock 串行化。恢复只读取正式事件文件，严格拒绝修补历史。

- [ ] **Step 4: 运行 GREEN 与回归验证**

运行：

```bash
scripts/use-node24 node --test tools/linkedin-local-board/test/collector-event-store.test.mjs tools/linkedin-local-board/test/collector-task-store.test.mjs tools/linkedin-local-board/test/runtime-store.test.mjs tools/linkedin-local-board/test/collection-store.test.mjs
```

预期：新增 crash/recovery 测试和既有并发原子写测试全部 PASS；测试输出证明重复提交只产生一条 `CONTACT_COMMITTED`。

- [ ] **Step 5: 提交检查点**

```bash
git add tools/linkedin-local-board/collector-event-store.mjs tools/linkedin-local-board/collector-task-store.mjs tools/linkedin-local-board/test/collector-event-store.test.mjs tools/linkedin-local-board/test/collector-task-store.test.mjs
git commit -m "feat(linkedin-board): add crash-safe collector event store"
```

### Task 3: executable operator registry contract

**Files:**
- Create: `tools/linkedin-local-board/operator-registry.mjs`
- Create: `tools/linkedin-local-board/test/operator-registry.test.mjs`

**Interfaces:**
- Consumes: Task 1 的 page/field/evidence enums和安全边界。
- Produces: `OPERATOR_REGISTRY`（冻结的完整目录）、`getOperatorDefinition(id)`、`validateOperatorInvocation(invocation, pageState)`、`operatorInputFromTask(task, id)`、`assertReadOnlyOperator(id)`。
- Registry 必须完整包含：`session.assert@1`, `page.snapshot@1`, `page.wait-stable@1`, `page.scroll-next@1`, `search.apply@1`, `results.read@1`, `results.next-page@1`, `results.select-next@1`, `profile.enter-standard@1`, `profile.open-section@1`, `profile.read-section@1`, `profile.open-contact-info@1`, `profile.read-contact-info@1`, `profile.open-activity@1`, `profile.read-activity@1`, `company.enter@1`, `company.read-overview@1`, `navigation.restore-results@1`, `evidence.commit@1`, `contact.advance@1`。
- 每个定义包含 `name`, `labelZh`, `version`, `allowedPageTypes`, `anchor`, `action`, `postcondition`, `timeoutMs`, `noProgressRule`, `securityClass`, `inputSchema`, `outputSchema`；`labelZh` 是主进程可投影给 UI 的固定中文名称，输入只接受任务枚举，不接受 arbitrary URL/selector/script/coordinate。

- [ ] **Step 1: 写失败测试**

断言 20 个 ID 全部存在且版本固定，每个定义具有非空且不泄露 registry ID 的中文 `labelZh`；未知 ID、错误 page type、错误 anchor、任意 selector/URL/script/coordinate、非 `READ`/`NAVIGATE_READONLY` 安全分类均拒绝；`Connect/Follow/Message/Like/Comment/Repost/Post/Apply` 没有 registry 定义且调用返回稳定 `WRITE_ACTION_FORBIDDEN`。

- [ ] **Step 2: 运行 RED 验证**

运行：

```bash
scripts/use-node24 node --test tools/linkedin-local-board/test/operator-registry.test.mjs
```

预期：FAIL，`ERR_MODULE_NOT_FOUND`（`operator-registry.mjs` 不存在）。

- [ ] **Step 3: 冻结可执行目录**

用 `Object.freeze` 冻结每个定义和 registry；`validateOperatorInvocation` 只校验结构化 `operatorId`, `taskId`, `epoch`, `pageType`, `anchorKey`, `input`；页面动作输出只含结构化结果、稳定错误码、证据引用和前后条件。

- [ ] **Step 4: 运行 GREEN 验证**

运行：

```bash
scripts/use-node24 node --test tools/linkedin-local-board/test/operator-registry.test.mjs
```

预期：全部 PASS，且测试能证明 registry 中不存在写操作 ID。

- [ ] **Step 5: 提交检查点**

```bash
git add tools/linkedin-local-board/operator-registry.mjs tools/linkedin-local-board/test/operator-registry.test.mjs
git commit -m "feat(linkedin-board): freeze readonly operator registry"
```

### Task 4: controller、epoch 与人工 takeover

**Files:**
- Create: `tools/linkedin-local-board/collector-epoch-controller.mjs`
- Create: `tools/linkedin-local-board/collection-controller.mjs`
- Create: `tools/linkedin-local-board/test/collector-epoch-controller.test.mjs`
- Create: `tools/linkedin-local-board/test/collection-controller.test.mjs`
- Modify: `tools/linkedin-local-board/collector-task-store.mjs`
- Modify: `tools/linkedin-local-board/test/collector-task-store.test.mjs`

**Interfaces:**
- Consumes: Task 1 的 task contract、Task 2 的 task/event store、Task 3 的 registry，以及抽象 `PageDriver`：`assertSession()`, `snapshot()`, `execute(invocation, { signal })`, `abort()`, `viewId`, `sessionPartition`。
- Extends: Task 2 store 新增 `commitTaskTransition({ taskId, expectedEpoch, transitionId, eventType, nextTask, occurredAt })`。它在 task lock 内读取权威 task、校验 plan 不变和 epoch、先追加受控事件（`TASK_STARTED | CONTROL_CHANGED | TASK_BLOCKED | TASK_CANCELLED | TASK_RECOVERED`），再原子写 nextTask；event payload 保存 transitionId、from/to 状态/owner/epoch 和 nextTask hash。相同 transitionId 重试验证事件与 nextTask 后补写缺失 task，不重复追加；冲突 fail closed。
- Produces: `createCollectionController({ taskStore, registry, driver, clock })`；`startTask(plan)`、`pauseAndTakeOver({ taskId, expectedEpoch })`、`rerunCurrent({ taskId, expectedEpoch })`、`cancelTask({ taskId, expectedEpoch })`、`pauseForShutdown()`、`getState(taskId)`。单任务运行时的 `pauseForShutdown()` 返回 `Promise<{ taskId: string | null, epoch: number | null, status: 'IDLE' | 'PAUSED' }>`，若存在 `RUNNING` 任务则中止等待、递增 epoch、持久化 `PAUSED/HUMAN` 并等待 task/event fsync 后才 resolve；无运行任务时幂等返回 `IDLE`。
- `createEpochController(task)` 提供 `current()`, `takeOwnership(owner)`, `assert(expectedEpoch)`, `abortStaleQueue()`；接管/重跑/取消每次先递增并持久化 epoch，旧队列在发下一条命令前失效。

- [ ] **Step 1: 写失败测试**

用 real task/event store + fake driver 证明：未点击 `startTask` 不执行；开始后串行执行；当前算子完成后才 pause；pause 后 `PAUSED/HUMAN`、旧队列不再发命令；rerun 递增 epoch，先 session/page 检查，再从 `profile.enter-standard@1` 进入；cancel 递增 epoch、可中止等待；重复开始 `RUNNING/PAUSED/BLOCKED` 被拒绝；`pauseForShutdown()` 在无任务时幂等、在运行时中止等待并且只有 `PAUSED/HUMAN` event + task fsync 后才 resolve；重启不自动执行。另用真实文件系统故障边界验证 control event 已写/task 未写时相同 transitionId 重试只补写 task，事件不重复；不同 nextTask/transitionId 冲突阻断。

- [ ] **Step 2: 运行 RED 验证**

运行：

```bash
scripts/use-node24 node --test tools/linkedin-local-board/test/collector-epoch-controller.test.mjs tools/linkedin-local-board/test/collection-controller.test.mjs
```

预期：FAIL，`ERR_MODULE_NOT_FOUND`（controller 模块不存在）。

- [ ] **Step 3: 实现最小控制器**

先在 task store 实现幂等 `commitTaskTransition`，让控制权事件成为状态恢复事实；将每次算子执行包在 `AbortController` 中，读取 task 后只按 registry ID 调度；所有状态/owner/epoch 变更只经 transition store 提交，再暴露给 UI；epoch assertion 放在每条命令发送前和结果提交前；错误只转换为 spec 中稳定阻断码，不自动重试阻断条件。

- [ ] **Step 4: 运行 GREEN 验证**

运行：

```bash
scripts/use-node24 node --test tools/linkedin-local-board/test/collector-epoch-controller.test.mjs tools/linkedin-local-board/test/collection-controller.test.mjs tools/linkedin-local-board/test/collector-event-store.test.mjs tools/linkedin-local-board/test/collector-task-store.test.mjs
```

预期：所有 controller/epoch 测试 PASS；断言日志中没有旧 epoch 命令，且 takeover 保留已提交联系人。

- [ ] **Step 5: 提交检查点**

```bash
git add tools/linkedin-local-board/collector-epoch-controller.mjs tools/linkedin-local-board/collection-controller.mjs tools/linkedin-local-board/test/collector-epoch-controller.test.mjs tools/linkedin-local-board/test/collection-controller.test.mjs tools/linkedin-local-board/collector-task-store.mjs tools/linkedin-local-board/test/collector-task-store.test.mjs
git commit -m "feat(linkedin-board): add epoch aware collection controller"
```

### Task 5: IPC/preload、native driver 与 Electron trusted origin

**Files:**
- Create: `tools/linkedin-local-board/collector-ipc-contract.mjs`
- Create: `tools/linkedin-local-board/collector-preload.cjs`
- Create: `tools/linkedin-local-board/native-page-driver.mjs`
- Create: `tools/linkedin-local-board/test/collector-ipc-contract.test.mjs`
- Create: `tools/linkedin-local-board/test/native-page-driver.test.mjs`
- Modify: `tools/linkedin-local-board/desktop.mjs`
- Modify: `tools/linkedin-local-board/server.mjs`
- Modify: `tools/linkedin-local-board/desktop-layout.mjs`

**Interfaces:**
- Consumes: Task 4 controller，现有同一 `linkedinView`、`persist:aivoya-linkedin-local-board` partition 和 Board renderer。
- Produces: `createNativePageDriver({ webContents, viewId, sessionPartition, clock })`，实现 `assertSession()`, `snapshot()`, `execute(invocation,{signal})`, `abort()`；`registerCollectorIpc({ ipcMain, controller, trustedOrigin, trustedWebContents })`，只接受 `event.sender === trustedWebContents` 且 `event.senderFrame === trustedWebContents.mainFrame`；preload 只暴露 `startTask`, `pauseAndTakeOver`, `rerunCurrent`, `endTask`。`startTask` 只携带结构化输入和一次性 `requestNonce`，由主进程生成 `taskId/epoch=0`；其余三个命令必须携带 `taskId` 与 `expectedEpoch`。
- 正式 Electron server 通过 `listen(0, HOST)` 返回 `{ server, origin, port }`；窗口加载该 origin，IPC 同时校验 `event.senderFrame.url` 的 origin、top frame 身份和当前 window；localhost 3377 不注册写 IPC。

- [ ] **Step 1: 写失败测试**

用 fake webContents/view 断言 driver 只接收 registry invocation；任意 `javascript:`, 非 LinkedIn URL、selector、坐标、完整 HTML 和跨 session 请求拒绝；IPC 只暴露四个键；非预期 `event.sender`、非 `mainFrame` 子 frame、错误 origin、错误 epoch 被拒绝；重复 `requestNonce` 只创建一个任务；3377 上 `POST /api/state` 仍为 405；即使 3377 已被预览服务占用，正式 Electron 仍创建自己的随机端口且绝不复用旧 server；静态测试证明 boardView 的 `webPreferences.preload` 精确指向 `fileURLToPath(new URL('./collector-preload.cjs', import.meta.url))`。

- [ ] **Step 2: 运行 RED 验证**

运行：

```bash
scripts/use-node24 node --test tools/linkedin-local-board/test/collector-ipc-contract.test.mjs tools/linkedin-local-board/test/native-page-driver.test.mjs
```

预期：FAIL，`ERR_MODULE_NOT_FOUND`（IPC/driver 模块不存在）。

- [ ] **Step 3: 实现受控桥接和 driver**

preload 使用 `contextBridge` 固定暴露四个方法，先本地 exact-schema 校验再 `ipcRenderer.invoke`；`desktop.mjs` 用 `fileURLToPath(new URL('./collector-preload.cjs', import.meta.url))` 把它绑定到 sandbox/context-isolated boardView；主进程包装器校验 sender、`mainFrame`、origin 和 epoch 后调用 controller。删除探测/复用固定 3377 服务的逻辑，正式 Electron 只使用本进程 `listen(0)` 返回的 origin，并把该 origin 同步传入 board URL allowlist。driver 在本任务只建立按 registry action 选择冻结本地 executor 的安全分派骨架、会话/URL校验、abort 与未知 action fail-closed；Tasks 6–8 随页面算子逐批加入仓库内固定、版本化 executor。renderer、AI 和调用方不能提供脚本文本、executor、selector 或坐标。绝不调用 WebBridge、Playwright、sidecar 或隐藏网络接口。

- [ ] **Step 4: 运行 GREEN 与 Electron 静态回归**

运行：

```bash
scripts/use-node24 node --test tools/linkedin-local-board/test/collector-ipc-contract.test.mjs tools/linkedin-local-board/test/native-page-driver.test.mjs tools/linkedin-local-board/test/desktop-layout.test.mjs tools/linkedin-local-board/test/server.test.mjs
scripts/use-node24 node --check tools/linkedin-local-board/desktop.mjs
```

预期：全部 PASS；测试证明 driver 的 `viewId` 和 `sessionPartition` 在 collector/results 切换中不变。

- [ ] **Step 5: 提交检查点**

```bash
git add tools/linkedin-local-board/collector-ipc-contract.mjs tools/linkedin-local-board/collector-preload.cjs tools/linkedin-local-board/native-page-driver.mjs tools/linkedin-local-board/test/collector-ipc-contract.test.mjs tools/linkedin-local-board/test/native-page-driver.test.mjs tools/linkedin-local-board/desktop.mjs tools/linkedin-local-board/server.mjs tools/linkedin-local-board/desktop-layout.mjs
git commit -m "feat(linkedin-board): add trusted native driver and ipc"
```

### Task 6: session、search 与 results operators

**Files:**
- Create: `tools/linkedin-local-board/operators/page-operators.mjs`
- Create: `tools/linkedin-local-board/operators/session-operators.mjs`
- Create: `tools/linkedin-local-board/operators/search-operators.mjs`
- Create: `tools/linkedin-local-board/operators/results-operators.mjs`
- Modify: `tools/linkedin-local-board/native-page-driver.mjs`
- Create: `tools/linkedin-local-board/test/operators-page.test.mjs`
- Create: `tools/linkedin-local-board/test/operators-session.test.mjs`
- Create: `tools/linkedin-local-board/test/operators-search-results.test.mjs`
- Create: `tools/linkedin-local-board/test/fixtures/dom/search-results.html`
- Create: `tools/linkedin-local-board/test/fixtures/dom/login.html`

**Interfaces:**
- Consumes: Task 3 registry、Task 5 `PageDriver`、Task 1 task plan。
- Produces: `snapshotPage(ctx)`, `waitForStablePage(ctx)`, `scrollNextViewport(ctx)`, `restoreSearchResults(ctx)`, `sessionAssert(ctx)`, `applySearch(ctx)`, `readResults(ctx)`, `nextResultsPage(ctx)`, `selectNextResult(ctx)`；并把对应固定 action executor 绑定到 `native-page-driver.mjs` 的冻结分派表。所有函数返回 `{ status, page, observations, evidenceRefs, blockedReason }`，候选输出为 canonical profile URL、规范姓名、结果序号和来源证据。

- [ ] **Step 1: 写本地页面夹具失败测试**

用 `test/fixtures/dom/search-results.html` 和 `test/fixtures/dom/login.html` 测试有限页面 snapshot、锚点稳定等待、单视口滚动后新内容校验、搜索上下文恢复、登录门、验证码/限流门、唯一搜索入口、人员筛选、结果卡规范主页、缺主页、分页唯一性、10 页上限、候选队列上限与连续无进展阻断；夹具中不得放真实账号或真实 HTML 页面。

- [ ] **Step 2: 运行 RED 验证**

运行：

```bash
scripts/use-node24 node --test tools/linkedin-local-board/test/operators-page.test.mjs tools/linkedin-local-board/test/operators-session.test.mjs tools/linkedin-local-board/test/operators-search-results.test.mjs
```

预期：FAIL，`ERR_MODULE_NOT_FOUND`（operators 模块不存在）。

- [ ] **Step 3: 实现确定性 session/search/results 解析**

page primitives 分别实现 registry 中的 `page.snapshot@1`、`page.wait-stable@1`、`page.scroll-next@1` 和 `navigation.restore-results@1`；session 只判断当前可见页面 URL/有限文本；search 参数只来自 task contract；results 先持久化候选主页再推进；分页仅接受唯一按钮；每个算子记录前后页面状态和 operator event，不根据缺少卡片推断无更多结果。

- [ ] **Step 4: 运行 GREEN 验证**

运行：

```bash
scripts/use-node24 node --test tools/linkedin-local-board/test/operators-page.test.mjs tools/linkedin-local-board/test/operators-session.test.mjs tools/linkedin-local-board/test/operators-search-results.test.mjs
```

预期：全部 PASS；fixture 测试不产生任何网络请求。

- [ ] **Step 5: 提交检查点**

```bash
git add tools/linkedin-local-board/operators tools/linkedin-local-board/native-page-driver.mjs tools/linkedin-local-board/test/operators-page.test.mjs tools/linkedin-local-board/test/operators-session.test.mjs tools/linkedin-local-board/test/operators-search-results.test.mjs tools/linkedin-local-board/test/fixtures/dom
git commit -m "feat(linkedin-board): add readonly search operators"
```

### Task 7: profile operators 与逐字段证据

**Files:**
- Create: `tools/linkedin-local-board/operators/profile-operators.mjs`
- Create: `tools/linkedin-local-board/profile-page-parser-v3.mjs`
- Modify: `tools/linkedin-local-board/native-page-driver.mjs`
- Create: `tools/linkedin-local-board/test/operators-profile.test.mjs`
- Create: `tools/linkedin-local-board/test/fixtures/dom/profile-sections.html`
- Create: `tools/linkedin-local-board/test/fixtures/dom/profile-contact-info.html`
- Create: `tools/linkedin-local-board/test/fixtures/dom/profile-activity.html`

**Interfaces:**
- Consumes: Task 6 当前联系人、Task 5 driver、Task 1 `createEvidence`。
- Produces: `enterStandardProfile(ctx)`, `openProfileSection(ctx, section)`, `readProfileSection(ctx, section)`, `openContactInfo(ctx)`, `readContactInfo(ctx)`, `openActivity(ctx)`, `readActivity(ctx)`，并扩展 native driver 的冻结分派表；`section` 只允许 `about | experience | education | skills`；活动只返回任务限额内观察。

- [ ] **Step 1: 写失败测试**

测试规范主页 URL/姓名身份必须一致；顶部姓名、标题、地区、关注者/联系人数量和头像可用性来源明确；当前任职必须出现 `Present|至今|目前|当前`；历史职位不能投影为当前；联系方式仅保存明确可见邮箱/电话/网站；缺失、歧义、未加载分别产生对应证据状态。

- [ ] **Step 2: 运行 RED 验证**

运行：

```bash
scripts/use-node24 node --test tools/linkedin-local-board/test/operators-profile.test.mjs
```

预期：FAIL，`ERR_MODULE_NOT_FOUND`（profile operator/parser 模块不存在）。

- [ ] **Step 3: 实现受控区块解析**

每个区块只读取有限可见 DOM/快照并为每个字段调用 `createEvidence`；置信度 `<0.85` 或无摘录保存 `UNKNOWN`；身份无法确定立即阻断；不保存完整 HTML、Cookie、验证码或 CDN URL。

- [ ] **Step 4: 运行 GREEN 验证**

运行：

```bash
scripts/use-node24 node --test tools/linkedin-local-board/test/operators-profile.test.mjs tools/linkedin-local-board/test/collector-v3-contract.test.mjs
```

预期：全部 PASS；测试明确证明 `UNKNOWN` 不会被转成 `FALSE`，且历史任职不被选成当前任职。

- [ ] **Step 5: 提交检查点**

```bash
git add tools/linkedin-local-board/operators/profile-operators.mjs tools/linkedin-local-board/profile-page-parser-v3.mjs tools/linkedin-local-board/native-page-driver.mjs tools/linkedin-local-board/test/operators-profile.test.mjs tools/linkedin-local-board/test/fixtures/dom/profile-sections.html tools/linkedin-local-board/test/fixtures/dom/profile-contact-info.html tools/linkedin-local-board/test/fixtures/dom/profile-activity.html
git commit -m "feat(linkedin-board): add evidence backed profile operators"
```

### Task 8: company operator 与公司/关联关系观察

**Files:**
- Create: `tools/linkedin-local-board/operators/company-operators.mjs`
- Modify: `tools/linkedin-local-board/native-page-driver.mjs`
- Create: `tools/linkedin-local-board/test/operators-company.test.mjs`
- Create: `tools/linkedin-local-board/test/fixtures/dom/company-overview.html`

**Interfaces:**
- Consumes: Task 7 明确当前任职证据、Task 5 driver、Task 1 company/evidence schema。
- Produces: `enterCompany(ctx)`、`readCompanyOverview(ctx)` 并扩展 native driver 的冻结分派表；公司观察包含名称、LinkedIn URL、行业、规模、总部、官网、简介、关注者数量和字段证据；公司入口只接受明确当前任职关联的公司 URL。

- [ ] **Step 1: 写失败测试**

覆盖公司 URL/名称不匹配阻断、无明确当前任职时禁止进入公司页、公司概览有限区块字段逐一带证据、官网 query/fragment/tracking 参数剥离、公司可选路径未选时不调用 driver。

- [ ] **Step 2: 运行 RED 验证**

运行：

```bash
scripts/use-node24 node --test tools/linkedin-local-board/test/operators-company.test.mjs
```

预期：FAIL，`ERR_MODULE_NOT_FOUND`（company operator 模块不存在）。

- [ ] **Step 3: 实现只读公司观察**

先验证人员当前任职证据和 company anchor，再导航并读取有限概览；任何非 LinkedIn 页面、身份歧义、唯一入口缺失都返回稳定阻断码，不猜测公司信息。

- [ ] **Step 4: 运行 GREEN 验证**

运行：

```bash
scripts/use-node24 node --test tools/linkedin-local-board/test/operators-company.test.mjs tools/linkedin-local-board/test/operators-profile.test.mjs
```

预期：全部 PASS；可选公司路径不影响未选择公司范围的 profile 任务。

- [ ] **Step 5: 提交检查点**

```bash
git add tools/linkedin-local-board/operators/company-operators.mjs tools/linkedin-local-board/native-page-driver.mjs tools/linkedin-local-board/test/operators-company.test.mjs tools/linkedin-local-board/test/fixtures/dom/company-overview.html
git commit -m "feat(linkedin-board): add readonly company operator"
```

### Task 9: continuous workflow 与逐人提交推进

**Files:**
- Create: `tools/linkedin-local-board/continuous-collection-workflow.mjs`
- Create: `tools/linkedin-local-board/test/continuous-collection-workflow.test.mjs`
- Delete after GREEN: `tools/linkedin-local-board/collection-runner.mjs`
- Delete after GREEN: `tools/linkedin-local-board/webbridge-client.mjs`
- Delete after GREEN: `tools/linkedin-local-board/test/collection-runner.test.mjs`
- Delete after GREEN: `tools/linkedin-local-board/test/webbridge-client.test.mjs`

**Interfaces:**
- Consumes: Task 4 controller、Task 6–8 operators、Task 2 `commitContact`。
- Produces: `createContinuousCollectionWorkflow({ controller, operators, taskStore, clock })`；`runTask(taskId)` 按 `SEARCH → RESULTS → PROFILE_ENTRY → PROFILE_SECTION → COMPANY → COMMIT → ADVANCE` 运行；每位联系人完成后立即 `commitContact`，达到 target、没有更多结果、cancel 或 blocked 时产生终态。

- [ ] **Step 1: 写失败测试**

用 fake operators 验证一次开始后不逐人等待；每次导航后必经 `page.wait-stable@1` 和 `page.snapshot@1`；延迟加载结果时按上限调用 `page.scroll-next@1`；每位联系人完成后先调用 `navigation.restore-results@1` 再选择下一位；target=2 在第二个联系人提交后 `COMPLETED`；分页耗尽正常完成；可选字段 `NOT_PUBLIC/NOT_LOADED/UNKNOWN` 继续；登录、验证码、限流、歧义、存储失败、禁止写风险立即阻断；每位联系人单独提交且已完成联系人在 takeover 后保留；重复运行同一幂等键不重复记录。

- [ ] **Step 2: 运行 RED 验证**

运行：

```bash
scripts/use-node24 node --test tools/linkedin-local-board/test/continuous-collection-workflow.test.mjs
```

预期：FAIL，`ERR_MODULE_NOT_FOUND`（workflow 模块不存在）。

- [ ] **Step 3: 实现确定性 workflow**

由 task 的不可变 scope 生成 operator invocation；每次导航后固定执行稳定等待和有限快照，只有 registry 允许时执行受限滚动；在每个边界读取 epoch；将 operator output、证据引用、尝试次数和稳定错误码写事件；`evidence.commit@1` 只调用 Task 2 事务；`contact.advance@1` 更新候选游标，随后通过 `navigation.restore-results@1` 恢复已保存搜索上下文，再执行 `results.select-next@1`。新 workflow 和全部替代覆盖测试 GREEN 后，删除未接线的 WebBridge client/runner 与其专用测试；不得在删除前让新测试依赖旧实现。

- [ ] **Step 4: 运行 GREEN 与全链回归**

运行：

```bash
scripts/use-node24 node --test tools/linkedin-local-board/test/continuous-collection-workflow.test.mjs tools/linkedin-local-board/test/operator-registry.test.mjs tools/linkedin-local-board/test/collector-v3-contract.test.mjs tools/linkedin-local-board/test/collection-store.test.mjs
```

预期：workflow、registry、v3 contract 和 v2 store 兼容测试全部 PASS；产物与生产 import 中不再出现 `webbridge-client.mjs` 或旧 runner，输出不含真实 LinkedIn 网络访问。

- [ ] **Step 5: 提交检查点**

```bash
git add -A tools/linkedin-local-board/continuous-collection-workflow.mjs tools/linkedin-local-board/collection-runner.mjs tools/linkedin-local-board/webbridge-client.mjs tools/linkedin-local-board/test/continuous-collection-workflow.test.mjs tools/linkedin-local-board/test/collection-runner.test.mjs tools/linkedin-local-board/test/webbridge-client.test.mjs
git commit -m "feat(linkedin-board): run continuous readonly collection workflow"
```

### Task 10: React UI 与四个用户控制意图

**Files:**
- Create: `tools/linkedin-local-board/src/renderer/collector-actions.ts`
- Modify: `tools/linkedin-local-board/src/renderer/App.tsx`
- Modify: `tools/linkedin-local-board/src/renderer/CollectionWorkspace.tsx`
- Modify: `tools/linkedin-local-board/src/renderer/CollectionResults.tsx`
- Modify: `tools/linkedin-local-board/src/renderer/board-state.ts`
- Modify: `tools/linkedin-local-board/src/renderer/view-model.ts`
- Modify: `tools/linkedin-local-board/src/renderer/App.test.tsx`
- Modify: `tools/linkedin-local-board/src/renderer/view-model.test.ts`
- Create: `tools/linkedin-local-board/src/renderer/collector-actions.test.ts`

**Interfaces:**
- Consumes: `/api/state` 的 v3 runtime projection（只含 `currentOperatorLabel` 中文投影，不含 registry ID）和 preload 的四个方法。
- Produces: `CollectorActions` 的 `startTask(input)`, `pauseAndTakeOver(taskId,expectedEpoch)`, `rerunCurrent(taskId,expectedEpoch)`, `endTask(taskId,expectedEpoch)`；renderer 不知道 registry ID、selector、任意 URL 或页面脚本。

- [ ] **Step 1: 写 UI 失败测试**

测试任务输入和唯一主按钮；关键词/职位/地区/target/scope 校验；空态显示“等待开始”而不是“等待 AI 任务”；按钮调用四个产品意图并携带 task/epoch；状态中文映射、当前联系人/阶段/`currentOperatorLabel`、字段证据、暂停接管/重跑/结束和具体阻断下一步可见；传入 registry ID 时合同拒绝或不渲染；localhost 没有 preload 时四个控制按钮禁用并说明原因；collector/results 往返保留同一会话状态。

- [ ] **Step 2: 运行 RED 验证**

运行：

```bash
scripts/use-node24 npm run test:renderer --workspace @aivoya/linkedin-collector
```

预期：新增 action/UI 断言 FAIL，因旧 UI 没有任务输入、控制权按钮和 v3 状态映射。

- [ ] **Step 3: 实现 renderer 控制面板**

增加受控表单、中文状态和证据状态标签；`startTask` 只提交结构化任务合同；`pauseAndTakeOver` 文案说明当前算子边界；`rerunCurrent` 明确从规范主页重跑；`endTask` 需单独确认；所有按钮执行后等待 `/api/state` 轮询投影，不在 renderer 直接修改本地文件。

- [ ] **Step 4: 运行 GREEN/build/typecheck**

运行：

```bash
scripts/use-node24 npm run test:renderer --workspace @aivoya/linkedin-collector
scripts/use-node24 npm run typecheck --workspace @aivoya/linkedin-collector
scripts/use-node24 npm run build:renderer --workspace @aivoya/linkedin-collector
```

预期：renderer 测试全部 PASS；typecheck 和 Vite build PASS；产物仅引用同源本地资源。

- [ ] **Step 5: 提交检查点**

```bash
git add tools/linkedin-local-board/src/renderer
git commit -m "feat(linkedin-board): add user triggered collector controls"
```

### Task 11: results projection 与既有结果列表读取

**Files:**
- Create: `tools/linkedin-local-board/results-projection.mjs`
- Create: `tools/linkedin-local-board/test/results-projection.test.mjs`
- Modify: `tools/linkedin-local-board/server.mjs`
- Modify: `tools/linkedin-local-board/src/renderer/CollectionResults.tsx`
- Modify: `tools/linkedin-local-board/src/renderer/view-model.ts`
- Modify: `tools/linkedin-local-board/src/renderer/view-model.test.ts`

**Interfaces:**
- Consumes: Task 1 `RecordV3`/v2 records和事件恢复结果。
- Produces: `projectRecordForResults(record)` 与 `projectRecordsForResults(records)`，稳定提供 `recordId`, `fullName`, `title`, `companyName`, `location`, `email`, `linkedinUrl`, `sourceUrl`, `observedAt`, `fieldStates`, `warnings`；多 current role 输出未知 title/company 和 `MULTIPLE_CURRENT_ROLES`。
- `/api/records` 同时读取 v2 legacy 结果和 v3 projection；本任务不调用 `/api/v1/linkedin/search/save`，不执行 canonical 写入。

- [ ] **Step 1: 写失败测试**

覆盖五字段 legacy record 只读兼容、v3 单当前任职映射、多当前任职不擅自选择、未明确 Present 的任职不进入 current title/company、邮箱/电话验证状态未知、证据和 source URL 保留、查询按姓名/公司/状态稳定排序。

- [ ] **Step 2: 运行 RED 验证**

运行：

```bash
scripts/use-node24 node --test tools/linkedin-local-board/test/results-projection.test.mjs
```

预期：FAIL，`ERR_MODULE_NOT_FOUND`（`results-projection.mjs` 不存在）。

- [ ] **Step 3: 实现投影和读取**

只从本地 v3 observation/evidence 计算列表 DTO；空/未知显示中文未知语义，不输出空字符串伪装成功；结果列表的“汇入线索池”保持禁用并说明需未来专用适配器和人工确认；不修改旧 SQLite/Prisma。

- [ ] **Step 4: 运行 GREEN 与 server 回归**

运行：

```bash
scripts/use-node24 node --test tools/linkedin-local-board/test/results-projection.test.mjs tools/linkedin-local-board/test/server.test.mjs tools/linkedin-local-board/test/data-contract.test.mjs
```

预期：全部 PASS；`GET /api/records` 可读取 v2 与 v3 projection，任意 POST 仍拒绝。

- [ ] **Step 5: 提交检查点**

```bash
git add tools/linkedin-local-board/results-projection.mjs tools/linkedin-local-board/test/results-projection.test.mjs tools/linkedin-local-board/server.mjs tools/linkedin-local-board/src/renderer/CollectionResults.tsx tools/linkedin-local-board/src/renderer/view-model.ts tools/linkedin-local-board/src/renderer/view-model.test.ts
git commit -m "feat(linkedin-board): project local observations to results"
```

### Task 12: runtime projection、生命周期和安全服务边界

**Files:**
- Create: `tools/linkedin-local-board/runtime-projection.mjs`
- Create: `tools/linkedin-local-board/test/runtime-projection.test.mjs`
- Modify: `tools/linkedin-local-board/runtime-store.mjs`
- Modify: `tools/linkedin-local-board/desktop.mjs`
- Modify: `tools/linkedin-local-board/server.mjs`
- Modify: `tools/linkedin-local-board/test/server.test.mjs`
- Modify: `tools/linkedin-local-board/test/single-instance.test.mjs`

**Interfaces:**
- Consumes: Task 2 recovery truth、Task 4 lifecycle、Task 9 workflow、Task 11 result projection。
- Produces: `deriveRuntimeSnapshot({ task, records, browser, account, registry })` 与 `prepareCollectorShutdown({ window, controller })`；runtime 通过 registry 的固定 `labelZh` 产生 `currentOperatorLabel`，不向 renderer 暴露 operator ID；启动时先 `recoverTask` 再派生小快照；正常窗口关闭先调用 `controller.pauseForShutdown()` 写 `PAUSED/HUMAN` 再销毁 views；重启不自动控制；第二实例只聚焦/退出。

- [ ] **Step 1: 写失败测试**

断言 runtime snapshot 不作为恢复事实源；从事件/记录恢复后计数、current contact、phase、`currentOperatorLabel`、blocked reason 和 results 一致且没有 operator ID；第一次 window `close` 被拦截并等待 `controller.pauseForShutdown()` 返回，完成后才允许 destroy/关闭 views；持久化失败时保持窗口并显示存储阻断；重启不调用 driver；第二实例不创建新的 view/controller；正式 server 的 `origin`、静态资源和 IPC 使用同一实例端口。

- [ ] **Step 2: 运行 RED 验证**

运行：

```bash
scripts/use-node24 node --test tools/linkedin-local-board/test/runtime-projection.test.mjs tools/linkedin-local-board/test/server.test.mjs tools/linkedin-local-board/test/single-instance.test.mjs
```

预期：新增 projection/lifecycle 断言 FAIL，因当前 runtime 只校验 v2 快照且 server 固定使用 3377。

- [ ] **Step 3: 实现恢复投影与生命周期**

将 browser/account 的既有只读更新并入 v3 投影而不覆盖任务事实，并用 registry `labelZh` 生成当前算子中文名称；正式桌面启动先绑定 loopback 0 端口，再把精确 origin 传给 board view、IPC trusted check 和静态 allowlist。把当前仅在 `closed` 后清理的生命周期改为一次性 graceful close 门：`close` 事件先 `preventDefault()`，调用 `controller.pauseForShutdown()` 并等待其 task/event fsync 返回；成功后标记 shutdown-ready、销毁 window/views，失败则保持窗口并投影 `BLOCKED/STORAGE_UNAVAILABLE`。`app.before-quit` 走同一 promise，不自动 rerun；进程崩溃仍由 Task 2 事件恢复规则处理。

- [ ] **Step 4: 运行 GREEN 验证**

运行：

```bash
scripts/use-node24 node --test tools/linkedin-local-board/test/runtime-projection.test.mjs tools/linkedin-local-board/test/server.test.mjs tools/linkedin-local-board/test/single-instance.test.mjs tools/linkedin-local-board/test/runtime-store.test.mjs
```

预期：全部 PASS；端口冲突测试显示正式 Electron 拒绝复用，不影响 3377 localhost 预览。

- [ ] **Step 5: 提交检查点**

```bash
git add tools/linkedin-local-board/runtime-projection.mjs tools/linkedin-local-board/test/runtime-projection.test.mjs tools/linkedin-local-board/runtime-store.mjs tools/linkedin-local-board/desktop.mjs tools/linkedin-local-board/server.mjs tools/linkedin-local-board/test/server.test.mjs tools/linkedin-local-board/test/single-instance.test.mjs
git commit -m "feat(linkedin-board): recover runtime from verified events"
```

### Task 13: package、install 与升级兼容

**Files:**
- Modify: `tools/linkedin-local-board/package.json`
- Modify: `tools/linkedin-local-board/electron-builder.yml`
- Modify: `tools/linkedin-local-board/build-macos.mjs`
- Modify: `tools/linkedin-local-board/install-macos.mjs`
- Modify: `tools/linkedin-local-board/README.md`
- Create: `tools/linkedin-local-board/test/package-install.test.mjs`

**Interfaces:**
- Consumes: Task 5 secure Electron entry、Task 12 dynamic server/restore、Task 1–11 tests。
- Produces: `npm run test` 覆盖 renderer + Node tests，`build:renderer`、`typecheck`、`build:linkedin-board:mac`、`install:linkedin-board:mac`；应用安装路径固定为 `~/Applications/Aivoya LinkedIn 采集.app`，数据目录和 `persist:aivoya-linkedin-local-board` 不变。

- [ ] **Step 1: 写失败测试**

检查 workspace script 存在且组合顺序正确；electron-builder 包含 CJS preload、main、renderer 以及 Tasks 1–12 新增的全部 production contract/store/controller/driver/operator/workflow/projection 模块，排除测试和夹具，且不再包含 WebBridge client/runner；安装脚本使用 staging + backup，不删除已有数据；旧 app 备份移到 `~/Library/Application Support/Aivoya LinkedIn 采集/应用备份/<timestamp>/`，不留在 `~/Applications` 形成同 bundle ID 歧义；包内记录源码 SHA/版本；升级后 runtime/tasks/records/events/头像及登录 session 路径保留；签名验证命令和安装路径固定。

- [ ] **Step 2: 运行 RED 验证**

运行：

```bash
scripts/use-node24 node --test tools/linkedin-local-board/test/package-install.test.mjs
```

预期：FAIL，旧 package/install contract 不包含 v3 entry、动态 origin、preload 构建和升级记录检查。

- [ ] **Step 3: 更新构建/安装合同**

增加明确的 `lint`, `test`, `typecheck`, `build:renderer` 和 mac build 依赖；`lint` 只检查本 workspace 的 TS/TSX/MJS/CJS 源码并排除 `dist/release`；builder 将 `collector-preload.cjs` 和全部新 production 模块纳入产物并移除旧 WebBridge/runner；安装前以 staging 复制、将旧包复制到数据目录下的应用备份、原子 rename，不清理 `~/Library/Application Support/Aivoya LinkedIn 采集`；签名脚本记录 commit SHA、包版本和数据兼容结果，并输出明确回滚路径。

- [ ] **Step 4: 运行 GREEN/package 验证**

运行：

```bash
scripts/use-node24 node --test tools/linkedin-local-board/test/package-install.test.mjs
scripts/use-node24 npm run test --workspace @aivoya/linkedin-collector
scripts/use-node24 npm run typecheck --workspace @aivoya/linkedin-collector
scripts/use-node24 npm run build:linkedin-board:mac
```

预期：合同、工具 workspace tests、typecheck 和 mac build 全部 PASS；构建产物含准确版本 SHA，未触碰真实 LinkedIn。

- [ ] **Step 5: 提交检查点**

```bash
git add tools/linkedin-local-board/package.json tools/linkedin-local-board/electron-builder.yml tools/linkedin-local-board/build-macos.mjs tools/linkedin-local-board/install-macos.mjs tools/linkedin-local-board/README.md tools/linkedin-local-board/test/package-install.test.mjs
git commit -m "build(linkedin-board): package recoverable signed collector"
```

### Task 14: 全量自动验证、可运行夹具验证与视觉 QA

**Files:**
- Create: `tools/linkedin-local-board/test/fixtures/workflows/complete-readonly-task.json`
- Create: `tools/linkedin-local-board/test/fixtures/workflows/blocked-task.json`
- Create: `tools/linkedin-local-board/verification/2026-09-02-automated-verification.md`
- Create: `tools/linkedin-local-board/verification/2026-09-02-visual-qa.md`
- Modify: `tools/linkedin-local-board/README.md`

**Interfaces:**
- Consumes: 所有前置任务的测试/构建/安装产物；历史 UI 参考图位于 `.project-knowledge/framework/source/handoffs/linkedin-local-client-2026-09-01/ui-qa-2026-09-01/`。
- Produces: 可复核验证记录，包含源码 commit SHA、包版本、测试命令输出、非生产 fixture 连续任务、暂停/接管/重跑、事件恢复、端口/IPC 安全、安装升级和同尺寸视觉截图结论。

- [ ] **Step 1: 写验证门失败测试/夹具**

为 complete fixture 写 target=2、范围包含 profile/company/activity 的本地任务；为 blocked fixture 写 checkpoint/rate-limit/身份不一致事件；增加静态边界测试，精确检查 Electron builder、desktop、controller、driver、operators 和 workflow 的生产依赖图不包含 `linkedin-sidecar`、`webbridge-client`、`playwright` 或任何真实 LinkedIn 网络测试入口。历史文档中允许保留这些名称。

- [ ] **Step 2: 运行最终 RED 预检**

运行：

```bash
scripts/use-node24 npm run lint --workspace @aivoya/linkedin-collector
scripts/use-node24 npm run typecheck --workspace @aivoya/linkedin-collector
scripts/use-node24 npm run test --workspace @aivoya/linkedin-collector
git diff --check
```

预期：若任一尚未修复的 contract、lint、typecheck、fixture 或 UI 问题存在，命令明确 FAIL；执行者必须先修复再进入视觉门。

- [ ] **Step 3: 运行最终 GREEN 自动验证**

运行：

```bash
scripts/use-node24 npm run lint --workspace @aivoya/linkedin-collector
scripts/use-node24 npm run typecheck --workspace @aivoya/linkedin-collector
scripts/use-node24 npm run test --workspace @aivoya/linkedin-collector
scripts/use-node24 node --test tools/linkedin-local-board/test/*.test.mjs
scripts/use-node24 node --check tools/linkedin-local-board/desktop.mjs
scripts/use-node24 node --check tools/linkedin-local-board/server.mjs
git diff --check
```

预期：lint、typecheck、renderer build/tests、Node tests、语法检查和 diff check 全部 PASS；记录测试数量和完整退出码，不写“应该通过”。

- [ ] **Step 4: 运行非生产可见验证并完成视觉复核**

先由 fake `WebContentsView` 集成测试和 complete/blocked workflow fixture 验证一次开始后连续运行、暂停接管、规范主页重跑、结束、崩溃恢复和重启不自动控制。再执行：

```bash
scripts/use-node24 npm run install:linkedin-board:mac
codesign --verify --deep --strict --verbose=2 "$HOME/Applications/Aivoya LinkedIn 采集.app"
```

记录安装脚本输出的备份与回滚路径，确认旧 app 备份不再留在 `~/Applications`。启动真实 Electron 但不点击开始，只验证同一个持久 LinkedIn session、登录账号、右侧可见页面和左侧空闲控制状态。使用固定窗口尺寸（`1280×800`）截取真实 collector/results 同尺寸图；另外以 localhost 无 preload 读取 complete/blocked runtime 投影，截图验证全部中文状态和控制按钮保持禁用。对照文件明确使用 `reference-collector-shell.png`、`reference-results-page.png`、`electron-linkedin.png` 和 `electron-composited-collector.png`。真实 LinkedIn 批量任务必须由用户在应用内明确发起，不由自动验收代替或触发。

- [ ] **Step 5: 写记录并提交最终检查点**

在两个 verification markdown 中写入实际命令、输出摘要、源码 SHA、安装包版本、fixture 结果、截图路径、残余风险和最终 `final result: passed`；更新 README 的启动、恢复、人工接管和安全边界。

```bash
git add tools/linkedin-local-board/test/fixtures/workflows tools/linkedin-local-board/verification tools/linkedin-local-board/README.md
git commit -m "docs(linkedin-board): record collector verification and visual QA"
```

## Self-review checklist

1. Spec 覆盖：任务 1 覆盖 v3 task/record/evidence、限制、v2 只读兼容；任务 2 覆盖独立事件文件、fsync、hash chain、幂等、孤儿和恢复；任务 3 覆盖完整 20 个 operator ID；任务 4 覆盖 controller/epoch/takeover；任务 5 覆盖 IPC/preload/driver/origin；任务 6–8 覆盖 session/search/results/profile/contact/activity/company；任务 9 覆盖连续工作流与每人提交；任务 10 覆盖 React 控制 UI；任务 11 覆盖结果 projection 与正式入库禁用；任务 12 覆盖生命周期/单实例/恢复；任务 13–14 覆盖 package/install/签名/行为/视觉验收。
2. 顺序检查：Task 1→2→3→4 严格位于 IPC、driver、operator 和 workflow 之前；React UI 位于连续 workflow 之后；projection 位于 React UI 之后；package/install 和视觉 QA 最后。
3. 兼容边界：v2 fixtures、旧合同与旧 store 只读保留；未接线 WebBridge client/runner 在新 workflow GREEN 后删除，历史由 Git 保留；Goal、`knowledge/pending` 与 spec 前置 commit 已完成，本计划没有重复迁移或改写步骤。
4. 安全检查：自动测试没有真实 LinkedIn、sidecar、WebBridge、Playwright；renderer 无 registry/selector/script/URL 能力；localhost 无 POST 控制器；正式 Electron 使用独占端口和 sender/top-frame/origin/epoch 校验。
5. 占位符扫描：除计划追踪所需的 `- [ ]` 复选框外，全文不使用 `TODO`、`TBD`、未定标记或未定义接口；每个任务都有精确文件、接口、失败测试、失败命令/预期、实现动作、通过命令/预期和 commit 命令。

计划完成后，执行者必须按任务顺序使用 `superpowers:subagent-driven-development` 或 `superpowers:executing-plans`，每个 commit 前保留真实测试输出；本任务本身只创建本计划文件，不执行计划中的代码修改、提交或推送。
