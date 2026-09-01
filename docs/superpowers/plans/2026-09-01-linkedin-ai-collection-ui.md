# LinkedIn AI 采集界面 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 在独立 LinkedIn Electron 应用中交付与 Aivoya Lead Collector 一致的 AI 实时采集主界面，并把坚鹏哥现有领英获客页作为可双向跳转的下级结果界面。

**Architecture:** 本地 React renderer 铺满 Electron 窗口并绘制 Aivoya 导航、任务面板、浏览器 chrome 和底部状态栏；真实 LinkedIn `WebContentsView` 只覆盖 renderer 声明的右侧原生槽位。两个自有页面使用与 Lead Collector 相同的组件级视图切换；本轮 renderer 只读取现有 localhost API，不接任何自动控制或真实采集功能。

**Tech Stack:** Node.js 24、React 19.2、TypeScript 5.9、Vite 7.2、Tailwind CSS 3.4、Lucide React、Vitest 4、Testing Library、Electron 43

**Spec:** `docs/superpowers/specs/2026-09-01-linkedin-ai-collection-ui-design.md`

## Global Constraints

- 侧栏「领英」必须默认进入 AI 实时采集；坚鹏哥现有领英获客页只能作为下级「采集结果」。
- 本轮只做 UI、真实状态渲染、双向跳转和右侧可见 LinkedIn，不接 Kimi WebBridge、Playwright、linkedin-sidecar 或正式数据库写入。
- 复用 Aivoya `76px + 400px + 浏览器` 壳层几何、pine/sand/amber 令牌、字体层级、Lucide 图标和焦点样式。
- 不生成模拟人物、模拟结果、模拟证据或虚假连接状态。
- 不改变 `persist:aivoya-linkedin-local-board`、个人数据目录、登录弹窗、Google 登录和签名配置。
- 所有自有可见文案使用中文，不显示函数名、字段代码或英文工程状态。
- 保持所有 LinkedIn 写操作和验证绕过关闭。

---

### Task 1: 建立同栈 React renderer

**Files:**
- Create: `tools/linkedin-local-board/index.html`
- Create: `tools/linkedin-local-board/vite.config.ts`
- Create: `tools/linkedin-local-board/tsconfig.json`
- Create: `tools/linkedin-local-board/postcss.config.cjs`
- Create: `tools/linkedin-local-board/tailwind.config.cjs`
- Create: `tools/linkedin-local-board/src/renderer/main.tsx`
- Create: `tools/linkedin-local-board/src/renderer/board-state.ts`
- Create: `tools/linkedin-local-board/src/renderer/board-state.test.ts`
- Modify: `tools/linkedin-local-board/package.json`
- Modify: `package.json`
- Modify: `package-lock.json`
- Modify: `tools/linkedin-local-board/server.mjs`
- Modify: `tools/linkedin-local-board/electron-builder.yml`

**Interfaces:**
- Consumes: `GET /api/state`、`GET /api/records`、`GET /api/account/avatar`
- Produces: `useBoardState()` 提供 `{ state, connection }`，每秒刷新并在卸载时停止

- [ ] **Step 1: 写 renderer 状态轮询的失败测试**

```ts
it('每秒读取真实状态并在卸载后停止', async () => {
  vi.useFakeTimers()
  const fetchState = vi.fn().mockResolvedValue({ runtime: emptyRuntime })
  const stop = startBoardPolling({ fetchState, onState: vi.fn(), intervalMs: 1_000 })
  await vi.advanceTimersByTimeAsync(2_000)
  expect(fetchState).toHaveBeenCalledTimes(3)
  stop()
  await vi.advanceTimersByTimeAsync(1_000)
  expect(fetchState).toHaveBeenCalledTimes(3)
})
```

- [ ] **Step 2: 运行聚焦测试并确认因模块缺失而失败**

Run: `scripts/use-node24 npm exec vitest run --config tools/linkedin-local-board/vite.config.ts tools/linkedin-local-board/src/renderer/board-state.test.ts`

Expected: FAIL，找不到 `board-state.ts` 或 `startBoardPolling`。

- [ ] **Step 3: 实现最小轮询、Vite/Tailwind 构建和 workspace 脚本**

```ts
export function startBoardPolling({ fetchState, onState, onError, intervalMs = 1_000 }: PollingOptions) {
  let stopped = false
  const poll = async () => {
    try { onState(await fetchState()) } catch (error) { onError?.(error) }
  }
  void poll()
  const timer = window.setInterval(() => { if (!stopped) void poll() }, intervalMs)
  return () => { stopped = true; window.clearInterval(timer) }
}
```

Vite 输出固定到 `tools/linkedin-local-board/dist/renderer`；生产 server 继续使用严格静态 allowlist 和 CSP，只把默认静态根切到该目录。

- [ ] **Step 4: 运行聚焦测试、typecheck 和 production build**

Run: `scripts/use-node24 npm run test:renderer --workspace @aivoya/linkedin-collector && scripts/use-node24 npm run typecheck --workspace @aivoya/linkedin-collector && scripts/use-node24 npm run build:renderer --workspace @aivoya/linkedin-collector`

Expected: 全部通过，`dist/renderer/index.html` 和本地 assets 生成，无 CDN。

- [ ] **Step 5: 小步提交**

```bash
git add package.json package-lock.json tools/linkedin-local-board
git commit -m "build(linkedin-board): add shared React renderer stack"
```

### Task 2: 实现主采集页与下级结果页

**Files:**
- Create: `tools/linkedin-local-board/src/renderer/App.tsx`
- Create: `tools/linkedin-local-board/src/renderer/App.test.tsx`
- Create: `tools/linkedin-local-board/src/renderer/CollectionWorkspace.tsx`
- Create: `tools/linkedin-local-board/src/renderer/CollectionResults.tsx`
- Create: `tools/linkedin-local-board/src/renderer/view-model.ts`
- Create: `tools/linkedin-local-board/src/renderer/view-model.test.ts`
- Create: `tools/linkedin-local-board/src/renderer/index.css`

**Interfaces:**
- Consumes: Task 1 的真实 `BoardState`
- Produces: `App` 中 `collector | results` 两个视图；默认 `collector`

- [ ] **Step 1: 写页面层级和真实空状态的失败测试**

```tsx
it('领英默认进入实时采集并可往返采集结果', async () => {
  render(<App initialState={emptyBoardState} />)
  expect(screen.getByRole('heading', { name: 'AI 实时采集' })).toBeVisible()
  expect(screen.queryByRole('heading', { name: '领英获客' })).not.toBeInTheDocument()
  await userEvent.click(screen.getByRole('button', { name: '采集结果' }))
  expect(screen.getByRole('heading', { name: '领英获客' })).toBeVisible()
  await userEvent.click(screen.getByRole('button', { name: '返回采集' }))
  expect(screen.getByRole('heading', { name: 'AI 实时采集' })).toBeVisible()
})
```

另写测试确认空状态没有模拟姓名、公司、证据或虚假“已连接”。

- [ ] **Step 2: 运行测试并确认因页面不存在而失败**

Run: `scripts/use-node24 npm exec vitest run --config tools/linkedin-local-board/vite.config.ts tools/linkedin-local-board/src/renderer/App.test.tsx`

Expected: FAIL，找不到 `App` 或目标按钮/标题。

- [ ] **Step 3: 实现 Aivoya 壳层和 AI 实时采集主界面**

```tsx
type LinkedInView = 'collector' | 'results'

export function App({ initialState }: AppProps) {
  const [view, setView] = useState<LinkedInView>('collector')
  return <main className={`app-shell ${view === 'results' ? 'results-view' : ''}`}>
    <ChannelRail active="linkedin" />
    {view === 'collector'
      ? <CollectionWorkspace state={initialState} onOpenResults={() => setView('results')} />
      : <CollectionResults state={initialState} onBack={() => setView('collector')} />}
  </main>
}
```

主界面必须包含导航轨、约 `400px` 任务面板、右侧浏览器 chrome、自动化状态栏、`browser-native-slot` 和底部结果条；左侧内容来自 localhost 模板但使用 Aivoya pine/sand/amber 令牌。

- [ ] **Step 4: 复用坚鹏哥结果页的结构作为下级页面**

以 `git show b2b59eb1:apps/desktop/src/renderer/features/channels/linkedin/LinkedInPage.tsx` 与对应 CSS 为来源，保留搜索表单、表头和诚实空态；加入「返回采集」，不调用 `searchLinkedInLeads()`，不显示已连接。

- [ ] **Step 5: 运行页面、视图模型、无障碍和构建测试**

Run: `scripts/use-node24 npm run test:renderer --workspace @aivoya/linkedin-collector && scripts/use-node24 npm run typecheck --workspace @aivoya/linkedin-collector && scripts/use-node24 npm run build:renderer --workspace @aivoya/linkedin-collector`

Expected: 全部通过；两个页面可以双向切换；没有模拟记录。

- [ ] **Step 6: 小步提交**

```bash
git add tools/linkedin-local-board/src tools/linkedin-local-board/index.html
git commit -m "feat(linkedin-board): add AI collection and results views"
```

### Task 3: 把真实 LinkedIn 放入右侧原生槽位并完成视觉验收

**Files:**
- Modify: `tools/linkedin-local-board/desktop.mjs`
- Modify: `tools/linkedin-local-board/desktop-layout.mjs`
- Modify: `tools/linkedin-local-board/test/desktop-layout.test.mjs`
- Modify: `tools/linkedin-local-board/test/ui-shell.test.mjs`
- Modify: `tools/linkedin-local-board/README.md`
- Modify: `tools/linkedin-local-board/CODEX_HANDOFF.md`
- Modify: `docs/superpowers/specs/2026-09-01-linkedin-live-collection-board-design.md`
- Create: `design-qa.md`

**Interfaces:**
- Consumes: renderer 的 `.browser-native-slot` 几何
- Produces: 本地 renderer 铺满窗口，LinkedIn `WebContentsView` 只覆盖右侧槽位；结果页时槽位收起

- [ ] **Step 1: 写原生视图几何的失败测试**

```js
assert.deepEqual(calculateDesktopLayout({ width: 1280, height: 768, view: 'collector' }), {
  shell: { x: 0, y: 0, width: 1280, height: 768 },
  linkedin: { x: 476, y: 124, width: 804, height: 582 },
})
assert.equal(calculateDesktopLayout({ width: 1280, height: 768, view: 'results' }).linkedin.width, 0)
```

- [ ] **Step 2: 运行聚焦测试并确认旧 38/62 双栏布局失败**

Run: `scripts/use-node24 node --test tools/linkedin-local-board/test/desktop-layout.test.mjs`

Expected: FAIL，旧布局没有全窗口 shell、顶部 chrome 和结果页收起状态。

- [ ] **Step 3: 实现全窗口可信 renderer 与右侧 LinkedIn 覆盖**

保留现有 LinkedIn partition、登录弹窗、账号同步、权限拒绝和清会话逻辑；只改变本地 renderer 的铺设范围及 LinkedIn view bounds。renderer 切到结果页时通过本地只读可验证状态让原生视图收起，返回采集时恢复，不重新创建 session。

- [ ] **Step 4: 运行全部工具验证**

Run: `scripts/use-node24 npm run test --workspace @aivoya/linkedin-collector && scripts/use-node24 node --check tools/linkedin-local-board/desktop.mjs && scripts/use-node24 node --check tools/linkedin-local-board/server.mjs && git diff --check`

Expected: renderer 与既有 Node 测试全部通过，无语法或 whitespace 错误。

- [ ] **Step 5: 运行独立 Electron 应用并做视觉对照**

以用户提供的两张 Aivoya Lead Collector 截图为来源，在 `1280×800` 同状态下对照字体、三栏比例、浏览器 chrome、颜色、间距、圆角、图标和页面跳转。把来源路径、实现截图、比较历史和最终结论写入根 `design-qa.md`；有 P0/P1/P2 时修复并重新比较，直到 `final result: passed`。

- [ ] **Step 6: 更新文档、提交并推送同一 Local Forge PR**

```bash
git add tools/linkedin-local-board docs/superpowers design-qa.md AGENTS.md package.json package-lock.json
git commit -m "feat(linkedin-board): align standalone collection UI"
git push forge HEAD:handoff/linkedin-local-board-codex-20260901
```

不得自动合并 PR #12，不得推公开 GitHub。
