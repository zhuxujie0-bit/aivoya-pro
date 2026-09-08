import { useEffect, useRef, useState } from 'react'
import type { ChangeEvent, DragEvent, MutableRefObject, RefObject } from 'react'
import { motion } from 'framer-motion'
import { AlertCircle, Check, CheckCircle2, Clipboard, CloudUpload, FileSearch, FileText, Gem, Loader2, Play, X } from 'lucide-react'
import { toast } from 'sonner'
import type { KnowledgeEntryView } from '@aivoya/contracts/products'

import { AgentAvatar, SectionCard } from '@/components/shared'
import { cn } from '@/lib/utils'
import {
  archiveProduct,
  attachProductFile,
  createProduct,
  getGrowthRun,
  getProduct,
  getProductDimensionScores,
  getProductJob,
  listProductKnowledge,
  parseProductFile,
  ProductsApiError,
  ProductUploadError,
  requestProductProfileImages,
  startGrowthRun,
  type GrowthRunProductInput,
  type GrowthRunView,
  type ProductParseFailureReason,
  type ProductView,
  type ProductsClientOptions,
  uploadProductMaterial,
} from '@/lib/products/client'
import { setGrowthRunRef } from '@/lib/products/growth-run-store'
import { ProductEvidencePanel } from './ProductEvidencePanel'
import { productEvidenceFromJob, type ProductEvidenceViewModel } from './product-evidence'

const ACCEPTED_EXTENSIONS = ['doc', 'docx', 'xls', 'xlsx', 'pdf', 'png', 'jpg', 'jpeg', 'webp', 'zip'] as const
const FILE_ACCEPT = ACCEPTED_EXTENSIONS.map((extension) => `.${extension}`).join(',')

/**
 * 文件之间并行，分片仍然串行。上限取 3 是因为再往上只是把排队从这一层挪到浏览器
 * 对同一 host 的连接数限制里，进度反而更难读；而分片没有片级的失败重传恢复，
 * 一片失败就整个文件重来，所以先并行文件、后并行分片。
 */
const UPLOAD_FILE_CONCURRENCY = 3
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
/**
 * 只有两种归属：建一个新产品，或挂到已有产品下。
 *
 * 曾经还有第三种「各自独立」——一次选中的 N 份资料建 N 个产品。它被拿掉了，
 * 因为它和真实用法相反：用户手里通常是「某一个产品的一堆资料」，而不是
 * 「一堆产品各一份资料」。想建多个产品就分多次上传，这比在上传时多一个
 * 容易误选的分支更清楚。
 */
type AssignmentMode = 'new' | 'append'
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
  readonly fileSize: number
  readonly fileType: string
  readonly occurredAt: string
  readonly stage: QueueStage
  readonly progress: number
  readonly imageProgress?: { readonly completed: number; readonly total: number }
  readonly parseStatus?: ParseJobStatus
  readonly uploadId?: string
  readonly productId?: string
  readonly productFileId?: string
  readonly jobId?: string
  readonly errorCode?: string
  readonly evidence?: ProductEvidenceViewModel
  readonly error?: string
  readonly growthRun?: GrowthRunQueueState
}

interface UploadPanelProps {
  openPickerRef?: MutableRefObject<() => void>
  onCanonicalProductChanged?: () => void
  clientOptions?: ProductsClientOptions
  products?: readonly ProductView[]
  /** 产品详情页进来时归属已定：不再让人选，但仍然要确认一次才开传。 */
  targetProductId?: string
  /** 确认条上显示的目标产品名；没传就退化成中性文案。 */
  targetProductName?: string
  compact?: boolean
}

export function UploadPanel({
  openPickerRef, onCanonicalProductChanged, clientOptions, products = [],
  targetProductId, targetProductName, compact = false,
}: UploadPanelProps = {}) {
  const [queue, setQueue] = useState<readonly QueueItem[]>([])
  const [busy, setBusy] = useState(false)
  const [pendingFiles, setPendingFiles] = useState<readonly File[] | null>(null)
  const [assignmentMode, setAssignmentMode] = useState<AssignmentMode>('new')
  const [pendingProductName, setPendingProductName] = useState('')
  const [appendSearch, setAppendSearch] = useState('')
  const [appendProductId, setAppendProductId] = useState('')
  const inputRef = useRef<HTMLInputElement>(null)
  const confirmationRef = useRef<HTMLElement>(null)
  const mounted = useRef(true)
  const growthRunLocks = useRef(new Set<string>())

  useEffect(() => {
    mounted.current = true
    if (openPickerRef) openPickerRef.current = () => inputRef.current?.click()
    return () => { mounted.current = false }
  }, [openPickerRef])

  /**
   * 「添加资料」按钮在产品详情页顶部，确认条却渲染在这个面板里——生产上它落在
   * 首屏往下 20 屏的位置。用户点了按钮、选完文件，从他的视角看什么都没发生。
   * 确认条从无到有时把它自己带到视线中央；依赖是这个布尔量，不是每次 render。
   */
  const confirmationVisible = pendingFiles !== null
  useEffect(() => {
    if (!confirmationVisible) return
    confirmationRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' })
  }, [confirmationVisible])

  const patchItem = (id: string, patch: Partial<QueueItem>) => {
    if (!mounted.current) return
    setQueue((current) => current.map((item) => item.id === id ? { ...item, ...patch } : item))
  }

  const notifyProductChanged = () => {
    onCanonicalProductChanged?.()
    window.dispatchEvent(new Event(PRODUCT_CREATED_EVENT))
  }

  /**
   * 首份资料解析完成后再生成产品头像与封面。
   *
   * 顺序不能反：服务端的 factsProvider 是从**已落库的评分投影**里取事实的，而评分
   * 是读接口时才算并写库。所以先读一次评分把它算出来，服务端才有事实可用；直接调
   * 生成只会拿到空事实，退化成拿产品名猜图——那正是改这一处之前的样子。
   *
   * 服务端 `mode:"initial"` 幂等（claimInitial 抢不到就返回），所以这里多调几次
   * 也不会重复生成；本地这把锁只是省掉没必要的往返。
   */
  const profileImageLocks = useRef(new Set<string>())
  const ensureProfileImages = async (productId: string) => {
    if (profileImageLocks.current.has(productId)) return
    profileImageLocks.current.add(productId)
    try {
      const product = await getProduct(productId, clientOptions)
      await getProductDimensionScores(productId, clientOptions).catch(() => undefined)
      await requestProductProfileImages({ id: productId, name: product.name })
    } catch {
      // 出图是增强，失败绝不能影响这次上传的结果。
    }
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
          errorCode: job.errorCode ?? '未知', occurredAt: new Date().toISOString(),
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
        void ensureProfileImages(productId)
        toast.success('资料已读取', { description: fileName })
        return
      }
      if (job.status === 'DEAD' || job.status === 'CANCELLED' || job.status === 'BLOCKED') {
        patchItem(itemId, {
          stage: 'failed', progress: 0,
          error: parseFailureMessage(job.errorCode ?? 'PRODUCT_PARSE_FAILED', parseFailureReason(job.result)),
          errorCode: job.errorCode ?? parseFailureReason(job.result) ?? '未知', occurredAt: new Date().toISOString(),
        })
        return
      }
      patchItem(itemId, {
        stage: 'parsing', progress: job.progress,
        imageProgress: job.imageProgress,
        parseStatus: isParseJobStatus(job.status) ? job.status : undefined,
        error: undefined,
      })
    } catch (error) {
      if (!mounted.current) return
      if (error instanceof ParseJobIntegrityError || isDeterministicClientError(error)) {
        patchItem(itemId, {
          stage: 'failed', progress: 0, error: friendlyError(error, 'parse'),
          errorCode: errorCodeOf(error), occurredAt: new Date().toISOString(),
        })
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

  const processFiles = async (
    files: readonly File[],
    assignment: { mode: AssignmentMode; productId?: string; productName?: string },
  ) => {
    if (busy) return
    setBusy(true)
    const items = files.map((file) => ({
      id: crypto.randomUUID(), file, operationKey: crypto.randomUUID(),
    }))
    setQueue((current) => [
      ...items.map(({ id, file }) => ({
        id, fileName: file.name, fileSize: file.size, fileType: file.type || '未知',
        occurredAt: new Date().toISOString(), stage: 'uploading' as const, progress: 0,
      })),
      ...current,
    ])

    let sharedProductId = assignment.productId
    try {
      if (assignment.mode === 'new') {
        const product = await retryTransientCommand(
          () => createProduct({ name: assignment.productName || '未命名产品' }, clientOptions, `new:${items[0]?.operationKey}:product`),
        )
        sharedProductId = product.id
        for (const { id } of items) patchItem(id, { productId: product.id, stage: 'uploading' })
      }
      let boundCount = 0
      await runWithConcurrency(items, UPLOAD_FILE_CONCURRENCY, async ({ id, file, operationKey }) => {
        let phase: UploadPhase = 'upload'
        const productId = sharedProductId
        try {
          const uploadId = await retryTransientCommand(
            () => uploadProductMaterial(file, {
              ...clientOptions,
              onUploadProgress: (progress) => patchItem(id, { stage: 'uploading', progress: Math.round(progress * 45) }),
            }, `${operationKey}:upload`),
          )
          patchItem(id, { uploadId, stage: 'attaching', progress: 48 })
          if (!productId) throw new Error('未选择目标产品')
          phase = 'attach'
          const productFile = await retryTransientCommand(
            () => attachProductFile(productId!, uploadId, clientOptions, `${operationKey}:attach`),
          )
          boundCount += 1
          patchItem(id, { productFileId: productFile.id, stage: 'parsing', progress: 0 })
          phase = 'parse'
          const parseJob = await retryTransientCommand(
            () => parseProductFile(productId!, productFile.id, {}, { ...clientOptions, idempotencyKey: `${operationKey}:parse` }),
          )
          patchItem(id, {
            stage: 'parsing', progress: 0, parseStatus: parseJob.status, jobId: parseJob.jobId,
          })
          notifyProductChanged()
          void poll(id, productId!, productFile.id, parseJob.jobId, file.name)
        } catch (error) {
          const appendTargetDeleted = assignment.mode === 'append' && isNotFoundError(error)
          patchItem(id, {
            stage: 'failed', progress: 0,
            error: appendTargetDeleted ? '所选产品已被删除，资料没有上传到其他产品，请重新选择。' : friendlyError(error, phase),
            errorCode: errorCodeOf(error), occurredAt: new Date().toISOString(), productId,
          })
        }
      })
      if (assignment.mode === 'new' && sharedProductId && boundCount === 0) {
        try {
          await retryTransientCommand(() => archiveProduct(sharedProductId!, clientOptions))
        } catch {
          // Keep the original row failures visible; the product cleanup is best effort.
        }
      }
    } catch (error) {
      const code = errorCodeOf(error)
      for (const { id } of items) patchItem(id, {
        stage: 'failed', progress: 0, error: friendlyError(error, 'create'), errorCode: code,
        occurredAt: new Date().toISOString(), productId: sharedProductId,
      })
    } finally {
      if (mounted.current) setBusy(false)
    }
  }

  const confirmAssignment = () => {
    if (!pendingFiles || busy) return
    if (assignmentMode === 'append' && !appendProductId) return
    if (assignmentMode === 'new' && !pendingProductName.trim()) return
    const files = pendingFiles
    setPendingFiles(null)
    void processFiles(files, {
      mode: assignmentMode,
      productId: assignmentMode === 'append' ? appendProductId : undefined,
      productName: assignmentMode === 'new' ? pendingProductName.trim() : undefined,
    })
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
    if (accepted.length > 0) {
      // 两个入口都要停在确认这一步：选完文件绝不自动开传。
      // 产品详情页进来时归属已经定死（当前产品），所以不给选项，只让人确认一下。
      setPendingFiles(accepted)
      if (targetProductId) {
        setAssignmentMode('append')
        setAppendProductId(targetProductId)
      } else {
        setAssignmentMode('new')
        setPendingProductName(suggestProductName(accepted))
        setAppendSearch('')
        setAppendProductId('')
      }
    }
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

  const filteredProducts = products.filter((product) => product.name.toLocaleLowerCase().includes(appendSearch.trim().toLocaleLowerCase()))

  return (
    <SectionCard
      title={compact ? '添加资料' : '上传与解析'}
      description={compact ? '选好资料后确认一次，再上传并解析' : '先确认资料归属，再上传并构建产品知识档案'}
      contentClassName="p-5"
    >
      {!compact && (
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
      )}
      {compact && <input ref={inputRef} type="file" multiple accept={FILE_ACCEPT} className="hidden" disabled={busy} onChange={onPick} />}

      {pendingFiles && (
        <AssignmentConfirmation
          containerRef={confirmationRef}
          files={pendingFiles}
          mode={assignmentMode}
          productName={pendingProductName}
          onModeChange={(mode) => setAssignmentMode(mode)}
          onProductNameChange={setPendingProductName}
          search={appendSearch}
          onSearchChange={(value) => { setAppendSearch(value); setAppendProductId('') }}
          products={filteredProducts}
          selectedProductId={appendProductId}
          onProductSelect={setAppendProductId}
          onConfirm={confirmAssignment}
          onCancel={() => setPendingFiles(null)}
          busy={busy}
          lockedTo={targetProductId ? targetProductName ?? '当前产品' : undefined}
        />
      )}

      <div className={cn(!compact && 'mt-5')}>
        <div className="mb-2 flex items-center justify-between text-caption text-sand-500">
          <span className="font-medium text-sand-600">解析队列</span>
          <span><span className="font-mono text-info">{activeCount}</span> 处理中 · <span className="font-mono text-success">{doneCount}</span> 已完成</span>
        </div>
        {queue.length === 0 ? (
          <div className="flex min-h-[72px] items-center justify-center rounded-md border border-dashed border-sand-200 px-4 text-caption text-sand-400">上传产品资料后，将在此实时展示读取进度</div>
        ) : (
          <ul className="flex max-h-[420px] flex-col gap-2 overflow-y-auto">{queue.map((item) => <QueueRow key={item.id} item={item} onLaunchGrowthRun={launchGrowthRun} />)}</ul>
        )}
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

function AssignmentConfirmation({
  containerRef, files, mode, productName, onModeChange, onProductNameChange, search, onSearchChange,
  products, selectedProductId, onProductSelect, onConfirm, onCancel, busy, lockedTo,
}: {
  /** 面板出现时由父组件用它把确认条滚进视线。 */
  containerRef?: RefObject<HTMLElement | null>
  files: readonly File[]
  mode: AssignmentMode
  productName: string
  onModeChange: (mode: AssignmentMode) => void
  onProductNameChange: (name: string) => void
  search: string
  onSearchChange: (value: string) => void
  products: readonly ProductView[]
  selectedProductId: string
  onProductSelect: (id: string) => void
  onConfirm: () => void
  onCancel: () => void
  busy: boolean
  /** 有值表示归属已定（产品详情页入口），只确认不给选。 */
  lockedTo?: string
}) {
  const single = files.length === 1

  if (lockedTo) {
    return (
      <section ref={containerRef} className="mt-5 rounded-lg border border-pine-200 bg-pine-50/60 p-4" data-testid="assignment-confirmation">
        <h3 className="text-body-sm font-semibold text-sand-900">确认后开始上传</h3>
        <p className="mt-1 text-body-sm text-sand-700">
          {files.length} 份资料将添加到 <span className="font-medium text-pine-800">{lockedTo}</span>
        </p>
        <ul className="mt-2 space-y-0.5">
          {files.slice(0, 4).map((file) => (
            <li key={file.name} className="truncate text-caption text-sand-500">{file.name}</li>
          ))}
          {files.length > 4 && <li className="text-caption text-sand-400">还有 {files.length - 4} 份</li>}
        </ul>
        <div className="mt-4 flex items-center gap-2">
          <button
            type="button"
            onClick={onConfirm}
            disabled={busy}
            className="rounded-md bg-pine-800 px-3 py-2 text-body-sm font-medium text-white transition-colors hover:bg-pine-700 disabled:cursor-not-allowed disabled:opacity-50"
          >
            开始上传
          </button>
          <button
            type="button"
            onClick={onCancel}
            disabled={busy}
            className="rounded-md border border-sand-300 bg-white px-3 py-2 text-body-sm text-sand-700 transition-colors hover:border-sand-400 disabled:opacity-50"
          >
            取消
          </button>
        </div>
      </section>
    )
  }

  return (
    <section ref={containerRef} className="mt-5 rounded-lg border border-pine-200 bg-pine-50/60 p-4" data-testid="assignment-confirmation">
      <div>
        <h3 className="text-body-sm font-semibold text-sand-900">先确认资料归属</h3>
        <p className="mt-1 text-caption text-sand-600">
          已选择 {files.length} 份资料，确认后才会开始上传。
          {!single && '这几份会归入同一个产品——要建多个产品请分多次上传。'}
        </p>
      </div>
      <div className="mt-4 grid gap-2 md:grid-cols-2">
        <AssignmentOption
          checked={mode === 'new'}
          value="new"
          label="新建产品"
          description={single ? '这份资料建立一个新产品' : `${files.length} 份资料归入同一个新产品`}
          onChange={() => onModeChange('new')}
        />
        <AssignmentOption
          checked={mode === 'append'}
          value="append"
          label="添加到已有产品"
          description="资料挂到已选产品下"
          onChange={() => onModeChange('append')}
        />
      </div>
      {mode === 'new' && (
        <label className="mt-4 block text-caption font-medium text-sand-700">
          产品名称
          <input
            aria-label="产品名称"
            value={productName}
            onChange={(event) => onProductNameChange(event.target.value)}
            className="mt-1 h-9 w-full rounded-md border border-sand-300 bg-white px-3 text-body-sm font-normal outline-none focus:border-pine-600 focus:ring-2 focus:ring-pine-200"
            maxLength={160}
          />
        </label>
      )}
      {mode === 'append' && (
        <div className="mt-4">
          <label className="block text-caption font-medium text-sand-700">
            搜索已有产品
            <input
              aria-label="搜索已有产品"
              value={search}
              onChange={(event) => onSearchChange(event.target.value)}
              placeholder="按产品名称搜索"
              className="mt-1 h-9 w-full rounded-md border border-sand-300 bg-white px-3 text-body-sm font-normal outline-none focus:border-pine-600 focus:ring-2 focus:ring-pine-200"
            />
          </label>
          <div className="mt-2 max-h-32 space-y-1 overflow-y-auto">
            {products.length === 0 && <p className="px-2 py-1 text-caption text-sand-500">没有找到匹配的产品</p>}
            {products.map((product) => (
              <button
                type="button"
                key={product.id}
                onClick={() => onProductSelect(product.id)}
                className={cn(
                  'flex w-full items-center justify-between rounded-md border px-3 py-2 text-left text-body-sm transition-colors',
                  selectedProductId === product.id ? 'border-pine-500 bg-white text-pine-800' : 'border-transparent bg-white/70 text-sand-700 hover:border-pine-200',
                )}
              >
                <span className="truncate">{product.name}</span>
                {selectedProductId === product.id && <Check size={14} />}
              </button>
            ))}
          </div>
        </div>
      )}
      <div className="mt-4 flex items-center justify-between gap-3">
        <p className="text-caption text-sand-500">{mode === 'append' && selectedProductId ? `将添加到：${products.find(({ id }) => id === selectedProductId)?.name ?? '已选产品'}` : '归属确认后可随时查看每份资料的进度。'}</p>
        <div className="flex shrink-0 items-center gap-2">
          <button
            type="button"
            onClick={onCancel}
            disabled={busy}
            className="rounded-md border border-sand-300 bg-white px-3 py-2 text-body-sm text-sand-700 transition-colors hover:border-sand-400 disabled:opacity-50"
          >
            取消
          </button>
          <button
            type="button"
            onClick={onConfirm}
            disabled={busy || (mode === 'append' && !selectedProductId) || (mode === 'new' && productName.trim().length === 0)}
            className="rounded-md bg-pine-800 px-3 py-2 text-body-sm font-medium text-white transition-colors hover:bg-pine-700 disabled:cursor-not-allowed disabled:opacity-50"
          >
            开始上传
          </button>
        </div>
      </div>
    </section>
  )
}

function AssignmentOption({ checked, value, label, description, onChange }: {
  checked: boolean
  value: AssignmentMode
  label: string
  description: string
  onChange: () => void
}) {
  return (
    <label className={cn('cursor-pointer rounded-md border bg-white p-3 transition-colors', checked ? 'border-pine-500 ring-1 ring-pine-200' : 'border-sand-200 hover:border-pine-300')}>
      <span className="flex items-start gap-2">
        <input aria-label={label} type="radio" name="product-material-assignment" value={value} checked={checked} onChange={onChange} className="mt-0.5 accent-pine-700" />
        <span>
          <span className="block text-body-sm font-medium text-sand-800">{label}</span>
          <span className="mt-0.5 block text-caption text-sand-500">{description}</span>
        </span>
      </span>
    </label>
  )
}

function QueueRow({ item, onLaunchGrowthRun }: { item: QueueItem; onLaunchGrowthRun: (item: QueueItem) => void }) {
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
      {item.error ? (
        <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
          <p className="text-caption text-danger">{item.error}</p>
          <button type="button" onClick={() => void copyDiagnosticInfo(item)} className="inline-flex items-center gap-1 text-caption font-medium text-sand-600 hover:text-pine-700">
            <Clipboard size={12} />复制诊断信息
          </button>
        </div>
      ) : (
        <div className="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-caption text-sand-500">
          <span className="inline-flex items-center gap-1"><CloudUpload size={11} />{queueStageLabel(item)}</span>
          {item.stage === 'parsing' && <span className="inline-flex items-center gap-1"><FileSearch size={11} />{parseStatusLabel(item.parseStatus)}</span>}
          {item.stage === 'parsing' && item.imageProgress && (
            <span className="inline-flex items-center gap-1" data-testid="image-progress">
              <FileSearch size={11} />已读 {item.imageProgress.completed} 张 / 共 {item.imageProgress.total} 张图
            </span>
          )}
        </div>
      )}
      {item.growthRun && <GrowthRunStatus item={item} onLaunch={() => onLaunchGrowthRun(item)} />}
    </li>
  )
}

function queueStageLabel(item: QueueItem): string {
  if (item.stage === 'uploading') return '上传中'
  if (item.stage === 'creating' || item.stage === 'attaching') return '已上传，正在归属'
  if (item.stage === 'parsing') {
    if (item.parseStatus === 'RUNNING') return '解析中'
    return '已上传，排队中'
  }
  return item.stage === 'done' ? '完成' : '读取失败'
}

async function copyDiagnosticInfo(item: QueueItem): Promise<void> {
  const diagnostic = [
    `uploadId: ${item.uploadId ?? '未知'}`,
    `productId: ${item.productId ?? '未知'}`,
    `productFileId: ${item.productFileId ?? '未知'}`,
    `jobId: ${item.jobId ?? '未知'}`,
    `errorCode: ${item.errorCode ?? '未知'}`,
    `fileName: ${item.fileName || '未知'}`,
    `fileSize: ${Number.isFinite(item.fileSize) ? `${item.fileSize} bytes` : '未知'}`,
    `fileType: ${item.fileType || '未知'}`,
    `occurredAt: ${item.occurredAt || '未知'}`,
  ].join('\n')
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(diagnostic)
    } else {
      const textarea = document.createElement('textarea')
      textarea.value = diagnostic
      textarea.setAttribute('readonly', '')
      textarea.style.position = 'fixed'
      textarea.style.opacity = '0'
      document.body.appendChild(textarea)
      textarea.select()
      document.execCommand('copy')
      textarea.remove()
    }
    toast.success('诊断信息已复制')
  } catch {
    toast.error('复制失败，请稍后重试')
  }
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

function suggestProductName(files: readonly File[]): string {
  const names = files.map(({ name }) => productName(name))
  if (names.length === 0) return '未命名产品'
  if (names.length === 1) return names[0]!
  let prefix = names[0]!
  for (const name of names.slice(1)) {
    let length = 0
    while (length < prefix.length && length < name.length && prefix[length] === name[length]) length += 1
    prefix = prefix.slice(0, length)
  }
  const trimmedPrefix = prefix.replace(/[\s._-]+$/u, '').trim()
  if (trimmedPrefix.length >= 2) return trimmedPrefix.slice(0, 160)
  const largest = files.reduce((current, file) => file.size > current.size ? file : current, files[0]!)
  return productName(largest.name)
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

type UploadPhase = 'upload' | 'create' | 'attach' | 'parse'

function errorCodeOf(value: unknown): string {
  const responseCode = value instanceof ProductsApiError && isRecord(value.body) && typeof value.body.code === 'string'
    ? value.body.code
    : undefined
  return responseCode ?? (value instanceof ProductUploadError ? value.code : undefined)
    ?? (value instanceof ParseJobIntegrityError ? 'PARSE_JOB_INTEGRITY_FAILED' : undefined) ?? '未知'
}

function friendlyError(value: unknown, phase: UploadPhase = 'parse'): string {
  const code = errorCodeOf(value)
  const messages: Record<string, string> = {
    UPLOAD_STORAGE_UNREACHABLE: '存储服务不可达，请联系管理员检查对象存储公网地址。',
    UPLOAD_COMPLETE_FAILED: '文件上传确认失败，请重试；若持续失败，请联系管理员检查 CORS 与 ETag 配置。',
    FILE_TOO_LARGE: '文件超过可上传上限，请压缩或拆分后再试。',
    PRODUCT_PARSE_NOT_ENTITLED: '当前租户未开通产品资料解析额度，请联系管理员开通相关权限。',
    PRODUCT_PARSE_QUEUE_STALLED: '资料已上传，但解析队列长时间未处理，请联系管理员检查 worker 进程。',
    PRODUCT_PARSE_FAILED: '资料已上传，但解析失败，请重试；若持续失败，请联系管理员检查解析服务。',
    PRODUCT_PARSE_TIMEOUT: '资料已上传，但解析超时，请重试；若持续失败，请联系管理员检查解析服务。',
    PARSE_TIMEOUT: '资料已上传，但解析超时，请重试；若持续失败，请联系管理员检查解析服务。',
    PARSE_NO_USABLE_CONTENT: '资料已上传，但解析完成后没有读到可用内容，请确认文件内容后重试。',
    PARSE_CONTENT_EMPTY: '资料已上传，但解析完成后没有读到可用内容，请确认文件内容后重试。',
    PARSE_INVALID_EVIDENCE: '资料已上传，但解析完成后没有读到可用内容，请确认文件内容后重试。',
    FILE_TYPE_UNSUPPORTED: '该文件格式不受支持，请上传 DOC / DOCX / XLS / XLSX / PDF / ZIP 或常见图片。',
    FILE_TYPE_MISMATCH: '文件扩展名与实际内容不一致。',
    PARSE_DOCUMENT_ENCRYPTED: '文件已加密或受密码保护，无法读取。',
    PARSE_INVALID_DOCUMENT: '文件为空、损坏或不是有效的 Office / PDF / 图片资料。',
    PARSE_MIME_MISMATCH: '文件内容与声明格式不一致。',
  }
  // 未收录的内部码不透传到界面，统一回落为通用文案。
  if (phase === 'attach' && value instanceof ProductsApiError && value.status >= 500) {
    return '文件已上传，但未能绑定到目标产品，请稍后重试。'
  }
  if (phase === 'parse' && code === 'PRODUCT_PARSE_SOURCE_INVALID') {
    return '资料已上传，但解析时找不到原始文件，请重新上传。'
  }
  return messages[code] ?? (value instanceof ParseJobIntegrityError ? value.message : UPLOAD_FAILURE_MESSAGE)
}

function parseFailureMessage(code: string, reason: ProductParseFailureReason | undefined): string {
  if (code === 'PRODUCT_PARSE_QUEUE_STALLED') {
    return '资料已上传，但解析队列长时间未处理，请联系管理员检查 worker 进程。'
  }
  if (code === 'PRODUCT_PARSE_TIMEOUT' || code === 'PARSE_TIMEOUT') {
    return '资料已上传，但解析超时，请重试；若持续失败，请联系管理员检查解析服务。'
  }
  if (code === 'PARSE_NO_USABLE_CONTENT' || code === 'PARSE_CONTENT_EMPTY' || code === 'PARSE_INVALID_EVIDENCE') {
    return '资料已上传，但解析完成后没有读到可用内容，请确认文件内容后重试。'
  }
  const messages: Partial<Record<ProductParseFailureReason, string>> = {
    TIMEOUT: '资料已上传，但解析超时，请重试；若持续失败，请联系管理员检查解析 worker。',
    INPUT_INVALID: '资料已上传，但内容无法解析，请确认文件未损坏或加密后重试。',
    PROVIDER_UNAVAILABLE: '资料已上传，但解析服务暂时不可用，请稍后重试；若持续失败，请联系管理员。',
    OUTPUT_INVALID: '资料已上传，但解析完成后没有读到可用内容，请确认文件内容后重试。',
    WORKER_UNAVAILABLE: '资料已上传，但解析服务未正常处理任务，请联系管理员检查处理服务。',
    CANCELLED: '资料已上传，但解析任务已取消，请重新上传或重试。',
    UNKNOWN: '资料已上传，但解析失败，请重试；若持续失败，请联系管理员检查解析服务。',
  }
  return (reason && messages[reason]) ?? '资料已上传，但解析失败，请重试；若持续失败，请联系管理员检查解析服务。'
}

function isNotFoundError(value: unknown): boolean {
  return value instanceof ProductsApiError && value.status === 404
}

async function runWithConcurrency<T>(
  items: readonly T[], limit: number, worker: (item: T) => Promise<void>,
): Promise<void> {
  let nextIndex = 0
  const run = async () => {
    while (nextIndex < items.length) {
      const index = nextIndex
      nextIndex += 1
      const item = items[index]
      if (item !== undefined) await worker(item)
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, () => run()))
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
