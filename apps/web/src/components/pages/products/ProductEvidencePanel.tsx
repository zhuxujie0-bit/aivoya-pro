import { useState } from 'react'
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
}

const evidenceIcons = {
  TEXT: FileText,
  TABLE: Table2,
  METADATA: ImageIcon,
  OCR: ScanSearch,
  VISION: ScanSearch,
} as const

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

type OverviewEntry =
  | { kind: 'block'; order: number; block: ProductEvidenceBlock }
  | { kind: 'assetGroup'; order: number; key: string; blocks: readonly ProductEvidenceBlock[] }

/**
 * 概览条目：同一图片资产（assetKey 相同）的缩略图/图中文字/视觉观察合成一张组合卡，
 * 再按图片、TEXT、TABLE 三个桶做 max-min 水位填充，最多展示 9 格。整体沿用页序。
 */
function overviewEntries(blocks: readonly ProductEvidenceBlock[]): readonly OverviewEntry[] {
  const TARGET = 9
  const groups = new Map<string, { order: number; blocks: ProductEvidenceBlock[] }>()
  const imageSingles: OverviewEntry[] = []
  const textEntries: OverviewEntry[] = []
  const tableEntries: OverviewEntry[] = []
  blocks.forEach((block, order) => {
    if (block.assetKey) {
      const group = groups.get(block.assetKey)
      if (group) group.blocks.push(block)
      else groups.set(block.assetKey, { order, blocks: [block] })
      return
    }
    const entry = { kind: 'block' as const, order, block }
    if (block.evidenceType === 'TEXT') textEntries.push(entry)
    else if (block.evidenceType === 'TABLE') tableEntries.push(entry)
    else imageSingles.push(entry)
  })
  const assetEntries: OverviewEntry[] = [...groups.entries()]
    .filter(([, group]) => group.blocks.some((block) => block.previewUrl || blockText(block)))
    .map(([key, group]) => ({ kind: 'assetGroup', order: group.order, key, blocks: group.blocks }))
  const buckets = [
    [...assetEntries, ...imageSingles].sort((left, right) => left.order - right.order),
    textEntries,
    tableEntries,
  ]
  const totalEntries = buckets.reduce((total, bucket) => total + bucket.length, 0)
  const selected: OverviewEntry[] = []

  for (let cap = 1; selected.length < TARGET && selected.length < totalEntries; cap += 1) {
    for (const bucket of buckets) {
      if (selected.length >= TARGET) break
      const entry = bucket[cap - 1]
      if (entry) selected.push(entry)
    }
  }

  return selected.sort((left, right) => left.order - right.order)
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

function EvidenceItem({ block, onZoom }: { block: ProductEvidenceBlock; onZoom?: (src: string) => void }) {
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
          onZoom={onZoom}
        />
      )}

      <div className="mt-3 flex flex-wrap items-center gap-x-2 gap-y-1 text-caption text-sand-500">
        <MapPin size={13} className="text-sand-400" />
        <span>{formatProductEvidenceSource(block.source)}</span>
      </div>
    </li>
  )
}

function EvidenceOverviewItem({ block, onZoom }: { block: ProductEvidenceBlock; onZoom?: (src: string) => void }) {
  const Icon = evidenceIcons[block.evidenceType]
  const text = blockText(block)
  const qualityLabels = block.qualityFlags
    .map((flag) => productEvidenceQualityLabel(flag))
    .filter((label): label is string => label !== undefined)

  return (
    <li data-evidence-item className="flex h-56 min-h-0 flex-col overflow-hidden rounded-lg border border-sand-200 bg-white p-4 shadow-card">
      <div className="flex shrink-0 items-center gap-2">
        <span className="flex h-7 w-7 items-center justify-center rounded-md bg-pine-50 text-pine-700">
          <Icon size={15} />
        </span>
        <span className="text-body-sm font-semibold text-sand-900">{PRODUCT_EVIDENCE_TYPE_LABEL[block.evidenceType]}</span>
        {qualityLabels.map((label) => (
          <span key={label} className="rounded-full bg-sand-100 px-2 py-0.5 text-[10px] text-sand-500">{label}</span>
        ))}
        {block.source.pageNumber !== undefined && (
          <span className="ml-auto text-caption text-sand-500">第 {block.source.pageNumber} 页</span>
        )}
      </div>

      <div className="mt-3 min-h-0 flex-1 overflow-hidden">
        {block.previewUrl ? (
          <EvidenceAssetPreview
            src={block.previewUrl}
            alt={`资料图片：${formatProductEvidenceSource(block.source)}`}
            className="mt-0 h-full w-full rounded-md border border-sand-200 bg-sand-50 object-cover"
            onZoom={onZoom}
          />
        ) : text ? (
          <p className="line-clamp-4 whitespace-pre-wrap text-body-sm leading-6 text-sand-800">{text}</p>
        ) : null}
      </div>
    </li>
  )
}

/** 图片组合卡：上半是图片本体，下半是它的图中文字与视觉解读——信息与载体不再分离。 */
function EvidenceAssetGroupCard({ blocks, onZoom }: { blocks: readonly ProductEvidenceBlock[]; onZoom?: (src: string) => void }) {
  const previewUrl = blocks.find((block) => block.previewUrl)?.previewUrl
  const source = blocks.find((block) => block.source.pageNumber !== undefined)?.source ?? blocks[0]!.source
  const ocrText = blocks.filter((b) => b.evidenceType === 'OCR').map(blockText).find((t) => t)
  const visionText = blocks.filter((b) => b.evidenceType === 'VISION').map(blockText).find((t) => t)

  return (
    <li data-evidence-item className="flex h-56 min-h-0 flex-col overflow-hidden rounded-lg border border-sand-200 bg-white p-4 shadow-card">
      <div className="flex shrink-0 items-center gap-2">
        <span className="flex h-7 w-7 items-center justify-center rounded-md bg-pine-50 text-pine-700">
          <ImageIcon size={15} />
        </span>
        <span className="text-body-sm font-semibold text-sand-900">图片</span>
        {source.pageNumber !== undefined && (
          <span className="ml-auto text-caption text-sand-500">第 {source.pageNumber} 页</span>
        )}
      </div>
      {previewUrl && (
        <div className="mt-2 min-h-0 flex-[3] overflow-hidden">
          <EvidenceAssetPreview
            src={previewUrl}
            alt={`资料图片：${formatProductEvidenceSource(source)}`}
            className="mt-0 h-full w-full rounded-md border border-sand-200 bg-sand-50 object-cover"
            onZoom={onZoom}
          />
        </div>
      )}
      <div className="mt-2 min-h-0 flex-1 overflow-hidden text-body-sm leading-5 text-sand-800">
        {ocrText && <p className="line-clamp-2">图中文字：{ocrText}</p>}
        {visionText && <p className="line-clamp-2 text-sand-600">{visionText}</p>}
      </div>
    </li>
  )
}

function EvidenceAssetPreview({ src, alt, className, onZoom }: { src: string; alt: string; className?: string; onZoom?: (src: string) => void }) {
  const [visible, setVisible] = useState(true)
  if (!visible) return null
  return (
    <img
      src={src}
      alt={alt}
      loading="lazy"
      referrerPolicy="no-referrer"
      onClick={onZoom ? () => onZoom(src) : undefined}
      onError={() => setVisible(false)}
      className={cn('mt-3 max-h-72 w-full cursor-zoom-in rounded-md border border-sand-200 bg-sand-50 object-contain', className)}
    />
  )
}

export function ProductEvidencePanel({ evidence, className }: ProductEvidencePanelProps) {
  const outcome = PRODUCT_EVIDENCE_OUTCOME_COPY[evidence.outcome]
  const blocks = orderedBlocks(evidence.blocks)
  const overview = overviewEntries(blocks)
  const typeSummary = evidenceTypeSummary(blocks)
  const [expanded, setExpanded] = useState(false)
  const [lightboxSrc, setLightboxSrc] = useState<string | null>(null)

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
          <ul aria-label="资料内容" className={cn(expanded ? 'flex flex-col gap-3' : 'grid grid-cols-2 xl:grid-cols-3 gap-3')}>
            {expanded
              ? blocks.map((block) => <EvidenceItem key={block.id} block={block} onZoom={setLightboxSrc} />)
              : overview.map((entry) => entry.kind === 'assetGroup'
                ? <EvidenceAssetGroupCard key={entry.key} blocks={entry.blocks} onZoom={setLightboxSrc} />
                : <EvidenceOverviewItem key={entry.block.id} block={entry.block} onZoom={setLightboxSrc} />)}
          </ul>
          {(overview.length < blocks.length || expanded) && (
            <button
              type="button"
              aria-expanded={expanded}
              onClick={() => setExpanded((value) => !value)}
              className="mt-3 text-caption font-medium text-pine-700 hover:text-pine-600"
            >
              {expanded ? '收起' : `查看全部 ${blocks.length} 条`}
            </button>
          )}
        </div>
      ) : (
        <div className="mt-4 rounded-lg border border-dashed border-sand-300 px-4 py-8 text-center text-caption text-sand-500">
          这份资料暂时没有可展示的内容。
        </div>
      )}
      {lightboxSrc && (
        <div
          role="dialog"
          aria-label="图片预览"
          className="fixed inset-0 z-50 flex cursor-zoom-out items-center justify-center bg-black/70"
          onClick={() => setLightboxSrc(null)}
          onKeyDown={(event) => event.key === 'Escape' && setLightboxSrc(null)}
          tabIndex={-1}
        >
          <img src={lightboxSrc} alt="图片预览" className="max-h-[85vh] max-w-[90vw] rounded-md object-contain" />
        </div>
      )}
    </section>
  )
}
