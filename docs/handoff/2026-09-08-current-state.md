# Aivoya 现状记录 · 2026-09-08

> 运行时更新（2026-09-08）：项目现用 Node 26，执行以根 AGENTS.md、.nvmrc 和 docs/node-runtime.md 为准。下文 Node24 为历史记录；旧 use-node24 入口已于 2026-09-19 移除，不要按旧 PATH 强制切回24。

本文件只记录截至 2026-09-08 12:00（Asia/Shanghai）的可观察状态：代码结构、路由、控件、接口、开关、实测的测试结果、构建部署配置、生产环境的数据与尺寸。

文中不包含评价、结论、建议或优先级。凡是无法用 grep、命令输出或页面测量确证的，写「未确认」。

---

## 1. 代码库状态

| 项 | 值 |
|---|---|
| 工作树 | `/Users/eric-mingle-69/Documents/Local send/NB引擎数智/00_Aivoya/.worktrees/integration-content-pipeline-test-20260901` |
| 分支 | `integration/content-pipeline-test-20260901` |
| HEAD | `16999ee1` |
| 工作区 | 干净（`git status --short` 输出 0 行） |
| remote `personal` | `https://github.com/hackcrr/aivoya-pro.git` — 部署源，push 触发 Deploy production |
| remote `origin` | `https://github.com/winengintel/aivoya-pro.git` |
| remote `forge` | 本地 Forgejo |

`origin` 的可达性：2026-09-08 10:44 push 成功；11:20 起 push 与 `git ls-remote` 均返回 `ERROR: Repository not found`。两把本地 SSH 钥匙的实测结果：

| 钥匙 | 认证身份 | `hackcrr/aivoya-pro` | `winengintel/aivoya-pro` |
|---|---|---|---|
| `~/.ssh/id_ed25519` | Ming-Sir-69 | 可读 | 读不到 |
| `~/.ssh/id_ed25519_winengintel` | Eric-Mingle-69 | 读不到 | 读不到 |

`gh` CLI 对 `hackcrr/aivoya-pro` 返回 `HTTP 404`。

Git over SSH-443 的调用形式（HTTPS 直连在本机不通）：

```
unset HTTP_PROXY HTTPS_PROXY ALL_PROXY http_proxy https_proxy all_proxy
git -c "url.ssh://git@ssh.github.com:443/.insteadOf=https://github.com/" push personal HEAD:main
```

**stash 栈与主检出及其他 worktree 共享**，可能有其他会话并发读写。

---

## 2. 环境依赖

| 项 | 值 |
|---|---|
| Node | `engines.node: ">=24 <25"`；`.nvmrc` = `24`；本地包装脚本 `scripts/use-node24` |
| npm | `packageManager: npm@11.17.0`；`engines.npm: ">=11 <12"` |
| `.npmrc` | `engine-strict=true` / `fund=false` / `audit=false` |
| `preinstall` 钩子 | `npm run verify:runtime`（`node scripts/verify-runtime.mjs`） |
| `.env` | 工作树中是符号链接 → `../../.env` |

`.env.example` 中未注释的变量共 145 个。完整名单见该文件本身。以注释形式列出的变量名：`AUTH_LOGIN_HMAC_SECRET`、`AUTH_LOGIN_IDENTITY_CHALLENGE_FAILURES`、`AUTH_LOGIN_IP_CHALLENGE_FAILURES`、`AUTH_LOGIN_IP_FAILURE_WINDOW_SECONDS`、`DIGITAL_HUMAN_LLM_API_KEY`、`DIGITAL_HUMAN_LLM_BASE_URL`、`DIGITAL_HUMAN_LLM_MODEL`、`DIGITAL_HUMAN_LLM_PROFILE_VERSION`、`HEYGEN_API_KEY`、`HEYGEN_AVATAR_IMAGE_URL`、`HEYGEN_CDN_HOST_ALLOWLIST`、`HEYGEN_VOICE_ID`、`HINDSIGHT_API_TOKEN`、`PRODUCT_VISION_API_KEY`、`PRODUCT_VISION_BASE_URL`、`PRODUCT_VISION_MODEL`。

代码中引用但 `.env.example` 未出现的变量名：`WORKER_ROLES`、`AUTH_API_BASE_URL`、`AIVOYA_TEST_REDIS_URL`、`DIGITAL_HUMAN_ALLOW_LOOPBACK_HTTP`、`HEYGEN_BASE_URL`。

本地基础设施（`docker-compose.yml`，`npm run infra:up`）：`postgres`（pgvector/pgvector:pg16，127.0.0.1:5432）、`redis`（7-alpine，6379）、`minio`（9000/9001）、`minio-init`、`mailpit`（1025/8025）、`hindsight`（8888/9999）。

---

## 3. 应用结构

根 `package.json`：`name: aivoya`，`private: true`，`type: module`，workspaces = 15 个 packages + 4 个 apps。

### apps

| 包 | 目录 | 内容 | 关键 scripts |
|---|---|---|---|
| `@aivoya/api` | `apps/api` | NestJS，`setGlobalPrefix('api/v1')`，`listen(config.port ?? 3355, '127.0.0.1')`。模块目录：agent-runs / assets / auth / brand-profiles / content-assets / content-generation / events / health / jobs / knowledge / lead-search-plans / leads / members / products / system-jobs / system-test / uploads | `dev: tsx watch src/main.ts`；`test: vitest run --exclude '**/*.integration.test.ts' --exclude '**/*.e2e.test.ts'`；`test:integration: vitest run --config vitest.integration.config.ts` |
| `@aivoya/web` | `apps/web` | Vite + React SPA（HashRouter）。`vite.config.ts` 的插件在 `configureServer` / `configurePreviewServer` 里注入一套内嵌 legacy HTTP server（非独立进程） | `dev: vite --host 127.0.0.1`；`build: tsc -b && vite build`；`pretest: prisma generate`；`test: vitest run` |
| `@aivoya/worker` | `apps/worker` | 后台队列 worker。目录：agents / content-assets / discovery / extractors / generation / maintenance / media / memory / outbox / processors / queues / reconciler / recovery | `dev: tsx watch src/main.ts`；`test`（同 api 的 exclude 规则） |
| `@aivoya/desktop` | `apps/desktop` | Electron，`description: "Visible Google and Bing lead collection for Aivoya"` | `dev: node scripts/dev.mjs`；`test: vitest run`；`test:e2e: npm run build:app && playwright test` |

### packages

`@aivoya/contracts`（zod schema 与类型）、`config`（`node-config.ts`）、`observability`、`provider-sdk`、`media-engine`、`agent-portable-runtime`、`outreach-execution-core`、`buyer-qualification`、`database`（Prisma + admin CLI + `src/testing`）、`memory`、`api-client`、`agent-contracts`（无 `src/`，用 `node --test`）、`agent-ports`、`agent-port-backends`、`agent-orchestration`。

### 根级 scripts（节选，照抄）

```
dev:all      concurrently -k -n web,api,worker "npm:dev:web" "npm:dev:api" "npm:dev:worker"
build        npm run db:generate && npm run build --workspaces --if-present
test         npm run test:scripts && npm run test --workspaces --if-present
test:integration   npm run test:integration --workspaces --if-present
check        npm run verify:runtime && npm run verify:web && npm run verify:memory-boundary
             && npm run lint && npm run build && npm run typecheck && npm run test
infra:up     docker compose up -d --wait && npm run db:bootstrap-roles
```

`verify:*` 系列：`verify:runtime` / `verify:web` / `verify:phase-zero` / `verify:phase-one` / `verify:phase-one:scope` / `verify:phase-one:production` / `verify:phase-one:security` / `verify:memory-boundary`，均为 `node scripts/*.mjs`。

---

## 4. 前端路由

- 路由定义：`apps/web/src/App.tsx`；Router 为 `HashRouter`（`main.tsx`），URL 形式 `#/<path>`
- 布局与标题映射：`apps/web/src/components/layout/AppLayout.tsx` 的 `NAV_GROUPS` 与 `pageMeta()`
- dev / preview 端口：`127.0.0.1:3344`（`strictPort: true`）；preview 的 `allowedHosts` 含 `aivoya.szyqai.com`

| hash | 页面组件 | 顶栏标题 | 侧栏分组 | 子路由 / 深链 |
|---|---|---|---|---|
| `#/login` | `pages/Login.tsx` | —（不在 AppLayout 内） | — | — |
| `#/register` | — （`<Navigate to="/login" replace />`） | — | — | `pages/Register.tsx` 存在但未被 App.tsx 引用 |
| `#/` | `pages/Dashboard.tsx` | 增长工作台 | 总览 OVERVIEW | — |
| `#/products` | `pages/Products.tsx` | 产品资料库 | 资产 ASSETS | `#/products/:id` |
| `#/products/<id>` | `pages/ProductDetail.tsx` | 产品详情 | — | — |
| `#/content` | `pages/Content.tsx` | 内容资产 | 资产 ASSETS | 页内 `view='archived'` 子视图 + 预览 Drawer |
| `#/search` | `pages/Search.tsx` | 客户搜索 | 获客 ACQUIRE | query `?job=<jobId>`；公司详情 Drawer |
| `#/leads` | `pages/Leads.tsx` | 线索池（页内 PageHeader 写「线索」） | 获客 ACQUIRE | query `?leadId=<id>`；客户 360 Drawer |
| `#/campaigns` | `pages/Campaigns.tsx` | 多渠道触达 | 执行 ENGAGE | `#/campaigns/:id` |
| `#/campaigns/<id>` | `pages/CampaignDetail.tsx` | 活动详情 | — | — |
| `#/inbox` | `pages/Inbox.tsx` | 统一回复 | 执行 ENGAGE（带未读 badge） | — |
| `#/analytics` | `pages/Analytics.tsx` | 效果分析 | 洞察 INSIGHT | — |
| `#/agents` | `pages/Agents.tsx` | AI Agent 中心 | 洞察 INSIGHT | 页内锚点 `#review` |
| `#/settings` | `pages/Settings.tsx` | 系统设置 | 系统 SYSTEM | 6 个锚点区块 |

未被路由引用的页面文件：`pages/PageStub.tsx`、`pages/Register.tsx`。

### 路由级门禁

`apps/web/src/lib/team/function-access.ts` 的 `PATH_FUNCTIONS`：
`/products→content`、`/content→content`、`/search→discovery`、`/leads→leads`、`/campaigns→campaigns`、`/inbox→inbox`、`/analytics→analytics`、`/agents→campaigns`。`/` 与 `/settings` 无所需功能。

`session === null` 或 `session.role === 'admin'` 时 `canAccessPath` 返回 true。
`AppLayout` 中：无 session → `Navigate to="/login"`；`canAccessPath` 为 false → `Navigate to="/"`。

---

## 5. 各页面的可交互控件

「调用」列写代码中实际调用的函数名或接口路径。

### 5.1 AppLayout（所有受保护页面共有）

| 控件 | 调用 |
|---|---|
| 侧栏 Logo | `go('/')` |
| 侧栏各导航项 | `go(item.to)`，可见性由 `canAccessPath` 过滤 |
| 侧栏「N 个活动待审核」卡 | `go('/campaigns')` |
| 侧栏底部额度卡 | `CreditBalanceBox` |
| 账号菜单 →「账号与团队设置」/「AI Agent 审核队列」 | `go('/settings')` / `go('/agents')` |
| 账号菜单 →「退出登录」 | `POST /api/v1/auth/logout` → `clearSession()` → `navigate('/login')` |
| 侧栏折叠（aria-label「展开/折叠侧边栏」） | `setCollapsed` |
| 顶栏搜索「⌘K」 | `setCommandOpen(true)`；快捷键 `Cmd/Ctrl+K`；组件 `CommandPalette` |
| 顶栏「N Agent 运行中」 | `navigate('/agents')`；数值来自 `getGrowthRunAgentStats()`，30s 轮询 |
| 顶栏审核徽章 | `navigate('/agents')` |
| 顶栏通知铃铛 | `useNotifications()`；条目 `navigate(n.route)`；底部「进入统一回复」→ `navigate('/inbox')` |
| 顶栏「帮助」（aria-label 帮助） | 无 onClick |
| 挂载副作用 | `fetch('/api/v1/me')` → `setSession(sessionFromMe(me))` |

### 5.2 `#/login`

| 控件 | 调用 |
|---|---|
| 邮箱 / 密码输入（aria-label「邮箱」「密码」） | `setEmail` / `setPassword` |
| 显示密码（aria-label「显示密码」「隐藏密码」） | `setShowPwd` |
| 「保持登录 30 天（仅限私人设备）」 | `setRemember` |
| 「忘记密码？」 | 无 onClick，`tabIndex={-1}` |
| 「登 录」 | `POST /api/v1/auth/login-intent`；`challengeRequired` 时打开验证弹窗，否则 `authenticate()` |
| 人机验证弹窗（`ClawCaptcha`，标题「请完成人机验证」） | 通过 → `POST /api/v1/auth/human-verification` → `authenticate(proof)` |
| `authenticate()` | `POST /api/v1/auth/login` → `GET /api/v1/me` → `setSession` → 550ms 后 `navigate('/')` |

### 5.3 `#/`（增长工作台）

| 控件 | 调用 |
|---|---|
| 时间范围 Select（今天 / 近 7 / 30 / 90 天） | `setRange` → `useDashboardAnalytics(range)` |
| 「导出周报」 | 本地生成 HTML Blob + `a.click()`，文件名 `Aivoya增长周报_<date>.html`。无网络请求 |
| 「新建增长任务」下拉四项 | `navigate('/search' \| '/products' \| '/campaigns' \| '/content')` |
| 6 张 KPI 卡 | `useDashboardKpis()` + `useDashboardAnalytics(range)`；无点击 |
| 「较上月对比」Switch | `setCompare` → 传给 `GrowthFunnel` |
| 增长漏斗 / 渠道构成 / 世界地图 | `GrowthFunnel` / `ChannelDonut` / `WorldMapPanel` |
| AI Agent 实时动态 | `useAgentRunsPolling({ includeRecent: true, recentLimit: 12 })` |
| 「全部建议 →」/「进入统一回复 →」 | `navigate('/agents')` / `navigate('/inbox')` |

### 5.4 `#/products`

| 控件 | 调用 |
|---|---|
| 「批量导入」/「上传资料」 | `triggerUpload()` → 滚动到上传区 + `openPicker.current()` |
| 产品卡片（aria-label「打开产品 {name}」） | 进入 `#/products/:id` |
| 卡内「删除 {name}」 | `archiveProduct(product.id)` |
| 列表数据 | `listProducts()`；监听 `window` 事件 `aivoya:product-created` 触发 refresh |
| 错误态「产品资料暂时无法加载」 | 无重试按钮 |

### 5.5 `UploadPanel`（`components/pages/products/UploadPanel.tsx`）

| 控件 | 调用 |
|---|---|
| 拖拽区「拖拽或选择产品资料」（role=button，aria-label「上传产品资料」） | `inputRef.current.click()`；`onDrop` / `onPick` |
| 隐藏 `<input type="file" multiple accept={FILE_ACCEPT}>`（accept: `.doc,.docx,.xls,.xlsx,.pdf,.png,.jpg,.jpeg,.webp,.zip`） | `onPick` |
| 归属确认卡「先确认资料归属」 | 两个单选：「新建产品」/「添加到已有产品」→ `onModeChange('new'\|'append')` |
| 「产品名称」输入 | `onProductNameChange`；新建时由 `suggestProductName(files)` 从文件名预填 |
| 「搜索已有产品」输入 | `onSearchChange`；结果项 `onProductSelect(product.id)` |
| 「开始上传」/「取消」 | `onConfirm` / `onCancel` |
| 锁定归属变体（`lockedTo`，用于产品详情页）标题「确认后开始上传」 | 无单选项，只有「开始上传」/「取消」 |
| 确认面板出现时 | `scrollIntoView({behavior:'smooth', block:'center'})`，依赖布尔量 `pendingFiles !== null` |
| 上传主流程（每文件并发 `UPLOAD_FILE_CONCURRENCY`） | `createProduct` → `createUpload`（`POST /uploads`、`/uploads/{id}/parts`、`/uploads/{id}/complete`）→ `attachProductFile`（`POST /products/{id}/files`）→ `startProductFileParse`（`POST /products/{id}/files/{fileId}/parse`）；失败路径含 `archiveProduct` |
| 解析队列条 | 轮询 `getProductJob(jobId)` |
| 失败项诊断复制按钮 | `copyDiagnosticInfo(item)`（uploadId / productId / productFileId / jobId / errorCode / fileName / fileSize / fileType / occurredAt） |
| 「启动增长工作流」/「再次启动」 | `getProduct` + `listProductKnowledge` + `startGrowthRun(...)`，随后轮询 `getGrowthRun(runId)` |
| 解析成功后 | `getProductDimensionScores(productId)`、`requestProductProfileImages({id,name})`，按 productId 去重（`profileImageLocks`） |

`client.ts` 中定义但无组件调用点的函数：`createProductWithFile`、`createProductWithFileAndParse`。

### 5.6 `#/products/:id`

按 id 形态三分支渲染：canonical UUID → `CanonicalProductDetail`；本地析微分析产品 → `AnalyzedDetail`；否则空态「未找到该产品档案」。

**CanonicalProductDetail：**

| 控件 | 调用 |
|---|---|
| 「返回产品资料库」 | `navigate('/products')` |
| 「重命名」（Pencil） | AlertDialog → 输入（aria-label「产品名称」）→「确认重命名」→ `updateProductName` |
| 「添加资料」（页头操作区，首项） | `addMaterialPicker.current()`，触发底部 UploadPanel 的文件选择器 |
| 「生成内容资产」（`disabled={parsedCount===0}`，title「至少需要一份已解析资料」） | `ContentAssetWorkflowDialog` |
| 「删除产品」 | AlertDialog →「确认删除」→ `archiveProduct` → 返回列表 |
| 六维雷达图 | `getProductDimensionScores(product.id)` |
| 档案封面图 | `getProductProfileImages(product.id)` |
| 「展开全部 N 条」/「收起」（产品简介） | `setOverviewExpanded`；默认渲染前 `OVERVIEW_COLLAPSED_COUNT = 6` 条；展开态容器 `max-h-[560px] overflow-y-auto` |
| 「添加资料」（产品资料区右上） | 同页头那个 |
| 「刷新状态」 | `listProductFiles` + `listProductParseJobs` |
| 每份资料「开始解析」（条件 `parseJobsReady && status==='READY' && !isParseActive && !hasSucceededParseJob`） | `startProductFileParse` |
| 每份资料「从该产品移除」 | AlertDialog「从该产品移除资料？」→ `removeProductFile` |
| 底部 UploadPanel | `compact`，锁定 `targetProductId` |
| 证据面板 | 仅当存在 `type==='product.prepare-evidence.v2' && status==='SUCCEEDED' && result!==null` 的 job |
| 知识面板「重试」 | `listProductKnowledge` |
| 自动轮询 | 存在 ACCEPTED/QUEUED/RUNNING job 或 PROCESSING 文件时，每 1500ms `refreshFiles()` |

**AnalyzedDetail：** 仅「返回产品资料库」+ `AnalyzedKnowledgePanel` + 条件渲染的 `GrowthRunPanel`。

### 5.7 `ContentAssetWorkflowDialog`

| 控件 | 调用 |
|---|---|
| 「产品」下拉（占位「选择产品…」） | `setProductId`；空列表提示「暂无产品，请先在产品资料库创建产品并上传资料」 |
| 「产品资料」区 | 只读，显示 `parsedFiles.length` |
| 「生成类型」单选组 | 仅渲染 `enabledGenerationTypes`（见 §7） |
| 「开始生成」（`disabled={!productId \|\| parsedFiles.length<1 \|\| filesLoading \|\| loading}`） | `POST /api/v1/content-assets/generations` |
| 「刷新状态」（QUEUED/RUNNING 时） | `GET /content-assets/jobs/{jobId}` |
| 「复制错误码」/「已复制」（FAILED 时） | `copyFailureDetails()` |
| 海报预览 | `GET /api/v1/content-assets/jobs/{jobId}/poster/{locale}` |
| 产物内容 | `GET /api/v1/content-assets/artifacts/{artifactId}/content` |

### 5.8 `#/content`

**主视图（`view==='active'`）：**

| 控件 | 调用 |
|---|---|
| 「已归档」/「返回资产库」 | `setView('archived'\|'active')` |
| 「新建文件夹」 | `openCreateFolder()` |
| 「去产品页生成内容」 | `navigate('/products')` |
| Tabs 全部 / 海报 / 手册 / 视频（带计数） | `setTab` |
| 搜索框「搜索资产标题…」 | `setSearch`（客户端过滤） |
| 「渠道」多选 / 「全部市场」/「全部语言」/「全部产品」/ 排序 Select | `setChannels` / `setMarket` / `setLanguage` / `setProduct` / `setSort`（均客户端过滤） |
| FilterBar chips ✕ /「重置」 | `onRemove` / `resetFilters` |
| 产品文件夹分组 | `ProductFolders`，`onSelect={setProduct}` |
| 「我的文件夹」区各按钮 | `setActiveFolder` |
| 「重命名「{name}」」（aria-label） | 弹窗 →「保存」→ `assetClient.updateFolder(id,{version,name},uuid)` |
| 「归档「{name}」」（aria-label） | `assetClient.archiveFolder(id, version, uuid)`，无二次确认 |
| 资产卡片点击 | `track('content.asset.preview_click')` + 打开 Drawer |
| 资产卡片勾选（aria-label「选择 {title}」） | `toggleSelect(id)` |
| 「放大预览 {title}」 | lightbox |
| 卡片归档 | `assetClient.archiveAsset(id, version, uuid)`；toast 内「撤销」→ `restoreAsset` |
| 卡片「删除「{title}」」 | `window.confirm(...)` → `assetClient.deleteAsset` |
| 批量条「归档」 | 并发 `archiveAsset` |
| 批量条「移动」（`disabled={folders.length===0}`，title「先新建一个文件夹」） | 并发 `assetClient.updateAssetFolder` |
| 批量条「取消选择」✕ | `setSelectedIds([])` |
| 空态「重试」/「去产品页生成内容」/「重置筛选」 | `loadAssets()` / `navigate('/products')` / `resetFilters()` |
| 预览 Drawer 下载 | `<a href={visibleDownload.downloadUrl}>` + `trackAssetDownload` |
| 数据加载 | `assetClient.listAssets({cursor, limit:100})` 分页循环；POSTER 额外 `getAssetDownload(id)`；`listFolders()`；`listProducts()` |

**归档视图：** 卡片「恢复」→ `restoreAsset`；错误态「重试」→ `loadArchivedAssets()`。

### 5.9 `#/search`

| 控件 | 调用 |
|---|---|
| 「历史搜索（N）」下拉 | 本地 `getSearchHistory()` |
| 历史条目点击 | `buildStrategy` + `runTask3RealDataSearch({makePrimary:true, query})` |
| 「清空搜索记录」 | `clearStoredSearchHistory()` |
| 「新建搜索」 | 清 `?job=`、重置状态、聚焦输入 |
| `SearchHero` 生成 | 本地 `buildStrategy(query)`，不发请求，进入 strategy 阶段 |
| `StrategyCard`「开始搜索」 | `runTask3RealDataSearch` → `createSearchLeadJob(searchInput, task3ApiConfig)` |
| `StrategyCard`「调整」 | `setPhase('idle')` |
| `SearchProgress`「取消」 | `cancelSearch()` |
| 结果条目「详情」 | `setDrawerId(id)` |
| 结果「加入线索池」 | `createTask3Lead(...)` |
| 结果「创建活动草稿」 | `addTask3ResultToLeadPool` 后记入 `campaignDraftBuyerIds` |
| `CompanyDrawer` 贸易详情 | `fetchTask3CompanyTradeDetail(slug)` / `resolveTask3CompanyTradeDetail` / `refreshTask3CompanyTradeDetail(slug, idempotencyKey)` |
| `CompanyDrawer` 社媒补全 | `enrichTask3CompanySocials({domain,name,force})` |
| `CompanyDrawer` 联系人 | `getTask3LeadDetail(leadId)` / `refreshTask3LeadContacts(leadId,{force})` |
| URL `?job=<id>` | 挂载时 `getSearchLeadJobResults(jobId)` |

### 5.10 `#/leads`

| 控件 | 调用 |
|---|---|
| 「添加客户」 | `ManualCustomerDialog`（`onSaved` → `refreshLeadPage()`） |
| 「导入 CSV」 | `ImportCsvDialog`（`onImported` → `refreshLeadPage()`） |
| 「同步真实数据」 | `listTask3Leads({apiBaseUrl})` |
| 「批量验证」 | `runVerification(new Set(leads.map(l=>l.id)))` |
| 「运行三级验证」（未选中时 `disabled`） | `verifyTask3Leads([...ids], {apiBaseUrl, idempotencyKey})`；>100 条时 toast 警告并中止 |
| Tabs「线索广场」/「我的线索」 | `setTab` + `setPage(1)` |
| 来源筛选（全部 / 我搜到的 / 我认领的 / 我导入的） | `setRelation(value)` |
| 「三级可信验证体系」折叠（aria-label「折叠说明」「展开说明」） | `setExplainerOpen` |
| 搜索框 | `setSearch`，300ms 防抖 |
| 三个验证筛选图标（aria-label「要求电话/邮箱/海关核验通过」） | `setVerifReq` |
| 「评分区间」Select（全部 / ≥80 / 60–79 / <60） | `setScoreBand` |
| 「国家」/「阶段」/「来源」MultiSelect | `setCountries` / `setStages` / `setSources` |
| 表头排序 / 行勾选 / 全选 / 行展开 / 打开抽屉 | `onSort` / `setSelected` / `toggleSelectAll` / `setExpandedId` / `openDrawer` |
| 行「认领」（仅线索广场 tab） | `claimTask3Lead(id, idempotencyKey)` |
| 行「发内容」 | `navigate('/campaigns', {state:{openWizard:true, preselectLeads:[...]}})` |
| 行「重新验证」 | `runVerification(new Set([lead.id]))` |
| 行「人工复核」 | 仅 `toast.info('已提交人工复核', ...)`，无请求 |
| 行动作 `campaign` | 仅 toast「已加入活动 · 德国座椅系统 Q1」 |
| 行动作 `export` | `exportLeads` 本地 CSV |
| 行动作 `remove` | `window.confirm` 后逐条 `releaseTask3Lead` |
| 行「分配」（仅 `session.role==='admin'`） | `AssignOwnerDialog`；成员列表 `listWorkspaceMembers()` 惰性加载；选定 → 逐条 `assignLeadOwner({leadId, ownerMemberId, idempotencyKey})` |
| 分页控件（每页条数 Select、跳页输入、首/上/页码/下/末页，aria-label 同名） | `setPageSize(parseLeadPageSize(v))` / `goToPage(...)` |
| 批量条「加入活动」 | 仅 toast |
| 客户 360 Drawer footer「发起触达」 | `navigate('/inbox')` |
| Drawer footer「生成报价资料」 | 仅 `toast.success('报价资料生成中', ...)` |
| Drawer footer「转交同事」 | 仅 `toast.success('已转交 … 李婷（欧洲区）')` |
| 列表数据 | `listTask3LeadPage(leadPageQuery)`（`GET /api/v1/leads/page`） |
| URL `?leadId=<id>` | `getTask3LeadDetail(id)` → 打开 Drawer、切「我的线索」、按公司名筛选 |
| 「只看买家情报」/「只看 Voya」区块 | `buyerIntelligenceLeads` 与 `voyaLeads` 均硬编码 `[]`，两区块不渲染 |

### 5.11 `#/campaigns`

| 控件 | 调用 |
|---|---|
| 「模板库」 | `getOutreachTemplates()`（localStorage + 内置） |
| 「新建活动」（页头 / 空态） | `CreateCampaignWizard` |
| 统计卡「待审核内容」（role=button，可 Enter） | `navigate('/agents')` |
| 买家情报待启动卡「发送首封邮件」 | `sendCampaignEmailNow({...,rotate:true},{idempotencyKey})` |
| 同卡「打开创建向导」/「移除」 | `setWizardOpen(true)` / `removeBuyerCampaignHandoff` |
| 模板库「使用模板」 | 打开向导并带 preset |
| 模板库自定义模板 ✕（title「删除模板」） | `removeOutreachTemplate` |
| 列表数据 | `listCampaigns()` |
| 来自 `/leads` 的 `location.state.openWizard` | 自动开向导并预选受众，随后 `navigate('.', {replace:true, state:null})` |

### 5.12 `#/campaigns/:id`

| 控件 | 调用 |
|---|---|
| 面包屑「多渠道触达」/「返回活动列表」 | `navigate('/campaigns')` |
| 「暂停活动」/「恢复活动」 | `updateCampaignStatus(id, 'paused'\|'running')` |
| 发送节奏「编辑」/「取消」/「保存」 | `startEditRhythm` / `cancelEditRhythm` / `updateCampaignSteps(id, rhythmDraft)`（`PATCH /api/v1/campaigns/{id}/steps`） |
| 编辑态每节点「主题」/「正文」 | `patchDraft(i, {subject\|body})` |
| 编辑态时间线间隔 | `onWaitChange(index, days)`，级联重算 dayOffset |
| 受众区「查看线索」 | `navigate('/leads')` |
| 页面数据 | `getCampaign(id, {signal})` |

### 5.13 `#/inbox`

| 控件 | 调用 |
|---|---|
| 渠道筛选（全部 / email / linkedin / whatsapp） | `setChannelFilter` |
| 「仅未读」Switch | `setUnreadOnly` |
| 「批量分配」下拉（李婷·欧洲区 / 王磊·美洲区 / 陈曦·亚太区） | `onSelect={leaveCrmMutationUnwired}`，该函数体为 `() => undefined` |
| 「AI 辅助模式 · 开/关」 | `setAiMode`；开启时发送前弹 `SendConfirmDialog` |
| 左栏搜索（快捷键 `/` 聚焦）/ 意图筛选 | `setSearch` / `setIntent` |
| 会话点选 | 未读时 `persistConversationState(id,{read:true})` |
| 中栏「翻译」 | `translateConversationMessage(conversationId, messageId, 'zh-CN')` |
| 中栏「星标」/「标为未读」/「归档」 | `persistConversationState(...)`；归档 toast 内「撤销」→ `persistConversationState(id,{archived:false})` |
| 中栏「分配」 | `leaveCrmMutationUnwired` |
| 中栏「查看 360」 | `navigate('/leads?leadId=<id>')` |
| AI 建议卡：展开 / 语气切换 / 「重新生成」/「采用」/「编辑草稿」 | `setSuggestionExpandedByConversation` / `setTones` / `generateConversationDraft(conversationId)` / `requestSend(text)` / 载入 `input` |
| 「生成建议」 | `generateSuggestion(false)` |
| 附件添加 / 移除 | `selectComposerAttachments` / `setPendingAttachments` |
| 「发送」（提示 Ctrl+Enter） | aiMode 时先 `SendConfirmDialog` → `sendConversationReply({conversationId, subject, body, recipients, attachments},{idempotencyKey})` |
| 右栏 `CustomerPanel`「查看 360」/「生成报价」/「转交」 | `navigate('/leads?leadId=')` / `leaveCrmMutationUnwired` / `leaveCrmMutationUnwired` |
| 数据 | 挂载 + 每 15s `listLiveConversations()`；选中会话时 `listAutonomousReplyRuns(conversationId)` |

### 5.14 `#/analytics`

| 控件 | 调用 |
|---|---|
| 「对比上期」Switch | `setCompare` |
| 时间范围 Select（近 7 / 30 / 90 天） | `getAnalytics(range)`（`GET /api/v1/analytics/overview`） |
| 「导出报告（PDF）」 | `disabled`，tooltip「即将上线」，无 handler |
| 图表卡 | `CampaignPerformance` / `TrendChart` / `CompareFunnel` / `StageInsights` / `ChannelCompare` / `AttributionFlow` / `ValuePointRank` / `MarketHeat` / `AbTestBoard` / `LoopCard` |
| `AttributionFlow` / `ValuePointRank` / `AbTestBoard` | 无 props 传入；卡片 InfoTip 文案为「现有数据库没有…来源」 |

### 5.15 `#/agents`

| 控件 | 调用 |
|---|---|
| 「运行日志导出」 | 仅 `toast.success('日志导出任务已创建', {description:'完成后将发送至 zhangrui@jingcheng-auto.com'})` |
| 「编排新工作流」 | 仅 `toast.success('编排画布已就绪', ...)` |
| `StatusBar`「去审核」/ `TaskLog`「去审核」 | `document.getElementById('review').scrollIntoView` |
| `OrchestrationCanvas` 节点 / `AgentGrid` 卡片 | `setDrawerAgent(agentKey)` |
| `ReviewQueue` 通过 / 拒绝 | `approveCampaignReview(id)` / `rejectCampaignReview(id)` |
| `AgentDrawer`「接管」开关 | `setAgentTakeover`，仅本地 state |
| 数据 | `listGrowthRuns()`（30s 轮询）、`getGrowthRunAgentStats()`（30s 轮询）、`listCampaigns()` + 每活动 `listCampaignReviews(c.id)` |
| Agent keys | `xiwei, guanlan, lieying, zhiyin, zhibi, shouheng, feishu, fupan`（8 个） |

### 5.16 `#/settings`

区块定义在 `SettingsNav.tsx` 的 `SETTINGS_SECTIONS`：`team 团队与权限`、`api API 集成`、`buyer-intelligence 买家情报源`、`compliance 合规与安全`、`brand 品牌与签名`、`billing 用量与账单`。非 admin 会话只渲染 `team`（`isAdmin = session?.role === 'admin'`）。左侧 scrollspy 锚点导航用 `IntersectionObserver`。

| 区块 | 控件 | 调用 |
|---|---|---|
| `TeamSection` | 成员列表 /「新建账号」/ 编辑 / 启停 | `listMembers()`、`createMember({...})`、`updateMember(membershipId,{status\|functions,isAdmin})`、`createWorkspaceMember(pending)`；失败时提供「重试镜像」`retryMirror()` |
| `IntegrationsSection` | 「测试连接」 | `testConnection(item)` |
| 同上 | 「连接」 | `EmailConnectionDialog` / `LinkedInConnectionDialog` / `WhatsAppConnectionDialog` |
| 同上 | 「配置」（非 smtp） | 仅 `toast.success('配置面板已打开', ...)` |
| 同上 | 状态数据 | `listChannelAccounts()`、`getLinkedInStatus()`、`listWhatsAppAccounts()` |
| `BuyerIntelligenceProviderSection` | 只读，无 onClick / onChange | `publicProviderLabel(...)` |
| `ComplianceSection` | 「主动回复 · 自动跟进」Switch | `setInboxAutonomousReply(v)`（`PUT /api/v1/settings/automation`）；读 `getAutomationSettings(signal)` |
| 同上 | 其他 `COMPLIANCE_SWITCHES` | 仅本地 state + `toast.success('设置已保存')` |
| 同上 | 「生成证书包」 | 仅 `toast.success('证书包已生成', {description:'包含 3 份合规文件，下载链接已发送至邮箱'})` |
| 同上 | 「导出完整日志」 | 仅 `toast.success('完整日志导出任务已创建', {description:'共 1,847 条记录，完成后邮件通知'})` |
| `BrandSection` | 品牌信息「保存」/ 签名「保存」 | `PATCH /api/v1/brand-profile` |
| 同上 | Logo「上传」 | 仅 `toast.info('上传功能暂未接入', {description:'Logo 上传接口接入后开放'})` |
| `BillingSection` | 「增购」 | 仅 `toast.success('增购意向已记录', {description:'客户经理 Luna 将携报价与您联系'})` |

---

## 6. 后端接口

系统里有两套 HTTP 服务：`apps/api`（NestJS 独立进程）与 `apps/web` 内嵌的 legacy server（vite 插件中间件，非独立进程）。

`apps/web/vite.config.ts` 的 `createAuthProxyConfig` 把下列前缀转发到 `AUTH_API_BASE_URL`（默认 `http://127.0.0.1:3355`）：
`/api/v1/auth`、`/api/v1/me`、`/api/v1/brand-profile`、`/api/v1/content-assets`、`/api/v1/assets`、`/api/v1/asset-folders`、`/api/v1/uploads`、`/api/v1/agent-runs`、`/api/v1/members`、`/api/v1/products`、`/api/v1/jobs`。
不在此列表中的 `/api/v1/*` 由内嵌 server 处理。

### 6.1 `apps/api`（全局前缀 `api/v1`，默认端口 3355）

| 方法 | 路径 | 文件 | 权限装饰器 | 前端调用点 |
|---|---|---|---|---|
| GET | `/agent-runs/summary` | `agent-runs/agent-run-reads.controller.ts` | — | 有 |
| GET | `/agent-runs` | 同上 | — | 有 |
| POST | `/agent-runs/find-customers` | `agent-runs/find-customers.controller.ts` | — | web/desktop/api-client 中未 grep 到；`apps/web/src/server/find-customers-enqueue.ts` 中出现该路径字符串 |
| GET | `/agent-runs/find-customers/:id` | 同上 | — | 同上 |
| GET / POST | `/asset-folders` | `assets/asset-folders.controller.ts` | `content.read` / `content.manage` | 有 |
| PATCH / DELETE | `/asset-folders/:id` | 同上 | `content.manage` | 有 |
| GET | `/assets` | `assets/assets.controller.ts` | `content.read` | 有 |
| POST | `/assets` | 同上 | `content.manage` | 未确认 |
| GET | `/assets/:id` | 同上 | `content.read` | 有 |
| PATCH / DELETE | `/assets/:id` | 同上 | `content.manage` | 有 |
| POST | `/assets/:id/restore` | 同上 | `content.manage` | 有 |
| GET | `/assets/:id/versions` | 同上 | `content.read` | 未确认 |
| POST | `/assets/:id/approve` | 同上 | `content.manage` | 未确认 |
| GET | `/assets/:id/download` | 同上 | `content.manage` | 有 |
| POST | `/auth/login-intent` `/auth/human-verification` `/auth/login` `/auth/logout` | `auth/auth.controller.ts` | — | 有 |
| GET | `/me` | 同上 | — | 有 |
| POST | `/auth/desktop/login` `/refresh` `/logout` | `auth/desktop/desktop-auth.controller.ts` | — | 无 web 调用点；`packages/api-client/src/desktop-auth-client.ts` 调用 |
| POST | `/dev/login` | `auth/dev/dev-login.controller.ts` | — | 无前端调用点；模块仅 `appEnv==='development' && devLoginEnabled` 时挂载 |
| GET / PATCH | `/brand-profile` | `brand-profiles/brand-profiles.controller.ts` | — | 有 |
| POST | `/content-assets/uploads`、`/uploads/:id/parts`、`/uploads/:id/complete` | `content-assets/content-asset-uploads.controller.ts` | — | 未 grep 到 |
| DELETE / GET | `/content-assets/uploads/:id` | 同上 | — | 未 grep 到 |
| POST | `/content-assets/generations` | `content-assets/content-assets.controller.ts` | — | 有 |
| GET | `/content-assets/jobs/:jobId` | 同上 | — | 有 |
| GET | `/content-assets/artifacts/:assetId/content` | 同上 | — | 有 |
| GET | `/content-assets/jobs/:jobId/poster/:locale` | 同上 | — | 有 |
| POST | `/content/generate-text` | `content-generation/content-generation.controller.ts` | — | 无 web 调用点；`packages/api-client/src/assets.ts:128`、`scripts/verify-phase-one-production.mjs:249` 引用 |
| GET | `/events` | `events/events.controller.ts` | — | 未在 web/desktop 源码中 grep 到（SSE） |
| GET | `/health/live` `/health/ready` | `health/health.controller.ts` | — | 无前端调用点 |
| GET | `/jobs/:id` | `jobs/jobs.controller.ts` | — | 有 |
| GET | `/products/:productId/knowledge` | `knowledge/knowledge.controller.ts` | `product.read` | 有 |
| GET | `/knowledge/:id`、`/knowledge/:id/versions` | 同上 | `product.read` | 无 web 调用点；`packages/api-client/src/knowledge.ts` 调用 |
| PATCH / DELETE | `/knowledge/:id` | 同上 | `product.manage` | 同上 |
| POST | `/knowledge/:id/doubt`、`/restore`、`/rollback` | 同上 | `product.manage` | 同上 |
| POST | `/lead-search-plans/interpret`、`/generate` | `lead-search-plans.controller.ts` 或 `lead-search-plans-unavailable.controller.ts` | — | 无 web 调用点；`packages/api-client/src/lead-client.ts:37,40` |
| GET | `/leads`、`/leads/:id` | `leads/leads.controller.ts` | — | 未确认（见 §6.3） |
| POST | `/leads/imports/preview`、`/leads/imports/:batchId/commit` | 同上 | — | 未确认 |
| GET / POST | `/members` | `members/members.controller.ts` | — / `member.manage` | 有 |
| PATCH | `/members/:id` | 同上 | `member.manage` | 有 |
| GET / POST | `/products` | `products/products.controller.ts` | — / `product.manage` | 有 |
| GET / PATCH / DELETE | `/products/:id` | 同上 | — / `product.manage` | 有 |
| GET | `/products/:id/files` | 同上 | — | 有 |
| GET | `/products/:id/parse-jobs`（`@Header('Cache-Control','no-store')`） | 同上 | — | 有 |
| GET | `/products/:id/parse-jobs/:jobId/evidence-assets/:assetSha256/content` | 同上 | — | 有 |
| POST | `/products/:id/files` | 同上 | `product.manage` | 有 |
| DELETE | `/products/:id/files/:fileId` | 同上 | `product.manage` | 有 |
| POST | `/products/:id/files/:fileId/parse` | 同上 | `product.manage` | 有 |
| POST | `/system/jobs/:id/retry` | `system-jobs/system-jobs.controller.ts` | — | 无前端调用点 |
| POST / GET | `/dev/test-jobs[/:id]` | `system-test/test-jobs.controller.ts` | — | 无前端调用点；仅 `appEnv==='development'` 挂载；`scripts/verify-phase-one-production.mjs` 断言生产返回 404 |
| POST | `/uploads`、`/uploads/:id/parts`、`/uploads/:id/complete` | `uploads/uploads.controller.ts` | — | 有 |
| DELETE / GET | `/uploads/:id` | 同上 | — | 未确认 |

**模块挂载条件（`apps/api/src/app.module.ts`）**

- `SystemTestModule`：`config.appEnv === 'development'`
- `UploadsModule / ProductsModule / JobsModule / KnowledgeModule / AssetsModule / ContentGenerationModule / ContentAssetsModule / AgentRunsModule`：`config.storage.enabled`（= `PHASE_ONE_ENABLED`）为 true 才挂载
- `LeadSearchPlansModule.register(...)` 需 `uploadsModule && config.llm.enabled`，否则 `.unavailable()`
- 认证（`auth/auth-module.factory.ts`）：`appEnv==='production' && devLoginEnabled` → 抛 `DEV_LOGIN_FORBIDDEN_IN_PRODUCTION`；`appEnv==='development' && devLoginEnabled` → `[AuthLoginAbuseModule, AuthModule, DevAuthModule]`；否则 `[AuthLoginAbuseModule, AuthModule]`
- 常驻：`BrandProfilesModule`、`AgentRunReadsModule`、`EventsModule`、`SystemJobsModule`、`LeadsModule`、`MembersModule`、`HealthModule`

### 6.2 `apps/web/src/server` 内嵌 legacy server

挂载：`vite.config.ts` 的 `buyerIntelligenceApiPlugin`，`configureServer`（:571）与 `configurePreviewServer`（:581）。请求体上限：JSON 1MiB；multipart 64MiB；`product-analysis` 84MiB。

| 路径 | 定义文件 | 前端调用点 |
|---|---|---|
| `/media/jobs`、`/media/jobs/:id`、`/media/assets[...]`、`/media/folders[/:id]` | `aivo-media-api.ts:209-219` | 有 |
| `/analytics/overview` | `analytics-api.ts:5` | 有（`getAnalytics`） |
| `/dashboard/analytics` | `dashboard-analytics-api.ts` | 有（`useDashboardAnalytics`） |
| `/inbox/autonomous-reply-runs`（仅 GET） | `autonomous-reply-runs-api.ts:5` | 有 |
| `/buyer-intelligence*`（`searches`、`searches/estimate`、`provider-usage`、`providers/status`、`providers/apollo/test`、`providers/importyeti/test`） | `buyer-intelligence-api.ts` | 有 |
| `/campaigns`、`/campaigns/:id`、`/:id/status`、`/:id/steps`（PATCH）、`/:id/reviews`、`/reviews/:id/approve\|reject` | `campaign-api.ts:192-207` | 有 |
| `/campaigns/:id/materialize`、`/campaigns/:id/advance` | `campaign-api.ts:206,207` | 未确认 |
| `/campaigns/:id/send-now`、`/conversations/:id/reply` | `email-api.ts:235,236`（campaign-api 显式排除 send-now） | 有 |
| `/channel-accounts/providers`、`/channel-accounts`、`/channel-accounts/test` | `email-api.ts:307-320` | 有 |
| `/campaign-content/generate` | `campaign-content-api.ts:52` | 有 |
| `/composer-assets`、`/composer-assets/:id/content`、`/conversations/:id/asset-workflow/:x` | `composer-assets-api.ts:15-28` | 有 |
| `/workspace-members` | `crm/crm-api.ts:210` | 有 |
| `/leads/:id/(customer-360\|quote-tasks\|owner\|rescore)` | `crm-api.ts:211,465` | `owner` 有；其余未确认 |
| `/desktop-leads/sync`（仅 POST，其他方法 405） | `desktop-lead-sync-runtime.ts:16` | 无 web 调用点 |
| `/growth-run/jobs`、`/jobs/:id`、`/runs`、`/agent-stats` | `growth-run-api.ts:189-207` | 有 |
| `/growth-run/autonomy/start\|stop`、`/growth-run/autonomy` | `growth-run-api.ts:198-204` | 未确认 |
| `/growth-suggestions`、`/growth-suggestions/generate` | `growth-suggestions-api.ts:124,127` | 有 |
| `/email-sync`、`/email-sync/status` | `inbound-email-api.ts:227,230` | 未确认 |
| `/conversations` | `inbound-email-api.ts:233` | 有 |
| `/email-classifications/filtered`、`/email-classifications/:id` | `inbound-email-api.ts:295,488` | 未确认 |
| `/attachments/:id/...` | `inbound-email-api.ts:385` | 有 |
| `/conversations/:id/(draft\|state\|messages/:id/translate)` | `inbound-email-api.ts:457` | 有 |
| `/linkedin/status`、`/account/test`、`/account`（POST） | `linkedin-api.ts:117-119` | 有 |
| `/linkedin/account`（DELETE）、`/enrich-contact`、`/search`、`/search/save`、`/outreach`（POST/GET）、`/outreach/:id/approve\|reject`、`/sync` | `linkedin-api.ts:120-129` | 未确认 |
| `/product-analysis/jobs`、`/jobs/:id` | `product-analysis-api.ts:100,103` | 有 |
| `/product-insights/:productId/dimension-scores`（非 GET 返回 405） | `product-insights-api.ts:54` | 有 |
| `/product-profile-images/:id`、`/:id/generate`、`/:id/(avatar\|cover)` | `product-profile-images.ts:80,81,198` | 有 |
| `/provider-usage`、`/provider-credits` | `search-leads-api.ts:1172,1175` | 有 |
| `/search-jobs`、`/search-jobs/:id/results` | `search-leads-api.ts:1178,1220` | 有 |
| `/search-jobs/strategy-handoff` | `search-leads-api.ts:1181` | 未确认 |
| `/leads/page`、`/leads`、`/leads/imports`、`/leads/batch-verify`、`/leads/:id[...]`（含 `claim`、`verify`） | `search-leads-api.ts:1184-1235` | 有 |
| `/companies/resolve-trade-detail`、`/social-enrich`、`/:slug[...]`（含 `trade-detail`、`trade-detail/refresh`） | `search-leads-api.ts:1199-1216` | 有 |
| `/search-contacts`（前缀） | `search-leads-runtime.ts:31` | 未确认 |
| `/settings/automation`（GET/PUT） | `settings-api.ts:17` | 有 |
| `/track/open/:id`（GET/HEAD） | `tracking-api.ts:30` | 邮件像素回调 |
| `/website-backfill`、`/website-enrich`、`/companies/social-links`、`/companies/prospeo-enrich`、`/contacts/prospeo-reveal` | `website-backfill-runtime.ts:20-24,152` | 未确认 |
| `/whatsapp` 及 `/whatsapp/accounts[...]`（`connect`、`reconnect`、`stop`、`status`、`messages`） | `whatsapp-runtime.ts:31,33`、`whatsapp-api.ts:36,64` | 有 |

**分派顺序（`vite.config.ts` 行 474–510 的三元链）：** `isLinkedInApiPath` → `isMediaApiPath` → `isProductAnalysisApiPath` → `isProductProfileImagesApiPath` → `isProductInsightsApiPath` → `isCampaignContentApiPath` → `isGrowthRunApiPath` → `isGrowthSuggestionsApiPath` → `isWebsiteBackfillApiPath` → `isDesktopLeadSyncApiPath` → `isDashboardAnalyticsApiPath` → `isAutonomousReplyRunsApiPath` → `isAnalyticsApiPath` → `isSettingsApiPath` → `isComposerAssetsApiPath` → `isCrmRuntimePath` → `isEmailApiPath` → `isCampaignApiPath` → `isSearchLeadsApiPath`。

### 6.3 两套服务的路径重叠

`/api/v1/leads*` 同时定义于 `apps/api/src/leads/leads.controller.ts` 与 `apps/web/src/server/search-leads-api.ts`。`createAuthProxyConfig` 的转发前缀列表**不含** `/api/v1/leads`，因此 dev / preview 下前端的 leads 请求由内嵌 server 处理。生产环境的实际归属未确认。

`ImportCsvDialog` 使用 `/api/v1/leads/imports`；`apps/api` 侧的对应路径是 `/api/v1/leads/imports/preview` 与 `/imports/:batchId/commit`。

### 6.4 `apps/web/src/server` 下的重复文件

存在带 ` 2` 后缀的文件：`analytics-api 2.ts`、`analytics-runtime 2.ts`、`dashboard-analytics-api 2.ts`、`dashboard-analytics-api.test 2.ts`、`dashboard-analytics-runtime 2.ts`；另有 `components/pages/settings/BrandSection.test 2.tsx`。它们未在 `vite.config.ts` 中被 import。是否被测试或其他路径引用未确认。

`apps/web/src/server/analytics-api.test 3.ts` 是被 git 跟踪的文件，内容与正本逐字节相同。

---

## 7. 特性开关

| 开关 | 默认值 | 位置 | 生效方式 |
|---|---|---|---|
| `PHASE_ONE_ENABLED` | `false` | `packages/config/src/node-config.ts:237`，派生为 `config.storage.enabled`（:622-623） | 为 false 时 apps/api 不挂载 Uploads/Products/Jobs/Knowledge/Assets/ContentGeneration/ContentAssets/AgentRuns；为 true 时 :478-489 校验必需变量 |
| `DEV_LOGIN_ENABLED` | `false` | `node-config.ts:209,465-466`；`apps/api/src/bootstrap.ts:58`；`lifecycle/startup-boundary.ts:18`；`auth/auth-module.factory.ts` | `APP_ENV=production` 且为 true 时抛 `DEV_LOGIN_ENABLED must be false in production` / `DEV_LOGIN_FORBIDDEN_IN_PRODUCTION` |
| `MEMORY_ENABLED` / `MEMORY_CONSOLIDATOR_ENABLED` / `JOB_RUNNER_ENABLED` | 见 `.env.example` | `node-config.ts:671` 等 | — |
| `BUYER_INTELLIGENCE_PROVIDER_KILL_SWITCH` | `parseBoolean(env...)` | `apps/web/src/server/buyer-intelligence-usage-policy.ts:8,39,60` | 命中消息 `"Buyer-intelligence provider execution is paused by BUYER_INTELLIGENCE_PROVIDER_KILL_SWITCH."` |
| `config.llm.enabled` | 派生：`missingLlmSettings.length === 0` | `node-config.ts:650` | 决定 `LeadSearchPlansModule.register` vs `.unavailable()` |
| `config.productVision.enabled` | 派生 | `node-config.ts:659` | — |
| `config.digitalHuman.enabled` | 默认 `{ enabled: false }` | `node-config.ts:45-46, 749-810`（`loadDigitalHumanConfig`） | 为 false 的三种情况：`serviceName !== 'worker'`；`WORKER_ROLES` 不含 `processors`；`DIGITAL_HUMAN_LLM_*` / `HEYGEN_*` 八个变量全部未设置。启用后强制 `DIGITAL_HUMAN_LLM_MODEL === 'gpt-5.6-luna'` 且 `DIGITAL_HUMAN_LLM_PROFILE_VERSION === 'digital-human-script/en-grounded/2'`，否则抛 `DIGITAL_HUMAN_LUNA_NOT_ALLOWED` |
| `CONTENT_ASSET_GENERATION_TYPES` | `PRODUCT_MANUAL: true`、`POSTER: true`、`FACTORY_TOUR: false`、`DIGITAL_HUMAN: false` | `components/pages/content/ContentAssetWorkflowDialog.tsx:43-48` | 弹窗只渲染 `enabled === true` 的选项；`defaultGenerationType = enabledGenerationTypes[0]?.value ?? 'PRODUCT_MANUAL'` |
| `INBOX_AUTONOMOUS_REPLY`（键 `inbox_autonomous_reply`） | 数据库 `tenant_feature_flags` 按租户存；无行时 `getFeatureFlag` 返回 `null` | `tenant-feature-flag-repository.ts:17,32,49`；`settings-api.ts:45,55`；`inbound-autonomous-reply.ts:6,44` | UI 入口：系统设置 → 合规与安全 →「主动回复 · 自动跟进」 |
| `DEFAULT_WRITE.enabled` | `true` | `server/agents/agent-policy-loader.ts:89` | Agent 写作策略默认值 |
| `DEFAULT_SEND.enabled` | `true`（`allowedChannels:["email"]`、`dailyCapPerConversation:20`、`dailyCapPerTenant:500`） | `agent-policy-loader.ts:106` | Agent 发送策略默认值 |

前端已映射中文文案的内容资产错误码（`lib/content-assets/client.ts:134-144`）：`DIGITAL_HUMAN_CONFIG_MISSING`、`DIGITAL_HUMAN_CONFIG_INVALID`、`DIGITAL_HUMAN_AVATAR_NOT_ALLOWED`、`DIGITAL_HUMAN_LUNA_NOT_ALLOWED`、`AIVO_FACTORY_TOUR_NOT_CONFIGURED`、`AIVO_FACTORY_TOUR_AUTH_INVALID`、`AIVO_FACTORY_TOUR_PUBLIC_STORAGE_NOT_CONFIGURED`、`AIVO_FACTORY_TOUR_INPUT_HOST_NOT_ALLOWED`、`AIVO_FACTORY_TOUR_OUTPUT_HOST_NOT_ALLOWED`、`AIVO_FACTORY_TOUR_SOURCE_IMAGES_REQUIRED`。

---

## 8. 测试现状

### 8.1 `apps/web` 全量实测（2026-09-08）

```
cd apps/web
export DATABASE_URL='postgresql://ci:ci@127.0.0.1:5432/ci_offline'
export DATABASE_DIRECT_URL="$DATABASE_URL"
../../scripts/use-node24 npx vitest run > /tmp/full.log 2>&1
```

退出码 **1**。汇总行：

```
 Test Files  21 failed | 192 passed | 1 skipped (214)
      Tests  165 failed | 1590 passed | 116 skipped (1871)
   Duration  27.50s
```

失败文件完整清单（这是当前基线）：

| 文件（相对 `apps/web`） | 失败/总 | 该文件第一条错误 |
|---|---|---|
| `src/server/whatsapp-worker.test.ts` | 61 / 61 | `ENOENT: ... prisma/migrations/20260723063...` |
| `src/server/whatsapp-prisma-repository.test.ts` | 54 / 54 | 同上 |
| `src/server/search-leads-prisma-repository.test.ts` | 24 / 26 | 同上 |
| `src/server/growth-run-api.test.ts` | 4 / 17 | `AssertionError: expected false to be true` |
| `src/server/qualification-feedback-lineage-prisma-repository.test.ts` | 4 / 4 | `ENOENT: ... prisma/migrations/20260810163...` |
| `src/components/pages/search/task3-real-data-workflow.test.ts` | 3 / 8 | `TypeError: v2ShadowResultToTask3DisplayResult is not a function` |
| `src/server/email-rotation-send.test.ts` | 3 / 4 | `AssertionError: expected undefined to be 3` |
| `src/server/search-leads-runtime.test.ts` | 3 / 11 | `AssertionError: expected [ Array(1) ] to deeply equal ArrayContaining{…}` |
| `src/server/market-search-strategy-prisma-repository.test.ts` | 2 / 2 | `ENOENT: ... prisma/migrations/20260810120...` |
| `src/server/qualification-v2-read-repository.test.ts` | 2 / 2 | `Error: near "SCHEMA": syntax error` |
| `src/server/unibox-crm-schema-migration.test.ts` | 2 / 2 | `ENOENT: 'prisma/migrations/20260723063040_init_task4/migration.sql'` |
| `src/server/guanlan-exclusion-regression.test.ts` | 1 / 1 | `AssertionError: expected 201 to be 400` |
| `src/server/qualification-v2-historical-cli.test.ts` | 1 / 3 | `QUALIFICATION_LEGACY_DATABASE_URL_MUST_BE_POSTGRESQL` |
| `src/server/qualification-v2-shadow.test.ts` | 1 / 2 | `AssertionError: expected { …(4) } to deeply equal { …(4) }` |
| `src/lib/search-leads/buyer-cohort-planner.test.ts` | 收集失败 | `Cannot find module '../../../../../packages/contracts/src/search-intent-v2.js'` |
| `src/server/crm/crm-actions-prisma-repository.test.ts` | suite 级，15 skipped | `ENOENT: 'prisma/migrations/20260723063040_init_task4/migration.sql'` |
| `src/server/crm/crm-prisma-repository.test.ts` | suite 级，11 skipped | 同上族 |
| `src/server/crm/lead-score-prisma-repository.test.ts` | suite 级，16 skipped | 同上族 |
| `src/server/email/email-classification-prisma-repository.test.ts` | suite 级，24 skipped | 同上族 |
| `src/server/email/unibox-backfill.test.ts` | suite 级，8 skipped | 同上族 |
| `src/server/linkedin-prisma-repository.test.ts` | suite 级，5 skipped | 同上族 |

日志错误类型直方图：`Error:` 30、`AssertionError:` 13、`TypeError:` 5。

### 8.2 其他包实测（同日，同环境变量）

| 包 | 退出码 | 汇总 |
|---|---|---|
| `apps/api` | 0 | 37 files / 193 tests passed |
| `apps/worker` | 1 | 7 failed \| 94 passed (101 files)；13 failed \| 775 passed (788 tests) |
| `apps/desktop` | 0 | 23 files / 124 tests passed |
| `packages/agent-contracts` | 1 | `node --test`；actual `{agentCount:8, skillCount:26, fixtureCount:56, sharedSchemaCount:20}` vs expected `{…skillCount:25, fixtureCount:54…}`（`test/validate-agent-contracts.test.mjs:118`） |
| `packages/agent-orchestration` | 0 | 1 file / 8 tests |
| `packages/agent-port-backends` | 0 | 3 files / 26 tests |
| `packages/agent-portable-runtime` | 1 | 1 failed \| 9 passed；`src/contracts.test.ts:140` `expect(AGENT_SKILL_IDS).toHaveLength(25)`，实际 26 |
| `packages/agent-ports` | 0 | 8 files / 115 tests |
| `packages/api-client` | 0 | 3 files / 26 tests |
| `packages/buyer-qualification` | 0 | 62 files / 1082 tests |
| `packages/config` | 0 | 1 file / 63 tests |
| `packages/contracts` | 1 | 2 failed \| 52 passed；两条均为 `AGENT_SKILL_IDS` 长度 25 vs 26 |
| `packages/database` | 1 | 1 failed \| 32 passed；`Error: PostgreSQL 16 integration fixture is not installed`（`src/testing/fixture-context.ts:36`，触发于 `src/discovery/search-orchestration-shadow-store.test.ts:12`） |
| `packages/media-engine` | 0 | 5 files / 42 tests |
| `packages/memory` | 0 | 5 files / 27 tests |
| `packages/observability` | 0 | 7 files / 25 tests |
| `packages/outreach-execution-core` | 0 | 2 files / 49 tests |
| `packages/provider-sdk` | 0 | 4 files / 25 tests |

`apps/worker` 失败明细：

| 文件 | 计数 | 第一条错误 |
|---|---|---|
| `src/content-assets/runtime/providers.test.ts` | 12 / 22 | `CONTENT_ASSET_VISION_CALL_FAILED` / `CONTENT_ASSET_REGIONAL_COPY_CALL_FAILED` / `CONTENT_ASSET_MANIFEST_SLOT_MISSING:GENERATED_IMAGE:global` |
| `src/processors/content-asset-to-pdf.processor.test.ts` | 1 / 5 | `expected "vi.fn()" to be called 1 times, but got 0 times` |
| `src/discovery/buyer-cohort-provider-plan.test.ts` | 收集失败 | 模块解析失败族 |
| `src/discovery/buyer-discovery-request-execution.test.ts` | 收集失败 | 同上 |
| `src/discovery/buyer-discovery-shadow-orchestrator.test.ts` | 收集失败 | `Cannot find module './active-buyer-ranking-adapter.js'` |
| `src/discovery/local-v2-shadow-worker.test.ts` | 收集失败 | 同上族 |
| `src/discovery/outscraper-live-discovery-provider.test.ts` | 收集失败 | 同上族 |

未执行：任何 `test:integration`、`npm run build`、`npm run typecheck`、e2e / Playwright、部署脚本。这三项的实测状态未知。

### 8.3 集成与 e2e

集成测试配置文件 5 个：`apps/api/vitest.integration.config.ts`、`apps/worker/`、`packages/database/`、`packages/memory/`、`packages/provider-sdk/`。

`apps/api/vitest.integration.config.ts`：`env:{APP_ENV:'test'}`、`fileParallelism:false`、`globalSetup:['../../packages/database/src/testing/vitest-global-setup.ts','src/testing/vitest-global-setup.ts']`、`setupFiles:'src/testing/vitest-worker-setup.ts'`、`hookTimeout/testTimeout: 60_000`。

容器依赖：

- `apps/api` 与 `apps/worker` 的 `vitest-global-setup.ts` 用 testcontainers 起 `redis:7-alpine`（6379，等待日志 `Ready to accept connections`，`withStartupTimeout(60_000)`）。设置了 `AIVOYA_TEST_REDIS_URL` 时跳过容器直接复用。
- `packages/database/src/testing/postgres16-fixture.ts` 用 testcontainers + `pg` + Prisma CLI 起 PostgreSQL 16 fixture；`fixture-context.ts:36` 未安装时抛 `PostgreSQL 16 integration fixture is not installed`。
- `packages/provider-sdk/src/testing/minio-fixture.ts`：MinIO fixture。
- testcontainers 需要容器运行时。本机使用 colima 时需要设置 `DOCKER_HOST` 与两个 `TESTCONTAINERS_*` 变量。

`*.e2e.test.ts` 文件（各包默认 `test` 脚本以 `--exclude` 排除）：
`apps/api/src/` 下的 `products/`、`content-generation/`、`system-test/test-jobs`、`leads/`、`uploads/uploads`、`uploads/uploads.minio`、`knowledge/`、`system-jobs/job-recovery`、`content-assets/`、`jobs/`、`events/`、`phase-one/phase-one-security`、`assets/`；
`apps/worker/src/agents/xiwei-run-reflection`、`agents/xiwei-memory`。

Playwright 仅 `apps/desktop/playwright.config.ts`，经 `npm run test:e2e --workspace @aivoya/desktop`（先 `build:app`）。

README 列出的集成测试命令：

```
npm run test:integration --workspace @aivoya/database
npm run test:integration --workspace @aivoya/api
npm run test:integration --workspace @aivoya/worker
npm run test:integration --workspace @aivoya/provider-sdk -- --run src/storage/s3-object-storage-provider.integration.test.ts
```

### 8.4 vitest 命令的两条实测行为

- `--reporter=basic` 在 vitest 4 已被删除。指定它时 reporter 加载失败，但进程**退出码为 0**，且不运行任何测试。
- 用 `| tail` 时进程退出码变成 `tail` 的退出码。

---

## 9. 构建与部署

### `.github/workflows/pull-request-smoke.yml`

```yaml
on:
  pull_request:
    branches: [main]
```

`permissions: contents: read`；`concurrency: { group: aivoya-pr-${{ github.event.pull_request.number }}, cancel-in-progress: true }`。
单 job `smoke`，`ubuntu-latest`，`timeout-minutes: 20`。env 含 `PUPPETEER_SKIP_DOWNLOAD=1`、`ELECTRON_SKIP_BINARY_DOWNLOAD=1`、`PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1`、`DATABASE_URL=postgresql://ci:ci@127.0.0.1:5432/ci_offline`、`DATABASE_DIRECT_URL` 同值。

步骤：checkout（fetch-depth 0）→ setup-node 24 → `npm install --global npm@11.17.0` → `npm ci --include=dev` → `node scripts/build-shared-workspaces.mjs` → `npm run db:generate --workspace @aivoya/web` → `git diff --check` → `node --test scripts/build-shared-workspaces.test.mjs scripts/pull-request-smoke.test.mjs` → `npm run typecheck` → `npm test --workspace @aivoya/desktop -- src/renderer/features/planner/DirectSearch.test.tsx` → `npm test --workspace @aivoya/provider-sdk -- src/llm/llm-provider.test.ts` → `npm run verify:web` → `npm run build --workspace @aivoya/api` → `npm run build --workspace @aivoya/worker` → `npm run verify:phase-one:production`。

该工作流不运行 `apps/web` 全量 vitest。

### `.github/workflows/deploy-production.yml`

```yaml
on:
  push:
    branches: [main]
  workflow_dispatch:
    inputs:
      diagnose_worker_runtime:             # boolean, required, default false
      diagnose_tenant_id:                  # string, optional, default ''
      diagnose_job_id:                     # string, optional, default ''
      provision_integration_content_quota: # boolean, required, default false
      content_quota_tenant_id:             # string, optional, default ''
      content_quota_tenant_slug:           # string, optional, default ''
      content_quota_request_id:            # string, optional, default ''
      bypass_integration_worker_health:    # boolean, required, default false
      use_integration_source_deploy:       # boolean, required, default false
```

`permissions: contents: read`；`concurrency: { group: aivoya-production, cancel-in-progress: false }`。两个 job：`deploy`、`diagnose_worker_runtime`。

`deploy` 步骤：checkout → node 24 → npm 11 → `npm ci` → `verify:runtime` → `verify:web` → `verify:memory-boundary` → 依次 build contracts / agent-portable-runtime / outreach-execution-core / buyer-qualification → `db:validate` → build 全部 workspaces → `verify:phase-one:production` → 安装并构建 `website/` → 部署契约测试 → 剥离 desktop-only 依赖 → 「Deploy exact commit」。

部署方式 SSH/SCP 到 VPS。secrets：`VPS_HOST`（正则 `^[A-Za-z0-9.-]+$`）、`VPS_USER`（`^[a-z_][a-z0-9_-]*$`）、`VPS_SSH_KEY`；`GITHUB_SHA` 校验 40 位 hex。两条路径：`use_integration_source_deploy == true` 时上传源码归档 `${GITHUB_SHA}.tar.gz` + `scripts/deploy-production.sh` 在 VPS 上构建；否则上传 `${GITHUB_SHA}-prebuilt.tar.gz` + `scripts/deploy-prebuilt.sh`。

实测部署耗时：8–13 分钟。

### `.github/workflows/desktop-release.yml`

```yaml
on:
  workflow_dispatch:
  push:
    tags: ['desktop-v*']
```

`permissions: contents: write`；两个 job：`verify`、`package`。

### 构建产物形态

- `apps/web`：Vite，`base: './'`，插件链 `[inspectAttr(), react(), viteSingleFile(), buyerIntelligenceApiPlugin(...)]` — JS/CSS 全部内联进 `index.html`，单文件。dev/preview 固定 `127.0.0.1:3344`。
- `apps/api` / `apps/worker`：`tsc`，`rootDir: src` → `outDir: dist`，`start: node dist/main.js`。
- `apps/desktop`：`build:renderer`（vite）+ `build:main`（tsc + vite preload）；`dist` 走 `node scripts/package.mjs`。
- `website/`：独立目录，deploy 工作流中单独 install + build。

生产产物可直接拉取校验，不需要登录：

```
curl -s -o out.html "https://aivoya.szyqai.com/system/index.html"
```

实测大小约 2.39 MB。

---

## 10. 生产环境现状

地址 `https://aivoya.szyqai.com/system/index.html`。以下为 2026-09-08 11:35–11:50 的实测值。

### 10.1 各页面高度与首屏数据（viewport 955px）

| 页面 | hash | 总高 | 页面自报的数据量 |
|---|---|---|---|
| 增长工作台 | `#/` | 4.4 屏 | 线索池客户 1,500；已验证线索 20,005（验证通过率 83.8%）；触达发送总量 16；进行中活动 11；综合回复率 62% |
| 产品资料库 | `#/products` | 2.6 屏 | 14 个产品知识档案 |
| 内容资产 | `#/content` | 1.9 屏 | 共 9 份资产（海报 3 / 手册 6 / 视频 0） |
| 客户搜索 | `#/search` | 1.0 屏 | 历史搜索 3 条 |
| 线索池 | `#/leads` | 1.2 屏 | 共 23,879 条线索；平均优先级 42.6；验证通过率（当前）0.0%；平均线索可信度 13.3% |
| 多渠道触达 | `#/campaigns` | 5.3 屏 | 11 个进行中活动 / 共 22 个；累计触达 16；回复率 62.5%（10/16）；待审核内容 11 |
| 统一回复 | `#/inbox` | 1.0 屏 | 侧栏 badge 17 |
| 效果分析 | `#/analytics` | 5.7 屏 | 累计发送 16；平均回复率 62.5%；平均退信率 0%；进行中活动 11 / 共 22 |
| AI Agent 中心 | `#/agents` | 2.0 屏 | 8 类 Agent；运行中 0/8；今日任务 0；待人工审核 0 |
| 系统设置 | `#/settings` | 5.2 屏 | 6 个区块 |

产品详情页（`#/products/becb40d2-…`，该产品 15 份资料 / 146 条知识点、产品简介 99 条）实测：总高 3,693px = 3.9 屏。各区块 y 坐标与高度：档案头 y=120 h=266；产品简介 y=402 h=740（默认渲染 6 条，按钮文案「展开全部 99 条」）；产品资料 y=1,158 h=1,028；上传面板 y=2,202 h=212；资料读取结果 y=2,430 h=371；已解析 Knowledge y=2,817 h=852。
展开全部 99 条后总高 3,659px，列表容器固定 560px 且内部可滚。
产品简介单条高度 94px（内容占两行时）。

侧栏额度用量卡实测值：海关贸易数据 4.0；企业数据 27.0；联系人数据 0.0；AI 模型调用 0.0。

### 10.2 产品数据（`GET /api/v1/products`，14 条）

字段：`id, name, description, status, knowledgePointCount, sourceFileCount, version, createdAt, updatedAt`。全部 `status = ACTIVE`。

| 名称 | 知识点 | 资料数 | 创建日期 |
|---|---|---|---|
| 验收-母排组件 | 23 | 2 | 2026-09-08 |
| 大华 PTZ 网络摄像机 | 146 | 15 | 2026-09-07 |
| 灭蚊器 | 15 | 1 | 2026-09-07 |
| 灭蚊器 | 14 | 1 | 2026-09-07 |
| 2025-product-catalog-compressed | 11 | 1 | 2026-09-07 |
| 2025画册-15MB以内 | 24 | 1 | 2026-09-07 |
| SC-450-spec | 21 | 1 | 2026-09-06 |
| Product_Manual | 17 | 1 | 2026-09-06 |
| MQ-820-spec | 32 | 1 | 2026-09-06 |
| 2025-product-catalog-compressed | 23 | 1 | 2026-09-05 |
| page-01-01 | 12 | 1 | 2026-09-05 |
| p06-left-product | 8 | 1 | 2026-09-05 |
| p06-right-detail | 35 | 1 | 2026-09-03 |
| 04-wall-mounted | 22 | 1 | 2026-09-03 |

「验收-母排组件」是 2026-09-08 上午为验证封面图生成时机而在生产上创建的测试产品，两份资料分别是站点静态资源 `product-busbar.png` 与 `product-buckle.png`。

产品名多为源文件名（`suggestProductName` 从上传文件名推出，用户可在确认面板中改）。存在两组同名产品（「灭蚊器」×2、「2025-product-catalog-compressed」×2）。

### 10.3 部分接口的实测响应形态

| 接口 | 状态码 | 顶层字段 |
|---|---|---|
| `/api/v1/content-assets?limit=1` | 404 | `message, error, statusCode` |
| `/api/v1/leads?limit=1` | 200 | `ok, leads, summary` |
| `/api/v1/campaigns?limit=1` | 200 | `ok, campaigns` |
| `/api/v1/agent-runs?limit=1` | 200 | `items` |
| `/api/v1/product-profile-images/<id>` | 200 | `ok, productId, avatar{status,mimeType,byteSize,contentPath,updatedAt}, cover{同}` |

### 10.4 产品封面图机制实测

`product-profile-images` 的 `mode:"initial"` 由 `claimInitial` 保证每个产品只成功 claim 一次。前端在首份资料解析成功后调用一次（`UploadPanel` 的 poll `SUCCEEDED` 分支 → `ensureProfileImages`，按 productId 去重）。

2026-09-08 实测时序：点击上传 02:30:55Z → 解析完成（60 秒内）→ cover 生成于 02:31:45.309Z、avatar 于 02:31:47.492Z。随后向同一产品追加第二份资料并解析成功（点击 02:33:46Z），cover 的 `updatedAt` 与 `byteSize` 均未变化。

`product-profile-images-runtime.ts` 的 `factsProvider` 从持久化的评分投影读取（`scores.find(tenantId, productId)` → `projection?.overview.items.map(...)`）。

### 10.5 六维评分

算法在 `apps/web/src/server/product-dimension-scoring.ts`，`PRODUCT_DIMENSION_SCORE_ALGORITHM_VERSION = "coverage-evidence-v1"`，构成为 65% 覆盖度 + 35% 证据支撑。空维度返回 `score: 0, hasData: false` 并附中文 reason。每次读取比对 `sourceFingerprint`，变化时才重新持久化。

六个维度：能力优势、客户收益、适用角色、应用场景、限制条件、可信度依据。

前端 `ProductRadarChart` 严格区分 `null`（该维度无数据，画灰色虚线引导轴，不参与连线与填充）与 `0`（测出来的分数，参与轮廓）。产品卡片上雷达图为该评分的唯一表达（`size=128`，`showLabels`，实测占位 238×164px，标签 11px）。

---

## 11. 解析链路的若干实测数值

- 解析耗时呈双峰：规格单类 15–31 秒；画册类 10–12 分钟。系统无阶段级耗时埋点。
- 重跑解析必须换一个未用过的 `reasonCode`：它参与 `promptVersion` 进而参与请求幂等标识，同一 reasonCode 只会命中旧 job。
- 非 `INITIAL_UPLOAD` 的 reasonCode 下 `automaticProfiles` 为空，需显式传 `supplementalProfiles`（如 `["OCR","VISION"]`）。
- 图片类资料的解析产出以 FACTS 为主。

---

## 12. 仓库内既有文档

`docs/` 下：`agent-business-interface-inventory.md`、`AIVO_API_接口总表_2026-07-27.md`、`aivoya-api-catalog.md`、`factory-tour-ai-disclosure-open-question.md`、`factory-tour-deployment.md`、`GTM_READINESS_CHECKLIST.md`、`login-trial-readiness.md`、`login-verification-rules.md`、`OPEN-WORK.md`、`qualification-agent-roadmap.md`、`qualification-agent-state.md`。

子目录：`architecture/`、`backend/`、`competition/`、`handoff/`、`integration-20260818/`、`operations/`、`product-design/`、`product/`、`superpowers/`。

根目录：`AGENTS.md`、`README.md`。

`docs/OPEN-WORK.md` 是既往会话累积的待办与判断记录，编号 A–J，包含结论性内容而不只是事实。

---

## 13. 本文件的取数方式

- 仓库结构、路由、控件、接口、开关：读源码 + grep，逐条标注文件与行号。标「未确认」的判据是「在 `apps/web/src/{lib,components,pages,hooks}`、`apps/desktop/src`、`packages/api-client/src` 中 grep 不到该路径字符串」；动态拼接的路径可能被漏掉。
- 测试结果：2026-09-08 实跑，命令与退出码见 §8。
- 生产页面尺寸与数据：2026-09-08 11:35–11:50，通过浏览器在页面上下文中执行 DOM 测量与 `fetch` 自家接口取得，viewport 955px。
- 未执行：`npm run build`、`npm run typecheck`、任何 `test:integration`、e2e、Playwright、部署脚本。
