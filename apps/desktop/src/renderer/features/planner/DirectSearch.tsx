import { useEffect, useState } from 'react'
import { ArrowLeft, ArrowRight, ImagePlus, LoaderCircle, Lock, MapPinned, Search } from 'lucide-react'
import { SearchPlanSchema, type SearchPlan, type TaskDraft } from '@aivoya/contracts/lead-search'
import type { AivoyaDesktopBridge } from '../../../shared/ipc.js'
import { ChoiceChips } from './ChoiceChips.js'
import { ImagePicker, type DisplayImage } from './ImagePicker.js'
import { MapPicker, type MapSelection } from './MapPicker.js'

type Mode = 'keyword' | 'maps' | 'image'

const countChoices = [
  { value: '20', label: '20 家' },
  { value: '50', label: '50 家', recommended: true },
  { value: '100', label: '100 家' },
]

export function DirectSearch({
  bridge,
  onPlan,
}: {
  readonly bridge: AivoyaDesktopBridge
  readonly onPlan: (plan: SearchPlan, draft: TaskDraft) => void
}) {
  const [mode, setMode] = useState<Mode | null>(null)
  const [keyword, setKeyword] = useState('')
  const [country, setCountry] = useState('')
  const [radiusKm, setRadiusKm] = useState(50)
  const [targetCount, setTargetCount] = useState(50)
  const [images, setImages] = useState<readonly DisplayImage[]>([])
  const [mapSelection, setMapSelection] = useState<MapSelection>()
  const [mapOpen, setMapOpen] = useState(false)
  // 图片模式下预先确定计划 id：图片资产按该 id 落盘，后续采集按同一路径读取。
  const [planId, setPlanId] = useState(() => crypto.randomUUID())
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<string>()

  const canStart = (mode === 'image' ? images.length > 0 : keyword.trim().length > 0)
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
      originalInput: mode === 'image' ? (keyword.trim() || '产品图片搜索') : keyword.trim(),
      companyRoles: ['buyer'],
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
        ...(mode === 'image' ? ['image' as const] : []),
      ],
    }
    try {
      const plan = SearchPlanSchema.parse(await bridge.planner.generate({ draft, planId }))
      onPlan(plan, draft)
      // 每次采集结束后换新的计划 id：同一 id 再次 savePlan 会因 draft 变化被主进程拒绝（TASK_DRAFT_CHANGED），
      // 表现为“第二次点开始采集没反应”。图片资产按 planId 落盘，下一轮选图时会用新 id 重新导入。
      setPlanId(crypto.randomUUID())
    } catch {
      setError('搜索计划生成失败，请检查输入后再试。')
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
      <p className="direct-intro">选择一种方式开始。整个过程在可见浏览器中执行，你可以随时接管。</p>
      <div className="entry-cards">
        <button type="button" className="entry-card" onClick={() => chooseMode('keyword')}>
          <span className="entry-icon"><Search size={20} /></span>
          <span className="entry-text">
            <strong>关键词找客户</strong>
            <small>输入产品或行业关键词，用 Google 搜索潜在客户的官网，自动提取邮箱、电话和社媒账号。</small>
          </span>
          <span className="entry-go"><ArrowRight size={16} /></span>
        </button>
        <button type="button" className="entry-card" onClick={() => chooseMode('maps')}>
          <span className="entry-icon"><MapPinned size={20} /></span>
          <span className="entry-text">
            <strong>地图选范围找商家</strong>
            <small>指定城市和半径范围，在 Google 地图上搜索该范围内的所有商家，爬取联系方式和客户数据。</small>
          </span>
          <span className="entry-go"><ArrowRight size={16} /></span>
        </button>
        <button type="button" className="entry-card" onClick={() => chooseMode('image')}>
          <span className="entry-icon"><ImagePlus size={20} /></span>
          <span className="entry-text">
            <strong>图片搜客户</strong>
            <small>上传产品图片，用 Google 以图搜图找到销售同类产品的企业官网，提取邮箱、电话和社媒账号。</small>
          </span>
          <span className="entry-go"><ArrowRight size={16} /></span>
        </button>
      </div>
      <small className="privacy-note"><Lock size={10} /> 浏览器启动前不会访问 Google</small>
    </div>
  }

  return <div className="direct-search">
    <button type="button" className="back-link" onClick={() => { setMode(null); setError(undefined) }}>
      <ArrowLeft size={15} /> 返回选择方式
    </button>
    <section className="condition-card mode-card">
      <header className="mode-card-header">
        <span className="entry-icon">{mode === 'keyword' ? <Search size={18} /> : mode === 'maps' ? <MapPinned size={18} /> : <ImagePlus size={18} />}</span>
        <div>
          <strong>{mode === 'keyword' ? '关键词找客户' : mode === 'maps' ? '地图选范围找商家' : '图片搜客户'}</strong>
          <small>{mode === 'keyword'
            ? 'Google 搜索关键词，逐条访问企业官网提取联系方式。'
            : mode === 'maps'
              ? '在 Google 地图按半径搜索商家并提取联系方式。'
              : '上传产品图片，用 Google 以图搜图匹配企业官网。'}</small>
        </div>
      </header>
      {mode === 'image' && <>
        <div className="field-label">
          产品图片（最多 5 张）
          <ImagePicker bridge={bridge} taskId={planId} images={images} onChange={setImages} />
        </div>
        <label className="field-label">
          产品名称（可选，帮助识别）
          <input
            className="text-input"
            aria-label="产品名称"
            value={keyword}
            onChange={(event) => setKeyword(event.target.value)}
            placeholder="例如：stainless steel fasteners"
          />
        </label>
      </>}
      {mode !== 'image' && <label className="field-label">
        {mode === 'keyword' ? '产品 / 行业关键词' : '商家关键词'}
        <input
          className="text-input"
          aria-label="搜索关键词"
          value={keyword}
          onChange={(event) => setKeyword(event.target.value)}
          placeholder={mode === 'keyword' ? '例如：stainless steel fasteners' : '例如：auto parts supplier'}
        />
      </label>}
      {mode === 'maps' && <>
        <div className="field-label">
          目标区域（在地图上选点）
          <button type="button" className="map-select-button" onClick={() => setMapOpen(true)}>
            <MapPinned size={15} /> {mapSelection ? mapSelection.label : '打开地图选择位置'}
          </button>
        </div>
        <label className="field-label">
          半径范围：{radiusKm} 公里
          <input
            type="range"
            aria-label="半径范围"
            min={5}
            max={200}
            step={5}
            value={radiusKm}
            onChange={(event) => setRadiusKm(Number(event.target.value))}
          />
        </label>
      </>}
      {mode === 'keyword' && <label className="field-label">
        国家 / 地区（可选）
        <input
          className="text-input"
          aria-label="国家或地区"
          value={country}
          onChange={(event) => setCountry(event.target.value)}
          placeholder="例如：Germany 或 DE"
        />
      </label>}
      <div className="field-label">
        寻找多少家？
        <ChoiceChips choices={countChoices} selected={[String(targetCount)]} onToggle={(value) => setTargetCount(Number(value))} />
      </div>
      {error && <div role="alert" className="plan-error">{error}</div>}
      <button type="button" className="generate-plan" disabled={!canStart} onClick={() => void start()}>
        {pending ? <LoaderCircle className="spin" /> : null} 开始采集
      </button>
      <small className="mode-note">{mode === 'keyword'
        ? '将打开可见浏览器在 Google 搜索该关键词，逐条访问企业官网并提取公开联系方式。'
        : mode === 'maps'
          ? '将打开可见浏览器在 Google 地图搜索该范围内的商家，并提取公开联系方式。'
          : '将打开可见浏览器把图片上传到 Google 以图搜图，访问匹配的企业官网并提取公开联系方式。'}</small>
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
