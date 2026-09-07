import { useMemo, useState } from 'react'
import { AlertCircle, CheckCircle2, FileText, Loader2 } from 'lucide-react'
import type { KnowledgeEntryView, ProductFileView } from '@aivoya/contracts/products'
import { cn } from '@/lib/utils'
import { DIMENSIONS, type DimensionKey } from './data'

const DIMENSION_BY_CANONICAL: Record<KnowledgeEntryView['dimension'], DimensionKey> = {
  FACTS: 'facts',
  ADVANTAGES: 'advantages',
  BENEFITS: 'benefits',
  ROLES: 'roles',
  SCENARIOS: 'scenarios',
  LIMITS: 'limits',
  CREDIBILITY: 'credibility',
}

const ORIGIN_LABEL: Record<KnowledgeEntryView['currentVersion']['origin'], string> = {
  AI_EXTRACTED: 'AI 解析',
  HUMAN_REVISED: '人工修订',
  ROLLBACK: '回滚版本',
}

interface CanonicalKnowledgePanelProps {
  readonly entries: readonly KnowledgeEntryView[]
  readonly files: readonly ProductFileView[]
  readonly loading?: boolean
  readonly error?: string
  readonly onRetry?: () => void
}

/** Read-only presentation of canonical PostgreSQL Knowledge and its source evidence. */
export function CanonicalKnowledgePanel({
  entries,
  files,
  loading = false,
  error = '',
  onRetry,
}: CanonicalKnowledgePanelProps) {
  const [active, setActive] = useState<DimensionKey | null>(null)
  const fileNames = useMemo(() => new Map(files.map((file) => [file.id, file.originalName])), [files])
  const grouped = useMemo(() => {
    const result = Object.fromEntries(DIMENSIONS.map(({ key }) => [key, [] as KnowledgeEntryView[]])) as Record<DimensionKey, KnowledgeEntryView[]>
    for (const entry of entries) result[DIMENSION_BY_CANONICAL[entry.dimension]].push(entry)
    return result
  }, [entries])
  const activeDimension = active ?? DIMENSIONS.find(({ key }) => grouped[key].length > 0)?.key ?? 'facts'
  const activeEntries = grouped[activeDimension]

  return (
    <section className="rounded-lg border border-sand-200 bg-white p-5 shadow-card">
      <div className="mb-4 flex items-start justify-between gap-3">
        <div>
          <h2 className="text-h3 text-sand-900">已解析 Knowledge</h2>
          <p className="mt-1 text-caption text-sand-500">仅展示当前产品在 canonical PostgreSQL 中的真实知识与证据。</p>
        </div>
        {loading && <Loader2 size={17} className="mt-1 animate-spin text-pine-600" aria-label="正在读取 Knowledge" />}
      </div>

      {error && (
        <div role="alert" className="mb-4 flex items-center justify-between gap-3 rounded-md border border-red-200 bg-red-50 px-3 py-2 text-caption text-red-700">
          <span className="inline-flex items-center gap-1.5"><AlertCircle size={14} />{error}</span>
          {onRetry && <button type="button" className="font-medium underline" onClick={onRetry}>重试</button>}
        </div>
      )}

      {loading ? (
        <div className="rounded-md border border-dashed border-sand-300 p-8 text-center text-caption text-sand-500">正在读取已持久化知识…</div>
      ) : entries.length === 0 ? (
        <div className="rounded-md border border-dashed border-sand-300 p-8 text-center text-caption text-sand-500">
          <p className="font-medium text-sand-700">暂无已持久化知识</p>
          <p className="mt-1">解析任务完成后，真实 Knowledge 会显示在这里。</p>
        </div>
      ) : (
        <div className="flex flex-col gap-4 lg:flex-row lg:items-start">
          <nav className="shrink-0 rounded-lg border border-sand-200 bg-white p-2 lg:w-[200px]" aria-label="Knowledge 维度">
            <p className="px-2.5 pb-1.5 pt-1 text-micro-upper text-sand-400">七维价值结构</p>
            <ul className="flex gap-0.5 overflow-x-auto lg:flex-col lg:overflow-visible">
              {DIMENSIONS.map((dimension) => {
                const count = grouped[dimension.key].length
                const selected = activeDimension === dimension.key
                return (
                  <li key={dimension.key} className="shrink-0">
                    <button
                      type="button"
                      onClick={() => setActive(dimension.key)}
                      className={cn(
                        'flex w-full items-center gap-2 rounded-md px-2.5 py-2 text-left text-body-sm transition-colors',
                        selected ? 'bg-pine-50 font-semibold text-pine-800' : 'text-sand-600 hover:bg-sand-100 hover:text-sand-800',
                      )}
                    >
                      <span className={cn('h-1.5 w-1.5 shrink-0 rounded-full', count > 0 ? 'bg-success' : 'bg-sand-300')} />
                      <span className="min-w-0 flex-1 truncate">{dimension.label}</span>
                      <span className="shrink-0 rounded-full bg-sand-100 px-1.5 py-px font-mono text-[10px] text-sand-500">{count}</span>
                    </button>
                  </li>
                )
              })}
            </ul>
          </nav>

          <div className="min-w-0 flex-1">
            <p className="mb-3 text-caption text-sand-600">
              <span className="font-semibold text-sand-800">{DIMENSIONS.find(({ key }) => key === activeDimension)?.label}</span>
              {' '}· {activeEntries.length} 条知识 · 当前版本均有证据链
            </p>
            {activeEntries.length === 0 ? (
              <div className="rounded-md border border-dashed border-sand-300 p-8 text-center text-caption text-sand-500">该维度暂无已持久化知识。</div>
            ) : (
              <ul className="flex max-h-[720px] flex-col gap-3 overflow-y-auto pr-1">
                {activeEntries.map((entry) => (
                  <KnowledgeEntryCard key={entry.id} entry={entry} fileNames={fileNames} />
                ))}
              </ul>
            )}
          </div>
        </div>
      )}
    </section>
  )
}

function KnowledgeEntryCard({
  entry,
  fileNames,
}: {
  readonly entry: KnowledgeEntryView
  readonly fileNames: ReadonlyMap<string, string>
}) {
  const version = entry.currentVersion
  return (
    <li className="rounded-lg border border-sand-200 bg-white p-4 shadow-card">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h3 className="text-body-sm font-semibold text-sand-900">{version.title}</h3>
          <p className="mt-1 text-body text-sand-700">{version.body}</p>
        </div>
        <span className="shrink-0 rounded-full bg-success-bg px-2 py-0.5 font-mono text-[11px] font-medium text-success">{version.confidence}%</span>
      </div>
      <div className="mt-3 flex flex-wrap items-center gap-2 text-caption text-sand-500">
        <span className="inline-flex items-center gap-1"><CheckCircle2 size={12} className="text-success" />{ORIGIN_LABEL[version.origin]}</span>
        <span>·</span>
        <span>{version.evidence.length} 条证据</span>
      </div>
      <ul className="mt-3 space-y-2">
        {version.evidence.map((evidence) => (
          <li key={evidence.id} className="rounded-md border border-sand-200 bg-sand-50 px-3 py-2">
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-caption text-sand-600">
              <span className="inline-flex items-center gap-1 font-medium text-sand-800"><FileText size={12} />{fileNames.get(evidence.productFileId) ?? '关联资料不可见'}</span>
              <span>{formatLocator(evidence.locator)}</span>
              <span>· 证据置信度 {evidence.confidence}%</span>
            </div>
            <p className="mt-1 text-caption leading-5 text-sand-700">{evidence.excerpt}</p>
          </li>
        ))}
      </ul>
    </li>
  )
}

function formatLocator(locator: KnowledgeEntryView['currentVersion']['evidence'][number]['locator']): string {
  switch (locator.type) {
    case 'PAGE': return `第 ${locator.pageNumber} 页`
    case 'PARAGRAPH': return `第 ${locator.paragraphNumber} 段`
    case 'TABLE': return `第 ${locator.tableNumber} 个表格`
    case 'TEXT_RANGE': return `文本 ${locator.startOffset}-${locator.endOffset}`
    case 'TIME_RANGE': return `${locator.startMs}-${locator.endMs}ms`
    case 'SHEET_CELL': return `${locator.sheetName} ${locator.cellRange}`
    case 'SLIDE': return `第 ${locator.slideNumber} 张幻灯片`
    case 'WHOLE_FILE': return '全文'
    case 'ARCHIVE_ENTRY': return `ZIP：${locator.path} · ${formatLocator(locator.locator)}`
  }
}
