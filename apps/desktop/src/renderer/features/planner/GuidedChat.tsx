import {
  InterpretDraftResponseSchema,
  SearchPlanSchema,
  executableDraftIssues,
  type CompanyRole,
  type GuidedField,
  type InterpretDraftResponse,
  type SearchPlan,
  type SearchSurface,
  type TaskDraft,
} from '@aivoya/contracts/lead-search'
import { Bot, Check, LoaderCircle, Lock, Send, Wand2 } from 'lucide-react'
import { useReducer, useState, type FormEvent, type ReactNode } from 'react'
import type { AivoyaDesktopBridge } from '../../../shared/ipc.js'
import { ChoiceChips } from './ChoiceChips.js'
import { ModelPicker } from './ModelPicker.js'
import { LocationFields } from './LocationFields.js'
import { ImagePicker, type DisplayImage } from './ImagePicker.js'
import { PlanEditor } from './PlanEditor.js'
import { createGuidedState, reduceGuidedDraft } from './guided-draft-reducer.js'
import { useT } from '../../i18n/use-locale.js'

const roles = [
  { value: 'buyer', labelKey: 'gc.role.buyer', recommended: true },
  { value: 'distributor', labelKey: 'gc.role.distributor' },
  { value: 'importer', labelKey: 'gc.role.importer' },
  { value: 'manufacturer', labelKey: 'gc.role.manufacturer' },
  { value: 'all', labelKey: 'gc.role.all' },
] as const

const channels = [
  { value: 'google_search', labelKey: 'source.google_search' },
  { value: 'bing_search', labelKey: 'source.bing_search' },
  { value: 'google_maps', labelKey: 'source.google_maps' },
  { value: 'bing_maps', labelKey: 'source.bing_maps' },
  { value: 'google_lens', labelKey: 'channel.google_lens' },
  { value: 'bing_visual_search', labelKey: 'channel.bing_visual_search' },
] as const

export function GuidedChat({
  bridge,
  onPlan,
  queueAhead = 0,
}: {
  readonly bridge: AivoyaDesktopBridge
  readonly onPlan: (plan: SearchPlan, draft: TaskDraft) => void | Promise<void>
  /** 已有任务在跑时按钮说「加入队列」，见 PlanEditor。 */
  readonly queueAhead?: number
}) {
  const t = useT()
  const [state, dispatch] = useReducer(reduceGuidedDraft, undefined, createGuidedState)
  const [message, setMessage] = useState('')
  const [guidance, setGuidance] = useState<InterpretDraftResponse>()
  const [plan, setPlan] = useState<SearchPlan>()
  const [displayImages, setDisplayImages] = useState<DisplayImage[]>([])
  const [locationEditorOpen, setLocationEditorOpen] = useState(false)
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<string>()

  async function interpret(nextMessage: string) {
    setPending(true)
    setError(undefined)
    try {
      const value = InterpretDraftResponseSchema.parse(await bridge.planner.interpret({
        message: nextMessage,
        draft: state.draft.originalInput ? state.draft : null,
        imageUploadIds: state.draft.images.map(({ uploadId }) => uploadId),
      }))
      if (value.draft.location.mode !== 'global') setLocationEditorOpen(true)
      dispatch({ type: 'server_draft_received', draft: value.draft })
      setGuidance(value)
    } catch {
      setError(t('gc.aiUnavailable'))
    } finally {
      setPending(false)
    }
  }

  async function submit(event: FormEvent) {
    event.preventDefault()
    const text = message.trim()
    if (!text || pending) return
    dispatch({ type: 'message_submitted', text })
    setMessage('')
    await interpret(text)
  }

  async function generatePlan() {
    setPending(true)
    setError(undefined)
    try {
      const generated = SearchPlanSchema.parse(await bridge.planner.generate({ draft: state.draft }))
      const value = SearchPlanSchema.parse({ ...generated, id: state.taskId })
      setPlan(value)
    } catch {
      setError(t('gc.missingFields'))
    } finally {
      setPending(false)
    }
  }

  function toggleRole(value: string) {
    const role = value as CompanyRole
    const selected = state.draft.companyRoles.includes(role)
      ? state.draft.companyRoles.filter((item) => item !== role)
      : [...state.draft.companyRoles.filter((item) => item !== 'all'), role]
    dispatch({ type: 'roles_changed', roles: selected })
    dispatch({ type: 'field_confirmed', field: 'company_roles' })
  }

  function toggleChannel(value: string) {
    const channel = value as SearchSurface
    const selected = state.draft.channels.includes(channel)
      ? state.draft.channels.filter((item) => item !== channel)
      : [...state.draft.channels, channel]
    dispatch({ type: 'channels_changed', channels: selected })
    dispatch({ type: 'field_confirmed', field: 'channels' })
  }

  // 一键采用推荐配置：采购商 · 当前市场范围 · 50 家 · Google + Bing 搜索。
  function applyRecommended() {
    if (state.draft.companyRoles.length === 0) dispatch({ type: 'roles_changed', roles: ['buyer'] })
    dispatch({ type: 'field_confirmed', field: 'company_roles' })
    dispatch({ type: 'field_confirmed', field: 'market' })
    if (state.draft.location.mode === 'radius') dispatch({ type: 'field_confirmed', field: 'radius' })
    dispatch({ type: 'target_count_changed', targetCount: 50 })
    dispatch({ type: 'field_confirmed', field: 'target_count' })
    if (state.draft.channels.length === 0) dispatch({ type: 'channels_changed', channels: ['google_search', 'bing_search'] })
    dispatch({ type: 'field_confirmed', field: 'channels' })
  }

  const confirmed = state.draft.confirmedFields
  const nextField = guidance?.nextField ?? (!state.draft.originalInput ? null : firstMissing(confirmed))
  const ready = state.draft.originalInput && executableDraftIssues(state.draft).length === 0

  return <div className="guided-chat">
    <div className="conversation">
      <div className="assistant-message">
        <span className="assistant-avatar"><Bot size={16} /></span>
        <p>{t('gc.prompt')}</p>
      </div>
      {!state.draft.originalInput && <button className="example-card" type="button" onClick={() => setMessage(t('gc.example'))}>
        <span className="eyebrow">{t('gc.tryThis')}</span><strong>{t('gc.example')}</strong><small>{t('gc.exampleHint')}</small>
      </button>}
      {state.draft.originalInput && <div className="user-message">{state.draft.originalInput}</div>}
      {pending && !plan && <div className="assistant-message thinking">
        <span className="assistant-avatar"><Bot size={16} /></span>
        <p className="typing-dots" aria-label={t('gc.thinking')}><i /><i /><i /></p>
      </div>}

      {(guidance?.question || nextField === 'company_roles') && <StepCard
        index={1}
        done={confirmed.includes('company_roles')}
        title={guidance?.question ?? t('gc.whichCompanies')}
      >
        <ChoiceChips choices={guidance?.nextField === 'company_roles' && guidance.choices.length > 0 ? guidance.choices : roles.map((role) => ({ ...role, label: t(role.labelKey) }))} selected={state.draft.companyRoles} onToggle={toggleRole} />
      </StepCard>}

      {state.draft.originalInput && <StepCard
        index={2}
        done={confirmed.includes('market')}
        title={t('gc.marketTitle')}
      >
        <ChoiceChips choices={[{ value: 'global', label: t('gc.globalWeb') }, { value: 'area', label: t('gc.specificArea'), recommended: true }]} selected={[locationEditorOpen ? 'area' : 'global']} onToggle={(value) => {
          setLocationEditorOpen(value === 'area')
          if (value === 'global') {
            dispatch({ type: 'market_changed', location: { mode: 'global' } })
            dispatch({ type: 'field_confirmed', field: 'market' })
          }
        }} />
        {locationEditorOpen && <LocationFields
          country={state.draft.location.mode === 'global' ? '' : state.draft.location.country ?? ''}
          city={state.draft.location.mode === 'radius' ? state.draft.location.city ?? '' : ''}
          radiusKm={state.draft.location.mode === 'radius' ? state.draft.location.radiusKm : 50}
          onChange={(value) => {
            if (value.city.trim()) {
              dispatch({ type: 'location_resolved', country: value.country.trim() || undefined, city: value.city.trim() })
              dispatch({ type: 'radius_changed', radiusKm: value.radiusKm })
              dispatch({ type: 'field_confirmed', field: 'radius' })
            } else if (value.country.trim().length >= 2) {
              dispatch({ type: 'market_changed', location: { mode: 'area', country: value.country.trim() } })
            }
            if (value.country.trim().length >= 2) {
              dispatch({ type: 'field_confirmed', field: 'market' })
            }
          }}
        />}
      </StepCard>}

      {state.draft.originalInput && <StepCard
        index={3}
        done={confirmed.includes('target_count')}
        title={t('gc.howMany')}
      >
        <ChoiceChips choices={[20, 50, 100].map((value) => ({ value: String(value), label: t('gc.countUnit', { n: value }), recommended: value === 50 }))} selected={[String(state.draft.targetCount)]} onToggle={(value) => {
          dispatch({ type: 'target_count_changed', targetCount: Number(value) })
          dispatch({ type: 'field_confirmed', field: 'target_count' })
        }} />
      </StepCard>}

      {state.draft.originalInput && <StepCard
        index={4}
        done={confirmed.includes('channels')}
        title={t('gc.channelsTitle')}
      >
        <ChoiceChips choices={channels.map((channel) => ({
          ...channel,
          label: t(channel.labelKey),
          disabled: (channel.value.includes('maps') && !state.controls.mapChannelsEnabled)
            || ((channel.value === 'google_lens' || channel.value === 'bing_visual_search') && !state.controls.visualChannelsEnabled),
        }))} selected={state.draft.channels} onToggle={toggleChannel} />
        {!state.controls.mapChannelsEnabled && <small className="step-hint">{t('gc.mapHint')}</small>}
        <ImagePicker bridge={bridge} taskId={state.taskId} images={displayImages} onChange={(next) => {
          setDisplayImages(next)
          dispatch({ type: 'images_changed', images: next.map((image) => ({
            localAssetId: image.localAssetId,
            uploadId: image.uploadId,
            sha256: image.sha256,
            mimeType: image.mimeType,
            size: image.size,
          })) })
          if (next.length > 0) dispatch({ type: 'field_confirmed', field: 'image' })
        }} />
      </StepCard>}

      {state.draft.originalInput && !ready && !plan && <button type="button" className="quick-accept" disabled={pending} onClick={applyRecommended}>
        <Wand2 size={15} /> {t('gc.useRecommended')}
        <small aria-hidden="true">{t('gc.recommendedSummary', { area: state.draft.location.mode === 'radius' ? t('gc.currentMapArea') : t('gc.global') })}</small>
      </button>}

      {error && <div role="alert" className="plan-error">{error}</div>}
      {ready && !plan && <button type="button" className="generate-plan" disabled={pending} onClick={() => void generatePlan()}>{pending ? <LoaderCircle className="spin" /> : null} {t('gc.generatePlan')}</button>}
      {plan && <PlanEditor plan={plan} onChange={setPlan} pending={pending} queueAhead={queueAhead} onConfirm={async (confirmedPlan) => {
        setPending(true)
        setError(undefined)
        try {
          await onPlan(confirmedPlan, state.draft)
        } catch {
          setError(t('gc.submitFailed'))
        } finally {
          setPending(false)
        }
      }} />}
      {!plan && <small className="privacy-note"><Lock size={10} /> {t('gc.privacy')}</small>}
    </div>
    <form className="composer" onSubmit={submit}>
      <textarea aria-label={t('gc.textareaLabel')} value={message} onChange={(event) => setMessage(event.target.value)} placeholder={t('gc.placeholder')} />
      <div className="composer-footer">
        <div className="composer-left"><ModelPicker bridge={bridge} /><small>{t('gc.hint')}</small></div>
        <button disabled={pending || !message.trim()}>{pending ? <LoaderCircle className="spin" /> : <Send />} {state.draft.originalInput ? t('gc.addDetail') : t('gc.startPlanning')}</button>
      </div>
    </form>
  </div>
}

function StepCard({
  index,
  done,
  title,
  children,
}: {
  readonly index: number
  readonly done: boolean
  readonly title: string
  readonly children: ReactNode
}) {
  const t = useT()
  return <section className={`step-card ${done ? 'done' : ''}`}>
    <header>
      <span className="step-index">{done ? <Check size={12} /> : index}</span>
      <strong>{title}</strong>
      <span className="step-state">{done ? t('gc.confirmed') : t('gc.pending')}</span>
    </header>
    {children}
  </section>
}

function firstMissing(confirmed: readonly GuidedField[]): GuidedField | null {
  return (['company_roles', 'market', 'target_count', 'channels'] as const).find((field) => !confirmed.includes(field)) ?? null
}
