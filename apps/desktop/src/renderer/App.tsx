import { useEffect, useState } from 'react'
import { Building2, Facebook, History, Linkedin, MessageCircle, Search, Settings2, Sparkles, SquarePen } from 'lucide-react'
import type { SearchPlan, TaskDraft } from '@aivoya/contracts'
import type { DesktopAuthState } from '../shared/ipc.js'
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

const previewMode = import.meta.env.DEV ? new URLSearchParams(location.search).get('preview') : null

export function App() {
  const [authState, setAuthState] = useState<DesktopAuthState | undefined>(() => {
    if (previewMode === 'login' || previewMode === 'e2e') return { signedIn: false, secureStorageUnavailable: false }
    if (previewMode === 'shell' || previewMode === 'results') return previewSignedInState
    return undefined
  })
  const [confirmedPlan, setConfirmedPlan] = useState<SearchPlan | undefined>(() => previewMode === 'results' ? previewPlan : undefined)
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [view, setView] = useState<'search' | 'pool' | 'tasks' | 'linkedin' | 'facebook' | 'whatsapp'>('search')
  const [plannerMode, setPlannerMode] = useState<'guided' | 'direct'>('guided')
  const bridge = previewMode ? previewBridge : window.aivoyaDesktop

  useEffect(() => {
    if (previewMode) return
    // 正式登录流程：未登录时渲染 LoginPage，登录成功后由 onSignedIn 写入状态。
    void bridge.auth.state().then(setAuthState)
  }, [bridge])

  if (!authState) return <main className="splash-page"><div className="brand-mark">A</div><span>正在启动 Aivoya…</span></main>
  if (!authState.signedIn) return <LoginPage auth={bridge.auth} onSignedIn={setAuthState} />

  function startPlan(plan: SearchPlan, draft: TaskDraft) {
    // 先渲染浏览器占位区域，useBrowserBounds 才能上报真实尺寸；
    // 否则采集在 0x0 的 BrowserView 里跑，地图列表只能渲染第一条结果。
    setConfirmedPlan(plan)
    void bridge.tasks.savePlan({
      taskId: plan.id,
      draft,
      plan,
    }).then(() => bridge.browser.start(plan))
      .catch((error: unknown) => console.error('启动采集失败', error))
  }

  return <main className={`app-shell ${view !== 'search' ? 'pool-view' : ''}`}>
    <aside className="icon-rail" aria-label="主导航">
      <div className="brand-block">
        <div className="brand-mark">A</div>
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
    {view === 'tasks' ? <TasksPage bridge={bridge} onNewSearch={() => setView('search')} /> : view === 'pool' ? <LeadPoolPage bridge={bridge} onNewSearch={() => setView('search')} /> : view === 'linkedin' ? <LinkedInPage /> : view === 'facebook' ? <FacebookPage /> : view === 'whatsapp' ? <WhatsAppPage /> : <>
    <section className="guided-panel">
      <header className="panel-header">
        <div><span className="eyebrow">LEAD COLLECTOR</span><h1>智能找客户</h1></div>
        <div className="planner-switch" role="tablist" aria-label="规划方式">
          <button role="tab" aria-selected={plannerMode === 'guided'} className={plannerMode === 'guided' ? 'active' : ''} onClick={() => setPlannerMode('guided')}><Sparkles size={13} /> AI 引导</button>
          <button role="tab" aria-selected={plannerMode === 'direct'} className={plannerMode === 'direct' ? 'active' : ''} onClick={() => setPlannerMode('direct')}><SquarePen size={13} /> 直接采集</button>
        </div>
      </header>
      {plannerMode === 'guided'
        ? <GuidedChat bridge={bridge} onPlan={startPlan} />
        : <DirectSearch bridge={bridge} onPlan={startPlan} />}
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

const previewBridge = {
  app: { getVersion: async () => '0.0.0-preview', openLead: async () => undefined },
  auth: {
    state: async () => ({ signedIn: false, secureStorageUnavailable: false }),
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
      if (previewMode !== 'e2e') throw new Error('PREVIEW_ONLY')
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
    generate: async (input: { draft: { originalInput: string; companyRoles: string[]; location: unknown; targetCount: number; channels: string[] } }) => {
      if (previewMode !== 'e2e') throw new Error('PREVIEW_ONLY')
      return {
        ...previewPlan,
        originalInput: input.draft.originalInput,
        companyRoles: input.draft.companyRoles,
        location: input.draft.location,
        targetCount: input.draft.targetCount,
        tasks: input.draft.channels.map((surface, index) => ({
          id: `10000000-0000-4000-8000-00000000010${index}`,
          surface,
          englishQuery: 'automotive stamping parts buyers Stuttgart Germany',
          resultLimit: input.draft.targetCount,
          imageAssetIds: [], enabled: true, status: 'draft',
        })),
      }
    },
  },
  tasks: { list: async () => [], savePlan: async () => undefined },
  leadsPool: { list: async () => ({ rows: [] }), exportCsv: async () => ({ saved: false }) },
  images: { pick: async () => [], delete: async () => undefined },
  browser: {
    start: async () => undefined,
    state: async () => ({}),
    setBounds: async () => undefined,
    pause: async () => undefined,
    takeOver: async () => undefined,
    returnControl: async () => undefined,
    resume: async () => undefined,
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
      if (previewMode !== 'e2e') throw new Error('PREVIEW_ONLY')
      return {
        batchId: '10000000-0000-4000-8000-000000000030', clientBatchId: input.clientBatchId,
        expiresAt: '2099-01-01T00:00:00.000Z',
        items: input.candidates.map(({ candidateId }) => ({ candidateId, disposition: 'create', matchLeadId: null, conflicts: [], errors: [] })),
        summary: { create: input.candidates.length, enrich: 0, unchanged: 0, conflict: 0, invalid: 0, forbidden: 0 },
      }
    },
    commit: async () => {
      if (previewMode !== 'e2e') throw new Error('PREVIEW_ONLY')
      const imported = previewCandidates.filter(({ duplicateState }) => duplicateState === 'unique').slice(0, 1)
      return {
        batchId: '10000000-0000-4000-8000-000000000030', completedAt: '2026-08-12T08:00:00.000Z',
        items: imported.map(({ candidate }) => ({ candidateId: candidate.candidateId, disposition: 'create', leadId: '10000000-0000-4000-8000-000000000040', webUrl: 'https://aivoya.szyqai.com/leads?leadId=10000000-0000-4000-8000-000000000040', errors: [] })),
        summary: { created: imported.length, enriched: 0, unchanged: 0, conflicted: 0, failed: 0 },
      }
    },
  },
} as unknown as AivoyaDesktopBridge
