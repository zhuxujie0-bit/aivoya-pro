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
import { Bot, LoaderCircle, Send } from 'lucide-react'
import { useReducer, useState, type FormEvent } from 'react'
import type { AivoyaDesktopBridge } from '../../../shared/ipc.js'
import { ChoiceChips } from './ChoiceChips.js'
import { LocationFields } from './LocationFields.js'
import { ImagePicker, type DisplayImage } from './ImagePicker.js'
import { PlanEditor } from './PlanEditor.js'
import { createGuidedState, reduceGuidedDraft } from './guided-draft-reducer.js'

const roles = [
  { value: 'buyer', label: '采购商', recommended: true },
  { value: 'distributor', label: '经销商' },
  { value: 'importer', label: '进口商' },
  { value: 'manufacturer', label: '制造商' },
  { value: 'all', label: '全部相关企业' },
] as const

const channels = [
  { value: 'google_search', label: 'Google 搜索' },
  { value: 'bing_search', label: 'Bing 搜索' },
  { value: 'google_maps', label: 'Google 地图' },
  { value: 'bing_maps', label: 'Bing 地图' },
  { value: 'google_lens', label: 'Google Lens' },
  { value: 'bing_visual_search', label: 'Bing 视觉搜索' },
] as const

export function GuidedChat({
  bridge,
  onPlan,
}: {
  readonly bridge: AivoyaDesktopBridge
  readonly onPlan: (plan: SearchPlan, draft: TaskDraft) => void
}) {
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
      setError('AI 规划暂时不可用，你仍可使用下方选项完善搜索条件。')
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
      setError('还缺少必填条件，或搜索计划生成失败，请检查后再试。')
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

  const nextField = guidance?.nextField ?? (!state.draft.originalInput ? null : firstMissing(state.draft.confirmedFields))
  const ready = state.draft.originalInput && executableDraftIssues(state.draft).length === 0

  return <div className="guided-chat">
    <div className="conversation">
      <div className="assistant-message"><Bot size={18} /><p>告诉我产品或行业。输入可以很短，我会逐项帮你确认。</p></div>
      {!state.draft.originalInput && <button className="example-card" type="button" onClick={() => setMessage('汽车冲压件')}>
        <span>试试这样输入</span><strong>汽车冲压件</strong><small>无需一次写完整，后续会引导选择。</small>
      </button>}
      {state.draft.originalInput && <div className="user-message">{state.draft.originalInput}</div>}
      {(guidance?.question || nextField === 'company_roles') && <section className="guidance-card">
        <strong>{guidance?.question ?? '你希望寻找哪类企业？'}</strong>
        <ChoiceChips choices={guidance?.nextField === 'company_roles' && guidance.choices.length > 0 ? guidance.choices : roles} selected={state.draft.companyRoles} onToggle={toggleRole} />
      </section>}
      {state.draft.originalInput && <section className="condition-card">
        <strong>目标市场与地图范围</strong>
        <ChoiceChips choices={[{ value: 'global', label: '全球 Web 搜索' }, { value: 'area', label: '指定国家/地区', recommended: true }]} selected={[locationEditorOpen ? 'area' : 'global']} onToggle={(value) => {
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
      </section>}
      {state.draft.originalInput && <section className="condition-card">
        <strong>寻找多少家？</strong>
        <ChoiceChips choices={[20, 50, 100].map((value) => ({ value: String(value), label: `${value} 家`, recommended: value === 50 }))} selected={[String(state.draft.targetCount)]} onToggle={(value) => {
          dispatch({ type: 'target_count_changed', targetCount: Number(value) })
          dispatch({ type: 'field_confirmed', field: 'target_count' })
        }} />
      </section>}
      {state.draft.originalInput && <section className="condition-card">
        <strong>使用哪些搜索渠道？</strong>
        <ChoiceChips choices={channels.map((channel) => ({
          ...channel,
          disabled: (channel.value.includes('maps') && !state.controls.mapChannelsEnabled)
            || ((channel.value === 'google_lens' || channel.value === 'bing_visual_search') && !state.controls.visualChannelsEnabled),
        }))} selected={state.draft.channels} onToggle={toggleChannel} />
        {!state.controls.mapChannelsEnabled && <small>选择城市后才可启用地图搜索与公里范围。</small>}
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
      </section>}
      {error && <div role="alert" className="plan-error">{error}</div>}
      {ready && !plan && <button type="button" className="generate-plan" disabled={pending} onClick={() => void generatePlan()}>{pending ? <LoaderCircle className="spin" /> : null} 生成英文搜索计划</button>}
      {plan && <PlanEditor plan={plan} onChange={setPlan} onConfirm={(confirmed) => onPlan(confirmed, state.draft)} />}
      <small className="privacy-note">浏览器启动前不会访问 Google/Bing</small>
    </div>
    <form className="composer" onSubmit={submit}>
      <textarea aria-label="客户搜索描述" value={message} onChange={(event) => setMessage(event.target.value)} placeholder="例如：汽车冲压件" />
      <button disabled={pending || !message.trim()}>{pending ? <LoaderCircle className="spin" /> : <Send />} {state.draft.originalInput ? '补充条件' : '开始规划'}</button>
    </form>
  </div>
}

function firstMissing(confirmed: readonly GuidedField[]): GuidedField | null {
  return (['company_roles', 'market', 'target_count', 'channels'] as const).find((field) => !confirmed.includes(field)) ?? null
}
