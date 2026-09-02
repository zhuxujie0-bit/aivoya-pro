import { AlertTriangle, Bot, CheckCircle2, FileText, MapPin, ScanSearch, Table2 } from 'lucide-react'

import { cn } from '@/lib/utils'
import {
  formatProductEvidenceSource,
  PRODUCT_EVIDENCE_OUTCOME_COPY,
  PRODUCT_EVIDENCE_TYPE_LABEL,
  type ProductEvidenceBlock,
  type ProductEvidenceObservation,
  type ProductEvidenceValueState,
  type ProductEvidenceViewModel,
} from './product-evidence'

export interface ProductEvidencePanelProps {
  evidence: ProductEvidenceViewModel
  className?: string
}

const observationStateCopy: Readonly<Record<ProductEvidenceValueState, string>> = {
  KNOWN: '已提取',
  UNKNOWN: '未知（未提取到可判断内容）',
  FAILED: '提取失败',
}

const evidenceIcons = {
  TEXT: FileText,
  TABLE: Table2,
  METADATA: MapPin,
  OCR: ScanSearch,
  VISION: ScanSearch,
} as const

function Observation({ label, value }: { label: string; value: string | ProductEvidenceObservation }) {
  const observation = typeof value === 'string' ? { state: 'KNOWN' as const, text: value } : value
  return (
    <div className="rounded-md border border-sand-200 bg-sand-50/70 px-3 py-2">
      <div className="flex items-center gap-2 text-caption font-medium text-sand-600">
        <span>{label}</span>
        {observation.state !== 'KNOWN' && (
          <span className="rounded-full bg-sand-200 px-1.5 py-px text-[10px] text-sand-600">
            {observationStateCopy[observation.state]}
          </span>
        )}
      </div>
      {observation.text && <p className="mt-1 text-body-sm leading-6 text-sand-800">{observation.text}</p>}
      {observation.state === 'UNKNOWN' && !observation.text && (
        <p className="mt-1 text-body-sm text-sand-500">{observationStateCopy.UNKNOWN}</p>
      )}
      {observation.state === 'FAILED' && !observation.text && (
        <p className="mt-1 text-body-sm text-danger">{observationStateCopy.FAILED}</p>
      )}
    </div>
  )
}

function EvidenceBlock({ block }: { block: ProductEvidenceBlock }) {
  const Icon = evidenceIcons[block.evidenceType]
  const machine = block.evidenceType === 'OCR' || block.evidenceType === 'VISION'

  return (
    <li className="rounded-lg border border-sand-200 bg-white p-4 shadow-card">
      <div className="flex flex-wrap items-center gap-2">
        <span className="flex h-7 w-7 items-center justify-center rounded-md bg-pine-50 text-pine-700">
          <Icon size={15} />
        </span>
        <span className="text-body-sm font-semibold text-sand-900">
          {block.evidenceType} · {PRODUCT_EVIDENCE_TYPE_LABEL[block.evidenceType]}
        </span>
        <span className="rounded-full bg-sand-100 px-2 py-0.5 font-mono text-[10px] text-sand-500">硬证据</span>
        {machine && (
          <>
            <span className="inline-flex items-center gap-1 rounded-full bg-info-bg px-2 py-0.5 text-[10px] font-medium text-info">
              <Bot size={11} /> 机器提取
            </span>
            <span className="rounded-full bg-warning-bg px-2 py-0.5 text-[10px] font-medium text-warning">未经人工核验</span>
          </>
        )}
      </div>

      <div className="mt-3 grid gap-2 md:grid-cols-2">
        {block.originalText !== undefined && <Observation label="原文" value={block.originalText} />}
        {block.machineObservation !== undefined && <Observation label="机器观察" value={block.machineObservation} />}
      </div>

      <div className="mt-3 flex flex-wrap items-center gap-x-2 gap-y-1 text-caption text-sand-500">
        <MapPin size={13} className="text-sand-400" />
        <span>{formatProductEvidenceSource(block.source)}</span>
      </div>
      {block.qualityFlags.length > 0 && (
        <div className="mt-2 flex flex-wrap items-center gap-1.5">
          <span className="text-[10px] font-medium uppercase tracking-[0.12em] text-sand-400">质量标记</span>
          {block.qualityFlags.map((flag) => (
            <span key={flag} className="rounded bg-amber-50 px-1.5 py-0.5 font-mono text-[10px] text-amber-700">
              {flag}
            </span>
          ))}
        </div>
      )}
    </li>
  )
}

export function ProductEvidencePanel({ evidence, className }: ProductEvidencePanelProps) {
  const outcome = PRODUCT_EVIDENCE_OUTCOME_COPY[evidence.outcome]
  const hasQualityFlags = evidence.qualityFlags.length > 0

  return (
    <section
      aria-labelledby="product-evidence-title"
      className={cn('rounded-lg border border-sand-200 bg-sand-50/50 p-5 shadow-card', className)}
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="text-micro-upper text-sand-400">Product Evidence V2</p>
          <h2 id="product-evidence-title" className="mt-1 text-h3 text-sand-900">产品硬证据</h2>
          <p className="mt-1 text-caption text-sand-500">
            {evidence.fileName ? `来源文件：${evidence.fileName}` : '来源文件信息待补充'} · 仅展示已落盘的证据快照
          </p>
        </div>
        <div className={cn('rounded-lg border px-3 py-2', outcome.className)}>
          <div className="flex items-center gap-1.5 text-body-sm font-semibold">
            {evidence.outcome === 'COMPLETE' ? <CheckCircle2 size={15} /> : <AlertTriangle size={15} />}
            <span>{outcome.label}</span>
          </div>
          <p className="mt-0.5 text-caption opacity-90">{outcome.description}</p>
        </div>
      </div>

      {(hasQualityFlags || evidence.outcome === 'NEEDS_REVIEW') && (
        <div className="mt-4 rounded-md border border-warning/25 bg-warning-bg/60 px-3 py-2 text-caption text-warning">
          <span className="font-medium">质量提示：</span>
          {hasQualityFlags ? evidence.qualityFlags.join(' · ') : '请人工复核证据内容后再用于对外表达。'}
        </div>
      )}

      {evidence.blocks.length > 0 ? (
        <ul className="mt-4 flex flex-col gap-3" aria-label="硬证据块">
          {evidence.blocks.map((block) => <EvidenceBlock key={block.id} block={block} />)}
        </ul>
      ) : (
        <div className="mt-4 rounded-lg border border-dashed border-sand-300 px-4 py-8 text-center text-caption text-sand-500">
          当前没有可展示的硬证据块。
        </div>
      )}
    </section>
  )
}
