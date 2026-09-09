import { useEffect, useRef, useState, useLayoutEffect } from 'react'
import type { ChangeEvent, DragEvent, MutableRefObject, RefObject } from 'react'
import { motion } from 'framer-motion'
import { useLenisPreventWhenScrollable } from '@/hooks/useLenisPreventWhenScrollable'
import { AlertCircle, Check, CheckCircle2, Clipboard, CloudUpload, FileSearch, FileText, Gem, Loader2, Play, X } from 'lucide-react'
import { toast } from 'sonner'
import type { KnowledgeEntryView } from '@aivoya/contracts/products'

import { AgentAvatar, SectionCard } from '@/components/shared'
import { useLanguage } from '@/i18n/LanguageProvider'
import { originalText } from '@/i18n/types'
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
const UPLOAD_FAILURE_MESSAGE_KEY = 'products.uploadFailure'
// These strings are persisted data, a proper name, or internal invariants rather than translatable UI copy.
const UNNAMED_PRODUCT = originalText('未命名产品')
const XIWEI_NAME = originalText('析微')
const PARSE_JOB_INTEGRITY_ERROR = originalText('解析任务返回了不匹配的产品资料')
const MISSING_TARGET_PRODUCT_ERROR = originalText('未选择目标产品')

type Translator = ReturnType<typeof useLanguage>['t']
type UiMessage = { readonly key: string } | { readonly text: string }

function uiMessageText(message: UiMessage | undefined, t: Translator): string {
  if (!message) return ''
  return 'text' in message ? message.text : t(message.key)
}

class ParseJobIntegrityError extends Error {
  constructor() {
    super(PARSE_JOB_INTEGRITY_ERROR)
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
  readonly error?: UiMessage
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
  readonly error?: UiMessage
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
  /**
   * 该产品已有的资料。用来挡住字节完全相同的重复上传——重复解析一份一模一样的
   * 文件既要付费，又会在知识里造出两条同样的条目，而界面此前一声不吭。
   */
  existingFiles?: readonly { originalName: string; sha256: string }[]
  compact?: boolean
}

export function UploadPanel({
  openPickerRef, onCanonicalProductChanged, clientOptions, products = [],
  targetProductId, targetProductName, existingFiles = [], compact = false,
}: UploadPanelProps = {}) {
  const { t } = useLanguage()
  const tRef = useRef(t)
  useLayoutEffect(() => { tRef.current = t }, [t])
  const [queue, setQueue] = useState<readonly QueueItem[]>([])
  const [busy, setBusy] = useState(false)
  const [pendingFiles, setPendingFiles] = useState<readonly File[] | null>(null)
  const [assignmentMode, setAssignmentMode] = useState<AssignmentMode>('new')
  const [pendingProductName, setPendingProductName] = useState('')
  const [appendSearch, setAppendSearch] = useState('')
  const [appendProductId, setAppendProductId] = useState('')
  const queueScrollRef = useLenisPreventWhenScrollable<HTMLUListElement>()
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
          errorCode: job.errorCode ?? undefined, occurredAt: new Date().toISOString(),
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
        toast.success(tRef.current('products.materialRead'), { description: fileName })
        return
      }
      if (job.status === 'DEAD' || job.status === 'CANCELLED' || job.status === 'BLOCKED') {
        patchItem(itemId, {
          stage: 'failed', progress: 0,
          error: parseFailureMessage(job.errorCode ?? 'PRODUCT_PARSE_FAILED', parseFailureReason(job.result)),
          errorCode: job.errorCode ?? parseFailureReason(job.result), occurredAt: new Date().toISOString(),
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
      patchItem(itemId, { stage: 'parsing', error: { key: 'products.statusReadRetrying' } })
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
      toast.error(tRef.current('products.growthWorkflowStartFailed'), { description: uiMessageText(message, tRef.current) })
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
        id, fileName: file.name, fileSize: file.size, fileType: file.type,
        occurredAt: new Date().toISOString(), stage: 'uploading' as const, progress: 0,
      })),
      ...current,
    ])

    let sharedProductId = assignment.productId
    try {
      if (assignment.mode === 'new') {
        const product = await retryTransientCommand(
          () => createProduct({ name: assignment.productName || UNNAMED_PRODUCT }, clientOptions, `new:${items[0]?.operationKey}:product`),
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
          if (!productId) throw new Error(MISSING_TARGET_PRODUCT_ERROR)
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
            error: appendTargetDeleted ? { key: 'products.appendTargetDeleted' } : friendlyError(error, phase),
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

  const openConfirmation = (accepted: readonly File[]) => {
    if (accepted.length === 0) return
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

  const handleFiles = (files: FileList | null) => {
    if (!files || files.length === 0 || busy) return
    const candidates: File[] = []
    let rejected = 0
    for (const file of Array.from(files)) {
      const extension = file.name.split('.').pop()?.toLowerCase()
      if (!extension || !ACCEPTED_EXTENSIONS.includes(extension as typeof ACCEPTED_EXTENSIONS[number]) || file.size === 0) rejected += 1
      else candidates.push(file)
    }
    if (rejected > 0) toast.warning(tRef.current('products.someFilesNotUploaded'), { description: tRef.current('products.acceptedFileTypes') })
    // 没有已有资料可比时不进异步分支：确认条应当在同一拍出现，别为查重平白拖一帧。
    if (existingFiles.length === 0) {
      openConfirmation(candidates)
      return
    }
    void partitionDuplicates(candidates, existingFiles).then(({ accepted, duplicates }) => {
      if (!mounted.current) return
      if (duplicates.length > 0) {
        toast.warning(tRef.current('products.duplicateFileSkipped'), {
          description: tRef.current('products.duplicateFileSkippedDetail', { files: duplicates.join('、') }),
        })
      }
      openConfirmation(accepted)
    })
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
      title={compact ? t('products.addMaterials') : t('products.uploadAndParse')}
      description={compact ? t('products.compactUploadDescription') : t('products.uploadDescription')}
      contentClassName="p-5"
    >
      {!compact && (
        <motion.div
          role="button" tabIndex={busy ? -1 : 0} aria-label={t('products.uploadProductMaterialsAria')} aria-disabled={busy}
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
          <p className="mt-3 text-body-sm font-semibold text-sand-800">{t('products.dragOrSelectMaterials')}</p>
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
          lockedTo={targetProductId ? targetProductName ?? t('products.currentProduct') : undefined}
        />
      )}

      <div className={cn(!compact && 'mt-5')}>
        <div className="mb-2 flex items-center justify-between text-caption text-sand-500">
          <span className="font-medium text-sand-600">{t('products.parseQueue')}</span>
          <span>
            <span className="font-mono text-info">{activeCount}</span>
            {t(activeCount === 1 ? 'products.processingSuffixOne' : 'products.processingSuffixMany')}
            {' · '}
            <span className="font-mono text-success">{doneCount}</span>
            {t(doneCount === 1 ? 'products.completedSuffixOne' : 'products.completedSuffixMany')}
          </span>
        </div>
        {queue.length === 0 ? (
          <div className="flex min-h-[72px] items-center justify-center rounded-md border border-dashed border-sand-200 px-4 text-caption text-sand-400">{t('products.queueEmpty')}</div>
        ) : (
          <ul ref={queueScrollRef} className="flex max-h-[420px] flex-col gap-2 overflow-y-auto">{queue.map((item) => <QueueRow key={item.id} item={item} onLaunchGrowthRun={launchGrowthRun} />)}</ul>
        )}
      </div>

      {queue.some((item) => item.evidence) && (
        <div className="mt-5">
          <p className="mb-2 text-caption font-medium text-sand-600">{t('products.currentUploadResults')}</p>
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
  const errorScrollRef = useLenisPreventWhenScrollable<HTMLDivElement>()
  const { t } = useLanguage()
  const single = files.length === 1

  if (lockedTo) {
    return (
      <section ref={containerRef} className="mt-5 rounded-lg border border-pine-200 bg-pine-50/60 p-4" data-testid="assignment-confirmation">
        <h3 className="text-body-sm font-semibold text-sand-900">{t('products.confirmBeforeUpload')}</h3>
        <p className="mt-1 text-body-sm text-sand-700">
          {t(files.length === 1 ? 'products.materialsWillBeAddedOne' : 'products.materialsWillBeAddedMany', { count: files.length })}<span className="font-medium text-pine-800">{lockedTo}</span>
        </p>
        <ul className="mt-2 space-y-0.5">
          {files.slice(0, 4).map((file) => (
            <li key={file.name} className="truncate text-caption text-sand-500">{file.name}</li>
          ))}
          {files.length > 4 && <li className="text-caption text-sand-400">{t(files.length - 4 === 1 ? 'products.moreMaterialsOne' : 'products.moreMaterialsMany', { count: files.length - 4 })}</li>}
        </ul>
        <div className="mt-4 flex items-center gap-2">
          <button
            type="button"
            onClick={onConfirm}
            disabled={busy}
            className="rounded-md bg-pine-800 px-3 py-2 text-body-sm font-medium text-white transition-colors hover:bg-pine-700 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {t('products.startUpload')}
          </button>
          <button
            type="button"
            onClick={onCancel}
            disabled={busy}
            className="rounded-md border border-sand-300 bg-white px-3 py-2 text-body-sm text-sand-700 transition-colors hover:border-sand-400 disabled:opacity-50"
          >
            {t('products.cancel')}
          </button>
        </div>
      </section>
    )
  }

  return (
    <section ref={containerRef} className="mt-5 rounded-lg border border-pine-200 bg-pine-50/60 p-4" data-testid="assignment-confirmation">
      <div>
        <h3 className="text-body-sm font-semibold text-sand-900">{t('products.confirmMaterialAssignment')}</h3>
        <p className="mt-1 text-caption text-sand-600">
          {t(files.length === 1 ? 'products.selectedMaterialsOne' : 'products.selectedMaterialsMany', { count: files.length })}
          {!single && t('products.sameProductUploadHint')}
        </p>
      </div>
      <div className="mt-4 grid gap-2 md:grid-cols-2">
        <AssignmentOption
          checked={mode === 'new'}
          value="new"
          label={t('products.createNewProduct')}
          description={single ? t('products.createProductFromOneMaterial') : t('products.createProductFromMaterials', { count: files.length })}
          onChange={() => onModeChange('new')}
        />
        <AssignmentOption
          checked={mode === 'append'}
          value="append"
          label={t('products.addToExistingProduct')}
          description={t('products.attachToSelectedProduct')}
          onChange={() => onModeChange('append')}
        />
      </div>
      {mode === 'new' && (
        <label className="mt-4 block text-caption font-medium text-sand-700">
          {t('products.productName')}
          <input
            aria-label={t('products.productName')}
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
            {t('products.searchExistingProducts')}
            <input
              aria-label={t('products.searchExistingProducts')}
              value={search}
              onChange={(event) => onSearchChange(event.target.value)}
              placeholder={t('products.searchByProductName')}
              className="mt-1 h-9 w-full rounded-md border border-sand-300 bg-white px-3 text-body-sm font-normal outline-none focus:border-pine-600 focus:ring-2 focus:ring-pine-200"
            />
          </label>
          <div ref={errorScrollRef} className="mt-2 max-h-32 space-y-1 overflow-y-auto">
            {products.length === 0 && <p className="px-2 py-1 text-caption text-sand-500">{t('products.noMatchingProducts')}</p>}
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
        <p className="text-caption text-sand-500">{mode === 'append' && selectedProductId
          ? t('products.willAddTo', { product: products.find(({ id }) => id === selectedProductId)?.name ?? t('products.selectedProduct') })
          : t('products.progressAfterAssignment')}</p>
        <div className="flex shrink-0 items-center gap-2">
          <button
            type="button"
            onClick={onCancel}
            disabled={busy}
            className="rounded-md border border-sand-300 bg-white px-3 py-2 text-body-sm text-sand-700 transition-colors hover:border-sand-400 disabled:opacity-50"
          >
            {t('products.cancel')}
          </button>
          <button
            type="button"
            onClick={onConfirm}
            disabled={busy || (mode === 'append' && !selectedProductId) || (mode === 'new' && productName.trim().length === 0)}
            className="rounded-md bg-pine-800 px-3 py-2 text-body-sm font-medium text-white transition-colors hover:bg-pine-700 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {t('products.startUpload')}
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
  const { t } = useLanguage()
  const tRef = useRef(t)
  useLayoutEffect(() => { tRef.current = t }, [t])
  const Icon = item.stage === 'done' ? Check : item.stage === 'failed' ? X : item.stage === 'parsing' ? Gem : FileText
  return (
    <li className={cn('rounded-md border p-3', item.stage === 'failed' ? 'border-danger/30 bg-danger/5' : 'border-sand-200 bg-white')}>
      <div className="flex items-center gap-2">
        <span className={cn('flex h-7 w-7 items-center justify-center rounded-md', item.stage === 'done' ? 'bg-success/10 text-success' : item.stage === 'failed' ? 'bg-danger/10 text-danger' : 'bg-info-bg text-info')}><Icon size={14} /></span>
        <span className="min-w-0 flex-1 truncate text-body-sm font-medium text-sand-800">{item.fileName}</span>
        <span className="flex items-center gap-1 text-caption text-sand-500"><AgentAvatar agent="xiwei" size={20} /> {XIWEI_NAME}</span>
      </div>
      <div className="mt-2 flex items-center gap-2">
        <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-sand-200"><div className={cn('h-full', item.stage === 'failed' ? 'bg-danger' : item.stage === 'done' ? 'bg-success' : 'bg-pine-600')} style={{ width: `${item.progress}%` }} /></div>
        <span className="w-9 text-right font-mono text-caption text-sand-500">{item.progress}%</span>
      </div>
      {item.error ? (
        <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
          <p className="text-caption text-danger">{uiMessageText(item.error, t)}</p>
          <button type="button" onClick={() => void copyDiagnosticInfo(item, (key, vars) => tRef.current(key, vars))} className="inline-flex items-center gap-1 text-caption font-medium text-sand-600 hover:text-pine-700">
            <Clipboard size={12} />{t('products.copyDiagnostics')}
          </button>
        </div>
      ) : (
        <div className="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-caption text-sand-500">
          <span className="inline-flex items-center gap-1"><CloudUpload size={11} />{queueStageLabel(item, t)}</span>
          {item.stage === 'parsing' && <span className="inline-flex items-center gap-1"><FileSearch size={11} />{parseStatusLabel(item.parseStatus, t)}</span>}
          {item.stage === 'parsing' && item.imageProgress && (
            <span className="inline-flex items-center gap-1" data-testid="image-progress">
              <FileSearch size={11} />{t('products.imageReadProgress', { completed: item.imageProgress.completed, total: item.imageProgress.total })}
            </span>
          )}
        </div>
      )}
      {item.growthRun && <GrowthRunStatus item={item} onLaunch={() => onLaunchGrowthRun(item)} />}
    </li>
  )
}

function queueStageLabel(item: QueueItem, t: Translator): string {
  if (item.stage === 'uploading') return t('products.stageUploading')
  if (item.stage === 'creating' || item.stage === 'attaching') return t('products.stageAssigning')
  if (item.stage === 'parsing') {
    if (item.parseStatus === 'RUNNING') return t('products.stageParsing')
    return t('products.stageWaiting')
  }
  if (item.stage === 'done') return t('products.stageDone')
  if (item.stage === 'failed') return t('products.stageReadFailed')
  return String(item.stage)
}

async function copyDiagnosticInfo(item: QueueItem, t: Translator): Promise<void> {
  const unknown = t('products.unknown')
  const diagnostic = [
    `uploadId: ${item.uploadId ?? unknown}`,
    `productId: ${item.productId ?? unknown}`,
    `productFileId: ${item.productFileId ?? unknown}`,
    `jobId: ${item.jobId ?? unknown}`,
    `errorCode: ${item.errorCode ?? unknown}`,
    `fileName: ${item.fileName || unknown}`,
    `fileSize: ${Number.isFinite(item.fileSize) ? `${item.fileSize} bytes` : unknown}`,
    `fileType: ${item.fileType || unknown}`,
    `occurredAt: ${item.occurredAt || unknown}`,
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
    toast.success(t('products.diagnosticsCopied'))
  } catch {
    toast.error(t('products.copyFailed'))
  }
}

function GrowthRunStatus({ item, onLaunch }: { item: QueueItem; onLaunch: () => void }) {
  const { t } = useLanguage()
  const growthRun = item.growthRun
  if (!growthRun) return null
  const canLaunch = growthRun.status === 'idle' || growthRun.status === 'failed'
  const label = growthRun.status === 'starting'
    ? t('products.growthStarting')
    : growthRun.status === 'running'
      ? t('products.growthRunning')
      : growthRun.status === 'done'
        ? t('products.growthDone')
        : growthRun.status === 'failed'
          ? t('products.growthStartFailed')
          : growthRun.status === 'idle'
            ? t('products.growthAwaitingUser')
            : String(growthRun.status)
  return (
    <div className="mt-3 border-t border-sand-200 pt-3" data-testid="growth-run-status">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="inline-flex items-center gap-1.5 text-caption font-medium text-sand-700">
          {growthRun.status === 'failed' ? <AlertCircle size={13} className="text-danger" /> : growthRun.status === 'done' ? <CheckCircle2 size={13} className="text-success" /> : growthRun.status === 'running' || growthRun.status === 'starting' ? <Loader2 size={13} className="animate-spin text-amber-600" /> : <Play size={13} className="text-pine-700" />}
          {t('products.growthWorkflowStatus', { status: label })}
        </span>
        {canLaunch && (
          <button
            type="button"
            onClick={onLaunch}
            className="rounded-md border border-pine-200 bg-pine-50 px-2.5 py-1 text-caption font-medium text-pine-800 transition-colors hover:border-pine-300 hover:bg-pine-100"
          >
            {growthRun.status === 'failed' ? t('products.startAgain') : t('products.startGrowthWorkflow')}
          </button>
        )}
      </div>
      {growthRun.status === 'idle' && <p className="mt-1 text-caption text-sand-500">{t('products.growthWorkflowConfirmation')}</p>}
      {growthRun.status === 'running' && <p className="mt-1 text-caption text-sand-500">{t('products.growthWorkflowAlreadyRunning')}</p>}
      {growthRun.error && <p className="mt-1 text-caption text-danger" role="alert">{uiMessageText(growthRun.error, t)}</p>}
    </div>
  )
}

function productName(fileName: string): string {
  return fileName.replace(/\.[^.]+$/u, '').trim().slice(0, 160) || UNNAMED_PRODUCT
}

function suggestProductName(files: readonly File[]): string {
  const names = files.map(({ name }) => productName(name))
  if (names.length === 0) return UNNAMED_PRODUCT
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

function growthRunStartFailureMessage(value: unknown): UiMessage {
  if (value instanceof ProductsApiError && isRecord(value.body)) {
    const detail = isRecord(value.body.error) && typeof value.body.error.message === 'string'
      ? value.body.error.message
      : typeof value.body.message === 'string' ? value.body.message : undefined
    if (detail) return { text: detail }
  }
  return { key: 'products.growthRunStartFallback' }
}

function growthRunFailureMessage(run: GrowthRunView): UiMessage {
  const detail = run.error?.message ?? run.agents.find((agent) => agent.status === 'failed')?.error
  return detail ? { text: detail } : { key: 'products.growthRunFailureFallback' }
}

function isParseJobStatus(value: string): value is ParseJobStatus {
  return value === 'ACCEPTED' || value === 'QUEUED' || value === 'RUNNING'
}

function parseStatusLabel(status: ParseJobStatus | undefined, t: Translator): string {
  if (status === undefined) return t('products.readingContent')
  if (status === 'ACCEPTED') return t('products.fileStatusQueued')
  if (status === 'QUEUED') return t('products.fileStatusEnqueued')
  if (status === 'RUNNING') return t('products.readingContent')
  return String(status)
}

type UploadPhase = 'upload' | 'create' | 'attach' | 'parse'

function errorCodeOf(value: unknown): string {
  const responseCode = value instanceof ProductsApiError && isRecord(value.body) && typeof value.body.code === 'string'
    ? value.body.code
    : undefined
  return responseCode ?? (value instanceof ProductUploadError ? value.code : undefined)
    ?? (value instanceof ParseJobIntegrityError ? 'PARSE_JOB_INTEGRITY_FAILED' : undefined) ?? ''
}

function friendlyError(value: unknown, phase: UploadPhase = 'parse'): UiMessage {
  const code = errorCodeOf(value)
  const messages: Record<string, string> = {
    UPLOAD_STORAGE_UNREACHABLE: 'products.errorUploadStorageUnreachable',
    UPLOAD_COMPLETE_FAILED: 'products.errorUploadCompleteFailed',
    FILE_TOO_LARGE: 'products.errorFileTooLarge',
    PRODUCT_PARSE_NOT_ENTITLED: 'products.errorParseNotEntitled',
    PRODUCT_PARSE_QUEUE_STALLED: 'products.errorParseQueueStalled',
    PRODUCT_PARSE_FAILED: 'products.errorParseFailed',
    PRODUCT_PARSE_TIMEOUT: 'products.errorParseTimeout',
    PARSE_TIMEOUT: 'products.errorParseTimeout',
    PARSE_NO_USABLE_CONTENT: 'products.errorNoUsableContent',
    PARSE_CONTENT_EMPTY: 'products.errorNoUsableContent',
    PARSE_INVALID_EVIDENCE: 'products.errorNoUsableContent',
    FILE_TYPE_UNSUPPORTED: 'products.errorFileTypeUnsupported',
    FILE_TYPE_MISMATCH: 'products.errorFileTypeMismatch',
    PARSE_DOCUMENT_ENCRYPTED: 'products.errorDocumentEncrypted',
    PARSE_INVALID_DOCUMENT: 'products.errorInvalidDocument',
    PARSE_MIME_MISMATCH: 'products.errorMimeMismatch',
  }
  // 未收录的内部码不透传到界面，统一回落为通用文案。
  if (phase === 'attach' && value instanceof ProductsApiError && value.status >= 500) {
    return { key: 'products.errorAttachFailed' }
  }
  if (phase === 'parse' && code === 'PRODUCT_PARSE_SOURCE_INVALID') {
    return { key: 'products.errorSourceInvalid' }
  }
  if (Object.prototype.hasOwnProperty.call(messages, code)) return { key: messages[code] }
  return { key: value instanceof ParseJobIntegrityError ? 'products.errorParseIntegrity' : UPLOAD_FAILURE_MESSAGE_KEY }
}

function parseFailureMessage(code: string, reason: ProductParseFailureReason | undefined): UiMessage {
  if (code === 'PRODUCT_PARSE_QUEUE_STALLED') {
    return { key: 'products.errorParseQueueStalled' }
  }
  if (code === 'PRODUCT_PARSE_TIMEOUT' || code === 'PARSE_TIMEOUT') {
    return { key: 'products.errorParseTimeout' }
  }
  if (code === 'PARSE_NO_USABLE_CONTENT' || code === 'PARSE_CONTENT_EMPTY' || code === 'PARSE_INVALID_EVIDENCE') {
    return { key: 'products.errorNoUsableContent' }
  }
  const messages: Partial<Record<ProductParseFailureReason, string>> = {
    TIMEOUT: 'products.errorParseWorkerTimeout',
    INPUT_INVALID: 'products.errorInputInvalid',
    PROVIDER_UNAVAILABLE: 'products.errorProviderUnavailable',
    OUTPUT_INVALID: 'products.errorNoUsableContent',
    WORKER_UNAVAILABLE: 'products.errorWorkerUnavailable',
    CANCELLED: 'products.errorParseCancelled',
    UNKNOWN: 'products.errorParseFailed',
  }
  const key = reason && Object.prototype.hasOwnProperty.call(messages, reason) ? messages[reason] : undefined
  return { key: key ?? 'products.errorParseFailed' }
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

/**
 * 按 SHA-256 挑出与已有资料字节完全相同的文件。
 *
 * 不按文件名判断：同名的修订版是常见且合法的，挡掉才是错的；反过来改了名的同一份
 * 文件仍然是重复。摘要算不出来时（非安全上下文没有 crypto.subtle）一律放行——
 * 宁可漏挡一次，也不能因为环境差异把正常上传拦下来。
 */
async function partitionDuplicates(
  files: readonly File[],
  existing: readonly { originalName: string; sha256: string }[],
): Promise<{ accepted: File[]; duplicates: string[] }> {
  if (files.length === 0 || existing.length === 0) return { accepted: [...files], duplicates: [] }
  const digest = globalThis.crypto?.subtle?.digest
  if (typeof digest !== 'function') return { accepted: [...files], duplicates: [] }
  const known = new Set(existing.map((file) => file.sha256.toLowerCase()))
  const accepted: File[] = []
  const duplicates: string[] = []
  for (const file of files) {
    let hash: string | null = null
    try {
      const buffer = await globalThis.crypto.subtle.digest('SHA-256', await file.arrayBuffer())
      hash = Array.from(new Uint8Array(buffer)).map((byte) => byte.toString(16).padStart(2, '0')).join('')
    } catch {
      hash = null
    }
    if (hash && known.has(hash)) duplicates.push(file.name)
    else accepted.push(file)
  }
  return { accepted, duplicates }
}
