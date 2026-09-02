import { useEffect, useRef, useState } from 'react'
import type { ChangeEvent, DragEvent, MutableRefObject } from 'react'
import { motion } from 'framer-motion'
import { Check, CloudUpload, FileSearch, FileText, Gem, Link2, Loader2, X } from 'lucide-react'
import { toast } from 'sonner'

import { AgentAvatar, SectionCard } from '@/components/shared'
import { cn } from '@/lib/utils'
import {
  attachProductFile,
  createProduct,
  getJob,
  listProductFiles,
  ProductsApiError,
  startProductFileParse,
  type ProductsClientOptions,
  uploadProductMaterial,
} from '@/lib/products/client'

const ACCEPTED_EXTENSIONS = ['doc', 'docx', 'xls', 'xlsx', 'pdf', 'png', 'jpg', 'jpeg', 'webp', 'zip'] as const
const FILE_ACCEPT = ACCEPTED_EXTENSIONS.map((extension) => `.${extension}`).join(',')
const POLL_INTERVAL_MS = 1_500

class ParseJobIntegrityError extends Error {
  constructor() {
    super('解析任务返回了不匹配的产品资料')
    this.name = 'ParseJobIntegrityError'
  }
}

type QueueStage = 'uploading' | 'creating' | 'attaching' | 'parsing' | 'done' | 'failed'
type ParseJobStatus = 'ACCEPTED' | 'QUEUED' | 'RUNNING'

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
  readonly knowledgeVersionCount?: number
  readonly error?: string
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

  useEffect(() => {
    mounted.current = true
    if (openPickerRef) openPickerRef.current = () => inputRef.current?.click()
    return () => { mounted.current = false }
  }, [openPickerRef])

  const patchItem = (id: string, patch: Partial<QueueItem>) => {
    if (!mounted.current) return
    setQueue((current) => current.map((item) => item.id === id ? { ...item, ...patch } : item))
  }

  const poll = async (
    itemId: string, productId: string, productFileId: string, jobId: string, transientFailures = 0,
  ): Promise<void> => {
    if (!mounted.current) return
    try {
      const job = await getJob(jobId, clientOptions)
      if (job.status === 'SUCCEEDED') {
        if (job.type !== 'product.parse.v1' || job.result?.productId !== productId || job.result?.productFileId !== productFileId) {
          throw new ParseJobIntegrityError()
        }
        const files = await listProductFiles(productId, clientOptions)
        const committedFile = files.items.find((file) => file.id === productFileId)
        if (committedFile?.status !== 'PARSED') throw new Error('解析任务完成，但产品资料尚未进入 PARSED 状态')
        patchItem(itemId, {
          stage: 'done', progress: 100,
          knowledgeVersionCount: job.result.knowledgeVersionCount,
          error: undefined,
        })
        onCanonicalProductChanged?.()
        toast.success('析微解析完成', { description: `${committedFile.originalName} · ${job.result.knowledgeVersionCount} 条知识版本` })
        return
      }
      if (job.status === 'DEAD' || job.status === 'CANCELLED' || job.status === 'BLOCKED') {
        patchItem(itemId, { stage: 'failed', progress: 0, error: friendlyError(job.errorCode) })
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
      window.setTimeout(() => void poll(itemId, productId, productFileId, jobId, transientFailures + 1), delay)
      return
    }
    window.setTimeout(() => void poll(itemId, productId, productFileId, jobId), POLL_INTERVAL_MS)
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
            () => startProductFileParse(product.id, productFile.id, clientOptions, `${operationKey}:parse`),
          )
          patchItem(id, {
            stage: 'parsing', progress: 0,
            parseStatus: parseJob.status,
            jobId: parseJob.jobId,
          })
          onCanonicalProductChanged?.()
          void poll(id, product.id, productFile.id, parseJob.jobId)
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
    <SectionCard title="上传与解析" description="受控对象存储 → canonical ProductFile → 析微解析 → 可溯源 Knowledge" contentClassName="p-5">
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
          <p className="mt-2 text-caption text-pine-700">文件会直接进入 canonical 上传与解析链路，不经过浏览器 Base64 中转</p>
        </motion.div>

        <div>
          <div className="mb-2 flex items-center justify-between text-caption text-sand-500">
            <span className="font-medium text-sand-600">解析队列</span>
            <span><span className="font-mono text-info">{activeCount}</span> 处理中 · <span className="font-mono text-success">{doneCount}</span> 已完成</span>
          </div>
          {queue.length === 0 ? (
            <div className="flex h-[180px] items-center justify-center rounded-md border border-dashed border-sand-200 text-caption text-sand-400">上传后将在此轮询真实服务端任务状态</div>
          ) : (
            <ul className="flex max-h-[420px] flex-col gap-2 overflow-y-auto">{queue.map((item) => <QueueRow key={item.id} item={item} />)}</ul>
          )}
        </div>
      </div>
    </SectionCard>
  )
}

function QueueRow({ item }: { item: QueueItem }) {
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
          <span className="inline-flex items-center gap-1"><CloudUpload size={11} />{item.stage === 'uploading' ? '受控上传中' : '上传已校验'}</span>
          <span className="inline-flex items-center gap-1"><FileSearch size={11} />{item.stage === 'parsing' ? parseStatusLabel(item.parseStatus) : terminal ? '解析已结束' : '等待解析'}</span>
          <span className="inline-flex items-center gap-1"><Link2 size={11} />{item.knowledgeVersionCount === undefined ? '等待 Knowledge' : `${item.knowledgeVersionCount} 条 Knowledge`}</span>
        </div>
      )}
      {(item.uploadId || item.productId || item.productFileId || item.jobId) && (
        <p className="mt-2 break-all font-mono text-[10px] text-sand-400">
          {[item.uploadId && `upload ${item.uploadId}`, item.productId && `product ${item.productId}`,
            item.productFileId && `file ${item.productFileId}`, item.jobId && `job ${item.jobId}`]
            .filter(Boolean).join(' · ')}
        </p>
      )}
    </li>
  )
}

function productName(fileName: string): string {
  return fileName.replace(/\.[^.]+$/u, '').trim().slice(0, 160) || '未命名产品'
}

function isParseJobStatus(value: string): value is ParseJobStatus {
  return value === 'ACCEPTED' || value === 'QUEUED' || value === 'RUNNING'
}

function parseStatusLabel(status: ParseJobStatus | undefined): string {
  return status === 'ACCEPTED' ? '排队中' : status === 'QUEUED' ? '已入队' : '解析中'
}

function friendlyError(value: unknown): string {
  const responseCode = value instanceof ProductsApiError && isRecord(value.body) && typeof value.body.code === 'string'
    ? value.body.code
    : undefined
  const code = responseCode ?? (typeof value === 'string' ? value : value instanceof Error ? value.message : '产品资料处理失败')
  const messages: Record<string, string> = {
    FILE_TYPE_UNSUPPORTED: '该文件格式不受支持，请上传 DOC / DOCX / XLS / XLSX / PDF / ZIP 或常见图片。',
    FILE_TYPE_MISMATCH: '文件扩展名、MIME 与实际签名不一致。',
    PARSE_DOCUMENT_ENCRYPTED: '文件已加密或受密码保护，无法安全解析。',
    PARSE_INVALID_DOCUMENT: '文件为空、损坏或不是有效的 Office/PDF/图片资料。',
    PARSE_MIME_MISMATCH: '文件内容与声明格式不一致。',
  }
  return messages[code] ?? code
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
