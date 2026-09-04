import { CheckCircle2, ExternalLink, LoaderCircle, RotateCcw, UploadCloud, X } from 'lucide-react'
import { useEffect, useMemo, useState, type FormEvent } from 'react'
import type { LeadImportCommitResponse, LeadImportPreviewResponse } from '@aivoya/contracts'
import type { AivoyaDesktopBridge, DesktopAuthState } from '../../../shared/ipc.js'
import { chunkPayloads } from './import-chunking.js'
import type { ReviewCandidate } from './results-filter.js'

export function ImportDialog({
  bridge,
  candidates,
  onClose,
}: {
  readonly bridge: AivoyaDesktopBridge
  readonly candidates: readonly ReviewCandidate[]
  readonly onClose: () => void
}) {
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
      if (payloads.length === 0) throw new Error('没有可重试的失败项。')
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
          const reason = cause instanceof Error ? cause.message.slice(0, 80) : '未知错误'
          failures.push(`第 ${index + 1} 批（${chunk.length} 家）：${reason}`)
        }
      }
      if (!template) throw new Error(failures.length > 0 ? `全部批次都失败了。${failures[0]}` : '没有可导入的企业。')
      if (failures.length > 0) {
        setError(`${chunks.length} 批中有 ${failures.length} 批失败，其余可继续导入。${failures[0]}`)
      }
      setBatches(nextBatches)
      setPreview({ ...template, batchId: requestedBatchId, summary, items })
      setCommit(undefined); setIncomingFields(new Set())
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '导入预览失败，请重试。')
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
      setError('暂时无法连接 Aivoya，请稍后再试。')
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
      if (!template) throw new Error('没有可确认的导入批次。')
      setCommit({ ...template, summary, items })
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '确认导入失败，请重试。')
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
      <header><div><span>AIVOYA IMPORT</span><h2 id="import-title">审核后导入客户库</h2></div><button aria-label="关闭导入" onClick={onClose}><X /></button></header>
      {authState && !authState.signedIn && <form className="import-login" onSubmit={(event) => void login(event)}>
        <h3>连接 Aivoya 账号</h3>
        <p>导入需要写入你的 Aivoya 客户库，请用 Web 端账号登录一次（本设备保持登录）。</p>
        <label>邮箱<input name="email" type="email" autoComplete="username" required /></label>
        <label>密码<input name="password" type="password" autoComplete="current-password" minLength={12} required /></label>
        {tenantRequired && <label>企业空间<input name="tenantSlug" autoComplete="organization" required placeholder="例如：aivoya" /></label>}
        <button className="primary" disabled={busy}>{busy ? <LoaderCircle className="spin" /> : null}登录并继续导入</button>
      </form>}
      {authState?.signedIn && !preview && !commit && <div className="import-intro">
        <UploadCloud /><h3>已选择 {candidates.length} 家企业</h3>
        <p>先与 Aivoya 客户库比对，不会立即写入。预览会标出新建、补全、冲突和无效数据。</p>
        <small>当前账号：{authState.principal.user.email}</small>
        <button className="primary" disabled={busy || candidates.length === 0} onClick={() => void createPreview()}>
          {busy ? <LoaderCircle className="spin" /> : <UploadCloud />}生成导入预览
        </button>
      </div>}
      {preview && !commit && <div className="import-preview">
        <Summary values={[
          ['新建', preview.summary.create], ['补全', preview.summary.enrich], ['不变', preview.summary.unchanged],
          ['冲突', preview.summary.conflict], ['无效', preview.summary.invalid], ['无权限', preview.summary.forbidden],
        ]} />
        <div className="preview-list">{preview.items.map((item) => <article key={item.candidateId}>
          <header><strong>{candidateName(candidates, item.candidateId)}</strong><span className={`disposition ${item.disposition}`}>{dispositionLabel(item.disposition)}</span></header>
          {item.errors.map((value) => <p className="row-error" key={value}>{value}</p>)}
          {item.conflicts.map((conflict) => {
            const key = conflictKey(item.candidateId, conflict.field)
            const useIncoming = incomingFields.has(key)
            return <div className="conflict-row" key={key}>
              <strong>{fieldLabel(conflict.field)}</strong>
              <label><input type="radio" checked={!useIncoming} onChange={() => setIncomingFields((values) => without(values, key))} />保留 Aivoya：{conflict.existingValue ?? '空'}</label>
              <label><input type="radio" checked={useIncoming} onChange={() => setIncomingFields((values) => new Set(values).add(key))} />使用本次值：{conflict.incomingValue ?? '空'}</label>
            </div>
          })}
        </article>)}</div>
        <footer><button onClick={() => setPreview(undefined)}>返回选择</button><button className="primary" disabled={busy} onClick={() => void commitImport()}>
          {busy ? <LoaderCircle className="spin" /> : <CheckCircle2 />}确认并导入
        </button></footer>
      </div>}
      {commit && <div className="import-complete">
        <CheckCircle2 className="success-icon" /><h3>导入处理完成</h3>
        <Summary values={[
          ['已新建', commit.summary.created], ['已补全', commit.summary.enriched], ['未变化', commit.summary.unchanged],
          ['仍冲突', commit.summary.conflicted], ['失败', commit.summary.failed],
        ]} />
        <div className="commit-list">{commit.items.map((item) => <article key={item.candidateId}>
          <div><strong>{candidateName(candidates, item.candidateId)}</strong><span>{dispositionLabel(item.disposition)}</span></div>
          {item.leadId && item.errors.length === 0 && <button onClick={() => void bridge.app.openLead({ leadId: item.leadId! })}>在 Aivoya Web 打开<ExternalLink /></button>}
          {item.errors.map((value) => <p className="row-error" key={value}>{value}</p>)}
        </article>)}</div>
        <footer>{commit.summary.failed > 0 && <button onClick={retryFailed}><RotateCcw />仅重试失败项</button>}<button className="primary" onClick={onClose}>完成</button></footer>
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
function fieldLabel(value: string): string { return ({ displayName: '企业名称', legalName: '法定名称', companyRoles: '企业角色', description: '描述', primaryDomain: '主域名', websiteUrl: '官网', country: '国家', region: '地区', city: '城市', address: '地址', latitude: '纬度', longitude: '经度', email: '邮箱', phone: '电话' } as Record<string, string>)[value] ?? value }
function dispositionLabel(value: string): string { return ({ create: '新建', enrich: '补全', unchanged: '不变', conflict: '冲突', invalid: '无效', forbidden: '无权限' } as Record<string, string>)[value] ?? value }
