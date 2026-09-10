import { Clipboard, Database, FileSearch, Lightbulb, Linkedin, Mail, RefreshCw, Search, Send, Users } from 'lucide-react'
import { toast } from 'sonner'
import { SectionCard } from '@/components/shared'
import { Button } from '@/components/ui/button'
import { useLanguage } from '@/i18n/LanguageProvider'
import type { BuyerReportStatement, LeadBuyerReport } from '@/lib/search-leads/buyer-report'
import type { useLeadBuyerReport } from './use-lead-buyer-report'

/** The existing intelligence, timeline and recommendations layout, backed by one saved AI response. */
export function LeadBuyerReportPanel({ state }: { state: ReturnType<typeof useLeadBuyerReport> }) {
  const { t, date, locale } = useLanguage()
  const report = state.data?.report
  const analysis = report?.analysis
  const timeline = analysis?.timeline ?? []
  const copyReport = async () => {
    if (!analysis || !report) return
    const statements = [analysis.summary, ...analysis.purchaseSignals, analysis.contactStrategy, analysis.linkedinSearch,
      ...(analysis.publicQueries ?? []), analysis.suggestedApproach, ...timeline.map(event => event.statement),
      analysis.recommendations?.valuePoint, analysis.recommendations?.channelAdvice, ...Object.values(analysis.outreachDrafts ?? {})]
    try {
      await navigator.clipboard.writeText(statements.filter((item): item is BuyerReportStatement => Boolean(item)).map(item => item[locale]).join('\n\n'))
      toast.success(t('search.copiedLabel', { label: t('search.fullIntelligencePackage') }))
    } catch { toast.error(t('buyer-report.copyFailed')) }
  }
  const renderStatement = (statement: BuyerReportStatement | null | undefined) => statement && report
    ? <ReportStatement statement={statement} report={report} />
    : <p className="text-caption text-sand-500">{t(state.generating ? 'buyer-report.generating' : 'buyer-report.notGenerated')}</p>

  return <div className="space-y-4">
    <SectionCard title={t('search.buyerIntelligencePackage')} description={t('buyer-report.description')} actions={<>
      {analysis && <Button type="button" size="sm" variant="outline" onClick={() => void copyReport()}><Clipboard size={12} />{t('search.copy')}</Button>}
      <Button type="button" disabled={state.loading || state.generating} onClick={() => void state.generate()} className="bg-pine-800 text-white hover:bg-pine-700">
        {state.generating ? <RefreshCw size={14} className="animate-spin" /> : <FileSearch size={14} />}
        {t(state.generating ? 'buyer-report.generating' : report ? 'buyer-report.update' : 'buyer-report.generate')}
      </Button>
    </>} contentClassName="p-4">
      <p className="mb-3 text-caption text-sand-500">{t('buyer-report.credits')}</p>
      {state.generating && <div role="status" className="mb-3 rounded-lg border border-pine-200 bg-pine-50 p-3">
        <p className="flex items-center gap-2 text-body-sm font-medium text-pine-800"><RefreshCw size={14} className="shrink-0 animate-spin" />{t(`buyer-report.progress.${state.data?.progress ?? 'company'}`)}</p>
        <p className="mt-1 text-caption text-sand-600">{t('buyer-report.background')}</p>
      </div>}
      {(state.error || state.data?.analysisRefreshFailed) && <p role="alert" className="mb-3 text-body-sm text-sand-700">{t(state.data?.analysisRefreshFailed ? 'buyer-report.refreshFailed' : 'buyer-report.failed')}</p>}
      {state.data?.reportStale && <p className="mb-3 rounded-md bg-amber-50 p-2 text-caption text-amber-800">{t('buyer-report.stale')}</p>}
      {state.loading ? <p role="status">{t('buyer-report.loading')}</p> : !report ? !state.generating && <p className="text-body-sm text-sand-600">{t('buyer-report.empty')}</p> : <>
        <div className="mb-3 flex flex-wrap gap-2">{report.sources.map(source => <span key={source.capability} className="rounded-md bg-sand-100 px-2 py-1 text-caption text-sand-700">
          {t(`buyer-report.source.${source.capability}`)} · {t(`buyer-report.status.${source.status}`)}
        </span>)}</div>
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          {([{ id: 'company.employees', label: 'employees' }, { id: 'company.revenue', label: 'revenue' }, { id: 'trade.shipments', label: 'shipments' }] as const).map(({ id, label }) => <div key={id} className="rounded-lg border border-sand-200 bg-white p-3">
            <p className="text-caption text-sand-500">{t(`buyer-report.fact.${label}`)}</p>
            <p className="mt-1 break-words font-display text-[20px] font-bold leading-tight text-sand-900">{report.facts.find(fact => fact.id === id)?.value ?? t('buyer-report.unknown')}</p>
          </div>)}
          <div className="rounded-lg border border-sand-200 bg-white p-3"><p className="text-caption text-sand-500">{t('buyer-report.contacts')}</p><p className="mt-1 font-display text-[20px] font-bold leading-tight text-sand-900">{report.facts.filter(fact => fact.label === 'contact').length}</p></div>
        </div>
        {analysis ? <>
          <div className="mt-3">{renderStatement(analysis.summary)}</div>
          <div className="mt-3 rounded-lg border border-sand-200 bg-sand-50 p-3">
            <h4 className="mb-2 flex items-center gap-2 text-body-sm font-semibold text-sand-900"><Database size={14} className="text-pine-700" />{t('search.buyerSignalEvidence')}</h4>
            {analysis.purchaseSignals.length ? <div className="space-y-3">{analysis.purchaseSignals.map((statement, index) => <ReportStatement key={index} statement={statement} report={report} />)}</div> : <p className="text-caption text-sand-600">{t('buyer-report.noSignals')}</p>}
          </div>
          <div className="mt-3 grid gap-3 lg:grid-cols-2">
            <div className="rounded-lg border border-sand-200 p-3"><h4 className="mb-2 flex items-center gap-2 text-body-sm font-semibold text-sand-900"><Users size={14} className="text-pine-700" />{t('search.contactFilters')}</h4>{renderStatement(analysis.contactStrategy)}</div>
            <div className="rounded-lg border border-sand-200 p-3"><h4 className="mb-2 flex items-center gap-2 text-body-sm font-semibold text-sand-900"><Linkedin size={14} className="text-[#2B6C9C]" />{t('search.providerLinkedInSearch')}</h4>{renderStatement(analysis.linkedinSearch)}</div>
          </div>
          <div className="mt-3 rounded-lg border border-sand-200 p-3"><h4 className="mb-2 flex items-center gap-2 text-body-sm font-semibold text-sand-900"><Search size={14} className="text-amber-500" />{t('search.publicWebVerificationQueries')}</h4>
            {analysis.publicQueries?.length ? <div className="space-y-2">{analysis.publicQueries.map((statement, index) => <ReportStatement key={index} statement={statement} report={report} />)}</div> : renderStatement(null)}
          </div>
          <div className="mt-3 rounded-lg border border-amber-200 bg-amber-50 p-3"><h4 className="mb-1 flex items-center gap-2 text-body-sm font-semibold text-sand-900"><FileSearch size={14} className="text-amber-600" />{t('search.recommendedOpeningAngle')}</h4>{renderStatement(analysis.suggestedApproach)}</div>
          <div className="mt-3 grid gap-3 lg:grid-cols-3">
            {([{ channel: 'email', label: 'search.emailDraft', Icon: Mail }, { channel: 'linkedin', label: 'search.linkedInDraft', Icon: Linkedin }, { channel: 'whatsapp', label: 'search.whatsAppDraft', Icon: Send }] as const).map(({ channel, label, Icon }) => <div key={channel} className="min-w-0 rounded-lg border border-sand-200 bg-white p-3"><h4 className="mb-2 flex items-center gap-2 text-body-sm font-semibold text-sand-900"><Icon size={14} className="text-pine-700" />{t(label)}</h4>{renderStatement(analysis.outreachDrafts?.[channel])}</div>)}
          </div>
        </> : <p className="mt-3 text-body-sm text-sand-600">{t('buyer-report.analysisUnavailable')}</p>}
        <p className="mt-4 text-caption text-sand-500">{t('buyer-report.updated', { date: date(new Date(report.generatedAt), { dateStyle: 'medium', timeStyle: 'short' }) })}</p>
      </>}
    </SectionCard>

    <SectionCard title={t('search.signalTimeline')} description={t('buyer-report.timelineDescription')} contentClassName="p-4">
      {timeline.length && report ? <ul>{timeline.map((event, index) => <li key={`${event.dateFactId}:${index}`} className="relative flex gap-3 pb-4 last:pb-0">
        {index < timeline.length - 1 && <span className="absolute left-[7px] top-5 h-[calc(100%-16px)] border-l border-dashed border-sand-300" />}
        <span className={`relative mt-0.5 flex h-[15px] w-[15px] shrink-0 items-center justify-center rounded-full border-2 ${index === 0 ? 'border-amber-500 bg-amber-100' : 'border-sand-300 bg-white'}`}><span className={`h-[5px] w-[5px] rounded-full ${index === 0 ? 'bg-amber-500' : 'bg-sand-300'}`} /></span>
        <div className="min-w-0 flex-1"><ReportStatement statement={event.statement} report={report} /><time className="mt-1 block font-mono text-[11px] text-sand-500">{report.facts.find(fact => fact.id === event.dateFactId)?.value}</time></div>
      </li>)}</ul> : <p className="text-body-sm text-sand-600">{t(state.generating ? 'buyer-report.generating' : 'buyer-report.noTimeline')}</p>}
    </SectionCard>

    <SectionCard title={t('search.aiRecommendations')} description={t('buyer-report.recommendationsDescription')} contentClassName="p-4">
      <div className="flex items-start gap-2.5"><Lightbulb size={16} className="mt-0.5 shrink-0 text-amber-500" /><div className="min-w-0 flex-1 space-y-3">
        <div><p className="mb-1 text-body-sm font-semibold text-sand-800">{t('search.entryValuePoint')}</p>{renderStatement(analysis?.recommendations?.valuePoint ?? analysis?.suggestedApproach)}</div>
        <div><p className="mb-1 text-caption font-medium text-sand-600">{t('search.recommendedChannel')}</p>{renderStatement(analysis?.recommendations?.channelAdvice)}</div>
      </div></div>
    </SectionCard>
  </div>
}

function ReportStatement({ statement, report }: { statement: BuyerReportStatement; report: LeadBuyerReport }) {
  const { t, locale } = useLanguage()
  const evidence = report.facts.filter(fact => statement.evidenceIds.includes(fact.id))
  return <div>
    <p className="whitespace-pre-line break-words text-body-sm leading-relaxed text-sand-800">{statement[locale]}</p>
    <details className="mt-1 text-caption text-sand-500">
      <summary className="cursor-pointer hover:text-pine-700">{t('buyer-report.evidence', { count: evidence.length })}</summary>
      <dl className="mt-2 space-y-1 border-l-2 border-pine-200 pl-3">{evidence.map(fact => <div key={fact.id} className="break-words"><dt className="inline font-medium">{t(`buyer-report.fact.${fact.label}`)}{fact.subject ? ` · ${fact.subject}` : ''}: </dt><dd className="inline">{fact.value}</dd></div>)}</dl>
    </details>
  </div>
}
