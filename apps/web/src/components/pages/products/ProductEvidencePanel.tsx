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

function overviewBlocks(blocks: readonly ProductEvidenceBlock[]): readonly ProductEvidenceBlock[] {
  const counts: Partial<Record<ProductEvidenceBlock['evidenceType'], number>> = {}
  return blocks.filter((block) => {
    const count = counts[block.evidenceType] ?? 0
    if (count >= 2) return false
    counts[block.evidenceType] = count + 1
    return true
  })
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

function EvidenceOverviewItem({ block }: { block: ProductEvidenceBlock }) {
  const Icon = evidenceIcons[block.evidenceType]
  const text = blockText(block)
  const qualityLabels = block.qualityFlags
    .map((flag) => productEvidenceQualityLabel(flag))
    .filter((label): label is string => label !== undefined)

  return (
    <li data-evidence-item className="flex h-48 min-h-0 flex-col overflow-hidden rounded-lg border border-sand-200 bg-white p-4 shadow-card">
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
          />
        ) : text ? (
          <p className="line-clamp-4 whitespace-pre-wrap text-body-sm leading-6 text-sand-800">{text}</p>
        ) : null}
      </div>
    </li>
  )
}

function EvidenceAssetPreview({ src, alt, className }: { src: string; alt: string; className?: string }) {
  const [visible, setVisible] = useState(true)
  if (!visible) return null
  return (
    <img
      src={src}
      alt={alt}
      loading="lazy"
      referrerPolicy="no-referrer"
      onError={() => setVisible(false)}
      className={cn('mt-3 max-h-72 w-full rounded-md border border-sand-200 bg-sand-50 object-contain', className)}
    />
  )
}

export function ProductEvidencePanel({ evidence, className }: ProductEvidencePanelProps) {
  const outcome = PRODUCT_EVIDENCE_OUTCOME_COPY[evidence.outcome]
  const blocks = orderedBlocks(evidence.blocks)
  const overview = overviewBlocks(blocks)
  const typeSummary = evidenceTypeSummary(blocks)
  const [expanded, setExpanded] = useState(false)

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
            {(expanded ? blocks : overview).map((block) => (
              expanded ? <EvidenceItem key={block.id} block={block} /> : <EvidenceOverviewItem key={block.id} block={block} />
            ))}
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
    </section>
  )
}
