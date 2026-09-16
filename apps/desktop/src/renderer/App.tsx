import { useCallback, useEffect, useRef, useState } from 'react'
import { Building2, History, Linkedin, PanelLeftOpen, PanelRightOpen, Search, Settings2, PanelLeftClose } from 'lucide-react'
import type { SearchPlan, TaskDraft } from '@aivoya/contracts'
import type { DesktopAuthState, TaskEnqueueResult } from '../shared/ipc.js'
import type { CollectionTask } from '../shared/models.js'
import type { AivoyaDesktopBridge } from '../shared/ipc.js'
import { LocaleProvider } from './i18n/LocaleProvider.js'
import { useT } from './i18n/use-locale.js'
import type { Locale } from './i18n/i18n.js'
import { LoginPage } from './features/auth/LoginPage.js'
import { DirectSearch } from './features/planner/DirectSearch.js'
import { FindChat } from './features/planner/FindChat.js'
import { clearFindChat } from './features/planner/find-chat-store.js'
import { BrowserPane } from './features/browser/BrowserPane.js'
import { LeadPoolPage } from './features/results/LeadPoolPage.js'
import { TasksPage } from './features/tasks/TasksPage.js'
import { SettingsPage } from './features/settings/SettingsPage.js'
import { LinkedInPage } from './features/channels/linkedin/LinkedInPage.js'
import { BrandLogo } from './BrandLogo.js'

const previewMode = import.meta.env.DEV ? new URLSearchParams(location.search).get('preview') : null

const LOCALE_STORAGE_KEY = 'aivoya.locale'
const KNOWN_LOCALES: readonly Locale[] = ['zh-CN', 'en-US']

/**
 * 上次用过的语言。启动瞬间设置还没通过 IPC 读回来，先按这个渲染，英文用户就不会
 * 先闪一下中文 splash 再切回英文。首装没有这个值——保持历史行为（先 zh-CN 再解析），
 * 单测和 e2e 依赖的「默认 zh-CN」也就不受影响。
 */
function storedLocale(): Locale {
  try {
    const value = window.localStorage?.getItem(LOCALE_STORAGE_KEY)
    return KNOWN_LOCALES.includes(value as Locale) ? value as Locale : 'zh-CN'
  } catch {
    return 'zh-CN'
  }
}

function rememberLocale(locale: Locale): void {
  try { window.localStorage?.setItem(LOCALE_STORAGE_KEY, locale) } catch { /* 隐私模式等禁用存储：忽略即可 */ }
}

/**
 * 语言只在这一层解析一次，向下用 Context 传。
 * 放在最外层是因为登录页和启动占位页也要跟着语言走——它们在 AppShell 里提前 return 了。
 */
export function App() {
  const [locale, setLocale] = useState<Locale>(storedLocale)
  const localeBridge = previewMode ? previewBridge : window.aivoyaDesktop
  const applyLocale = useCallback((next: Locale) => { setLocale(next); rememberLocale(next) }, [])
  useEffect(() => {
    // 读到设置后切到真实语言并记住它，下次启动直接用、不再闪。桥可能还没挂上（预加载
    // 未就绪、或测试里只桩了用到的那几个方法）——语言读不到绝不能让整个应用白屏。
    void localeBridge?.settings?.get?.()?.then((value) => applyLocale(value.locale)).catch(() => undefined)
  }, [localeBridge, applyLocale])
  return <LocaleProvider locale={locale}><AppShell onLocaleChange={applyLocale} /></LocaleProvider>
}

// 渠道开关（演示期）：当前只做 Email，LinkedIn 暂不接入。false 隐藏左侧「领英」入口，
// 页面代码原样保留；后续接入 LinkedIn 时改回 true 即可一键恢复，无需其他改动。
const FEATURE_LINKEDIN = false

function AppShell({ onLocaleChange }: { readonly onLocaleChange: (locale: Locale) => void }) {
  const t = useT()
  const [authState, setAuthState] = useState<DesktopAuthState | undefined>(() => {
    if (previewMode === 'login' || previewMode === 'e2e') return { signedIn: false, secureStorageUnavailable: false }
    if (previewMode === 'shell' || previewMode === 'results' || previewMode === 'queue-e2e') return previewSignedInState
    return undefined
  })
  const [confirmedPlan, setConfirmedPlan] = useState<SearchPlan | undefined>(() => previewMode === 'results' ? previewPlan : undefined)
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [view, setView] = useState<'search' | 'pool' | 'tasks' | 'linkedin'>('search')
  // 找客户视图的两栏收起状态：左规划面板（直接查找）/ 右浏览器。
  // 默认两栏都收起 → 打开就是中间的对话式找客户 chatbox（用户的默认入口）；
  // 需要传统「直接查找」表单或旁观浏览器时，点浮动按钮各自展开。
  const [leftHidden, setLeftHidden] = useState(true)
  const [browserHidden, setBrowserHidden] = useState(true)
  const [queueNotice, setQueueNotice] = useState<{ readonly tone: 'success' | 'error'; readonly message: string; readonly planId?: string }>()
  // 采集进行中时「开始采集」要改说「加入队列」——按钮必须先知道队列有多深。
  const [queueAhead, setQueueAhead] = useState(0)
  const submittingPlanIds = useRef(new Set<string>())
  const queuePollGeneration = useRef(0)
  const bridge = previewMode ? previewBridge : window.aivoyaDesktop

  useEffect(() => {
    if (previewMode) return
    // 正式登录流程：未登录时渲染 LoginPage，登录成功后由 onSignedIn 写入状态。
    void bridge.auth.state().then(setAuthState)
  }, [bridge])

  useEffect(() => {
    if (previewMode || !authState?.signedIn) return
    let cancelled = false
    const hydrateActivePlan = async () => {
      const generation = ++queuePollGeneration.current
      try {
        const [session, queue, tasks] = await Promise.all([
          bridge.auth.state(),
          bridge.tasks.queueState(),
          bridge.tasks.list(),
        ])
        if (cancelled || generation !== queuePollGeneration.current) return
        // 会话可能在后台静默失效（刷新失败、连续 401 都会清掉主体），而主进程没有
        // 推送通道。不在这里发现的话，本地数据按归属过滤后会变成空池，
        // 界面看起来像「线索没了」，而不是「你已经掉线了」。
        if (!session.signedIn) { setAuthState(session); return }
        setQueueAhead(queue.activePlanId ? queue.queued.length + 1 : 0)
        setQueueNotice((current) => {
          if (!current?.planId || current.tone === 'error') return current
          if (current.planId === queue.activePlanId) {
            return { tone: 'success', planId: current.planId, message: t('app.queueStarted') }
          }
          const entry = queue.queued.find(({ taskId }) => taskId === current.planId)
          return entry
            ? { tone: 'success', planId: current.planId, message: t('app.queued', { n: entry.position }) }
            : undefined
        })
        if (!queue.activePlanId) return
        const active = tasks.find(({ id }) => id === queue.activePlanId)
        if (active?.plan) {
          setConfirmedPlan((current) => current?.id === active.id ? current : active.plan ?? current)
        }
      } catch { /* 队列轮询失败时保留当前可见计划，下一轮自动恢复 */ }
    }
    void hydrateActivePlan()
    const timer = window.setInterval(() => void hydrateActivePlan(), 2_000)
    return () => { cancelled = true; queuePollGeneration.current += 1; window.clearInterval(timer) }
  }, [authState?.signedIn, bridge, t])

  // 换账号时把本组件自己的状态清掉。App 在登录/登出时不会重挂载（LoginPage 只是
  // 调 setAuthState），不清的话 B 会接着看到 A 的可见浏览器和排队提示。
  // 子树的状态由下面 <main> 上的 key 负责重建。
  const sessionUserId = authState?.signedIn ? authState.principal.user.id : undefined
  const [shellUserId, setShellUserId] = useState(sessionUserId)
  if (sessionUserId !== shellUserId) {
    setShellUserId(sessionUserId)
    setConfirmedPlan(undefined)
    setQueueNotice(undefined)
    setSettingsOpen(false)
    setView('search')
  }

  if (!authState) return <main className="splash-page"><BrandLogo className="brand-mark" /><span>{t('app.starting')}</span></main>
  if (!authState.signedIn) return <LoginPage auth={bridge.auth} onSignedIn={setAuthState} />

  async function startPlan(plan: SearchPlan, draft: TaskDraft): Promise<void> {
    // 同一个确认动作即使被双击，也只能在主进程执行一次原子入队。
    if (submittingPlanIds.current.has(plan.id)) return
    submittingPlanIds.current.add(plan.id)
    setQueueNotice(undefined)
    try {
      const result: TaskEnqueueResult = await bridge.tasks.enqueuePlan({
        taskId: plan.id,
        draft,
        plan,
      })
      if (result.disposition === 'active') {
        // 先渲染浏览器占位区域，useBrowserBounds 才能上报真实尺寸；
        // 否则采集在 0x0 的 BrowserView 里跑，地图列表只能渲染第一条结果。
        setConfirmedPlan(plan)
        setQueueNotice({ tone: 'success', planId: plan.id, message: t('app.taskStarted') })
      } else {
        const ahead = result.position ?? result.queued.find(({ taskId }) => taskId === plan.id)?.position ?? 1
        setQueueNotice({
          tone: 'success',
          planId: plan.id,
          message: t('app.queued', { n: ahead }),
        })
      }
    } catch (error) {
      console.error('提交采集任务失败', error)
      setQueueNotice({ tone: 'error', message: t('app.submitFailed') })
      throw error
    } finally {
      submittingPlanIds.current.delete(plan.id)
    }
  }

  return <main key={authState.principal.user.id} className={`app-shell ${view !== 'search' ? 'pool-view' : ''}`}
    {...(view === 'search' && leftHidden ? { 'data-left-hidden': 'true' } : {})}
    {...(view === 'search' && browserHidden ? { 'data-browser-hidden': 'true' } : {})}>
    <aside className="icon-rail" aria-label={t('app.mainNav')}>
      <div className="brand-block">
        <BrandLogo className="brand-mark" variant="light" />
        <span className="brand-name">Aivoya</span>
      </div>
      <nav>
        {/* 设置弹层打开时点击导航：先关弹层再切换视图，否则会误以为导航失效 */}
        <button className={`rail-button ${view === 'search' ? 'active' : ''}`} title={t('nav.findCustomers')} onClick={() => { setSettingsOpen(false); setView('search') }}><Search /><span>{t('nav.findCustomers')}</span></button>
        <button className={`rail-button ${view === 'pool' ? 'active' : ''}`} title={t('nav.leadPool')} onClick={() => { setSettingsOpen(false); setView('pool') }}><Building2 /><span>{t('nav.leadPool')}</span></button>
        <button className={`rail-button ${view === 'tasks' ? 'active' : ''}`} title={t('nav.tasksTitle')} onClick={() => { setSettingsOpen(false); setView('tasks') }}><History /><span>{t('nav.tasks')}</span></button>
        {FEATURE_LINKEDIN && <button className={`rail-button ${view === 'linkedin' ? 'active' : ''}`} title={t('nav.linkedinTitle')} onClick={() => { setSettingsOpen(false); setView('linkedin') }}><Linkedin /><span>{t('nav.linkedin')}</span></button>}
      </nav>
      <button className={`rail-button bottom ${settingsOpen ? 'active' : ''}`} title={t('nav.settings')} onClick={() => setSettingsOpen(true)}><Settings2 /><span>{t('nav.settings')}</span></button>
    </aside>
    {view === 'tasks' ? <TasksPage bridge={bridge} onNewSearch={() => setView('search')} /> : view === 'pool' ? <LeadPoolPage bridge={bridge} onNewSearch={() => setView('search')} focusTaskId={confirmedPlan?.id} /> : view === 'linkedin' ? <LinkedInPage bridge={bridge} /> : <>
    {!leftHidden && <section className={`guided-panel ${queueNotice ? 'has-queue-notice' : ''}`}>
      <header className="panel-header">
        <div><span className="eyebrow">LEAD COLLECTOR</span><h1>{t('app.appTitle')}</h1></div>
        <button type="button" className="panel-collapse" onClick={() => setLeftHidden(true)} title={t('shell.collapseLeft')} aria-label={t('shell.collapseLeft')}><PanelLeftClose size={16} /></button>
      </header>
      {queueNotice && <div className={`queue-notice ${queueNotice.tone}`} role={queueNotice.tone === 'error' ? 'alert' : 'status'}>
        <span>{queueNotice.message}</span>
        {queueNotice.tone === 'success' && <button type="button" onClick={() => setView('tasks')}>{t('app.viewTasks')}</button>}
      </div>}
      <DirectSearch bridge={bridge} onPlan={startPlan} queueAhead={queueAhead} />
    </section>}
    {leftHidden && <FindChat bridge={bridge} onPlan={startPlan}
      onExpandBrowser={() => setBrowserHidden(false)} onViewPool={() => setView('pool')} />}
    {!browserHidden && <BrowserPane bridge={bridge} plan={confirmedPlan} reviewOpenByDefault={previewMode === 'results'} onCollapse={() => setBrowserHidden(true)} />}
    {leftHidden && <button type="button" className="shell-expand left" onClick={() => setLeftHidden(false)} title={t('shell.expandLeft')} aria-label={t('shell.expandLeft')}><PanelLeftOpen size={18} /></button>}
    {browserHidden && <button type="button" className="shell-expand right" onClick={() => setBrowserHidden(false)} title={t('shell.expandBrowser')} aria-label={t('shell.expandBrowser')}><PanelRightOpen size={18} /></button>}
    </>}
    {settingsOpen && <SettingsPage bridge={bridge} accountEmail={authState.principal.user.email} onLocaleChange={onLocaleChange}
      onClose={() => setSettingsOpen(false)}
      onLogout={() => {
        setSettingsOpen(false)
        clearFindChat()
        void bridge.auth.logout().then(() => bridge.auth.state()).then(setAuthState)
      }} />}
  </main>
}

const previewSignedInState: DesktopAuthState = {
  signedIn: true,
  secureStorageUnavailable: false,
  principal: {
    user: {
      id: '10000000-0000-4000-8000-000000000001',
      email: 'preview@aivoya.local',
      displayName: 'Preview',
      locale: 'zh-CN',
    },
    tenant: {
      id: '10000000-0000-4000-8000-000000000002',
      slug: 'preview',
      name: 'Aivoya Preview',
      timezone: 'Asia/Shanghai',
      locale: 'zh-CN',
      accountManagerName: null,
      accountManagerEmail: null,
    },
    membership: {
      id: '10000000-0000-4000-8000-000000000003',
      roles: ['owner'],
    },
    permissions: [],
    subscription: null,
    entitlements: [],
    sessionExpiresAt: '2099-01-01T00:00:00.000Z',
  },
  accessExpiresAt: '2099-01-01T00:00:00.000Z',
}

const previewPlan = {
  id: '10000000-0000-4000-8000-000000000010', originalInput: '汽车冲压件', translatedIntent: 'automotive stamping parts',
  companyRoles: ['buyer'], exclusions: [], location: { mode: 'radius', countryCode: 'DE', city: 'Stuttgart', radiusKm: 50 },
  targetCount: 50, images: [], tasks: [],
} as unknown as SearchPlan

const previewCandidates = [
  previewCandidate('10000000-0000-4000-8000-000000000011', 'Schuler Pressen GmbH', 'schulergroup.com', 'Göppingen', 0.94, true, true),
  previewCandidate('10000000-0000-4000-8000-000000000012', 'Allgaier Automotive GmbH', 'allgaier-group.com', 'Uhingen', 0.87, true, true),
  previewCandidate('10000000-0000-4000-8000-000000000013', 'Stuttgarter Karosseriewerk', 'skw-auto.de', 'Stuttgart', 0.73, false, true),
  { ...previewCandidate('10000000-0000-4000-8000-000000000014', 'Allgaier Automotive Germany', 'allgaier-automotive.de', 'Uhingen', 0.62, true, false), duplicateState: 'possible_duplicate' },
]

function previewCandidate(id: string, displayName: string, domain: string, city: string, confidence: number, email: boolean, phone: boolean) {
  const collectedAt = '2026-08-12T08:00:00.000Z'
  const contacts = [
    ...(email ? [{ kind: 'email' as const, value: `sales@${domain}`, normalizedValue: `sales@${domain}` }] : []),
    ...(phone ? [{ kind: 'phone' as const, value: '+49 711 555 0188', normalizedValue: '+497115550188' }] : []),
  ]
  return {
    taskId: previewPlan.id, createdAt: collectedAt, updatedAt: collectedAt, duplicateState: 'unique' as const,
    candidate: {
      candidateId: id, displayName, companyRoles: ['buyer' as const], primaryDomain: domain, websiteUrl: `https://${domain}`,
      country: 'DE', region: 'Baden-Württemberg', city, contacts, externalIdentities: [], confidence,
      sources: [{ sourceId: id.replace(/.$/u, '9'), provider: 'google_maps' as const, sourceUrl: `https://www.google.com/maps/search/${encodeURIComponent(displayName)}`, pageTitle: displayName, collectedAt }],
      evidence: contacts.map((contact) => ({ field: contact.kind, value: contact.value, sourceUrl: `https://${domain}/contact`, pageTitle: `${displayName} Contact`, collectedAt, method: contact.kind === 'email' ? 'mailto' as const : 'tel' as const, excerpt: contact.value })),
    },
  }
}

let previewActivePlanId: string | null = null
let previewQueuedPlanIds: string[] = []
let previewTaskRows: CollectionTask[] = []

const previewBridge = {
  app: { getVersion: async () => '0.0.0-preview', openLead: async () => undefined },
  auth: {
    state: async () => previewMode === 'e2e' || previewMode === 'queue-e2e'
      ? previewSignedInState
      : { signedIn: false, secureStorageUnavailable: false },
    login: async () => previewMode === 'e2e'
      ? { ok: true, state: previewSignedInState }
      : { ok: false, code: 'PREVIEW_ONLY', message: '设计预览不会连接账号。' },
    logout: async () => undefined,
  },
  settings: {
    get: async () => ({ analyticsEnabled: true, notificationSound: true, locale: 'zh-CN' }),
    save: async (input: unknown) => input,
    clearData: async () => ({ deletedTasks: 0 }),
  },
  planner: {
    interpret: async (input: { message: string }) => {
      if (previewMode !== 'e2e' && previewMode !== 'queue-e2e') throw new Error('PREVIEW_ONLY')
      return {
        draft: {
          originalInput: input.message,
          companyRoles: [], exclusions: [], location: { mode: 'global' }, targetCount: 50,
          channels: [], images: [], confirmedFields: [],
        },
        nextField: 'company_roles', question: '你希望寻找哪类企业？',
        choices: [{ value: 'buyer', label: '采购商', recommended: true }], imageAnalyses: [],
      }
    },
    generate: async (input: { planId?: string; draft: { originalInput: string; companyRoles: string[]; location: unknown; targetCount: number; channels: string[] } }) => {
      if (previewMode !== 'e2e' && previewMode !== 'queue-e2e') throw new Error('PREVIEW_ONLY')
      return {
        ...previewPlan,
        id: input.planId ?? previewPlan.id,
        originalInput: input.draft.originalInput,
        companyRoles: input.draft.companyRoles,
        location: input.draft.location,
        targetCount: input.draft.targetCount,
        tasks: input.draft.channels.map((surface) => ({
          id: crypto.randomUUID(),
          surface,
          englishQuery: 'automotive stamping parts buyers Stuttgart Germany',
          resultLimit: input.draft.targetCount,
          imageAssetIds: [], enabled: true, status: 'draft',
        })),
      }
    },
  },
  tasks: {
    list: async () => previewTaskRows,
    savePlan: async () => undefined,
    enqueuePlan: async ({ plan, draft }: { plan: SearchPlan; draft: TaskDraft }) => {
      const queued = previewActivePlanId !== null
      const task: CollectionTask = {
        id: plan.id, draft, plan, status: queued ? 'queued' : 'running',
        queueSeq: previewTaskRows.length + 1, checkpoint: null, lastError: null,
        createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(),
      }
      previewTaskRows = [task, ...previewTaskRows.filter(({ id }) => id !== task.id)]
      if (queued) previewQueuedPlanIds.push(plan.id)
      else previewActivePlanId = plan.id
      return {
        task,
        activePlanId: previewActivePlanId,
        queued: previewQueuedPlanIds.map((taskId, index) => ({ taskId, position: index + 1 })),
        disposition: queued ? 'queued' as const : 'active' as const,
        ...(queued ? { position: previewQueuedPlanIds.length } : {}),
      }
    },
    queueState: async () => ({
      activePlanId: previewActivePlanId,
      queued: previewQueuedPlanIds.map((taskId, index) => ({ taskId, position: index + 1 })),
    }),
    cancel: async ({ taskId }: { taskId: string }) => {
      previewQueuedPlanIds = previewQueuedPlanIds.filter((id) => id !== taskId)
      previewTaskRows = previewTaskRows.map((task) => task.id === taskId
        ? { ...task, status: 'cancelled' as const, updatedAt: new Date().toISOString() }
        : task)
      return {
        activePlanId: previewActivePlanId,
        queued: previewQueuedPlanIds.map((id, index) => ({ taskId: id, position: index + 1 })),
      }
    },
    resume: async () => ({
      activePlanId: previewActivePlanId,
      queued: previewQueuedPlanIds.map((taskId, index) => ({ taskId, position: index + 1 })),
    }),
  },
  leadsPool: {
    list: async () => ({
      rows: previewCandidates.map(({ candidate, taskId, updatedAt }) => ({
        candidateId: candidate.candidateId,
        taskId,
        displayName: candidate.displayName,
        ...(candidate.primaryDomain ? { primaryDomain: candidate.primaryDomain } : {}),
        ...(candidate.websiteUrl ? { websiteUrl: candidate.websiteUrl } : {}),
        emails: candidate.contacts.filter(({ kind }) => kind === 'email').map(({ value }) => value),
        phones: candidate.contacts.filter(({ kind }) => kind === 'phone').map(({ value }) => value),
        socials: candidate.contacts.filter(({ kind }) => !['email', 'phone'].includes(kind))
          .map(({ kind, value }) => ({ kind, value })),
        providers: [...new Set(candidate.sources.map(({ provider }) => provider))],
        sources: candidate.sources.map(({ provider, sourceUrl, pageTitle }) => ({ provider, sourceUrl, pageTitle })),
        updatedAt,
        imported: false,
      })),
      batches: [...new Set(previewCandidates.map(({ taskId }) => taskId))].map((taskId) => ({
        taskId,
        label: previewPlan.originalInput,
        collectedAt: '2026-09-01T00:00:00.000Z',
        count: previewCandidates.filter((stored) => stored.taskId === taskId).length,
      })),
    }),
    candidates: async () => ({ candidates: previewCandidates.map(({ duplicateState: _duplicateState, ...stored }) => {
      void _duplicateState
      return stored
    }) }),
    exportCsv: async () => ({ saved: false }),
    exportExcel: async () => ({ saved: false }),
  },
  // 预览模式不经过主进程，技能清单给一份最小内置副本，够界面渲染即可。
  skills: {
    list: async () => ({
      skills: [{
        id: 'google_search', name: 'google-search',
        description: '在网页搜索里按关键词找企业官网。',
        label: '网页搜索', shortLabel: '搜索', icon: 'Search',
        enabled: true, builtin: true,
        capabilities: { needsImage: false, needsMapCenter: false, supportsGrid: false, singleQueryOnly: false },
        plannerMode: 'keyword' as const,
      }],
    }),
  },
  images: { pick: async () => [], delete: async () => undefined },
  browser: {
    start: async () => undefined,
    state: async () => ({
      automation: {
        status: previewActivePlanId ? 'running' : 'idle', uniqueCandidateCount: previewCandidates.length,
        userControlled: false, cancelled: false, phase: previewActivePlanId ? 'searching' : 'idle',
        enrich: { done: 0, total: 0 },
        ...(previewActivePlanId ? { activePlanId: previewActivePlanId } : {}),
        queuedPlanIds: [...previewQueuedPlanIds],
      },
      browser: { attached: Boolean(previewActivePlanId), url: 'https://example.com/?q=preview', title: '网页搜索', loading: false },
    }),
    setBounds: async () => undefined,
    pause: async () => undefined,
    takeOver: async () => undefined,
    returnControl: async () => undefined,
    resume: async () => undefined,
    skipTask: async () => undefined,
    cancel: async () => undefined,
  },
  results: {
    list: async () => ({
      candidates: previewCandidates,
      duplicateGroups: [{
        id: '10000000-0000-4000-8000-000000000020',
        candidateIds: ['10000000-0000-4000-8000-000000000012', '10000000-0000-4000-8000-000000000014'],
        decision: 'possible_duplicate',
        decidedAt: '2026-08-12T08:00:00.000Z',
      }],
    }),
    edit: async () => ({ candidates: previewCandidates, duplicateGroups: [] }),
    resolveDuplicate: async () => ({ candidates: previewCandidates, duplicateGroups: [] }),
  },
  leads: {
    preview: async (input: { clientBatchId: string; candidates: Array<{ candidateId: string }> }) => {
      if (previewMode !== 'e2e' && previewMode !== 'queue-e2e') throw new Error('PREVIEW_ONLY')
      return {
        batchId: '10000000-0000-4000-8000-000000000030', clientBatchId: input.clientBatchId,
        expiresAt: '2099-01-01T00:00:00.000Z',
        items: input.candidates.map(({ candidateId }) => ({ candidateId, disposition: 'create', matchLeadId: null, conflicts: [], errors: [] })),
        summary: { create: input.candidates.length, enrich: 0, unchanged: 0, conflict: 0, invalid: 0, forbidden: 0 },
      }
    },
    commit: async () => {
      if (previewMode !== 'e2e' && previewMode !== 'queue-e2e') throw new Error('PREVIEW_ONLY')
      const imported = previewCandidates.filter(({ duplicateState }) => duplicateState === 'unique').slice(0, 1)
      return {
        batchId: '10000000-0000-4000-8000-000000000030', completedAt: '2026-08-12T08:00:00.000Z',
        items: imported.map(({ candidate }) => ({ candidateId: candidate.candidateId, disposition: 'create', leadId: '10000000-0000-4000-8000-000000000040', webUrl: 'https://aivoya.szyqai.com/leads?leadId=10000000-0000-4000-8000-000000000040', errors: [] })),
        summary: { created: imported.length, enriched: 0, unchanged: 0, conflicted: 0, failed: 0 },
      }
    },
  },
} as unknown as AivoyaDesktopBridge
