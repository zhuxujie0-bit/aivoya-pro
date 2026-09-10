import { FileSearch, RefreshCw } from 'lucide-react'
import { SectionCard } from '@/components/shared'
import { Button } from '@/components/ui/button'
import { useLanguage } from '@/i18n/LanguageProvider'
import type { BuyerReportStatement, LeadBuyerReport } from '@/lib/search-leads/buyer-report'
import type { useLeadBuyerReport } from './use-lead-buyer-report'

export function LeadBuyerReportPanel({ state }: { state: ReturnType<typeof useLeadBuyerReport> }) {
  const { t, date } = useLanguage()
  const report = state.data?.report
  return <SectionCard title={t('buyer-report.title')} description={t('buyer-report.description')} actions={
    <Button type="button" disabled={state.loading || state.generating} onClick={() => void state.generate()} className="bg-pine-800 text-white hover:bg-pine-700">
      {state.generating ? <RefreshCw size={14} className="animate-spin" /> : <FileSearch size={14} />}
      {t(state.generating ? 'buyer-report.generating' : report ? 'buyer-report.update' : 'buyer-report.generate')}
    </Button>
  } contentClassName="p-4">
    <p className="mb-3 text-caption text-sand-500">{t('buyer-report.credits')}</p>
    {state.error && <p role="alert" className="mb-3 text-body-sm text-sand-700">{t('buyer-report.failed')}</p>}
    {state.loading ? <p role="status">{t('buyer-report.loading')}</p> : !report ? <p className="text-body-sm text-sand-600">{t('buyer-report.empty')}</p> : <>
      <div className="mb-4 flex flex-wrap gap-2">{report.sources.map(source => <span key={source.capability} className="rounded-md bg-sand-100 px-2 py-1 text-caption text-sand-700">
        {t(`buyer-report.source.${source.capability}`)} · {t(`buyer-report.status.${source.status}`)}
      </span>)}</div>
      <div className="mb-4 grid gap-3 sm:grid-cols-3">
        {(['employees', 'revenue', 'shipments'] as const).map(label => <div key={label} className="rounded-lg border border-sand-200 bg-sand-50 p-3">
          <p className="text-caption text-sand-600">{t(`buyer-report.fact.${label}`)}</p>
          <p className="mt-1 break-words text-body font-semibold text-pine-900">{report.facts.find(fact => fact.label === label)?.value ?? t('buyer-report.unknown')}</p>
        </div>)}
      </div>
      {report.analysis ? <div className="space-y-4">
        <ReportStatement statement={report.analysis.summary} report={report} />
        <div><h4 className="mb-2 text-body-sm font-semibold text-sand-900">{t('buyer-report.signals')}</h4>
          {report.analysis.purchaseSignals.length ? <div className="space-y-3">{report.analysis.purchaseSignals.map((statement, index) => <ReportStatement key={index} statement={statement} report={report} />)}</div> : <p className="text-body-sm text-sand-600">{t('buyer-report.noSignals')}</p>}
        </div>
        {report.analysis.suggestedApproach && <div><h4 className="mb-2 text-body-sm font-semibold text-sand-900">{t('buyer-report.approach')}</h4><ReportStatement statement={report.analysis.suggestedApproach} report={report} /></div>}
      </div> : <p className="text-body-sm text-sand-600">{t('buyer-report.analysisUnavailable')}</p>}
      <p className="mt-4 text-caption text-sand-500">{t('buyer-report.updated', { date: date(new Date(report.generatedAt), { dateStyle: 'medium', timeStyle: 'short' }) })}</p>
    </>}
  </SectionCard>
}

function ReportStatement({ statement, report }: { statement: BuyerReportStatement; report: LeadBuyerReport }) {
  const { t, locale } = useLanguage()
  const evidence = report.facts.filter(fact => statement.evidenceIds.includes(fact.id))
  return <div>
    <p className="whitespace-pre-line break-words text-body-sm leading-relaxed text-sand-800">{statement[locale]}</p>
    <details className="mt-1 text-caption text-sand-500">
      <summary className="cursor-pointer hover:text-pine-700">{t('buyer-report.evidence', { count: evidence.length })}</summary>
      <dl className="mt-2 space-y-1 border-l-2 border-pine-200 pl-3">{evidence.map(fact => <div key={fact.id} className="break-words"><dt className="inline font-medium">{t(`buyer-report.fact.${fact.label}`)}: </dt><dd className="inline">{fact.value}</dd></div>)}</dl>
    </details>
  </div>
}
