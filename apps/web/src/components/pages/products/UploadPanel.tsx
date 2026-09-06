import { useEffect, useRef, useState } from 'react'
import type { ChangeEvent, DragEvent, MutableRefObject } from 'react'
import { motion } from 'framer-motion'
import { AlertCircle, Check, CheckCircle2, CloudUpload, FileSearch, FileText, Gem, Loader2, Play, X } from 'lucide-react'
import { toast } from 'sonner'
import type { KnowledgeEntryView } from '@aivoya/contracts/products'

import { AgentAvatar, SectionCard } from '@/components/shared'
import { cn } from '@/lib/utils'
import {
  attachProductFile,
  createProduct,
  getGrowthRun,
  getProduct,
  getProductJob,
  listProductKnowledge,
  parseProductFile,
  ProductsApiError,
  ProductUploadError,
  startGrowthRun,
  type GrowthRunProductInput,
  type GrowthRunView,
  type ProductParseFailureReason,
  type ProductsClientOptions,
  uploadProductMaterial,
} from '@/lib/products/client'
import { setGrowthRunRef } from '@/lib/products/growth-run-store'
import { ProductEvidencePanel } from './ProductEvidencePanel'
import { productEvidenceFromJob, type ProductEvidenceViewModel } from './product-evidence'

const ACCEPTED_EXTENSIONS = ['doc', 'docx', 'xls', 'xlsx', 'pdf', 'png', 'jpg', 'jpeg', 'webp', 'zip'] as const
const FILE_ACCEPT = ACCEPTED_EXTENSIONS.map((extension) => `.${extension}`).join(',')
const POLL_INTERVAL_MS = 1_500
const EVIDENCE_JOB_TYPE = 'product.prepare-evidence.v2'
/** Products 页监听此事件刷新真实产品列表。 */
const PRODUCT_CREATED_EVENT = 'aivoya:product-created'
/** 后端错误码只用于排查，不直接展示给用户。 */
const UPLOAD_FAILURE_MESSAGE = '这份资料没有读取成功，换一份再试'

class ParseJobIntegrityError extends Error {
  constructor() {
    super('解析任务返回了不匹配的产品资料')
    this.name = 'ParseJobIntegrityError'
  }
}

type QueueStage = 'uploading' | 'creating' | 'attaching' | 'parsing' | 'done' | 'failed'
type ParseJobStatus = 'ACCEPTED' | 'QUEUED' | 'RUNNING'
type GrowthRunQueueStatus = 'idle' | 'starting' | 'running' | 'done' | 'failed'

interface GrowthRunQueueState {
  readonly status: GrowthRunQueueStatus
  readonly runId?: string
  readonly error?: string
}

interface QueueItem {
  readonly id: string
  readonly fileName: string
  readonly stage: QueueStage
  readonly progress: number
  readonly parseStatus?: ParseJobStatus
  readonly uploadId?: string
  readonly productId?: string
  readonly productFileId?: string
  readonly jobId?: string
  readonly evidence?: ProductEvidenceViewModel
  readonly error?: string
  readonly growthRun?: GrowthRunQueueState
}

interface UploadPanelProps {
  openPickerRef?: MutableRefObject<() => void>
  onCanonicalProductChanged?: () => void
  clientOptions?: ProductsClientOptions
}

export function UploadPanel({ openPickerRef, onCanonicalProductChanged, clientOptions }: UploadPanelProps = {}) {
  const [queue, setQueue] = useState<readonly QueueItem[]>([])
  const [busy, setBusy] = useState(false)
  const inputRef = useRef<HTMLInputElement>(null)
  const mounted = useRef(true)
  const growthRunLocks = useRef(new Set<string>())

  useEffect(() => {
    mounted.current = true
    if (openPickerRef) openPickerRef.current = () => inputRef.current?.click()
    return () => { mounted.current = false }
  }, [openPickerRef])

  const patchItem = (id: string, patch: Partial<QueueItem>) => {
    if (!mounted.current) return
    setQueue((current) => current.map((item) => item.id === id ? { ...item, ...patch } : item))
  }

  const notifyProductChanged = () => {
    onCanonicalProductChanged?.()
    window.dispatchEvent(new Event(PRODUCT_CREATED_EVENT))
  }

  const poll = async (
    itemId: string, productId: string, productFileId: string, jobId: string, fileName: string, transientFailures = 0,
  ): Promise<void> => {
    if (!mounted.current) return
    try {
      const job = await getProductJob(jobId, clientOptions, productId)
      if (job.errorCode === 'PRODUCT_PARSE_QUEUE_STALLED' || job.errorCode === 'PRODUCT_PARSE_FAILED') {
        patchItem(itemId, {
          stage: 'failed', progress: 0,
          error: parseFailureMessage(job.errorCode, parseFailureReason(job.result)),
        })
        return
      }
      if (job.status === 'SUCCEEDED') {
        const result = job.result as { productId?: unknown; productFileId?: unknown } | null
        if (job.type !== EVIDENCE_JOB_TYPE || result?.productId !== productId || result?.productFileId !== productFileId) {
          throw new ParseJobIntegrityError()
        }
        patchItem(itemId, {
          stage: 'done', progress: 100,
          evidence: productEvidenceFromJob(job, fileName, { productId, jobId }),
          growthRun: { status: 'idle' },
          error: undefined,
        })
        notifyProductChanged()
        toast.success('资料已读取', { description: fileName })
        return
      }
      if (job.status === 'DEAD' || job.status === 'CANCELLED' || job.status === 'BLOCKED') {
        patchItem(itemId, {
          stage: 'failed', progress: 0,
          error: parseFailureMessage('PRODUCT_PARSE_FAILED', parseFailureReason(job.result)),
        })
        return
      }
      patchItem(itemId, {
        stage: 'parsing', progress: job.progress,
        parseStatus: isParseJobStatus(job.status) ? job.status : undefined,
        error: undefined,
      })
    } catch (error) {
      if (!mounted.current) return
      if (error instanceof ParseJobIntegrityError || isDeterministicClientError(error)) {
        patchItem(itemId, { stage: 'failed', progress: 0, error: friendlyError(error) })
        return
      }
      patchItem(itemId, { stage: 'parsing', error: '状态读取暂时失败，正在自动重试…' })
      const delay = Math.min(POLL_INTERVAL_MS * 2 ** Math.min(transientFailures, 3), 12_000)
      window.setTimeout(() => void poll(itemId, productId, productFileId, jobId, fileName, transientFailures + 1), delay)
      return
    }
    window.setTimeout(() => void poll(itemId, productId, productFileId, jobId, fileName), POLL_INTERVAL_MS)
  }

  const pollGrowthRun = async (itemId: string, runId: string): Promise<void> => {
    if (!mounted.current) return
    try {
      const run = await getGrowthRun(runId, clientOptions)
      if (run.status === 'failed') {
        patchItem(itemId, {
          growthRun: { status: 'failed', runId, error: growthRunFailureMessage(run) },
        })
        return
      }
      if (run.status === 'done') {
        patchItem(itemId, { growthRun: { status: 'done', runId } })
        return
      }
      patchItem(itemId, { growthRun: { status: 'running', runId } })
    } catch {
      // Keep the last known running state visible while transient status reads retry.
    }
    window.setTimeout(() => void pollGrowthRun(itemId, runId), POLL_INTERVAL_MS)
  }

  const launchGrowthRun = async (item: QueueItem) => {
    const currentStatus = item.growthRun?.status
    if (!item.productId || !item.growthRun || (currentStatus !== 'idle' && currentStatus !== 'failed')) return
    if (growthRunLocks.current.has(item.id)) return
    growthRunLocks.current.add(item.id)
    patchItem(item.id, { growthRun: { status: 'starting' } })
    try {
      const product = await getProduct(item.productId, clientOptions)
      const knowledge = await listProductKnowledge(item.productId, clientOptions)
      const created = await startGrowthRun(
        toGrowthRunProduct(product, knowledge.items, item.productId),
        clientOptions,
        `${item.id}:growth-run`,
      )
      setGrowthRunRef({ productId: item.productId, runId: created.runId, startedAt: new Date().toISOString() })
      patchItem(item.id, { growthRun: { status: 'running', runId: created.runId } })
      void pollGrowthRun(item.id, created.runId)
    } catch (error) {
      const message = growthRunStartFailureMessage(error)
      patchItem(item.id, { growthRun: { status: 'failed', error: message } })
      toast.error('增长工作流启动失败', { description: message })
    } finally {
      growthRunLocks.current.delete(item.id)
    }
  }

  const onFiles = async (files: readonly File[]) => {
    if (busy) return
    setBusy(true)
    try {
      for (const file of files) {
        const id = crypto.randomUUID()
        const operationKey = id
        setQueue((current) => [{ id, fileName: file.name, stage: 'uploading', progress: 8 }, ...current])
        try {
          const uploadId = await retryTransientCommand(
            () => uploadProductMaterial(file, clientOptions, `${operationKey}:upload`),
          )
          patchItem(id, { uploadId, stage: 'creating', progress: 35 })
          const product = await retryTransientCommand(
            () => createProduct({ name: productName(file.name) }, clientOptions, `${operationKey}:product`),
          )
          patchItem(id, { productId: product.id, stage: 'attaching', progress: 48 })
          const productFile = await retryTransientCommand(
            () => attachProductFile(product.id, uploadId, clientOptions, `${operationKey}:attach`),
          )
          patchItem(id, { productFileId: productFile.id, stage: 'parsing', progress: 58 })
          const parseJob = await retryTransientCommand(
            () => parseProductFile(product.id, productFile.id, {}, { ...clientOptions, idempotencyKey: `${operationKey}:parse` }),
          )
          patchItem(id, {
            stage: 'parsing', progress: 0,
            parseStatus: parseJob.status,
            jobId: parseJob.jobId,
          })
          notifyProductChanged()
          void poll(id, product.id, productFile.id, parseJob.jobId, file.name)
        } catch (error) {
          patchItem(id, { stage: 'failed', progress: 0, error: friendlyError(error) })
        }
      }
    } finally {
      if (mounted.current) setBusy(false)
    }
  }

  const handleFiles = (files: FileList | null) => {
    if (!files || files.length === 0 || busy) return
    const accepted: File[] = []
    let rejected = 0
    for (const file of Array.from(files)) {
      const extension = file.name.split('.').pop()?.toLowerCase()
      if (!extension || !ACCEPTED_EXTENSIONS.includes(extension as typeof ACCEPTED_EXTENSIONS[number]) || file.size === 0) rejected += 1
      else accepted.push(file)
    }
    if (rejected > 0) toast.warning('部分文件未上传', { description: '仅支持 DOC / DOCX / XLS / XLSX / PDF / PNG / JPEG / WebP / ZIP，且文件不能为空。' })
    if (accepted.length > 0) void onFiles(accepted)
  }

  const onPick = (event: ChangeEvent<HTMLInputElement>) => {
    handleFiles(event.target.files)
    event.target.value = ''
  }
  const onDrop = (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault()
    handleFiles(event.dataTransfer.files)
  }

  const activeCount = queue.filter((item) => !['done', 'failed'].includes(item.stage)).length
  const doneCount = queue.filter((item) => item.stage === 'done').length

  return (
    <SectionCard title="上传与解析" description="上传产品资料后，析微 Agent 将自动读取内容并构建知识档案" contentClassName="p-5">
      <div className="grid gap-5 lg:grid-cols-2">
        <motion.div
          role="button" tabIndex={busy ? -1 : 0} aria-label="上传产品资料" aria-disabled={busy}
          onClick={() => !busy && inputRef.current?.click()}
          onKeyDown={(event) => event.key === 'Enter' && !busy && inputRef.current?.click()}
          onDragOver={(event) => event.preventDefault()} onDrop={onDrop}
          whileHover={busy ? undefined : { scale: 1.005 }}
          className={cn(
            'flex h-[180px] flex-col items-center justify-center rounded-lg border-2 border-dashed px-6 text-center',
            busy ? 'cursor-not-allowed border-sand-200 bg-sand-50 opacity-70' : 'cursor-pointer border-sand-300 hover:border-pine-600 hover:bg-pine-50',
          )}
        >
          <input ref={inputRef} type="file" multiple accept={FILE_ACCEPT} className="hidden" disabled={busy} onChange={onPick} />
          {busy ? <Loader2 size={30} className="animate-spin text-pine-600" /> : <CloudUpload size={30} className="text-sand-400" />}
          <p className="mt-3 text-body-sm font-semibold text-sand-800">拖拽或选择产品资料</p>
          <p className="mt-1 text-caption text-sand-500">DOC / DOCX / XLS / XLSX / PDF / PNG / JPEG / WebP / ZIP</p>
        </motion.div>

        <div>
          <div className="mb-2 flex items-center justify-between text-caption text-sand-500">
            <span className="font-medium text-sand-600">解析队列</span>
            <span><span className="font-mono text-info">{activeCount}</span> 处理中 · <span className="font-mono text-success">{doneCount}</span> 已完成</span>
          </div>
          {queue.length === 0 ? (
            <div className="flex h-[180px] items-center justify-center rounded-md border border-dashed border-sand-200 text-caption text-sand-400">上传产品资料后，将在此实时展示读取进度</div>
          ) : (
            <ul className="flex max-h-[420px] flex-col gap-2 overflow-y-auto">{queue.map((item) => <QueueRow key={item.id} item={item} onLaunchGrowthRun={launchGrowthRun} />)}</ul>
          )}
        </div>
      </div>

      {queue.some((item) => item.evidence) && (
        <div className="mt-5">
          <p className="mb-2 text-caption font-medium text-sand-600">本次上传的读取结果</p>
          <div className="flex flex-col gap-3">
            {queue.map((item) => item.evidence && (
              <ProductEvidencePanel key={item.id} evidence={item.evidence} />
            ))}
          </div>
        </div>
      )}
    </SectionCard>
  )
}

function QueueRow({ item, onLaunchGrowthRun }: { item: QueueItem; onLaunchGrowthRun: (item: QueueItem) => void }) {
  const terminal = item.stage === 'done' || item.stage === 'failed'
  const Icon = item.stage === 'done' ? Check : item.stage === 'failed' ? X : item.stage === 'parsing' ? Gem : FileText
  return (
    <li className={cn('rounded-md border p-3', item.stage === 'failed' ? 'border-danger/30 bg-danger/5' : 'border-sand-200 bg-white')}>
      <div className="flex items-center gap-2">
        <span className={cn('flex h-7 w-7 items-center justify-center rounded-md', item.stage === 'done' ? 'bg-success/10 text-success' : item.stage === 'failed' ? 'bg-danger/10 text-danger' : 'bg-info-bg text-info')}><Icon size={14} /></span>
        <span className="min-w-0 flex-1 truncate text-body-sm font-medium text-sand-800">{item.fileName}</span>
        <span className="flex items-center gap-1 text-caption text-sand-500"><AgentAvatar agent="xiwei" size={20} /> 析微</span>
      </div>
      <div className="mt-2 flex items-center gap-2">
        <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-sand-200"><div className={cn('h-full', item.stage === 'failed' ? 'bg-danger' : item.stage === 'done' ? 'bg-success' : 'bg-pine-600')} style={{ width: `${item.progress}%` }} /></div>
        <span className="w-9 text-right font-mono text-caption text-sand-500">{item.progress}%</span>
      </div>
      {item.error ? <p className="mt-2 text-caption text-danger">{item.error}</p> : (
        <div className="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-caption text-sand-500">
          <span className="inline-flex items-center gap-1"><CloudUpload size={11} />{item.stage === 'uploading' ? '正在上传' : '上传完成'}</span>
          <span className="inline-flex items-center gap-1"><FileSearch size={11} />{item.stage === 'parsing' ? parseStatusLabel(item.parseStatus) : terminal ? (item.stage === 'done' ? '已读取完成' : '读取失败') : '等待读取'}</span>
        </div>
      )}
      {item.growthRun && <GrowthRunStatus item={item} onLaunch={() => onLaunchGrowthRun(item)} />}
    </li>
  )
}

function GrowthRunStatus({ item, onLaunch }: { item: QueueItem; onLaunch: () => void }) {
  const growthRun = item.growthRun
  if (!growthRun) return null
  const canLaunch = growthRun.status === 'idle' || growthRun.status === 'failed'
  const label = growthRun.status === 'starting'
    ? '正在发起…'
    : growthRun.status === 'running'
      ? '进行中'
      : growthRun.status === 'done'
        ? '已完成'
        : growthRun.status === 'failed'
          ? '启动失败'
          : '待用户启动'
  return (
    <div className="mt-3 border-t border-sand-200 pt-3" data-testid="growth-run-status">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="inline-flex items-center gap-1.5 text-caption font-medium text-sand-700">
          {growthRun.status === 'failed' ? <AlertCircle size={13} className="text-danger" /> : growthRun.status === 'done' ? <CheckCircle2 size={13} className="text-success" /> : growthRun.status === 'running' || growthRun.status === 'starting' ? <Loader2 size={13} className="animate-spin text-amber-600" /> : <Play size={13} className="text-pine-700" />}
          增长工作流 · {label}
        </span>
        {canLaunch && (
          <button
            type="button"
            onClick={onLaunch}
            className="rounded-md border border-pine-200 bg-pine-50 px-2.5 py-1 text-caption font-medium text-pine-800 transition-colors hover:border-pine-300 hover:bg-pine-100"
          >
            {growthRun.status === 'failed' ? '再次启动' : '启动增长工作流'}
          </button>
        )}
      </div>
      {growthRun.status === 'idle' && <p className="mt-1 text-caption text-sand-500">资料已解析。该操作会调用增长工作流的外部服务，请确认后启动。</p>}
      {growthRun.status === 'running' && <p className="mt-1 text-caption text-sand-500">工作流正在执行，重复启动已禁用。</p>}
      {growthRun.error && <p className="mt-1 text-caption text-danger" role="alert">{growthRun.error}</p>}
    </div>
  )
}

function productName(fileName: string): string {
  return fileName.replace(/\.[^.]+$/u, '').trim().slice(0, 160) || '未命名产品'
}

function toGrowthRunProduct(
  product: { name: string; description: string | null },
  entries: readonly KnowledgeEntryView[],
  productId?: string,
): GrowthRunProductInput {
  const knowledge = {
    facts: [], advantages: [], benefits: [], roles: [], scenarios: [], limits: [], credibility: [],
  }
  const dimensionMap: Record<KnowledgeEntryView['dimension'], keyof GrowthRunProductInput['knowledge']> = {
    FACTS: 'facts', ADVANTAGES: 'advantages', BENEFITS: 'benefits', ROLES: 'roles',
    SCENARIOS: 'scenarios', LIMITS: 'limits', CREDIBILITY: 'credibility',
  }
  let confidenceTotal = 0
  let confidenceCount = 0
  for (const entry of entries) {
    const body = entry.currentVersion.body.trim()
    if (body) {
      const dimension = dimensionMap[entry.dimension]
      const values = knowledge[dimension] as string[]
      values.push(body)
    }
    if (Number.isFinite(entry.currentVersion.confidence)) {
      confidenceTotal += entry.currentVersion.confidence
      confidenceCount += 1
    }
  }
  return {
    ...(productId ? { productId } : {}),
    productName: product.name,
    confidence: confidenceCount > 0 ? Math.round(confidenceTotal / confidenceCount) : 0,
    summary: product.description ?? '',
    knowledge,
  }
}

function growthRunStartFailureMessage(value: unknown): string {
  if (value instanceof ProductsApiError && isRecord(value.body)) {
    const detail = isRecord(value.body.error) && typeof value.body.error.message === 'string'
      ? value.body.error.message
      : typeof value.body.message === 'string' ? value.body.message : undefined
    if (detail) return detail
  }
  return '增长工作流未能启动，请稍后重试；本次没有报告为已启动。'
}

function growthRunFailureMessage(run: GrowthRunView): string {
  const detail = run.error?.message ?? run.agents.find((agent) => agent.status === 'failed')?.error
  return detail || '增长工作流执行失败，请检查失败步骤后重试。'
}

function isParseJobStatus(value: string): value is ParseJobStatus {
  return value === 'ACCEPTED' || value === 'QUEUED' || value === 'RUNNING'
}

function parseStatusLabel(status: ParseJobStatus | undefined): string {
  return status === 'ACCEPTED' ? '排队中' : status === 'QUEUED' ? '已入队' : '正在读取内容'
}

function friendlyError(value: unknown): string {
  const responseCode = value instanceof ProductsApiError && isRecord(value.body) && typeof value.body.code === 'string'
    ? value.body.code
    : undefined
  const code = responseCode
    ?? (value instanceof ProductUploadError ? value.code : undefined)
    ?? (value instanceof ParseJobIntegrityError ? value.message : undefined)
  const messages: Record<string, string> = {
    UPLOAD_STORAGE_UNREACHABLE: '存储服务不可达，请联系管理员检查对象存储公网地址。',
    UPLOAD_COMPLETE_FAILED: '文件上传确认失败，请重试；若持续失败，请联系管理员检查 CORS 与 ETag 配置。',
    PRODUCT_PARSE_NOT_ENTITLED: '当前租户未开通产品资料解析额度，请联系管理员开通 product.parse 权限。',
    PRODUCT_PARSE_QUEUE_STALLED: '资料已上传，但解析队列长时间未处理，请联系管理员检查 worker 进程。',
    PRODUCT_PARSE_FAILED: '产品资料解析失败，请重试；若持续失败，请联系管理员检查解析服务。',
    FILE_TYPE_UNSUPPORTED: '该文件格式不受支持，请上传 DOC / DOCX / XLS / XLSX / PDF / ZIP 或常见图片。',
    FILE_TYPE_MISMATCH: '文件扩展名与实际内容不一致。',
    PARSE_DOCUMENT_ENCRYPTED: '文件已加密或受密码保护，无法读取。',
    PARSE_INVALID_DOCUMENT: '文件为空、损坏或不是有效的 Office / PDF / 图片资料。',
    PARSE_MIME_MISMATCH: '文件内容与声明格式不一致。',
  }
  // 未收录的内部码不透传到界面，统一回落为通用文案。
  return (code && messages[code]) ?? (value instanceof ParseJobIntegrityError ? value.message : UPLOAD_FAILURE_MESSAGE)
}

function parseFailureMessage(code: string, reason: ProductParseFailureReason | undefined): string {
  if (code === 'PRODUCT_PARSE_QUEUE_STALLED') {
    return '资料已上传，但解析队列长时间未处理，请联系管理员检查 worker 进程。'
  }
  const messages: Partial<Record<ProductParseFailureReason, string>> = {
    TIMEOUT: '产品资料解析超时，请重试；若持续失败，请联系管理员检查解析 worker。',
    INPUT_INVALID: '产品资料内容无法解析，请确认文件未损坏或加密后重试。',
    PROVIDER_UNAVAILABLE: '解析服务暂时不可用，请稍后重试；若持续失败，请联系管理员。',
    OUTPUT_INVALID: '解析结果未通过校验，请重试；若持续失败，请联系管理员检查解析模型。',
    WORKER_UNAVAILABLE: '解析 worker 未正常处理任务，请联系管理员检查 worker 角色与队列。',
    CANCELLED: '产品资料解析任务已取消，请重新上传或重试。',
    UNKNOWN: '产品资料解析失败，请重试；若持续失败，请联系管理员检查解析服务。',
  }
  return (reason && messages[reason]) ?? '产品资料解析失败，请重试；若持续失败，请联系管理员检查解析服务。'
}

function parseFailureReason(value: unknown): ProductParseFailureReason | undefined {
  if (!isRecord(value) || typeof value.failureReason !== 'string') return undefined
  return [
    'TIMEOUT', 'INPUT_INVALID', 'PROVIDER_UNAVAILABLE', 'OUTPUT_INVALID',
    'WORKER_UNAVAILABLE', 'CANCELLED', 'UNKNOWN',
  ].includes(value.failureReason) ? value.failureReason as ProductParseFailureReason : undefined
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isDeterministicClientError(value: unknown): boolean {
  return value instanceof ProductsApiError && value.status >= 400 && value.status < 500
    && value.status !== 408 && value.status !== 429
}

async function retryTransientCommand<T>(operation: () => Promise<T>): Promise<T> {
  let lastError: unknown
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      return await operation()
    } catch (error) {
      if (isDeterministicClientError(error)) throw error
      lastError = error
      if (attempt < 2) await new Promise((resolve) => window.setTimeout(resolve, 100 * 2 ** attempt))
    }
  }
  throw lastError
}
