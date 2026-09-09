import { SearchPlanSchema, type SearchPlan, type TaskDraft } from '@aivoya/contracts/lead-search'
import { CheckCircle2, ChevronDown, Globe2, History, ImagePlus, LoaderCircle, Mail, MapPin, Pencil, Phone, Plus, Search, Send, ShieldQuestion, Sparkles, X } from 'lucide-react'
import { useEffect, useRef, useState, type FormEvent, type MouseEvent } from 'react'
import type { AivoyaDesktopBridge, BrowserStateResponse } from '../../../shared/ipc.js'
import { useT } from '../../i18n/use-locale.js'
import type { MessageKey } from '../../i18n/messages.zh.js'
import { BrandLogo } from '../../BrandLogo.js'
import {
  currentConversation, currentConversationId, deleteConversation, listConversations,
  newConversation, switchConversation, updateCurrent,
  type FindChatLead, type FindChatMessage,
} from './find-chat-store.js'
import { MapPicker, type MapSelection } from './MapPicker.js'
import { ImagePicker, type DisplayImage } from './ImagePicker.js'
import { ModelPicker } from './ModelPicker.js'
import { CandidateAvatar } from '../results/CandidateAvatar.js'

const TERMINAL = new Set(['completed', 'cancelled', 'failed'])
type Automation = BrowserStateResponse['automation']
export type FindMethod = 'keyword' | 'maps' | 'image'

const METHODS: readonly { value: FindMethod; icon: typeof Search; labelKey: MessageKey; descKey: MessageKey }[] = [
  { value: 'keyword', icon: Search, labelKey: 'ds.mode.keyword', descKey: 'ds.hint.keyword' },
  { value: 'maps', icon: MapPin, labelKey: 'ds.mode.maps', descKey: 'ds.hint.maps' },
  { value: 'image', icon: ImagePlus, labelKey: 'ds.mode.image', descKey: 'ds.hint.image' },
]

const PLACEHOLDER: Readonly<Record<FindMethod, MessageKey>> = {
  keyword: 'fc.placeholder',
  maps: 'fc.placeholderMaps',
  image: 'fc.placeholderImage',
}

// 两栏都收起后中间露出的「对话式找客户」。三种方式都在会话里完成，不跳走：
// 关键词直接聊；地图先弹 MapPicker 选点+半径，再发商家关键词按范围找；图片在输入区内联上传后发送。
// 采集跑在后台隐藏浏览器里，结果流式冒出；会话记录用模块级快照持久化。
export function FindChat({
  bridge,
  onPlan,
  onExpandBrowser,
  onViewPool,
}: {
  readonly bridge: AivoyaDesktopBridge
  readonly onPlan: (plan: SearchPlan, draft: TaskDraft) => void | Promise<void>
  readonly onExpandBrowser: () => void
  readonly onViewPool: () => void
}) {
  const t = useT()
  const [currentId, setCurrentId] = useState(() => currentConversationId())
  const [messages, setMessages] = useState<readonly FindChatMessage[]>(() => currentConversation().messages)
  const [leads, setLeads] = useState<readonly FindChatLead[]>(() => currentConversation().leads)
  const [activeTaskId, setActiveTaskId] = useState<string | undefined>(() => currentConversation().activeTaskId)
  // 已完成、可生成/重试 AI 总结的任务 id（完成后保留）。
  const [reportTaskId, setReportTaskId] = useState<string | undefined>(() => currentConversation().reportTaskId)
  const [historyOpen, setHistoryOpen] = useState(false)
  const [leadsCollapsed, setLeadsCollapsed] = useState(false)
  const [live, setLive] = useState<string>()
  const [input, setInput] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [skillsOpen, setSkillsOpen] = useState(false)
  // 找多少家：发送前可调，默认 50（与引导/直接采集一致）。
  const [targetCount, setTargetCount] = useState(50)
  const [countOpen, setCountOpen] = useState(false)
  // 当前找客户方式与它的附加输入（地图范围 / 图片）。
  const [method, setMethod] = useState<FindMethod>('keyword')
  const [mapSel, setMapSel] = useState<MapSelection>()
  const [radiusKm, setRadiusKm] = useState(50)
  const [mapOpen, setMapOpen] = useState(false)
  const [images, setImages] = useState<readonly DisplayImage[]>([])
  const [imagePlanId, setImagePlanId] = useState(() => crypto.randomUUID())
  const verifyExpanded = useRef(false)
  const analyzing = useRef(false)
  const scrollEnd = useRef<HTMLDivElement>(null)
  // 用 ref 钉住回调与 t，避免它们进轮询 effect 的依赖：否则 App 每次重渲染都会重挂 effect
  // 并立即多发一轮 results.list（主进程要把整份候选逐条 zod 解析），叠加起来把主进程内存冲爆。
  const onExpandRef = useRef(onExpandBrowser)
  onExpandRef.current = onExpandBrowser
  const tRef = useRef(t)
  tRef.current = t

  // 生成/重试 AI 总结：失败不再静默——给一条可见提示，配合「生成 AI 总结」按钮可重试。
  // 幂等：已有该任务的分析消息则跳过；analyzing ref 防并发重复。
  async function runAnalysis(taskId: string): Promise<void> {
    if (analyzing.current) return
    if (messages.some((message) => message.id === `analysis-${taskId}`)) return
    analyzing.current = true
    const tr = tRef.current
    setLive(tr('fc.analyzing'))
    try {
      const analysis = await bridge.leadsPool.analyze({ taskId })
      if (analysis.report) {
        setMessages((prev) => prev.some((message) => message.id === `analysis-${taskId}`)
          ? prev
          : [...prev, { id: `analysis-${taskId}`, role: 'assistant', tone: 'analysis', text: analysis.report! }])
      } else {
        setMessages((prev) => [...prev.filter((message) => message.id !== `analysis-fail-${taskId}`),
          { id: `analysis-fail-${taskId}`, role: 'assistant', tone: 'notice', text: tr('fc.analyzeFailed') }])
      }
    } catch {
      setMessages((prev) => [...prev.filter((message) => message.id !== `analysis-fail-${taskId}`),
        { id: `analysis-fail-${taskId}`, role: 'assistant', tone: 'notice', text: tr('fc.analyzeFailed') }])
    } finally {
      analyzing.current = false
      setLive(undefined)
    }
  }
  // 用 ref 钉住 runAnalysis，避免它进轮询 effect 依赖（那会每次渲染重挂 effect）。
  const runAnalysisRef = useRef(runAnalysis)
  runAnalysisRef.current = runAnalysis

  useEffect(() => { updateCurrent({ messages, leads, activeTaskId, reportTaskId }) }, [messages, leads, activeTaskId, reportTaskId])
  useEffect(() => {
    scrollEnd.current?.scrollIntoView?.({ behavior: 'smooth', block: 'end' })
  }, [messages, leads, live])

  useEffect(() => {
    if (!activeTaskId) return
    let cancelled = false
    const load = async () => {
      const tr = tRef.current
      try {
        const [result, state, tasks] = await Promise.all([
          bridge.results.list({ taskId: activeTaskId }),
          bridge.browser.state(),
          bridge.tasks.list() as Promise<Array<{ id: string; status: string }>>,
        ])
        if (cancelled) return
        // 按当前库里的候选重算（不累计）：无邮箱的会在富化阶段被删，累计会虚高、与右侧对不上。
        const current = new Map(result.candidates.map(({ candidate }) => [candidate.candidateId, toLead(candidate)]))
        setLeads((prev) => {
          const kept = prev.filter((lead) => current.has(lead.id)).map((lead) => current.get(lead.id)!)
          const keptIds = new Set(kept.map((lead) => lead.id))
          const added = [...current.values()].filter((lead) => !keptIds.has(lead.id))
          return [...kept, ...added]
        })

        const auto = state.automation.activePlanId === activeTaskId ? state.automation : undefined
        if (auto?.status === 'needs_user' && !verifyExpanded.current) {
          verifyExpanded.current = true
          onExpandRef.current()
          setMessages((prev) => [...prev, { id: `verify-${activeTaskId}`, role: 'assistant', tone: 'notice', text: tr('fc.needsUser') }])
        }
        const status = tasks.find(({ id }) => id === activeTaskId)?.status
        // 前面还有别的采集在跑，这条被排队了：明说在排队，别让用户以为卡住。
        setLive(status === 'queued' ? tr('fc.queued') : auto ? thinkingText(auto, tr) : tr('fc.thinking'))

        if (status && TERMINAL.has(status)) {
          cancelled = true
          window.clearInterval(timer)
          const all = [...current.values()]
          const total = all.length
          const withEmail = all.filter((lead) => lead.email).length
          const names = all.slice(0, 4).map((lead) => lead.name).join(' · ') + (all.length > 4 ? '…' : '')
          const text = status === 'failed' ? tr('fc.failed')
            : total === 0 ? tr('fc.doneNone')
            : tr('fc.done', { n: total, m: withEmail, names })
          setLive(undefined)
          setMessages((prev) => [...prev, { id: `done-${activeTaskId}`, role: 'assistant', text }])
          setActiveTaskId(undefined)
          // 富化已随 completed 结束：记住任务 id 并生成一段汇报分析 + 优先推荐（失败可重试）。
          if (status === 'completed' && total > 0) {
            setReportTaskId(activeTaskId)
            void runAnalysisRef.current(activeTaskId)
          }
        }
      } catch { /* 下一轮自动恢复 */ }
    }
    void load()
    const timer = window.setInterval(() => void load(), 2_000)
    return () => { cancelled = true; window.clearInterval(timer) }
  }, [activeTaskId, bridge])

  function pickMethod(next: FindMethod) {
    setSkillsOpen(false)
    setMethod(next)
    if (next !== 'maps') setMapSel(undefined)
    if (next !== 'image') setImages([])
    if (next === 'maps') setMapOpen(true)
    if (next === 'image') { setImagePlanId(crypto.randomUUID()); setImages([]) }
  }

  // 从存储加载「当前对话」到本地状态，并把输入区复位。
  function hydrateFromStore() {
    const conversation = currentConversation()
    setCurrentId(conversation.id)
    setMessages(conversation.messages)
    setLeads(conversation.leads)
    setActiveTaskId(conversation.activeTaskId)
    setReportTaskId(conversation.reportTaskId)
    setMethod('keyword'); setMapSel(undefined); setImages([]); setInput('')
    setSkillsOpen(false); setCountOpen(false); setLive(undefined); setLeadsCollapsed(false)
    verifyExpanded.current = false
  }
  function startNewConversation() { newConversation(); setHistoryOpen(false); hydrateFromStore() }
  function openConversation(id: string) { switchConversation(id); setHistoryOpen(false); hydrateFromStore() }
  function removeConversation(id: string, event: MouseEvent) { event.stopPropagation(); deleteConversation(id); hydrateFromStore() }

  function buildDraft(text: string): TaskDraft {
    const confirmed: TaskDraft['confirmedFields'] = ['company_roles', 'market', 'target_count', 'channels']
    if (method === 'maps' && mapSel) {
      return {
        originalInput: text, companyRoles: ['distributor'], exclusions: [],
        location: { mode: 'radius', center: { latitude: mapSel.latitude, longitude: mapSel.longitude }, radiusKm },
        targetCount, channels: ['google_maps'], images: [], confirmedFields: [...confirmed, 'radius'],
      }
    }
    // 图片查找：用文字关键词在 Google 图片里找，再从结果状态里收割「图背后官网」并富化；
    // 上传了图片则一并用（以图搜图）。图片链路已能从状态 JSON 拿到真实源站，不再回落关键词。
    if (method === 'image') {
      return {
        originalInput: text, companyRoles: [], exclusions: [], location: { mode: 'global' },
        targetCount, channels: ['google_lens'],
        images: images.map(({ thumbnailDataUrl, ...image }) => { void thumbnailDataUrl; return image }),
        confirmedFields: images.length > 0 ? [...confirmed, 'image'] : confirmed,
      }
    }
    return {
      originalInput: text, companyRoles: [], exclusions: [], location: { mode: 'global' },
      targetCount, channels: ['google_search', 'bing_search'], images: [], confirmedFields: confirmed,
    }
  }

  async function submit(event: FormEvent) {
    event.preventDefault()
    const text = input.trim()
    const ready = Boolean(text) || (method === 'image' && images.length > 0)
    if (!ready || submitting || activeTaskId) return
    if (method === 'maps' && !mapSel) { setMapOpen(true); return }
    setSubmitting(true)
    setInput('')
    setSkillsOpen(false)
    verifyExpanded.current = false
    setLeads([])
    setLeadsCollapsed(false)
    setReportTaskId(undefined)
    setMessages((prev) => [...prev, { id: `u-${crypto.randomUUID()}`, role: 'user', text: text || t('fc.byImage') }])
    try {
      const taskId = method === 'image' ? imagePlanId : crypto.randomUUID()
      const draft = buildDraft(text)
      const generated = SearchPlanSchema.parse(await bridge.planner.generate({ draft, planId: taskId }))
      const plan = SearchPlanSchema.parse({ ...generated, id: taskId })
      setMessages((prev) => [...prev, { id: `a-${taskId}`, role: 'assistant', text: t('fc.searching', { q: text || t('fc.byImage') }) }])
      setLive(t('fc.thinking'))
      await onPlan(plan, draft)
      setActiveTaskId(taskId)
      if (method === 'image') { setImagePlanId(crypto.randomUUID()); setImages([]) }
    } catch {
      setMessages((prev) => [...prev, { id: `err-${crypto.randomUUID()}`, role: 'assistant', text: t('fc.failed') }])
    } finally {
      setSubmitting(false)
    }
  }

  const empty = messages.length === 0 && leads.length === 0
  const sendDisabled = submitting || Boolean(activeTaskId) || !(input.trim() || (method === 'image' && images.length > 0))

  return <section className="find-chat" aria-label={t('fc.title')}>
    <header className="fc-head">
      <button type="button" className="fc-new" onClick={startNewConversation}><Plus size={15} /> {t('fc.newChat')}</button>
      <div className="fc-hist">
        <button type="button" className="fc-hist-btn" onClick={() => setHistoryOpen((value) => !value)} aria-haspopup="menu" aria-expanded={historyOpen}>
          <History size={15} /> {t('fc.history')} <ChevronDown size={13} className={`fc-skills-caret ${historyOpen ? 'open' : ''}`} />
        </button>
        {historyOpen && <>
          <button type="button" className="fc-skills-scrim" aria-label={t('fc.history')} onClick={() => setHistoryOpen(false)} />
          <div className="fc-hist-menu" role="menu">
            {listConversations().map((conversation) => <div key={conversation.id} role="menuitem" tabIndex={0}
              className={`fc-hist-item ${conversation.id === currentId ? 'on' : ''}`}
              onClick={() => openConversation(conversation.id)}
              onKeyDown={(event) => { if (event.key === 'Enter') openConversation(conversation.id) }}>
              <span className="fc-hist-title">{conversation.title || t('fc.untitled')}</span>
              <button type="button" className="fc-hist-del" aria-label={t('fc.deleteChat')} onClick={(event) => removeConversation(conversation.id, event)}><X size={13} /></button>
            </div>)}
          </div>
        </>}
      </div>
    </header>
    <div className="fc-stream">
      <div className={`fc-stream-inner ${empty ? 'empty' : ''}`}>
      {empty && <div className="fc-welcome">
        <BrandLogo className="fc-welcome-logo" />
        <p>{t('fc.empty')}</p>
        <small>{t('fc.example')}</small>
      </div>}
      {messages.map((message) => <div key={message.id} className={`fc-msg ${message.role}${message.role === 'assistant' && message.tone ? ` ${message.tone}` : ''}`}>
        {message.role === 'assistant' && message.tone === 'notice' && <ShieldQuestion size={14} className="fc-msg-ic" />}
        {message.role === 'assistant' && message.tone === 'analysis' && <div className="fc-analysis-head"><Sparkles size={14} /> {t('fc.analysisTitle')}</div>}
        {message.text}
      </div>)}
      {leads.length > 0 && <div className="fc-leads">
        <button type="button" className="fc-leads-head" onClick={() => setLeadsCollapsed((value) => !value)} aria-expanded={!leadsCollapsed}>
          <ChevronDown size={14} className={`fc-caret ${leadsCollapsed ? 'closed' : ''}`} />
          {t('fc.leadsFound', { n: leads.length, m: leads.filter((lead) => lead.email).length })}
        </button>
        {!leadsCollapsed && <div className="fc-leads-body">
          {leads.map((lead) => <LeadRow key={lead.id} lead={lead} noEmail={t('fc.noEmail')} />)}
        </div>}
      </div>}
      {live && <div className="fc-msg assistant fc-working"><LoaderCircle size={13} className="fc-spin" /> {live}</div>}
      {reportTaskId && !live && !messages.some((message) => message.id === `analysis-${reportTaskId}`) &&
        <button type="button" className="fc-pool fc-analyze" onClick={() => void runAnalysis(reportTaskId)}>
          <Sparkles size={13} /> {t('fc.analyzeBtn')}
        </button>}
      {leads.length > 0 && <button type="button" className="fc-pool" onClick={onViewPool}>
        <CheckCircle2 size={13} /> {t('fc.viewPool')}
      </button>}
      <div ref={scrollEnd} />
      </div>
    </div>
    <div className="fc-composer">
      <div className="fc-composer-inner">
        {skillsOpen && <>
          <button type="button" className="fc-skills-scrim" aria-label={t('fc.title')} onClick={() => setSkillsOpen(false)} />
          <div className="fc-skills" role="menu">
            <div className="fc-skills-title">{t('fc.skillsTitle')}</div>
            {METHODS.map((entry) => <button key={entry.value} type="button" role="menuitem" className={`fc-skill ${method === entry.value ? 'on' : ''}`}
              onClick={() => pickMethod(entry.value)}>
              <span className="fc-skill-ic"><entry.icon size={16} /></span>
              <span className="fc-skill-text"><strong>{t(entry.labelKey)}</strong><small>{t(entry.descKey)}</small></span>
              {method === entry.value && <CheckCircle2 size={15} className="fc-skill-check" />}
            </button>)}
          </div>
        </>}
        <form className="fc-input" onSubmit={submit}>
          {method === 'maps' && mapSel && <div className="fc-attach">
            <span className="fc-attach-tag"><MapPin size={13} /> {t('fc.mapRange', { label: mapSel.label, km: radiusKm })}</span>
            <button type="button" className="fc-attach-edit" onClick={() => setMapOpen(true)} title={t('fc.editRange')}><Pencil size={13} /></button>
            <button type="button" className="fc-attach-clear" onClick={() => pickMethod('keyword')} title={t('fc.clearMode')}><X size={13} /></button>
          </div>}
          {method === 'image' && <div className="fc-attach fc-attach-images">
            <ImagePicker bridge={bridge} taskId={imagePlanId} images={images} onChange={setImages} />
            <button type="button" className="fc-attach-clear" onClick={() => pickMethod('keyword')} title={t('fc.clearMode')}><X size={13} /></button>
          </div>}
          <textarea
            aria-label={t(PLACEHOLDER[method])}
            placeholder={t(PLACEHOLDER[method])}
            value={input}
            rows={1}
            onChange={(event) => setInput(event.target.value)}
            onKeyDown={(event) => { if (event.key === 'Enter' && !event.shiftKey) { event.preventDefault(); void submit(event) } }} />
          <div className="fc-input-bar">
            <div className="fc-bar-left">
              <button type="button" className={`fc-skills-btn ${skillsOpen ? 'on' : ''}`} onClick={() => { setSkillsOpen((value) => !value); setCountOpen(false) }} aria-haspopup="menu" aria-expanded={skillsOpen}>
                <Sparkles size={15} /> {t('fc.skillsBtn')} <ChevronDown size={13} className={`fc-skills-caret ${skillsOpen ? 'open' : ''}`} />
              </button>
              <div className="fc-count">
                <button type="button" className={`fc-skills-btn ${countOpen ? 'on' : ''}`} onClick={() => { setCountOpen((value) => !value); setSkillsOpen(false) }} aria-haspopup="menu" aria-expanded={countOpen}>
                  {t('fc.countBtn', { n: targetCount })} <ChevronDown size={13} className={`fc-skills-caret ${countOpen ? 'open' : ''}`} />
                </button>
                {countOpen && <>
                  <button type="button" className="fc-skills-scrim" aria-label={t('fc.countBtn', { n: targetCount })} onClick={() => setCountOpen(false)} />
                  <div className="fc-count-menu" role="menu">
                    {[20, 50, 100].map((n) => <button key={n} type="button" role="menuitem" className={`fc-count-item ${n === targetCount ? 'on' : ''}`}
                      onClick={() => { setTargetCount(n); setCountOpen(false) }}>{t('fc.countItem', { n })}</button>)}
                  </div>
                </>}
              </div>
              <ModelPicker bridge={bridge} className="fc-model" />
            </div>
            <button type="submit" className="fc-send" disabled={sendDisabled} aria-label={t('fc.send')}>
              <Send size={15} />
            </button>
          </div>
        </form>
      </div>
    </div>
    {mapOpen && <MapPicker
      initial={mapSel}
      radiusKm={radiusKm}
      onRadiusChange={setRadiusKm}
      onConfirm={(selection) => { setMapSel(selection); setMapOpen(false) }}
      onClose={() => setMapOpen(false)} />}
  </section>
}

// 采集实时状态 → 一句「思考过程」。
function thinkingText(auto: Automation, t: ReturnType<typeof useT>): string {
  if (auto.status === 'needs_user') return t('fc.needsUser')
  if (auto.phase === 'enriching') return t('fc.stepEnriching', { done: auto.enrich.done, total: auto.enrich.total })
  const query = auto.activeQuery ? `「${auto.activeQuery}」` : ''
  return t('fc.stepSearching', { n: auto.uniqueCandidateCount, q: query })
}

function LeadRow({ lead, noEmail }: { readonly lead: FindChatLead; readonly noEmail: string }) {
  return <div className="fc-lead">
    <CandidateAvatar candidateId={lead.id} displayName={lead.name} className="fc-lead-ic" />
    <div className="fc-lead-body">
      <strong>{lead.name}</strong>
      {lead.domain && <span className="fc-lead-line"><Globe2 size={11} /> {lead.domain}</span>}
      <span className="fc-lead-line">{lead.email
        ? <><Mail size={11} /> {lead.email}</>
        : <span className="fc-lead-muted">{noEmail}</span>}</span>
      {lead.phone && <span className="fc-lead-line"><Phone size={11} /> {lead.phone}</span>}
    </div>
  </div>
}

function toLead(candidate: {
  candidateId: string
  displayName: string
  primaryDomain?: string
  contacts: readonly { kind: string; value: string; normalizedValue?: string }[]
}): FindChatLead {
  const email = candidate.contacts.find(({ kind }) => kind === 'email')
  const phone = candidate.contacts.find(({ kind }) => kind === 'phone')
  return {
    id: candidate.candidateId,
    name: candidate.displayName.split('\n')[0] ?? candidate.displayName,
    ...(candidate.primaryDomain ? { domain: candidate.primaryDomain } : {}),
    ...(email ? { email: email.normalizedValue || email.value } : {}),
    ...(phone ? { phone: phone.normalizedValue || phone.value } : {}),
  }
}
