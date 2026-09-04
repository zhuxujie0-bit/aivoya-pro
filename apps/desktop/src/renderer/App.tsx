import { useEffect, useRef, useState } from 'react'
import { Building2, Facebook, History, Linkedin, MessageCircle, Search, Settings2, Sparkles, SquarePen } from 'lucide-react'
import type { SearchPlan, TaskDraft } from '@aivoya/contracts'
import type { DesktopAuthState, TaskEnqueueResult } from '../shared/ipc.js'
import type { CollectionTask } from '../shared/models.js'
import type { AivoyaDesktopBridge } from '../shared/ipc.js'
import { LoginPage } from './features/auth/LoginPage.js'
import { DirectSearch } from './features/planner/DirectSearch.js'
import { GuidedChat } from './features/planner/GuidedChat.js'
import { BrowserPane } from './features/browser/BrowserPane.js'
import { LeadPoolPage } from './features/results/LeadPoolPage.js'
import { TasksPage } from './features/tasks/TasksPage.js'
import { SettingsPage } from './features/settings/SettingsPage.js'
import { LinkedInPage } from './features/channels/linkedin/LinkedInPage.js'
import { FacebookPage } from './features/channels/facebook/FacebookPage.js'
import { WhatsAppPage } from './features/channels/whatsapp/WhatsAppPage.js'
import { BrandLogo } from './BrandLogo.js'

const previewMode = import.meta.env.DEV ? new URLSearchParams(location.search).get('preview') : null

export function App() {
  const [authState, setAuthState] = useState<DesktopAuthState | undefined>(() => {
    if (previewMode === 'login' || previewMode === 'e2e') return { signedIn: false, secureStorageUnavailable: false }
    if (previewMode === 'shell' || previewMode === 'results' || previewMode === 'queue-e2e') return previewSignedInState
    return undefined
  })
  const [confirmedPlan, setConfirmedPlan] = useState<SearchPlan | undefined>(() => previewMode === 'results' ? previewPlan : undefined)
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [view, setView] = useState<'search' | 'pool' | 'tasks' | 'linkedin' | 'facebook' | 'whatsapp'>('search')
  const [plannerMode, setPlannerMode] = useState<'guided' | 'direct'>('guided')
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
            return { tone: 'success', planId: current.planId, message: '排队任务已自动开始，正在可见浏览器中采集。' }
          }
          const entry = queue.queued.find(({ taskId }) => taskId === current.planId)
          return entry
            ? { tone: 'success', planId: current.planId, message: `已加入队列 · 前面还有 ${entry.position} 个任务 · 当前任务完成后自动开始` }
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
  }, [authState?.signedIn, bridge])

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

  if (!authState) return <main className="splash-page"><BrandLogo className="brand-mark" /><span>正在启动 Aivoya…</span></main>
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
        setQueueNotice({ tone: 'success', planId: plan.id, message: '任务已开始，正在可见浏览器中采集。' })
      } else {
        const ahead = result.position ?? result.queued.find(({ taskId }) => taskId === plan.id)?.position ?? 1
        setQueueNotice({
          tone: 'success',
          planId: plan.id,
          message: `已加入队列 · 前面还有 ${ahead} 个任务 · 当前任务完成后自动开始`,
        })
      }
    } catch (error) {
      console.error('提交采集任务失败', error)
      setQueueNotice({ tone: 'error', message: '任务提交失败，请重试。当前正在运行的采集不受影响。' })
      throw error
    } finally {
      submittingPlanIds.current.delete(plan.id)
    }
  }

  return <main key={authState.principal.user.id} className={`app-shell ${view !== 'search' ? 'pool-view' : ''}`}>
    <aside className="icon-rail" aria-label="主导航">
      <div className="brand-block">
        <BrandLogo className="brand-mark" variant="light" />
        <span className="brand-name">Aivoya</span>
      </div>
      <nav>
        {/* 设置弹层打开时点击导航：先关弹层再切换视图，否则会误以为导航失效 */}
        <button className={`rail-button ${view === 'search' ? 'active' : ''}`} title="找客户" onClick={() => { setSettingsOpen(false); setView('search') }}><Search /><span>找客户</span></button>
        <button className={`rail-button ${view === 'pool' ? 'active' : ''}`} title="线索池" onClick={() => { setSettingsOpen(false); setView('pool') }}><Building2 /><span>线索池</span></button>
        <button className={`rail-button ${view === 'tasks' ? 'active' : ''}`} title="任务记录" onClick={() => { setSettingsOpen(false); setView('tasks') }}><History /><span>任务</span></button>
        <button className={`rail-button ${view === 'linkedin' ? 'active' : ''}`} title="领英获客" onClick={() => { setSettingsOpen(false); setView('linkedin') }}><Linkedin /><span>领英</span></button>
        <button className={`rail-button ${view === 'facebook' ? 'active' : ''}`} title="Facebook 获客" onClick={() => { setSettingsOpen(false); setView('facebook') }}><Facebook /><span>Facebook</span></button>
        <button className={`rail-button ${view === 'whatsapp' ? 'active' : ''}`} title="WhatsApp 获客" onClick={() => { setSettingsOpen(false); setView('whatsapp') }}><MessageCircle /><span>WhatsApp</span></button>
      </nav>
      <button className={`rail-button bottom ${settingsOpen ? 'active' : ''}`} title="设置" onClick={() => setSettingsOpen(true)}><Settings2 /><span>设置</span></button>
    </aside>
    {view === 'tasks' ? <TasksPage bridge={bridge} onNewSearch={() => setView('search')} /> : view === 'pool' ? <LeadPoolPage bridge={bridge} onNewSearch={() => setView('search')} focusTaskId={confirmedPlan?.id} /> : view === 'linkedin' ? <LinkedInPage /> : view === 'facebook' ? <FacebookPage /> : view === 'whatsapp' ? <WhatsAppPage /> : <>
    <section className={`guided-panel ${queueNotice ? 'has-queue-notice' : ''}`}>
      <header className="panel-header">
        <div><span className="eyebrow">LEAD COLLECTOR</span><h1>智能找客户</h1></div>
        <div className="planner-switch" role="tablist" aria-label="规划方式">
          <button role="tab" aria-selected={plannerMode === 'guided'} className={plannerMode === 'guided' ? 'active' : ''} onClick={() => setPlannerMode('guided')}><Sparkles size={13} /> AI 引导</button>
          <button role="tab" aria-selected={plannerMode === 'direct'} className={plannerMode === 'direct' ? 'active' : ''} onClick={() => setPlannerMode('direct')}><SquarePen size={13} /> 直接采集</button>
        </div>
      </header>
      {queueNotice && <div className={`queue-notice ${queueNotice.tone}`} role={queueNotice.tone === 'error' ? 'alert' : 'status'}>
        <span>{queueNotice.message}</span>
        {queueNotice.tone === 'success' && <button type="button" onClick={() => setView('tasks')}>查看任务</button>}
      </div>}
      {plannerMode === 'guided'
        ? <GuidedChat bridge={bridge} onPlan={startPlan} queueAhead={queueAhead} />
        : <DirectSearch bridge={bridge} onPlan={startPlan} queueAhead={queueAhead} />}
    </section>
    <BrowserPane bridge={bridge} plan={confirmedPlan} reviewOpenByDefault={previewMode === 'results'} />
    </>}
    {settingsOpen && <SettingsPage bridge={bridge} accountEmail={authState.principal.user.email}
      onClose={() => setSettingsOpen(false)}
      onLogout={() => {
        setSettingsOpen(false)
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
    },
    membership: {
      id: '10000000-0000-4000-8000-000000000003',
      roles: ['owner'],
    },
    permissions: [],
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
        description: '在 Google 网页搜索里按关键词找企业官网。',
        label: 'Google 搜索', shortLabel: '搜索', icon: 'Search',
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
      browser: { attached: Boolean(previewActivePlanId), url: 'https://www.google.com/search?q=preview', title: 'Google', loading: false },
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
