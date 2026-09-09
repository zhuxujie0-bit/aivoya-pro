import { useMemo, useState } from 'react'
import { AlertCircle, CheckCircle2, FileText, Loader2 } from 'lucide-react'
import type { KnowledgeEntryView, ProductFileView } from '@aivoya/contracts/products'
import { useLanguage } from '@/i18n/LanguageProvider'
import { cn } from '@/lib/utils'
import { DIMENSIONS, VISIBLE_DIMENSIONS, type DimensionKey } from './data'

const DIMENSION_BY_CANONICAL: Record<KnowledgeEntryView['dimension'], DimensionKey> = {
  FACTS: 'facts',
  ADVANTAGES: 'advantages',
  BENEFITS: 'benefits',
  ROLES: 'roles',
  SCENARIOS: 'scenarios',
  LIMITS: 'limits',
  CREDIBILITY: 'credibility',
}

const ORIGIN_LABEL_KEY: Record<KnowledgeEntryView['currentVersion']['origin'], string> = {
  AI_EXTRACTED: 'products.originAiExtracted',
  HUMAN_REVISED: 'products.originHumanRevised',
  ROLLBACK: 'products.originRollback',
}

type Translator = ReturnType<typeof useLanguage>['t']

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
  const { t } = useLanguage()
  const [active, setActive] = useState<DimensionKey | null>(null)
  const fileNames = useMemo(() => new Map(files.map((file) => [file.id, file.originalName])), [files])
  const grouped = useMemo(() => {
    const result = Object.fromEntries(DIMENSIONS.map(({ key }) => [key, [] as KnowledgeEntryView[]])) as Record<DimensionKey, KnowledgeEntryView[]>
    for (const entry of entries) result[DIMENSION_BY_CANONICAL[entry.dimension]].push(entry)
    return result
  }, [entries])
  const activeDimension = active ?? VISIBLE_DIMENSIONS.find(({ key }) => grouped[key].length > 0)?.key ?? VISIBLE_DIMENSIONS[0]!.key
  const activeEntries = grouped[activeDimension]

  return (
    <section className="rounded-lg border border-sand-200 bg-white p-5 shadow-card">
      <div className="mb-4 flex items-start justify-between gap-3">
        <div>
          <h2 className="text-h3 text-sand-900">{t('products.parsedKnowledge')}</h2>
          <p className="mt-1 text-caption text-sand-500">{t('products.canonicalKnowledgeDescription')}</p>
        </div>
        {loading && <Loader2 size={17} className="mt-1 animate-spin text-pine-600" aria-label={t('products.loadingKnowledgeAria')} />}
      </div>

      {error && (
        <div role="alert" className="mb-4 flex items-center justify-between gap-3 rounded-md border border-red-200 bg-red-50 px-3 py-2 text-caption text-red-700">
          <span className="inline-flex items-center gap-1.5"><AlertCircle size={14} />{error}</span>
          {onRetry && <button type="button" className="font-medium underline" onClick={onRetry}>{t('products.retry')}</button>}
        </div>
      )}

      {loading ? (
        <div className="rounded-md border border-dashed border-sand-300 p-8 text-center text-caption text-sand-500">{t('products.loadingPersistedKnowledge')}</div>
      ) : entries.length === 0 ? (
        <div className="rounded-md border border-dashed border-sand-300 p-8 text-center text-caption text-sand-500">
          <p className="font-medium text-sand-700">{t('products.noPersistedKnowledge')}</p>
          <p className="mt-1">{t('products.persistedKnowledgeHint')}</p>
        </div>
      ) : (
        <div className="flex flex-col gap-4 lg:flex-row lg:items-start">
          <nav className="shrink-0 rounded-lg border border-sand-200 bg-white p-2 lg:w-[200px]" aria-label={t('products.knowledgeDimensionsAria')}>
            <p className="px-2.5 pb-1.5 pt-1 text-micro-upper text-sand-400">{t('products.sevenDimensionValueStructure')}</p>
            <ul className="flex gap-0.5 overflow-x-auto lg:flex-col lg:overflow-visible">
              {VISIBLE_DIMENSIONS.map((dimension) => {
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
                      <span className="min-w-0 flex-1 truncate">{t(dimension.key === 'credibility' ? 'products.knowledgeDimensionCredibility' : `products.dimension.${dimension.key}`)}</span>
                      <span className="shrink-0 rounded-full bg-sand-100 px-1.5 py-px font-mono text-[10px] text-sand-500">{count}</span>
                    </button>
                  </li>
                )
              })}
            </ul>
          </nav>

          <div className="min-w-0 flex-1">
            <p className="mb-3 text-caption text-sand-600">
              <span className="font-semibold text-sand-800">{t(activeDimension === 'credibility' ? 'products.knowledgeDimensionCredibility' : `products.dimension.${activeDimension}`)}</span>
              {t(activeEntries.length === 1 ? 'products.canonicalKnowledgeSummaryOne' : 'products.canonicalKnowledgeSummaryMany', { count: activeEntries.length })}
            </p>
            {activeEntries.length === 0 ? (
              <div className="rounded-md border border-dashed border-sand-300 p-8 text-center text-caption text-sand-500">{t('products.canonicalDimensionEmpty')}</div>
            ) : (
              <ul data-lenis-prevent className="flex max-h-[720px] flex-col gap-3 overflow-y-auto pr-1">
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
  const { t } = useLanguage()
  const version = entry.currentVersion
  const originLabel = Object.prototype.hasOwnProperty.call(ORIGIN_LABEL_KEY, version.origin)
    ? t(ORIGIN_LABEL_KEY[version.origin])
    : String(version.origin)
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
        <span className="inline-flex items-center gap-1"><CheckCircle2 size={12} className="text-success" />{originLabel}</span>
        <span>·</span>
        <span>{t(version.evidence.length === 1 ? 'products.evidenceCountOne' : 'products.evidenceCountMany', { count: version.evidence.length })}</span>
      </div>
      <ul className="mt-3 space-y-2">
        {version.evidence.map((evidence) => (
          <li key={evidence.id} className="rounded-md border border-sand-200 bg-sand-50 px-3 py-2">
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-caption text-sand-600">
              <span className="inline-flex items-center gap-1 font-medium text-sand-800"><FileText size={12} />{fileNames.get(evidence.productFileId) ?? t('products.linkedMaterialUnavailable')}</span>
              <span>{formatLocator(evidence.locator, t)}</span>
              <span>{t('products.evidenceConfidence', { value: evidence.confidence })}</span>
            </div>
            <p className="mt-1 text-caption leading-5 text-sand-700">{evidence.excerpt}</p>
          </li>
        ))}
      </ul>
    </li>
  )
}

function formatLocator(locator: KnowledgeEntryView['currentVersion']['evidence'][number]['locator'], t: Translator): string {
  switch (locator.type) {
    case 'PAGE': return t('products.locatorPage', { value: locator.pageNumber })
    case 'PARAGRAPH': return t('products.locatorParagraph', { value: locator.paragraphNumber })
    case 'TABLE': return t('products.locatorTable', { value: locator.tableNumber })
    case 'TEXT_RANGE': return t('products.locatorTextRange', { start: locator.startOffset, end: locator.endOffset })
    case 'TIME_RANGE': return `${locator.startMs}-${locator.endMs}ms`
    case 'SHEET_CELL': return `${locator.sheetName} ${locator.cellRange}`
    case 'SLIDE': return t('products.locatorSlide', { value: locator.slideNumber })
    case 'WHOLE_FILE': return t('products.locatorWholeFile')
    case 'ARCHIVE_ENTRY': return t('products.locatorArchiveEntry', { path: locator.path, locator: formatLocator(locator.locator, t) })
  }
}
