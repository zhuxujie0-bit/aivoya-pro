import { CheckCircle2, ExternalLink, LoaderCircle, RotateCcw, UploadCloud, X } from 'lucide-react'
import { useEffect, useMemo, useState, type FormEvent } from 'react'
import type { LeadImportCommitResponse, LeadImportPreviewResponse } from '@aivoya/contracts'
import type { AivoyaDesktopBridge, DesktopAuthState } from '../../../shared/ipc.js'
import { chunkPayloads } from './import-chunking.js'
import type { ReviewCandidate } from './results-filter.js'
import { useT } from '../../i18n/use-locale.js'
import type { Translate } from '../../i18n/i18n.js'
import type { MessageKey } from '../../i18n/messages.zh.js'

export function ImportDialog({
  bridge,
  candidates,
  onClose,
}: {
  readonly bridge: AivoyaDesktopBridge
  readonly candidates: readonly ReviewCandidate[]
  readonly onClose: () => void
}) {
  const t = useT()
  const [clientBatchId, setClientBatchId] = useState(() => crypto.randomUUID())
  const [preview, setPreview] = useState<LeadImportPreviewResponse>()
  const [commit, setCommit] = useState<LeadImportCommitResponse>()
  const [incomingFields, setIncomingFields] = useState<ReadonlySet<string>>(new Set())
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string>()
  // 导入要写服务端客户库，必须登录真实账号（本地采集仍是免登录访客模式）
  const [authState, setAuthState] = useState<DesktopAuthState>()
  // nginx 对单次请求体有限制（413），大批量候选分块上传，提交时逐批确认。
  const [batches, setBatches] = useState<readonly { batchId: string; candidateIds: readonly string[] }[]>([])
  const selectedPayloads = useMemo(() => candidates.map(({ candidate }) => candidate), [candidates])

  useEffect(() => { void bridge.auth.state().then(setAuthState) }, [bridge])

  const createPreview = async (retryIds?: ReadonlySet<string>, requestedBatchId = clientBatchId) => {
    setBusy(true); setError(undefined)
    try {
      const payloads = retryIds ? selectedPayloads.filter(({ candidateId }) => retryIds.has(candidateId)) : selectedPayloads
      if (payloads.length === 0) throw new Error(t('imp.noRetry'))
      const chunks = chunkPayloads(payloads)
      const nextBatches: { batchId: string; candidateIds: readonly string[] }[] = []
      const items: LeadImportPreviewResponse['items'] = []
      const summary = { create: 0, enrich: 0, unchanged: 0, conflict: 0, invalid: 0, forbidden: 0 }
      let template: LeadImportPreviewResponse | undefined
      // 单批失败不能拖垮整次导入：服务端偶发 502 时，之前是整个预览直接报错，
      // 一条线索都进不去。改成逐批隔离，失败的批次单独汇报，其余照常。
      const failures: string[] = []
      for (const [index, chunk] of chunks.entries()) {
        try {
          const result = await bridge.leads.preview({
            clientBatchId: crypto.randomUUID(),
            candidates: chunk,
          })
          template ??= result
          items.push(...result.items)
          for (const key of Object.keys(summary) as readonly (keyof typeof summary)[]) summary[key] += result.summary[key]
          nextBatches.push({ batchId: result.batchId, candidateIds: chunk.map(({ candidateId }) => candidateId) })
        } catch (cause) {
          const reason = cause instanceof Error ? cause.message.slice(0, 80) : t('imp.unknownError')
          failures.push(t('imp.batchFailed', { n: index + 1, count: chunk.length, reason }))
        }
      }
      if (!template) throw new Error(failures.length > 0 ? t('imp.allFailed', { first: failures[0] ?? '' }) : t('imp.nothingToImport'))
      if (failures.length > 0) {
        setError(t('imp.someFailed', { total: chunks.length, failed: failures.length, first: failures[0] ?? '' }))
      }
      setBatches(nextBatches)
      setPreview({ ...template, batchId: requestedBatchId, summary, items })
      setCommit(undefined); setIncomingFields(new Set())
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t('imp.previewFailed'))
    } finally { setBusy(false) }
  }

  const login = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (busy) return
    setBusy(true); setError(undefined)
    const form = new FormData(event.currentTarget)
    try {
      const result = await bridge.auth.login({
        email: String(form.get('email') ?? ''),
        password: String(form.get('password') ?? ''),
        remember: true,
        ...(String(form.get('tenantSlug') ?? '').trim() ? { tenantSlug: String(form.get('tenantSlug')).trim() } : {}),
      })
      if (result.ok) {
        setAuthState(result.state)
        void createPreview()
      } else {
        if (result.code === 'AUTH_TENANT_REQUIRED') setTenantRequired(true)
        setError(result.message)
      }
    } catch {
      setError(t('login.unavailable'))
    } finally { setBusy(false) }
  }
  const [tenantRequired, setTenantRequired] = useState(false)

  const commitImport = async () => {
    if (!preview) return
    setBusy(true); setError(undefined)
    try {
      const resolutionFor = (candidateId: string, field: ConflictField) => ({
        candidateId,
        field,
        resolution: incomingFields.has(conflictKey(candidateId, field))
          ? 'use_incoming' as const
          : 'keep_aivoya' as const,
      })
      const items: LeadImportCommitResponse['items'] = []
      const summary = { created: 0, enriched: 0, unchanged: 0, conflicted: 0, failed: 0 }
      let template: LeadImportCommitResponse | undefined
      for (const batch of batches) {
        const ids = new Set(batch.candidateIds)
        const resolutions = preview.items
          .filter((item) => ids.has(item.candidateId))
          .flatMap((item) => item.conflicts.map((conflict) => resolutionFor(item.candidateId, conflict.field)))
        const result = await bridge.leads.commit({ batchId: batch.batchId, input: { resolutions } })
        template ??= result
        items.push(...result.items)
        for (const key of Object.keys(summary) as readonly (keyof typeof summary)[]) summary[key] += result.summary[key]
      }
      if (!template) throw new Error(t('imp.noBatch'))
      setCommit({ ...template, summary, items })
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t('imp.commitFailed'))
    } finally { setBusy(false) }
  }

  const retryFailed = () => {
    if (!commit) return
    const ids = new Set(commit.items.filter(({ errors }) => errors.length > 0).map(({ candidateId }) => candidateId))
    const retryBatchId = crypto.randomUUID()
    setClientBatchId(retryBatchId)
    void createPreview(ids, retryBatchId)
  }

  return <div className="dialog-backdrop" role="presentation">
    <section className="import-dialog" role="dialog" aria-modal="true" aria-labelledby="import-title">
      <header><div><span>AIVOYA IMPORT</span><h2 id="import-title">{t('imp.title')}</h2></div><button aria-label={t('imp.close')} onClick={onClose}><X /></button></header>
      {authState && !authState.signedIn && <form className="import-login" onSubmit={(event) => void login(event)}>
        <h3>{t('imp.connect')}</h3>
        <p>{t('imp.connectDesc')}</p>
        <label>{t('login.email')}<input name="email" type="email" autoComplete="username" required /></label>
        <label>{t('login.password')}<input name="password" type="password" autoComplete="current-password" minLength={12} required /></label>
        {tenantRequired && <label>{t('login.tenant')}<input name="tenantSlug" autoComplete="organization" required placeholder={t('imp.tenantPlaceholder')} /></label>}
        <button className="primary" disabled={busy}>{busy ? <LoaderCircle className="spin" /> : null}{t('imp.signInContinue')}</button>
      </form>}
      {authState?.signedIn && !preview && !commit && <div className="import-intro">
        <UploadCloud /><h3>{t('imp.selected', { n: candidates.length })}</h3>
        <p>{t('imp.previewDesc')}</p>
        <small>{t('imp.currentAccount', { email: authState.principal.user.email })}</small>
        <button className="primary" disabled={busy || candidates.length === 0} onClick={() => void createPreview()}>
          {busy ? <LoaderCircle className="spin" /> : <UploadCloud />}{t('imp.buildPreview')}
        </button>
      </div>}
      {preview && !commit && <div className="import-preview">
        <Summary values={[
          [t('disp.create'), preview.summary.create], [t('disp.enrich'), preview.summary.enrich], [t('disp.unchanged'), preview.summary.unchanged],
          [t('disp.conflict'), preview.summary.conflict], [t('disp.invalid'), preview.summary.invalid], [t('disp.forbidden'), preview.summary.forbidden],
        ]} />
        <div className="preview-list">{preview.items.map((item) => <article key={item.candidateId}>
          <header><strong>{candidateName(candidates, item.candidateId)}</strong><span className={`disposition ${item.disposition}`}>{dispositionLabel(item.disposition, t)}</span></header>
          {item.errors.map((value) => <p className="row-error" key={value}>{value}</p>)}
          {item.conflicts.map((conflict) => {
            const key = conflictKey(item.candidateId, conflict.field)
            const useIncoming = incomingFields.has(key)
            return <div className="conflict-row" key={key}>
              <strong>{fieldLabel(conflict.field, t)}</strong>
              <label><input type="radio" checked={!useIncoming} onChange={() => setIncomingFields((values) => without(values, key))} />{t('imp.keepAivoya', { value: conflict.existingValue ?? t('imp.emptyValue') })}</label>
              <label><input type="radio" checked={useIncoming} onChange={() => setIncomingFields((values) => new Set(values).add(key))} />{t('imp.useIncoming', { value: conflict.incomingValue ?? t('imp.emptyValue') })}</label>
            </div>
          })}
        </article>)}</div>
        <footer><button onClick={() => setPreview(undefined)}>{t('imp.backToSelect')}</button><button className="primary" disabled={busy} onClick={() => void commitImport()}>
          {busy ? <LoaderCircle className="spin" /> : <CheckCircle2 />}{t('imp.confirmImport')}
        </button></footer>
      </div>}
      {commit && <div className="import-complete">
        <CheckCircle2 className="success-icon" /><h3>{t('imp.done')}</h3>
        <Summary values={[
          [t('imp.created'), commit.summary.created], [t('imp.enriched'), commit.summary.enriched], [t('imp.unchangedDone'), commit.summary.unchanged],
          [t('imp.conflicted'), commit.summary.conflicted], [t('imp.failed'), commit.summary.failed],
        ]} />
        <div className="commit-list">{commit.items.map((item) => <article key={item.candidateId}>
          <div><strong>{candidateName(candidates, item.candidateId)}</strong><span>{dispositionLabel(item.disposition, t)}</span></div>
          {item.leadId && item.errors.length === 0 && <button onClick={() => void bridge.app.openLead({ leadId: item.leadId! })}>{t('imp.openInWeb')}<ExternalLink /></button>}
          {item.errors.map((value) => <p className="row-error" key={value}>{value}</p>)}
        </article>)}</div>
        <footer>{commit.summary.failed > 0 && <button onClick={retryFailed}><RotateCcw />{t('imp.retryFailed')}</button>}<button className="primary" onClick={onClose}>{t('imp.finish')}</button></footer>
      </div>}
      {error && <p className="import-error" role="alert">{error}</p>}
    </section>
  </div>
}

function Summary({ values }: { readonly values: readonly (readonly [string, number])[] }) {
  return <div className="import-summary">{values.map(([label, value]) => <span key={label}><strong>{value}</strong><small>{label}</small></span>)}</div>
}

function candidateName(candidates: readonly ReviewCandidate[], id: string): string {
  return candidates.find(({ candidate }) => candidate.candidateId === id)?.candidate.displayName ?? id
}


type ConflictField = LeadImportPreviewResponse['items'][number]['conflicts'][number]['field']
function conflictKey(candidateId: string, field: ConflictField): string { return `${candidateId}:${field}` }
function without(values: ReadonlySet<string>, key: string): Set<string> { const next = new Set(values); next.delete(key); return next }
const FIELD_KEYS = ['displayName', 'legalName', 'companyRoles', 'description', 'primaryDomain', 'websiteUrl', 'country', 'region', 'city', 'address', 'latitude', 'longitude', 'email', 'phone'] as const
function fieldLabel(value: string, t: Translate): string {
  return (FIELD_KEYS as readonly string[]).includes(value) ? t(`field.${value}` as MessageKey) : value
}
const DISPOSITION_KEYS = ['create', 'enrich', 'unchanged', 'conflict', 'invalid', 'forbidden'] as const
function dispositionLabel(value: string, t: Translate): string {
  return (DISPOSITION_KEYS as readonly string[]).includes(value) ? t(`disp.${value}` as MessageKey) : value
}
