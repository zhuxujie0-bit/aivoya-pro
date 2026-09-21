import { useEffect, useRef, useState, useLayoutEffect } from 'react'
import type { ChangeEvent, DragEvent, MutableRefObject, ReactNode, RefObject } from 'react'
import { motion } from 'framer-motion'
import { useLenisPreventWhenScrollable } from '@/hooks/useLenisPreventWhenScrollable'
import { AlertCircle, Check, CheckCircle2, Clipboard, CloudUpload, FileSearch, FileText, Gem, Loader2, Play, X } from 'lucide-react'
import { toast } from 'sonner'
import type { KnowledgeEntryView } from '@aivoya/contracts/products'

import { AgentAvatar, SectionCard } from '@/components/shared'
import { useLanguage } from '@/i18n/LanguageProvider'
import { originalText } from '@/i18n/types'
import { cn } from '@/lib/utils'
import { useUploadQueueStore } from './upload-queue-store'
import {
  archiveProduct,
  attachProductFile,
  createProduct,
  getGrowthRun,
  getProduct,
  getProductDimensionScores,
  getProductJob,
  getProductProfileImages,
  listProductKnowledge,
  parseProductFile,
  ProductsApiError,
  ProductUploadError,
  listProductFiles,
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
import { MaterialReadOutcome } from './MaterialReadOutcome'
import { ProductCombobox } from './ProductCombobox'
import { PROGRESS_TICK_MS, displayPercent, resolveQueueTarget } from './parse-progress'
import { useSmoothProgress } from './useSmoothProgress'
import { productEvidenceFromJob, type ProductEvidenceViewModel } from './product-evidence'
import { notifyProductProfileImagesStarted } from './profile-image-state'

const ACCEPTED_EXTENSIONS = ['doc', 'docx', 'xls', 'xlsx', 'pdf', 'png', 'jpg', 'jpeg', 'webp', 'zip'] as const
const FILE_ACCEPT = ACCEPTED_EXTENSIONS.map((extension) => `.${extension}`).join(',')

/** 同名 + 同大小 + 同修改时间视作同一个文件：跨文件夹分批选时，重复挑中的不会进两次。 */
const pendingFileKey = (file: File) => `${file.name}:${file.size}:${file.lastModified}`

/** 把新选的一批并入已选列表，保持原有顺序，重复的丢掉。 */
function mergePendingFiles(prev: readonly File[] | null, next: readonly File[]): readonly File[] {
  const merged = [...(prev ?? [])]
  const seen = new Set(merged.map(pendingFileKey))
  for (const file of next) {
    const key = pendingFileKey(file)
    if (seen.has(key)) continue
    seen.add(key)
    merged.push(file)
  }
  return merged
}

/**
 * 文件之间并行，分片仍然串行。上限取 3 是因为再往上只是把排队从这一层挪到浏览器
 * 对同一 host 的连接数限制里，进度反而更难读；而分片没有片级的失败重传恢复，
 * 一片失败就整个文件重来，所以先并行文件、后并行分片。
 */
const UPLOAD_FILE_CONCURRENCY = 3
const POLL_INTERVAL_MS = 1_500
/**
 * 解析任务列表里连续多少次读不到刚受理的 job 才认定它真的不存在。
 * 8 次 × 1.5s = 12 秒，足够盖住列表落后一两拍；再长就该让用户看到失败了。
 */
const PARSE_JOB_LISTING_MISS_LIMIT = 8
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
  /**
   * **原始**进度，不是显示值：上传阶段是浏览器侧的字节百分比，解析阶段是后端上报值，
   * 两者都是各自量纲下的 0-100。把它们映射到同一条单调的显示刻度是
   * `parse-progress.ts` 的事——那里才知道上传占多少、解析占多少。
   */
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
  /**
   * 让外部按钮唤起文件选择框。返回 false 表示没能打开（面板还没挂上，或正在上传中），
   * 调用方必须把原因说出来——真机上点了「添加资料」什么都不发生，就是因为这里
   * 静默失败：一个没赋值的 ref、或一个 disabled 的 input，都会让 click() 无声无息。
   */
  openPickerRef?: MutableRefObject<() => boolean>
  onCanonicalProductChanged?: () => void
  clientOptions?: ProductsClientOptions
  products?: readonly ProductView[]
  /** 产品详情页进来时归属已定：不再让人选，但仍然要确认一次才开传。 */
  targetProductId?: string
  /** 确认条上显示的目标产品名；没传就退化成中性文案。 */
  targetProductName?: string
  compact?: boolean
  /**
   * 去掉自带的白卡外框与抬头，交给容器（浮层）提供。
   * 产品详情页的「添加资料」是弹出式的，卡中卡会多一层边框和一个重复的标题。
   */
  bare?: boolean
}

export function UploadPanel({
  openPickerRef, onCanonicalProductChanged, clientOptions, products = [],
  targetProductId, targetProductName, compact = false, bare = false,
}: UploadPanelProps = {}) {
  const { t } = useLanguage()
  const tRef = useRef(t)
  useLayoutEffect(() => { tRef.current = t }, [t])
  /*
   * 队列优先放在应用级 store 里，这样切到别的板块再回来，进度还在。
   * 解析本身跑在后端（ParseJob），人离开不影响它，丢的只是前端可见性——
   * 而队列 state 和轮询守卫原先都在本组件内，一卸载就全没了。
   * 没有 Provider 时（单页渲染、单元测试）退回组件内 state，行为与以前一致。
   */
  const queueStore = useUploadQueueStore<QueueItem>()
  const [localQueue, setLocalQueue] = useState<readonly QueueItem[]>([])
  const queue = queueStore ? queueStore.items : localQueue
  const setQueue = queueStore ? queueStore.setItems : setLocalQueue
  const [busy, setBusy] = useState(false)
  const [pendingFiles, setPendingFiles] = useState<readonly File[] | null>(null)
  const [assignmentMode, setAssignmentMode] = useState<AssignmentMode>('new')
  const [pendingProductName, setPendingProductName] = useState('')
  const [appendSearch, setAppendSearch] = useState('')
  const [appendProductId, setAppendProductId] = useState('')
  const queueScrollRef = useLenisPreventWhenScrollable<HTMLUListElement>()
  const inputRef = useRef<HTMLInputElement>(null)
  const confirmationRef = useRef<HTMLElement>(null)
  const localMounted = useRef(true)
  /*
   * 轮询的存活守卫。有应用级 store 时用它的 alive——只要工作台还开着就为 true，
   * 于是切走板块后 setTimeout 里的轮询闭包还能继续把进度写回去，回来接着看。
   * 这正是「一离开进度就没了」的根因：原先守的是本组件的 mounted，一卸载就全停。
   */
  const mounted = queueStore ? queueStore.alive : localMounted
  const growthRunLocks = useRef(new Set<string>())

  useEffect(() => {
    localMounted.current = true
    if (openPickerRef) {
      openPickerRef.current = () => {
        const input = inputRef.current
        if (!input || input.disabled) return false
        input.click()
        return true
      }
    }
    /*
     * 只关掉组件自己的那个标记。应用级 alive 绝不能在这里置 false——
     * 那样一切走板块就又把轮询停了，正是要修的问题。它跟着工作台走，不跟着页面走。
     */
    return () => { localMounted.current = false }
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
   *
   * 但「幂等」同时意味着**失败也只有一次机会**：claimInitial 是
   * `createMany({ skipDuplicates })` 且要求两行都是新建的，只要 avatar/cover 行已经存在，
   * 不管它们是 READY 还是 FAILED，之后的 initial 都抢不到 claim，于是产品封面永远停在
   * 「生成失败」。真机上出图服务短暂不可达（代理端口改掉那次）就足以让一个产品终身没有封面。
   * 所以这里先读一次当前状态：上一轮失败过就走 `mode:"manual"`，它会把两行重置回
   * GENERATING 再跑一次；没失败过仍然走 initial，保持原来的幂等语义。
   */
  const profileImageLocks = useRef(new Set<string>())
  const ensureProfileImages = async (productId: string) => {
    if (profileImageLocks.current.has(productId)) return
    profileImageLocks.current.add(productId)
    try {
      const product = await getProduct(productId, clientOptions)
      await getProductDimensionScores(productId, clientOptions).catch(() => undefined)
      const current = await getProductProfileImages(productId, clientOptions).catch(() => undefined)
      const previouslyFailed = current?.avatar.status === 'failed' || current?.cover.status === 'failed'
      await requestProductProfileImages({ id: productId, name: product.name }, previouslyFailed ? 'manual' : 'initial')
      /*
        告诉页面上这个产品的卡片和详情页：可以开始盯着看了。

        少了这一句，它们就只能等下一次挂载才知道出图开始了——因为轮询只在读到 pending
        时才继续，而它们上一次读的时候（解析还没完）服务端一行都还没有，读到的是 empty。
        广播必须在这里、在服务端受理之后，此时 claimInitial 已经建好行，收到的人读一次
        必定是 pending，不存在竞态。
      */
      notifyProductProfileImagesStarted(productId)
    } catch {
      // 出图是增强，失败绝不能影响这次上传的结果。
    }
  }

  const poll = async (
    itemId: string, productId: string, productFileId: string, jobId: string, fileName: string,
    transientFailures = 0, listingMisses = 0,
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
      /*
        PRODUCT_PARSE_JOB_NOT_FOUND 不是服务端的判决，是客户端自己造出来的 404：
        getProductJob 在「这个产品的解析任务列表」里没找到刚受理的 job 就抛它。列表
        落后一两拍是正常的（刚 202 受理、或读到的是上一份分页快照），服务端那边任务照跑
        照完。把它当成终审，界面就会写着「这份资料没有读取成功」，而数据库里这条任务
        business_outcome 是 COMPLETE——同一份文件两次上传结果不一致就是这么来的。
        产品详情页早就按「列表可能落后」处理（保留还没被列出来的 ACCEPTED 任务），
        这里对齐同一套判断，只在连续找不到足够多次之后才认定失败。
      */
      if (errorCodeOf(error) === 'PRODUCT_PARSE_JOB_NOT_FOUND' && listingMisses < PARSE_JOB_LISTING_MISS_LIMIT) {
        patchItem(itemId, { stage: 'parsing', error: { key: 'products.statusReadRetrying' } })
        window.setTimeout(
          () => void poll(itemId, productId, productFileId, jobId, fileName, transientFailures, listingMisses + 1),
          POLL_INTERVAL_MS,
        )
        return
      }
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
              onUploadProgress: (progress) => patchItem(id, { stage: 'uploading', progress: Math.round(progress * 100) }),
            }, `${operationKey}:upload`),
          )
          patchItem(id, { uploadId, stage: 'attaching', progress: 100 })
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
    /*
      查重放在确认之后，不放在选文件那一刻。
      归属是在确认条里才选的：选文件时还不知道要传给哪个产品，也就无从判断"重复"。
      产品资料库那个入口因此一直没有去重——它拿不到任何可比对的文件清单。
      现在两个入口走同一条路：确认完拿到目标产品，再去比对它现有的资料。
      新建产品没有可比对的对象，直接放行。
    */
    void (async () => {
      const productId = assignmentMode === 'append' ? appendProductId : undefined
      const accepted = productId ? await withoutDuplicates(files, productId) : files
      if (accepted.length === 0) return
      await processFiles(accepted, {
        mode: assignmentMode,
        productId,
        productName: assignmentMode === 'new' ? pendingProductName.trim() : undefined,
      })
    })()
  }

  /** 挑掉与目标产品已有资料字节完全相同的文件，并说明跳过了哪些。 */
  const withoutDuplicates = async (files: readonly File[], productId: string): Promise<readonly File[]> => {
    let existing: readonly { sha256: string }[] = []
    try {
      const page = await listProductFiles(productId, clientOptions)
      existing = page.items
    } catch {
      // 读不到现有资料时放行：宁可漏挡一次，也不能因为一次读取失败挡住正常上传。
      return files
    }
    const { accepted, duplicates } = await partitionDuplicates(files, existing)
    if (duplicates.length > 0) {
      toast.warning(tRef.current('products.duplicateFileSkipped'), {
        description: tRef.current('products.duplicateFileSkippedDetail', { files: duplicates.join('、') }),
      })
    }
    return accepted
  }

  const openConfirmation = (accepted: readonly File[]) => {
    if (accepted.length === 0) return
    // 两个入口都要停在确认这一步：选完文件绝不自动开传。
    // 产品详情页进来时归属已经定死（当前产品），所以不给选项，只让人确认一下。
    const firstBatch = pendingFiles === null
    /*
     * 累积而不是覆盖。浏览器的 <input type="file" multiple> 一次只能选中同一个文件夹里的
     * 文件，跨文件夹必须分几次选；此前这里直接覆盖，于是换个文件夹再选，上一批就没了。
     * Google Drive / Dropbox / Notion / WeTransfer 的做法一致：选完进入待传列表，
     * 可以继续添加、可以逐个移除，确认前不开传。同名同大小同修改时间的按同一个文件去重。
     */
    setPendingFiles((prev) => mergePendingFiles(prev, accepted))
    // 第二批之后不要再动归属：产品名可能已经被人改过，重置会把输入冲掉。
    if (!firstBatch) return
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
    openConfirmation(candidates)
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
    <Shell
      bare={bare}
      compact={compact}
      actions={
        // 与下方拖拽框是同一个文件选择器：框可点可拖，这个按钮给习惯先找按钮的人。
        <button
          type="button"
          onClick={() => { const input = inputRef.current; if (input && !input.disabled) input.click() }}
          disabled={busy}
          className="inline-flex cursor-pointer items-center gap-1.5 rounded-md bg-pine-800 px-3 py-2 text-body-sm font-medium text-white transition-colors hover:bg-pine-700 disabled:cursor-not-allowed disabled:opacity-50"
        >
          <CloudUpload size={15} />
          {t('products.uploadMaterials')}
        </button>
      }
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
          // 跨文件夹要分几次选，所以确认阶段得能继续添加，也得能把选错的单独撤掉。
          onAddMore={() => { const input = inputRef.current; if (input && !input.disabled) input.click() }}
          onRemoveFile={(target) => {
            setPendingFiles((prev) => {
              const rest = (prev ?? []).filter((file) => pendingFileKey(file) !== pendingFileKey(target))
              // 一个不剩就退出确认态，回到干净的上传框，而不是留一张空卡片。
              return rest.length > 0 ? rest : null
            })
          }}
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

      {/*
        没有任务时整块不渲染。此前即使一条都没有，也留着标题加一条「上传后在此展示进度」的
        空框占掉一屏位置——那句话本身就是废话：没上传过的人不需要被告知，
        上传过的人自然会看到进度。
      */}
      {queue.length > 0 && (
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
        <ul ref={queueScrollRef} className="flex max-h-[420px] flex-col gap-2 overflow-y-auto">{queue.map((item) => <QueueRow key={item.id} item={item} onLaunchGrowthRun={launchGrowthRun} />)}</ul>
      </div>
      )}

    </Shell>
  )
}

/**
 * 面板外壳。**必须留在模块作用域**——它曾经定义在 UploadPanel 的渲染函数体里，
 * 于是每次 render 都是一个全新的函数，也就是一个全新的组件类型。React 遇到类型变化
 * 只有一个动作：卸载整棵旧子树、重建一棵新的。结果是每敲一个字，确认条里的
 * 「产品名称」输入框就换一个 DOM 节点，焦点随之丢失——真机上表现为「碰一下键盘就锁掉」。
 * 顺带受害的还有上传队列：1500ms 一次的轮询同样会把整个列表重建一遍。
 */
function Shell({ bare, compact, actions, children }: { bare: boolean; compact: boolean; actions?: ReactNode; children: ReactNode }) {
  const { t } = useLanguage()
  if (bare) return <div className="space-y-0">{children}</div>
  return (
    <SectionCard
      title={compact ? t('products.addMaterials') : t('products.uploadAndParse')}
      description={compact ? t('products.compactUploadDescription') : t('products.uploadDescription')}
      // 「上传资料」按钮放在这张卡的标题行右侧，而不是页面顶栏：
      // 它针对的就是这块「上传与解析」，放远了反而要让人先找一遍。
      actions={actions}
      contentClassName="p-5"
    >
      {children}
    </SectionCard>
  )
}

function AssignmentConfirmation({
  containerRef, files, mode, productName, onModeChange, onProductNameChange, search, onSearchChange,
  products, selectedProductId, onProductSelect, onConfirm, onCancel, onAddMore, onRemoveFile, busy, lockedTo,
}: {
  /** 面板出现时由父组件用它把确认条滚进视线。 */
  containerRef?: RefObject<HTMLElement | null>
  files: readonly File[]
  /** 再开一次文件选择器，把另一个文件夹里的文件并进来。 */
  onAddMore: () => void
  /** 移除其中一份，选错了不必整批重来。 */
  onRemoveFile: (file: File) => void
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

      {/*
        已选清单。跨文件夹的文件是分几次选进来的，看不到清单就不知道到底攒了哪些；
        选错一份也不该整批重来，所以每份都能单独撤掉。
      */}
      <ul className="mt-3 flex flex-wrap gap-1.5">
        {files.map((file) => (
          <li
            key={pendingFileKey(file)}
            className="flex max-w-[260px] items-center gap-1 rounded-md border border-sand-200 bg-white py-1 pl-2 pr-1 text-caption text-sand-700"
          >
            <span className="truncate">{file.name}</span>
            <button
              type="button"
              onClick={() => onRemoveFile(file)}
              disabled={busy}
              aria-label={t('products.removeSelectedMaterial', { file: file.name })}
              className="shrink-0 cursor-pointer rounded p-0.5 text-sand-400 transition-colors hover:text-sand-700 disabled:cursor-not-allowed disabled:opacity-50"
            >
              <X size={12} />
            </button>
          </li>
        ))}
      </ul>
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
          <p className="mb-1 text-caption font-medium text-sand-700">{t('products.searchExistingProducts')}</p>
          {/*
            原来是搜索框 + 一张常驻列表：不点也占版面，产品一多就成了一小段滚动条。
            改成 combobox——点开看全部、边打边缩小，和各家选择器的通行手感一致。
          */}
          <ProductCombobox
            options={products}
            selectedId={selectedProductId}
            onSelect={onProductSelect}
            query={search}
            onQueryChange={onSearchChange}
          />
        </div>
      )}
      <div className="mt-4 flex items-center justify-between gap-3">
        <p className="text-caption text-sand-500">{mode === 'append' && selectedProductId
          ? t('products.willAddTo', { product: products.find(({ id }) => id === selectedProductId)?.name ?? t('products.selectedProduct') })
          : t('products.progressAfterAssignment')}</p>
        <div className="flex shrink-0 items-center gap-2">
          {/* 跨文件夹得分几次选，所以确认阶段必须能接着添加，而不是取消重来。 */}
          <button
            type="button"
            onClick={onAddMore}
            disabled={busy}
            className="cursor-pointer rounded-md border border-sand-300 bg-white px-3 py-2 text-body-sm text-sand-700 transition-colors hover:border-sand-400 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {t('products.addMoreMaterials')}
          </button>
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
  const percent = displayPercent(useSmoothProgress(resolveQueueTarget(item)))
  return (
    <li className={cn('rounded-md border p-3', item.stage === 'failed' ? 'border-danger/30 bg-danger/5' : 'border-sand-200 bg-white')}>
      <div className="flex items-center gap-2">
        <span className={cn('flex h-7 w-7 items-center justify-center rounded-md', item.stage === 'done' ? 'bg-success/10 text-success' : item.stage === 'failed' ? 'bg-danger/10 text-danger' : 'bg-info-bg text-info')}><Icon size={14} /></span>
        <span className="min-w-0 flex-1 truncate text-body-sm font-medium text-sand-800">{item.fileName}</span>
        <span className="flex items-center gap-1 text-caption text-sand-500"><AgentAvatar agent="xiwei" size={20} /> {XIWEI_NAME}</span>
      </div>
      <div className="mt-2 flex items-center gap-2">
        {/*
          条本身用 transform: scaleX 推，不用 width：scaleX 走合成层，不会每一拍都触发
          布局回流——画册类资料要连着爬十几分钟，这个差别是实打实的。transition 的时长
          与推进的节拍等长，于是两拍之间由浏览器补间，看起来是连续流动而不是一格一格跳。
        */}
        <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-sand-200">
          <div
            data-testid="queue-progress-bar"
            className={cn(
              'h-full w-full origin-left transition-transform ease-linear',
              item.stage === 'failed' ? 'bg-danger' : item.stage === 'done' ? 'bg-success' : 'bg-pine-600',
            )}
            style={{ transform: `scaleX(${percent / 100})`, transitionDuration: `${PROGRESS_TICK_MS}ms` }}
          />
        </div>
        <span data-testid="queue-progress-percent" className="w-9 text-right font-mono text-caption text-sand-500">{percent}%</span>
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
          {/*
            队列里原来并排挂着两条状态：阶段（「已上传，排队中」）和作业状态（「排队中」）。
            同一件事说两遍，第二遍还更短、更少信息。只留阶段这一条——它同时交代了
            「传完了」和「在排队」，作业的 ACCEPTED / QUEUED 之分是队列内部实现，
            对用户没有区别。
          */}
          <span className="inline-flex items-center gap-1"><CloudUpload size={11} />{queueStageLabel(item, t)}</span>
          {item.stage === 'parsing' && item.imageProgress && (
            <span className="inline-flex items-center gap-1" data-testid="image-progress">
              <FileSearch size={11} />{t('products.imageReadProgress', { completed: item.imageProgress.completed, total: item.imageProgress.total })}
            </span>
          )}
          {/*
            读完之后的结论跟着这一行走。原来它在下面另起一整片证据卡片，把抽取出的每条
            原文又铺一遍——那些内容在产品详情的「已解析知识」里还会出现一次。
            结论本身不重复：只有它回答「这份资料图片读了没有」。
          */}
          {item.evidence && <MaterialReadOutcome outcome={item.evidence.outcome} describeSuccess />}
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
    // 权限不足是账号问题，不是文件问题。以前它落到兜底的「这份资料没有读取成功，换一份再试」，
    // 把责任推给文件，还指挥用户去做唯一不管用的事——换多少份都一样 403。
    PERMISSION_DENIED: 'products.errorProductManageDenied',
    AUTH_REQUIRED: 'products.errorAuthRequired',
  }
  // 未收录的内部码不透传到界面，统一回落为通用文案。
  if (phase === 'attach' && value instanceof ProductsApiError && value.status >= 500) {
    return { key: 'products.errorAttachFailed' }
  }
  if (phase === 'parse' && code === 'PRODUCT_PARSE_SOURCE_INVALID') {
    return { key: 'products.errorSourceInvalid' }
  }
  if (Object.prototype.hasOwnProperty.call(messages, code)) return { key: messages[code] }
  if (value instanceof ParseJobIntegrityError) return { key: 'products.errorParseIntegrity' }
  /*
    没有任何业务错误码时，这次失败来自链路本身：fetch 抛出的网络错误、5xx、408、429。
    这些都跟「这份资料」无关，却一直复用同一句「这份资料没有读取成功，换一份再试」——
    它把责任推给文件，还指挥用户去做唯一不管用的事（换一份）。同一份文件第二次传就成功，
    用户看到的却是两个矛盾的结论。这里把链路失败单独说清楚，并明确让他重传同一份。
  */
  if (isTransportFailure(value)) return { key: 'products.errorUploadInterrupted' }
  return { key: UPLOAD_FAILURE_MESSAGE_KEY }
}

/** 这次失败是否来自链路本身（网络中断 / 5xx / 408 / 429），而不是资料内容或用户输入。 */
function isTransportFailure(value: unknown): boolean {
  if (value instanceof ProductsApiError) return !isDeterministicClientError(value)
  // ProductUploadError 自带业务码，交给上面的映射表；其余全是 fetch 直接抛出的传输错误。
  return !(value instanceof ProductUploadError)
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

/**
 * 幂等键在重试之间保持不变，所以重试是安全的；决定结果的只是这个窗口够不够长。
 *
 * 原来是 3 次、100ms + 200ms——整个窗口不到 0.3 秒。比它长的中断（一次网关重启、
 * 一次 Wi-Fi 切换）必然穿透过去，于是同一份文件这一次失败、隔几秒再传就成功。
 * 4 次、300/900/2700ms 把窗口拉到约 4 秒，覆盖住常见的瞬时中断，同时仍然比用户
 * 自己重来一次快，也不会在真正的持续故障上把人吊太久。
 */
const TRANSIENT_RETRY_BACKOFF_MS = [300, 900, 2_700] as const

async function retryTransientCommand<T>(operation: () => Promise<T>): Promise<T> {
  let lastError: unknown
  for (let attempt = 0; attempt <= TRANSIENT_RETRY_BACKOFF_MS.length; attempt += 1) {
    try {
      return await operation()
    } catch (error) {
      if (isDeterministicClientError(error)) throw error
      lastError = error
      const delay = TRANSIENT_RETRY_BACKOFF_MS[attempt]
      if (delay !== undefined) await new Promise((resolve) => window.setTimeout(resolve, delay))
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
  existing: readonly { sha256: string }[],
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
