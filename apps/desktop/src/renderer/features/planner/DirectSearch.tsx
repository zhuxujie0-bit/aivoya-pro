import { useEffect, useState } from 'react'
import { ArrowLeft, ArrowRight, ImagePlus, LoaderCircle, Lock, MapPinned, Search } from 'lucide-react'
import { SearchPlanSchema, type SearchPlan, type TaskDraft } from '@aivoya/contracts/lead-search'
import type { AivoyaDesktopBridge } from '../../../shared/ipc.js'
import { ChoiceChips } from './ChoiceChips.js'
import { ModelPicker } from './ModelPicker.js'
import { ImagePicker, type DisplayImage } from './ImagePicker.js'
import { MapPicker, type MapSelection } from './MapPicker.js'
import { useT } from '../../i18n/use-locale.js'

type Mode = 'keyword' | 'maps' | 'image'

// 角色决定检索词的“商业意图词”（见 main/planner/query-generator.ts 的 ROLE_INTENT）。
// 此前这里写死 'buyer'，而 buyer 的意图词是 "become a supplier" / "supplier registration"
// 那一套——那是「我是供应商，去打大企业的供应商招募页」的打法。
// 外贸获客绝大多数时候要找的是经销商/进口商，用 buyer 会搜出一堆招标公告和招募页。
const roleChoices = [
  { value: 'distributor', labelKey: 'ds.role.distributor', recommended: true },
  { value: 'importer', labelKey: 'ds.role.importer' },
  { value: 'retailer', labelKey: 'ds.role.retailer' },
  { value: 'manufacturer', labelKey: 'ds.role.manufacturer' },
  { value: 'possible_end_user', labelKey: 'ds.role.possible_end_user' },
  { value: 'buyer', labelKey: 'ds.role.buyer' },
] as const

const countChoices = [
  { value: '20', labelKey: 'ds.count.20' },
  { value: '50', labelKey: 'ds.count.50', recommended: true },
  { value: '100', labelKey: 'ds.count.100' },
] as const

export function DirectSearch({
  bridge,
  onPlan,
  queueAhead = 0,
  initialMode = null,
}: {
  readonly bridge: AivoyaDesktopBridge
  readonly onPlan: (plan: SearchPlan, draft: TaskDraft) => void | Promise<void>
  /**
   * 前面还有几个任务。排队是既定行为（当前采集不会被打断），
   * 但按钮不能还写「开始采集」——点下去不会立刻开始，用户会以为没生效。
   */
  readonly queueAhead?: number
  /** 从对话式找客户的「技能」菜单进来时，直接落到对应模式（关键词/地图/图片）。 */
  readonly initialMode?: Mode | null
}) {
  const t = useT()
  const [mode, setMode] = useState<Mode | null>(initialMode)
  const [keyword, setKeyword] = useState('')
  const [country, setCountry] = useState('')
  const [radiusKm, setRadiusKm] = useState(50)
  const [targetCount, setTargetCount] = useState(50)
  const [roles, setRoles] = useState<readonly string[]>(['distributor'])
  const [images, setImages] = useState<readonly DisplayImage[]>([])
  const [mapSelection, setMapSelection] = useState<MapSelection>()
  const [mapOpen, setMapOpen] = useState(false)
  // 图片模式下预先确定计划 id：图片资产按该 id 落盘，后续采集按同一路径读取。
  const [planId, setPlanId] = useState(() => crypto.randomUUID())
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<string>()

  // 图片搜客户的主流程是关键词 Google Images；上传只保留为旧 Lens 的可选兼容路径。
  const canStart = keyword.trim().length > 0
    && (mode !== 'maps' || mapSelection !== undefined) && !pending

  // BrowserView 是原生视图，层级永远高于网页弹窗——打开地图选点时先把它收起，
  // 关闭后通过 resize 事件让 useBrowserBounds 恢复它的位置和尺寸。
  useEffect(() => {
    if (!mapOpen) return
    void bridge.browser.setBounds({ x: 0, y: 0, width: 0, height: 0 })
    return () => { window.dispatchEvent(new Event('resize')) }
  }, [mapOpen, bridge])

  async function start() {
    if (!mode || !canStart) return
    setPending(true)
    setError(undefined)
    const trimmedCountry = country.trim()
    const draft: TaskDraft = {
      originalInput: keyword.trim(),
      companyRoles: (roles.length > 0 ? roles : ['distributor']) as TaskDraft['companyRoles'],
      exclusions: [],
      location: mode === 'maps' && mapSelection
        ? {
          mode: 'radius',
          // 只带坐标不带地名：地址文本（如 "3372, Butler Mountain Road"）会污染搜索词
          center: { latitude: mapSelection.latitude, longitude: mapSelection.longitude },
          radiusKm,
        }
        : trimmedCountry.length >= 2
          ? { mode: 'area', country: trimmedCountry }
          : { mode: 'global' },
      targetCount,
      channels: [mode === 'maps' ? 'google_maps' : mode === 'image' ? 'google_lens' : 'google_search'],
      images: images.map(({ thumbnailDataUrl, ...image }) => {
        void thumbnailDataUrl
        return image
      }),
      // 服务端 generate 会按 executableDraftIssues 校验「已确认」字段：
      // 地图模式缺 radius、图片模式缺 image 都会被判 SEARCH_DRAFT_INCOMPLETE。
      confirmedFields: [
        'company_roles', 'market', 'target_count', 'channels',
        ...(mode === 'maps' ? ['radius' as const] : []),
        ...(mode === 'image' && images.length > 0 ? ['image' as const] : []),
      ],
    }
    try {
      const plan = SearchPlanSchema.parse(await bridge.planner.generate({ draft, planId }))
      await onPlan(plan, draft)
      // 每次采集结束后换新的计划 id：同一 id 再次 savePlan 会因 draft 变化被主进程拒绝（TASK_DRAFT_CHANGED），
      // 表现为“第二次点开始采集没反应”。图片资产按 planId 落盘，下一轮选图时会用新 id 重新导入。
      setPlanId(crypto.randomUUID())
    } catch {
      setError(t('ds.planFailed'))
    } finally {
      setPending(false)
    }
  }

  const chooseMode = (value: Mode) => {
    setMode(value)
    if (value === 'image') {
      setPlanId(crypto.randomUUID())
      setImages([])
    }
  }

  if (!mode) {
    return <div className="direct-search">
      <p className="direct-intro">{t('ds.intro')}</p>
      <div className="entry-cards">
        <button type="button" className="entry-card" onClick={() => chooseMode('keyword')}>
          <span className="entry-icon"><Search size={20} /></span>
          <span className="entry-text">
            <strong>{t('ds.mode.keyword')}</strong>
            <small>{t('ds.mode.keywordDesc')}</small>
          </span>
          <span className="entry-go"><ArrowRight size={16} /></span>
        </button>
        <button type="button" className="entry-card" onClick={() => chooseMode('maps')}>
          <span className="entry-icon"><MapPinned size={20} /></span>
          <span className="entry-text">
            <strong>{t('ds.mode.maps')}</strong>
            <small>{t('ds.mode.mapsDesc')}</small>
          </span>
          <span className="entry-go"><ArrowRight size={16} /></span>
        </button>
        <button type="button" className="entry-card" onClick={() => chooseMode('image')}>
          <span className="entry-icon"><ImagePlus size={20} /></span>
          <span className="entry-text">
            <strong>{t('ds.mode.image')}</strong>
            <small>{t('ds.mode.imageDesc')}</small>
          </span>
          <span className="entry-go"><ArrowRight size={16} /></span>
        </button>
      </div>
      <small className="privacy-note"><Lock size={10} /> {t('ds.privacy')}</small>
    </div>
  }

  return <div className="direct-search">
    <button type="button" className="back-link" onClick={() => { setMode(null); setError(undefined) }}>
      <ArrowLeft size={15} /> {t('ds.back')}
    </button>
    <section className="condition-card mode-card">
      <header className="mode-card-header">
        <span className="entry-icon">{mode === 'keyword' ? <Search size={18} /> : mode === 'maps' ? <MapPinned size={18} /> : <ImagePlus size={18} />}</span>
        <div>
          <strong>{mode === 'keyword' ? t('ds.mode.keyword') : mode === 'maps' ? t('ds.mode.maps') : t('ds.mode.image')}</strong>
          <small>{mode === 'keyword'
            ? t('ds.hint.keyword')
            : mode === 'maps'
              ? t('ds.hint.maps')
              : t('ds.hint.image')}</small>
        </div>
      </header>
      {mode === 'image' && <>
        <label className="field-label">
          {t('ds.keywordLabel')}
          <input
            className="text-input"
            aria-label={t('ds.productName')}
            value={keyword}
            onChange={(event) => setKeyword(event.target.value)}
            placeholder={t('ds.placeholder.product')}
          />
        </label>
        <details className="legacy-image-upload">
          <summary>{t('ds.legacyLens')}</summary>
          <div className="field-label">
            {t('ds.imagesLabel')}
            <ImagePicker bridge={bridge} taskId={planId} images={images} onChange={setImages} />
          </div>
        </details>
      </>}
      {mode !== 'image' && <label className="field-label">
        {mode === 'keyword' ? t('ds.keywordLabel') : t('ds.merchantKeyword')}
        <input
          className="text-input"
          aria-label={t('ds.searchKeyword')}
          value={keyword}
          onChange={(event) => setKeyword(event.target.value)}
          placeholder={mode === 'keyword' ? t('ds.placeholder.product') : t('ds.placeholder.merchant')}
        />
      </label>}
      {mode === 'maps' && <>
        <div className="field-label">
          {t('ds.areaLabel')}
          <button type="button" className="map-select-button" onClick={() => setMapOpen(true)}>
            <MapPinned size={15} /> {mapSelection ? mapSelection.label : t('ds.openMap')}
          </button>
        </div>
        <label className="field-label">
          {t('ds.radius', { km: radiusKm })}
          <input
            type="range"
            aria-label={t('ds.radiusLabel')}
            min={5}
            max={200}
            step={5}
            value={radiusKm}
            onChange={(event) => setRadiusKm(Number(event.target.value))}
          />
        </label>
      </>}
      {mode !== 'maps' && <div className="field-label">
        {t('ds.whichCompanies')}
        <ChoiceChips
          choices={roleChoices.map((choice) => ({ ...choice, label: t(choice.labelKey) }))}
          selected={roles}
          onToggle={(value) => setRoles((current) => current.includes(value)
            // 至少保留一个：全部取消会让检索词失去意图词，退化成泛搜索
            ? (current.length > 1 ? current.filter((item) => item !== value) : current)
            : [...current, value])}
        />
      </div>}
      {(mode === 'keyword' || mode === 'image') && <label className="field-label">
        {t('ds.countryLabel')}
        <input
          className="text-input"
          aria-label={t('ds.countryAria')}
          value={country}
          onChange={(event) => setCountry(event.target.value)}
          placeholder={t('ds.placeholder.country')}
        />
      </label>}
      <div className="field-label">
        {t('ds.howMany')}
        <ChoiceChips choices={countChoices.map((choice) => ({ ...choice, label: t(choice.labelKey) }))} selected={[String(targetCount)]} onToggle={(value) => setTargetCount(Number(value))} />
      </div>
      <div className="field-label ds-model-field">
        {t('fc.modelBtn')}
        <ModelPicker bridge={bridge} />
      </div>
      {error && <div role="alert" className="plan-error">{error}</div>}
      <button type="button" className="generate-plan" disabled={!canStart} onClick={() => void start()}>
        {pending ? <LoaderCircle className="spin" /> : null}
        {queueAhead > 0 ? t('ds.enqueue', { n: queueAhead }) : t('ds.start')}
      </button>
      <small className="mode-note">{mode === 'keyword'
        ? t('ds.footer.keyword')
        : mode === 'maps'
          ? t('ds.footer.maps')
          : images.length > 0
            ? t('ds.footer.lens')
            : t('ds.footer.image')}</small>
    </section>
    {mapOpen && <MapPicker
      initial={mapSelection}
      radiusKm={radiusKm}
      onRadiusChange={setRadiusKm}
      onConfirm={(selection) => { setMapSelection(selection); setMapOpen(false) }}
      onClose={() => setMapOpen(false)}
    />}
  </div>
}
