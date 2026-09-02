import { useLayoutEffect, useRef, useState } from 'react'
import { AlertTriangle, CheckCircle2, FileText, Image as ImageIcon, MapPin, ScanSearch, Table2 } from 'lucide-react'

import { cn } from '@/lib/utils'
import {
  formatProductEvidenceSource,
  productEvidenceQualityLabel,
  PRODUCT_EVIDENCE_OUTCOME_COPY,
  PRODUCT_EVIDENCE_TYPE_LABEL,
  type ProductEvidenceBlock,
  type ProductEvidenceObservation,
  type ProductEvidenceViewModel,
} from './product-evidence'

export interface ProductEvidencePanelProps {
  evidence: ProductEvidenceViewModel
  className?: string
  /** 证据区默认可用高度（px）。装不下的证据整条不显示，由末尾的展开入口补齐。 */
  maxContentHeight?: number
}

const evidenceIcons = {
  TEXT: FileText,
  TABLE: Table2,
  METADATA: ImageIcon,
  OCR: ScanSearch,
  VISION: ScanSearch,
} as const

/** 与列表的 gap-3 保持一致，测量时要把间距算进可用高度。 */
const EVIDENCE_ITEM_GAP = 12
const DEFAULT_CONTENT_HEIGHT = 420

function observationText(value: string | ProductEvidenceObservation | undefined): string | undefined {
  if (value === undefined) return undefined
  const observation = typeof value === 'string' ? { state: 'KNOWN' as const, text: value } : value
  if (observation.state !== 'KNOWN') return undefined
  return observation.text?.trim() ? observation.text : undefined
}

function blockText(block: ProductEvidenceBlock): string | undefined {
  // 图片引用的正文只是后端占位词，用户看图本身即可。
  if (block.evidenceType === 'METADATA') return undefined
  return observationText(block.originalText) ?? observationText(block.machineObservation)
}

/** 有正文或有图可看才算一条能展示的证据；读取失败与空内容不占位。 */
function isDisplayable(block: ProductEvidenceBlock): boolean {
  return blockText(block) !== undefined || Boolean(block.previewUrl)
}

function orderedBlocks(blocks: readonly ProductEvidenceBlock[]): readonly ProductEvidenceBlock[] {
  return blocks
    .filter(isDisplayable)
    .map((block, index) => ({ block, index }))
    .sort((left, right) => {
      const leftPage = left.block.source.pageNumber
      const rightPage = right.block.source.pageNumber
      if (leftPage === undefined && rightPage === undefined) return left.index - right.index
      if (leftPage === undefined) return 1
      if (rightPage === undefined) return -1
      return leftPage - rightPage || left.index - right.index
    })
    .map(({ block }) => block)
}

function evidenceTypeSummary(blocks: readonly ProductEvidenceBlock[]): string {
  const counts = blocks.reduce<Partial<Record<ProductEvidenceBlock['evidenceType'], number>>>((summary, block) => {
    summary[block.evidenceType] = (summary[block.evidenceType] ?? 0) + 1
    return summary
  }, {})

  return Object.entries(PRODUCT_EVIDENCE_TYPE_LABEL)
    .flatMap(([type, label]) => {
      const count = counts[type as ProductEvidenceBlock['evidenceType']] ?? 0
      return count > 0 ? [`${label} ${count}`] : []
    })
    .join(' · ')
}

/**
 * 按容器可用高度裁剪证据列表：每条要么完整显示，要么整条不显示，
 * 不做半截文字或省略号。显示与否用内联 display 直接控制，避免测量时读到 0 高度。
 */
function useEvidenceClamp(count: number, expanded: boolean, availableHeight: number) {
  const containerRef = useRef<HTMLUListElement | null>(null)
  const [visibleCount, setVisibleCount] = useState(count)

  useLayoutEffect(() => {
    const container = containerRef.current
    if (!container) return
    const measure = () => {
      const items = [...container.querySelectorAll<HTMLLIElement>('[data-evidence-item]')]
      for (const item of items) item.style.display = ''
      if (expanded) {
        setVisibleCount(count)
        return
      }
      let used = 0
      let visible = 0
      for (const item of items) {
        const next = visible === 0 ? item.offsetHeight : used + EVIDENCE_ITEM_GAP + item.offsetHeight
        if (visible > 0 && next > availableHeight) break
        used = next
        visible += 1
      }
      const clamped = Math.max(1, visible)
      for (const [index, item] of items.entries()) item.style.display = index < clamped ? '' : 'none'
      setVisibleCount(clamped)
    }
    measure()
    if (typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(measure)
    observer.observe(container)
    return () => observer.disconnect()
  }, [count, expanded, availableHeight])

  return { containerRef, visibleCount }
}

function EvidenceItem({ block }: { block: ProductEvidenceBlock }) {
  const Icon = evidenceIcons[block.evidenceType]
  const text = blockText(block)
  const qualityLabels = block.qualityFlags
    .map((flag) => productEvidenceQualityLabel(flag))
    .filter((label): label is string => label !== undefined)

  return (
    <li data-evidence-item className="rounded-lg border border-sand-200 bg-white p-4 shadow-card">
      <div className="flex flex-wrap items-center gap-2">
        <span className="flex h-7 w-7 items-center justify-center rounded-md bg-pine-50 text-pine-700">
          <Icon size={15} />
        </span>
        <span className="text-body-sm font-semibold text-sand-900">{PRODUCT_EVIDENCE_TYPE_LABEL[block.evidenceType]}</span>
        {qualityLabels.map((label) => (
          <span key={label} className="rounded-full bg-sand-100 px-2 py-0.5 text-[10px] text-sand-500">{label}</span>
        ))}
      </div>

      {text && <p className="mt-2 whitespace-pre-wrap text-body-sm leading-6 text-sand-800">{text}</p>}

      {block.previewUrl && (
        <EvidenceAssetPreview
          src={block.previewUrl}
          alt={`资料图片：${formatProductEvidenceSource(block.source)}`}
        />
      )}

      <div className="mt-3 flex flex-wrap items-center gap-x-2 gap-y-1 text-caption text-sand-500">
        <MapPin size={13} className="text-sand-400" />
        <span>{formatProductEvidenceSource(block.source)}</span>
      </div>
    </li>
  )
}

function EvidenceAssetPreview({ src, alt }: { src: string; alt: string }) {
  const [visible, setVisible] = useState(true)
  if (!visible) return null
  return (
    <img
      src={src}
      alt={alt}
      loading="lazy"
      referrerPolicy="no-referrer"
      onError={() => setVisible(false)}
      className="mt-3 max-h-72 w-full rounded-md border border-sand-200 bg-sand-50 object-contain"
    />
  )
}

export function ProductEvidencePanel({ evidence, className, maxContentHeight = DEFAULT_CONTENT_HEIGHT }: ProductEvidencePanelProps) {
  const outcome = PRODUCT_EVIDENCE_OUTCOME_COPY[evidence.outcome]
  const blocks = orderedBlocks(evidence.blocks)
  const typeSummary = evidenceTypeSummary(blocks)
  const [expanded, setExpanded] = useState(false)
  const { containerRef, visibleCount } = useEvidenceClamp(blocks.length, expanded, maxContentHeight)
  const hiddenCount = Math.max(0, blocks.length - visibleCount)

  return (
    <section
      aria-labelledby="product-evidence-title"
      className={cn('rounded-lg border border-sand-200 bg-sand-50/50 p-5 shadow-card', className)}
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 id="product-evidence-title" className="text-h3 text-sand-900">资料读取结果</h2>
          <p className="mt-1 text-caption text-sand-500">
            {evidence.fileName ? `来源文件：${evidence.fileName}` : '来源文件信息待补充'}
            {blocks.length > 0 ? ` · 共 ${blocks.length} 条内容 · ${typeSummary}` : ''}
          </p>
        </div>
        <div className={cn('rounded-lg border px-3 py-2', outcome.className)}>
          <div className="flex items-center gap-1.5 text-body-sm font-semibold">
            {evidence.outcome === 'UNUSABLE' ? <AlertTriangle size={15} /> : <CheckCircle2 size={15} />}
            <span>{outcome.label}</span>
          </div>
          <p className="mt-0.5 text-caption opacity-90">{outcome.description}</p>
        </div>
      </div>

      {evidence.unreadableItems.length > 0 && (
        <div className="mt-4 rounded-md border border-sand-200 bg-white/70 px-3 py-2 text-caption text-sand-600">
          <p className="font-medium text-sand-700">以下内容格式不支持，未能读取：</p>
          <ul className="mt-1 space-y-0.5">
            {evidence.unreadableItems.map((item) => (
              <li key={item.name}>{item.reason ? `${item.name} · ${item.reason}` : item.name}</li>
            ))}
          </ul>
        </div>
      )}

      {blocks.length > 0 ? (
        <div className="mt-4">
          <ul
            ref={containerRef}
            aria-label="资料内容"
            className="flex flex-col gap-3 overflow-hidden"
            style={expanded ? undefined : { maxHeight: maxContentHeight }}
          >
            {blocks.map((block) => <EvidenceItem key={block.id} block={block} />)}
          </ul>
          {(hiddenCount > 0 || expanded) && (
            <button
              type="button"
              aria-expanded={expanded}
              onClick={() => setExpanded((value) => !value)}
              className="mt-3 text-caption font-medium text-pine-700 hover:text-pine-600"
            >
              {expanded ? '收起' : `+${hiddenCount}`}
            </button>
          )}
        </div>
      ) : (
        <div className="mt-4 rounded-lg border border-dashed border-sand-300 px-4 py-8 text-center text-caption text-sand-500">
          这份资料暂时没有可展示的内容。
        </div>
      )}
    </section>
  )
}
