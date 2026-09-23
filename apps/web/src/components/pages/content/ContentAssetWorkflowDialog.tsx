import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { AlertCircle, Copy, FileDown, FileText, Loader2, RotateCcw, XCircle } from 'lucide-react'

import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Progress } from '@/components/ui/progress'
import { GenerationProgress } from './GenerationProgress'
import { createAssetClient, type AssetClient, type SignedAssetDownload } from '@/lib/assets/client'
import {
  ContentAssetClientError,
  createBrowserContentAssetWorkflowPort,
  mapContentAssetJobPresentation,
  type ContentAssetArtifact,
  type ContentAssetGenerationType,
  type ContentAssetJob,
  type ContentAssetWorkflowPort,
} from '@/lib/content-assets/client'
import { listProductFiles, listProducts, type ProductFileView, type ProductView } from '@/lib/products/client'
import { PRODUCTS_LIST_CACHE_KEY } from '@/lib/products/cache-keys'
import { readResourceCache, writeResourceCache } from '@/lib/cache/resource-cache'
import { cn } from '@/lib/utils'
import { useLanguage } from '@/i18n/LanguageProvider'
import { originalText, type TranslationKey, type TranslationVars } from '@/i18n/types'

const legacyActiveJobStorageKey = 'aivoya.content-asset.active-job'
const legacyActiveOperationStorageKey = 'aivoya.content-asset.active-operation'
const activeJobStorageKeyPrefix = `${legacyActiveJobStorageKey}:`
const activeOperationStorageKeyPrefix = `${legacyActiveOperationStorageKey}:`
const defaultPort = createBrowserContentAssetWorkflowPort()
const englishLocale = 'en-US' as const

interface GenerationTypeOption {
  readonly value: ContentAssetGenerationType
  readonly title: string
  readonly description: string
  readonly enabled: boolean
}

/** One switchboard for every generation entry rendered by this dialog. */
export const CONTENT_ASSET_GENERATION_TYPES = [
  { value: 'PRODUCT_MANUAL', title: originalText('产品手册'), description: originalText('英文网页与 PDF'), enabled: true },
  { value: 'POSTER', title: originalText('英文海报'), description: originalText('英文宣传海报图'), enabled: true },
  { value: 'FACTORY_TOUR', title: originalText('工厂巡礼'), description: originalText('工厂参观视频'), enabled: false },
  { value: 'DIGITAL_HUMAN', title: originalText('数字人讲解'), description: originalText('数字人产品讲解视频'), enabled: false },
] as const satisfies readonly GenerationTypeOption[]

const GENERATION_TYPE_TITLE_KEYS: Record<ContentAssetGenerationType, TranslationKey> = {
  PRODUCT_MANUAL: 'content.workflowProductManual',
  POSTER: 'content.workflowEnglishPoster',
  FACTORY_TOUR: 'content.workflowFactoryTour',
  DIGITAL_HUMAN: 'content.workflowDigitalHuman',
}

const GENERATION_TYPE_DESCRIPTION_KEYS: Record<ContentAssetGenerationType, TranslationKey> = {
  PRODUCT_MANUAL: 'content.workflowProductManualDescription',
  POSTER: 'content.workflowEnglishPosterDescription',
  FACTORY_TOUR: 'content.workflowFactoryTourDescription',
  DIGITAL_HUMAN: 'content.workflowDigitalHumanDescription',
}

const CONTENT_ASSET_ERROR_KEYS: Readonly<Record<string, TranslationKey>> = {
  CONTENT_ASSET_API_NOT_CONFIGURED: 'content.errorApiNotConfigured',
  CONTENT_ASSET_PRODUCT_REQUIRED: 'content.errorProductRequired',
  CONTENT_ASSET_SOURCE_FILES_INVALID: 'content.errorSourceFilesInvalid',
  CONTENT_ASSET_GENERATION_TYPE_INVALID: 'content.errorGenerationTypeInvalid',
  CONTENT_ASSET_PRODUCT_NOT_AVAILABLE: 'content.errorProductUnavailable',
  CONTENT_ASSET_SOURCE_FILE_NOT_AVAILABLE: 'content.errorSourceFileUnavailable',
  CONTENT_ASSET_REFERENCE_IMAGE_REQUIRED: 'content.errorReferenceImageRequired',
  CONTENT_ASSET_GROUNDED_KNOWLEDGE_REQUIRED: 'content.errorGroundedKnowledgeRequired',
  CONTENT_ASSET_GENERATION_TYPE_NOT_CONNECTED: 'content.errorGenerationTypeNotConnected',
  CONTENT_ASSET_WORKFLOW_UNAVAILABLE: 'content.errorWorkflowUnavailable',
  CONTENT_ASSET_PENDING_SUBMISSION_EXISTS: 'content.errorPendingSubmissionExists',
  CONTENT_ASSET_RENDER_FAILED: 'content.errorRenderFailed',
  // 图像生成调用失败。参考图的色彩描述（手机照片常见的 Display P3）已在 worker 侧统一转成
  // sRGB，所以这条现在指向真正的调用失败（网络/额度/服务端），而不是"你这张图不行"。
  CONTENT_ASSET_IMAGE_GENERATION_CALL_FAILED: 'content.errorImageGenerationCallFailed',
  CONTENT_ASSET_POSTER_NOT_FOUND: 'content.errorPosterNotFound',
  VALIDATION_FAILED: 'content.errorValidationFailed',
  IDEMPOTENCY_KEY_REQUIRED: 'content.errorIdempotencyKeyRequired',
  API_RESPONSE_INVALID: 'content.errorApiResponseInvalid',
  DIGITAL_HUMAN_CONFIG_MISSING: 'content.errorDigitalHumanConfig',
  DIGITAL_HUMAN_CONFIG_INVALID: 'content.errorDigitalHumanConfig',
  DIGITAL_HUMAN_AVATAR_NOT_ALLOWED: 'content.errorDigitalHumanAvatar',
  DIGITAL_HUMAN_LUNA_NOT_ALLOWED: 'content.errorDigitalHumanModel',
  HEYGEN_AUTHENTICATION_FAILED: 'content.errorDigitalHumanVideoService',
  AIVO_FACTORY_TOUR_NOT_CONFIGURED: 'content.errorFactoryTourVideoService',
  AIVO_FACTORY_TOUR_AUTH_INVALID: 'content.errorFactoryTourVideoService',
  AIVO_FACTORY_TOUR_PUBLIC_STORAGE_NOT_CONFIGURED: 'content.errorFactoryTourStorage',
  AIVO_FACTORY_TOUR_INPUT_HOST_NOT_ALLOWED: 'content.errorFactoryTourMaterialAddress',
  AIVO_FACTORY_TOUR_OUTPUT_HOST_NOT_ALLOWED: 'content.errorFactoryTourOutputAddress',
  AIVO_FACTORY_TOUR_SOURCE_IMAGES_REQUIRED: 'content.errorFactoryTourSourceImages',
  LOCAL_PRODUCT_LIST_LOAD_FAILED: 'content.productListLoadFailed',
  LOCAL_PRODUCT_FILE_LIST_LOAD_FAILED: 'content.productFileListLoadFailed',
  LOCAL_COPY_FAILED: 'content.copyFailedRecordCode',
  LOCAL_CANCEL_FAILED: 'content.cancelFailed',
}

const enabledGenerationTypes = CONTENT_ASSET_GENERATION_TYPES.filter(({ enabled }) => enabled)
const defaultGenerationType: ContentAssetGenerationType = enabledGenerationTypes[0]?.value ?? 'PRODUCT_MANUAL'

interface ContentAssetWorkflowDialogProps {
  readonly open: boolean
  readonly onOpenChange: (open: boolean) => void
  readonly port?: ContentAssetWorkflowPort
  readonly pollIntervalMs?: number
  readonly assetClient?: Pick<AssetClient, 'getAssetDownload'>
  /** Preselects a generation type when the dialog opens (e.g. a direct "工厂巡礼" menu entry). */
  readonly initialGenerationType?: ContentAssetGenerationType
  /** Preselects the canonical product when opened from a product detail page. */
  readonly initialProductId?: string
  /**
   * 从产品卡片打开时，卡片手里已经有这个产品的完整数据。传进来让它首帧就出现在下拉里——
   * 否则要等产品列表请求回来才能显示「已选中哪个产品」，这段时间下拉只剩「选择产品…」。
   */
  readonly initialProduct?: ProductView
}

export function ContentAssetWorkflowDialog({
  open,
  onOpenChange,
  port = defaultPort,
  pollIntervalMs = 2_000,
  assetClient,
  initialGenerationType,
  initialProductId: initialProductIdProp,
  initialProduct,
}: ContentAssetWorkflowDialogProps) {
  const initialProductId = initialProductIdProp ?? initialProduct?.id
  const { t } = useLanguage()
  /*
    产品列表按「已知的先显示、网络的后补齐」来取（业内的 placeholder / initialData 做法）：
      1. 产品资料库页已经把列表缓存在 PRODUCTS_LIST_CACHE_KEY 下——有就直接用；
      2. 没有缓存但是从产品卡片打开的，至少把这一个产品放进去，下拉能正确显示已选中项；
      3. 同时照常请求一次，回来后以它为准并回写缓存。
    原先这里是空数组起步，请求没回来之前界面显示「暂无产品，请先在产品资料库创建产品」——
    把「还在加载」说成了「没有数据」。线上每个请求基线约 1.5–3 秒，这段空窗足以让人以为
    选不了产品（2026-09-23 真机反馈，被当成了「两个产品不能并行生成」）。
  */
  const [products, setProducts] = useState<readonly ProductView[]>(() => {
    const cached = readResourceCache<readonly ProductView[]>(PRODUCTS_LIST_CACHE_KEY)?.value
    if (cached && cached.length > 0) return cached
    return initialProduct ? [initialProduct] : []
  })
  /** 是否已拿到过一份权威列表（缓存或网络）。只有拿到了、且确实为空，才能说「暂无产品」。 */
  const [productsLoaded, setProductsLoaded] = useState(
    () => (readResourceCache<readonly ProductView[]>(PRODUCTS_LIST_CACHE_KEY)?.value.length ?? 0) > 0,
  )
  const [productId, setProductId] = useState('')
  const [productFiles, setProductFiles] = useState<readonly ProductFileView[]>([])
  const [filesLoading, setFilesLoading] = useState(false)
  const [generationType, setGenerationType] = useState<ContentAssetGenerationType>(defaultGenerationType)
  const [job, setJob] = useState<ContentAssetJob | null>(null)
  const [workflowError, setWorkflowError] = useState<unknown | null>(null)
  const [restored, setRestored] = useState(false)
  const [loading, setLoading] = useState(false)
  const [pendingRecoveryFailed, setPendingRecoveryFailed] = useState(false)
  const [cancelling, setCancelling] = useState(false)
  const [copiedFailureJobId, setCopiedFailureJobId] = useState<string | null>(null)
  const [fixedVideoDownload, setFixedVideoDownload] = useState<FixedVideoDownloadState>({ status: 'idle' })
  const restoringRef = useRef(false)
  const mountedRef = useRef(true)
  const copyResetTimerRef = useRef<number | undefined>(undefined)
  const ownAssetClient = useMemo(() => createAssetClient(), [])
  const resolvedAssetClient = assetClient ?? ownAssetClient
  const presentation = job ? mapContentAssetJobPresentation(job.status) : undefined
  const activeJobId = job?.jobId
  const failureMessage = presentation === 'FAILED'
    ? job?.errorCode
      ? contentAssetErrorMessage(new ContentAssetClientError(job.errorCode), t)
      : t('content.generationFailedRetryNoPunctuation')
    : ''
  const errorMessage = workflowError === null ? '' : contentAssetErrorMessage(workflowError, t)
  const parsedFiles = useMemo(
    () => productFiles.filter(({ status }) => status === 'PARSED'),
    [productFiles],
  )
  const hasParsedImage = parsedFiles.some(({ mimeType }) =>
    mimeType === 'image/jpeg' || mimeType === 'image/png' || mimeType === 'image/webp')

  useEffect(() => () => {
    mountedRef.current = false
    if (copyResetTimerRef.current !== undefined) window.clearTimeout(copyResetTimerRef.current)
  }, [])

  useEffect(() => {
    if (!open) return
    const previousOverflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => {
      document.body.style.overflow = previousOverflow
    }
  }, [open])

  const wasOpenRef = useRef(false)
  // Re-applies the caller's chosen entry type on every closed->open transition (not just at
  // mount), since the caller may pick a different menu item the next time it opens the dialog.
  useEffect(() => {
    if (open && !wasOpenRef.current) {
      window.localStorage.removeItem(legacyActiveJobStorageKey)
      window.localStorage.removeItem(legacyActiveOperationStorageKey)
      const openingProductId = initialProductId ?? productId
      if (openingProductId) window.localStorage.removeItem(activeOperationStorageKey(openingProductId))
      setGenerationType(enabledGenerationType(initialGenerationType))
      if (initialProductId) {
        if (productId && productId !== initialProductId) {
          restoringRef.current = false
          setJob(null)
          setWorkflowError(null)
          setRestored(false)
          setPendingRecoveryFailed(false)
        }
        setProductId(initialProductId)
      }
    }
    wasOpenRef.current = open
  }, [open, initialGenerationType, initialProductId, productId])

  // The generation request is anchored on a product and its PARSED files, so opening the
  // dialog loads the product list, and picking a product loads its files.
  useEffect(() => {
    if (!open || job) return
    let cancelled = false
    listProducts()
      .then((page) => {
        if (cancelled || !mountedRef.current) return
        setProducts(page.items)
        setProductsLoaded(true)
        writeResourceCache(PRODUCTS_LIST_CACHE_KEY, page.items)
      })
      .catch((error: unknown) => {
        if (cancelled || !mountedRef.current) return
        console.error('[content-assets] product list loading failed', error)
        setWorkflowError(new ContentAssetClientError('LOCAL_PRODUCT_LIST_LOAD_FAILED'))
      })
    return () => {
      cancelled = true
    }
  }, [job, open])

  useEffect(() => {
    if (!open || !productId) {
      setProductFiles([])
      return
    }
    let cancelled = false
    setFilesLoading(true)
    setProductFiles([])
    listProductFiles(productId)
      .then((page) => {
        if (!cancelled && mountedRef.current) setProductFiles(page.items)
      })
      .catch((error: unknown) => {
        if (cancelled || !mountedRef.current) return
        console.error('[content-assets] product file list loading failed', error)
        setWorkflowError(new ContentAssetClientError('LOCAL_PRODUCT_FILE_LIST_LOAD_FAILED'))
      })
      .finally(() => {
        if (!cancelled && mountedRef.current) setFilesLoading(false)
      })
    return () => {
      cancelled = true
    }
  }, [open, productId])

  const loadJob = useCallback(async (
    jobId: string,
    isRestore = false,
    signal?: AbortSignal,
  ) => {
    try {
      const refreshed = await port.getJob(jobId, signal)
      if (signal?.aborted || !mountedRef.current) return
      setJob(refreshed)
      setWorkflowError(null)
      if (isRestore) setRestored(true)
    } catch (error) {
      if (!signal?.aborted && mountedRef.current) setWorkflowError(error)
    } finally {
      if (isRestore && !signal?.aborted) restoringRef.current = false
    }
  }, [port])

  useEffect(() => {
    if (!open || !productId || job || restoringRef.current) return
    const storedJobId = window.localStorage.getItem(activeJobStorageKey(productId))
    restoringRef.current = true
    const controller = new AbortController()
    if (storedJobId) {
      const storedType = window.localStorage.getItem(activeGenerationTypeStorageKey(productId))
      if (storedType && isEnabledGenerationType(storedType)) setGenerationType(storedType)
      void loadJob(storedJobId, true, controller.signal)
      return () => {
        controller.abort()
        restoringRef.current = false
      }
    }
    void port.resumePending(productId, controller.signal).then((recovered) => {
      if (controller.signal.aborted || !mountedRef.current) return
      if (!recovered) {
        setPendingRecoveryFailed(false)
        return
      }
      window.localStorage.setItem(activeJobStorageKey(productId), recovered.jobId)
      const pendingType = port.pendingGenerationType(productId)
      if (pendingType && isEnabledGenerationType(pendingType)) {
        setGenerationType(pendingType)
        window.localStorage.setItem(activeGenerationTypeStorageKey(productId), pendingType)
      }
      setJob(recovered)
      setRestored(true)
      setWorkflowError(null)
      setPendingRecoveryFailed(false)
    }).catch((error: unknown) => {
      if (!controller.signal.aborted && mountedRef.current) {
        setWorkflowError(error)
        setPendingRecoveryFailed(port.hasPendingIntent(productId))
      }
    }).finally(() => {
      if (!controller.signal.aborted) restoringRef.current = false
    })
    return () => {
      controller.abort()
      restoringRef.current = false
    }
  }, [job, loadJob, open, port, productId])

  useEffect(() => {
    if (!open || !activeJobId || (presentation !== 'QUEUED' && presentation !== 'RUNNING')) return
    const controller = new AbortController()
    let timer: number | undefined
    const schedule = () => {
      timer = window.setTimeout(() => void poll(), pollIntervalMs)
    }
    const poll = async () => {
      try {
        const refreshed = await port.getJob(activeJobId, controller.signal)
        if (controller.signal.aborted || !mountedRef.current) return
        setJob(refreshed)
        setWorkflowError(null)
        const next = mapContentAssetJobPresentation(refreshed.status)
        if (next === 'QUEUED' || next === 'RUNNING') schedule()
      } catch (error) {
        if (controller.signal.aborted || !mountedRef.current) return
        setWorkflowError(error)
        schedule()
      }
    }
    schedule()
    return () => {
      controller.abort()
      if (timer !== undefined) window.clearTimeout(timer)
    }
  }, [activeJobId, open, pollIntervalMs, port, presentation])

  const start = async () => {
    if (!productId || parsedFiles.length < 1) return
    setLoading(true)
    setWorkflowError(null)
    setRestored(false)
    setPendingRecoveryFailed(false)
    try {
      const idempotencyKey = window.localStorage.getItem(activeOperationStorageKey(productId)) ?? operationId()
      window.localStorage.setItem(activeOperationStorageKey(productId), idempotencyKey)
      const created = await port.start(
        { productId, generationType },
        idempotencyKey,
      )
      window.localStorage.setItem(activeJobStorageKey(productId), created.jobId)
      window.localStorage.setItem(activeGenerationTypeStorageKey(productId), generationType)
      setJob(created)
    } catch (error) {
      setWorkflowError(error)
      setPendingRecoveryFailed(port.hasPendingIntent(productId))
    } finally {
      setLoading(false)
    }
  }

  const retryPendingSubmission = async () => {
    if (!productId || loading) return
    setLoading(true)
    setWorkflowError(null)
    try {
      const recovered = await port.resumePending(productId)
      if (!mountedRef.current) return
      if (recovered) {
        window.localStorage.setItem(activeJobStorageKey(productId), recovered.jobId)
        const pendingType = port.pendingGenerationType(productId)
        if (pendingType && isEnabledGenerationType(pendingType)) {
          setGenerationType(pendingType)
          window.localStorage.setItem(activeGenerationTypeStorageKey(productId), pendingType)
        }
        setJob(recovered)
        setRestored(true)
      }
      setPendingRecoveryFailed(false)
    } catch (error) {
      if (mountedRef.current) {
        setWorkflowError(error)
        setPendingRecoveryFailed(port.hasPendingIntent(productId))
      }
    } finally {
      if (mountedRef.current) setLoading(false)
    }
  }

  const reset = () => {
    if (productId) {
      window.localStorage.removeItem(activeJobStorageKey(productId))
      window.localStorage.removeItem(activeGenerationTypeStorageKey(productId))
      window.localStorage.removeItem(activeOperationStorageKey(productId))
      port.clearPendingIntent(productId)
    }
    restoringRef.current = false
    setProductId('')
    setProductFiles([])
    setGenerationType(defaultGenerationType)
    setJob(null)
    setWorkflowError(null)
    setRestored(false)
    setLoading(false)
    setPendingRecoveryFailed(false)
    setCopiedFailureJobId(null)
  }

  const outputs = useMemo(() => groupOutputs(job?.artifacts ?? []), [job?.artifacts])
  // "missing PDF" only makes sense for the brochure pipeline, whose jobs always carry
  // checkpoints/artifacts. Fixed-generation jobs (FACTORY_TOUR / DIGITAL_HUMAN) complete with
  // both empty — their output is a ContentAsset, not job artifacts — so no PDF is "missing".
  const isBrochureJob = (job?.checkpoints.length ?? 0) > 0
    || outputs.png.length > 0 || outputs.html.length > 0 || outputs.pdf.length > 0
  const isFixedGeneration = generationType === 'FACTORY_TOUR' || generationType === 'DIGITAL_HUMAN'
  const fixedContentAssetId = job?.contentAssetId ?? null
  const missingPdf = presentation === 'COMPLETED' && generationType === 'PRODUCT_MANUAL' && isBrochureJob
    ? isEnglishPdfMissing(outputs.pdf)
    : false
  const missingPoster = presentation === 'COMPLETED' && generationType === 'POSTER'
    ? isEnglishPosterMissing(job?.posterArtifacts ?? [])
    : false
  const englishPoster = job?.posterArtifacts.find(({ locale }) => locale === englishLocale)
  const englishHtml = outputs.html.find(({ locale }) => locale === englishLocale)
  const englishPdf = outputs.pdf.find(({ locale }) => locale === englishLocale)

  useEffect(() => {
    if (presentation !== 'COMPLETED' || !isFixedGeneration || !fixedContentAssetId) {
      setFixedVideoDownload({ status: 'idle' })
      return
    }
    const controller = new AbortController()
    setFixedVideoDownload({ status: 'loading', assetId: fixedContentAssetId })
    void resolvedAssetClient.getAssetDownload(fixedContentAssetId, controller.signal)
      .then((signed) => {
        if (!controller.signal.aborted && mountedRef.current) {
          setFixedVideoDownload({ status: 'ready', assetId: fixedContentAssetId, signed })
        }
      })
      .catch((error: unknown) => {
        if (!controller.signal.aborted && mountedRef.current) {
          setFixedVideoDownload({
            status: 'error',
            assetId: fixedContentAssetId,
            error,
          })
        }
      })
    return () => controller.abort()
  }, [fixedContentAssetId, isFixedGeneration, presentation, resolvedAssetClient])

  const cancelGeneration = async () => {
    if (!activeJobId || cancelling) return
    setCancelling(true)
    try {
      await port.cancelJob(activeJobId)
      if (mountedRef.current) setWorkflowError(null)
    } catch {
      if (mountedRef.current) setWorkflowError(new ContentAssetClientError('LOCAL_CANCEL_FAILED'))
    } finally {
      if (mountedRef.current) setCancelling(false)
    }
  }

  const copyFailureDetails = async () => {
    if (!job || presentation !== 'FAILED') return
    try {
      await navigator.clipboard.writeText([
        `errorCode: ${job.errorCode ?? 'UNKNOWN'}`,
        `timestamp: ${job.updatedAt}`,
        `jobId: ${job.jobId}`,
      ].join('\n'))
      if (!mountedRef.current) return
      setCopiedFailureJobId(job.jobId)
      if (copyResetTimerRef.current !== undefined) window.clearTimeout(copyResetTimerRef.current)
      copyResetTimerRef.current = window.setTimeout(() => {
        if (mountedRef.current) setCopiedFailureJobId(null)
      }, 2_000)
    } catch {
      if (mountedRef.current) setWorkflowError(new ContentAssetClientError('LOCAL_COPY_FAILED'))
    }
  }

  const handleOpenChange = (nextOpen: boolean) => {
    if (!nextOpen && (presentation === 'COMPLETED' || presentation === 'FAILED' || presentation === 'CANCELLED')) reset()
    onOpenChange(nextOpen)
  }

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent data-lenis-prevent className="max-h-[90vh] overflow-y-auto overscroll-contain sm:max-w-4xl">
        <DialogHeader>
          <DialogTitle>{t('content.generateContentAsset')}</DialogTitle>
          <DialogDescription>
            {t('content.workflowDialogDescription')}
          </DialogDescription>
        </DialogHeader>

        {!job ? (
          <section className="space-y-4">
            <div>
              <label htmlFor="content-asset-product" className="mb-1.5 block text-body-sm font-medium text-sand-900">
                {t('content.product')}
              </label>
              <select
                id="content-asset-product"
                className="w-full rounded-md border border-sand-300 bg-white px-3 py-2 text-body-sm text-sand-900"
                value={productId}
                disabled={loading}
                onChange={(event) => {
                  setProductId(event.currentTarget.value)
                  setWorkflowError(null)
                  setPendingRecoveryFailed(false)
                }}
              >
                <option value="">{t('content.selectProductEllipsis')}</option>
                {products.map((product) => (
                  <option key={product.id} value={product.id}>{product.name}</option>
                ))}
              </select>
              {products.length === 0 && (
                <p className="mt-1.5 text-caption text-sand-500">
                  {productsLoaded ? t('content.noProductsUploadFirst') : t('content.loadingEllipsis')}
                </p>
              )}
            </div>

            {productId && (
              <div className="rounded-lg border border-sand-200 bg-white p-3">
                <div className="mb-2 flex items-center justify-between">
                  <span className="text-body-sm font-medium text-sand-900">{t('content.productMaterials')}</span>
                  {filesLoading && <Loader2 size={14} className="animate-spin text-sand-400" />}
                </div>
                {!filesLoading && parsedFiles.length === 0 && (
                  <p className="text-body-sm text-sand-500">{t('content.noParsedProductFiles')}</p>
                )}
                {!filesLoading && parsedFiles.length > 0 && (
                  <div className="space-y-1.5">
                    <p className="text-body-sm text-sand-600">
                      {t(parsedFiles.length === 1 ? 'content.autoUseParsedFileOne' : 'content.autoUseParsedFileMany', { count: parsedFiles.length })}
                    </p>
                    {generationType === 'PRODUCT_MANUAL' && !hasParsedImage && (
                      <p className="rounded-md bg-amber-50 px-2.5 py-2 text-caption text-amber-800">
                        {t('cx-assets.textGroundedModeNotice')}
                      </p>
                    )}
                  </div>
                )}
              </div>
            )}

            <fieldset>
              <legend className="mb-1.5 text-body-sm font-medium text-sand-900">{t('content.generationType')}</legend>
              <div className="grid gap-2 sm:grid-cols-2">
                {enabledGenerationTypes.map((option) => (
                  <label
                    key={option.value}
                    className={cn(
                      'flex cursor-pointer flex-col rounded-md border px-3 py-2 transition-colors',
                      generationType === option.value
                        ? 'border-pine-500 bg-pine-50'
                        : 'border-sand-200 bg-white hover:border-pine-300',
                    )}
                  >
                    <input
                      type="radio"
                      name="content-asset-generation-type"
                      value={option.value}
                      className="sr-only"
                      checked={generationType === option.value}
                      disabled={loading}
                      onChange={() => {
                        if (productId) window.localStorage.removeItem(activeOperationStorageKey(productId))
                        setGenerationType(option.value)
                        setWorkflowError(null)
                      }}
                    />
                    <span className="text-body-sm font-medium text-sand-900">{t(GENERATION_TYPE_TITLE_KEYS[option.value])}</span>
                    <span className="text-caption text-sand-500">{t(GENERATION_TYPE_DESCRIPTION_KEYS[option.value])}</span>
                  </label>
                ))}
              </div>
            </fieldset>

            <Button
              className="w-full bg-pine-800 text-white hover:bg-pine-700"
              disabled={!productId || parsedFiles.length < 1 || filesLoading || loading || pendingRecoveryFailed}
              onClick={() => void start()}
            >
              {loading ? <Loader2 size={15} className="mr-2 animate-spin" /> : null}
              {t('content.startGenerating')}
            </Button>
          </section>
        ) : (
          <section className="space-y-5">
            {restored && (
              <p className="rounded-md border border-pine-200 bg-pine-50 px-3 py-2 text-body-sm text-pine-800">
                {t('content.restoredPreviousTask')}
              </p>
            )}

            <div className={cn(
              'rounded-lg border p-4',
              presentation === 'FAILED' ? 'border-red-200 bg-red-50' : 'border-sand-200 bg-sand-50',
            )}>
              <div className="mb-2 flex items-center gap-2">
                {presentation === 'FAILED'
                  ? <AlertCircle size={17} className="text-red-600" />
                  : presentation === 'CANCELLED'
                    ? <XCircle size={17} className="text-sand-500" />
                    : presentation === 'COMPLETED'
                      ? <FileText size={17} className="text-pine-700" />
                      : <Loader2 size={17} className="animate-spin text-pine-700" />}
                <span className="font-medium text-sand-900">
                  {presentation === 'FAILED'
                    ? t('content.generationFailed')
                    : presentation === 'CANCELLED'
                      ? t('content.generationCancelled')
                      : job.statusMessage}
                </span>
              </div>
              {presentation !== 'FAILED' && presentation !== 'CANCELLED' && (
                job.checkpoints.length > 0
                  ? <GenerationProgress checkpoints={job.checkpoints} startedAt={job.createdAt} finishedAt={job.updatedAt} />
                  : <Progress value={job.progress} className="h-2" />
              )}
              {(presentation === 'QUEUED' || presentation === 'RUNNING') && (
                <div className="mt-2 flex flex-wrap items-center gap-3">
                  <Button
                    variant="ghost"
                    size="sm"
                    className="px-0 text-pine-700 hover:bg-transparent hover:text-pine-900"
                    onClick={() => void loadJob(job.jobId)}
                  >
                    <RotateCcw size={14} className="mr-1.5" />
                    {t('content.refreshStatus')}
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={cancelling}
                    onClick={() => void cancelGeneration()}
                  >
                    {cancelling ? <Loader2 size={14} className="mr-1.5 animate-spin" /> : null}
                    {cancelling ? t('content.cancelling') : t('content.cancelGeneration')}
                  </Button>
                </div>
              )}
              {presentation === 'CANCELLED' && (
                <p className="text-body-sm text-sand-600">{t('content.generationCancelledDescription')}</p>
              )}
              {presentation === 'FAILED' && (
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="text-body-sm text-red-700">{failureMessage}</p>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className="border-red-200 bg-white text-red-700 hover:bg-red-50 hover:text-red-800"
                    onClick={() => void copyFailureDetails()}
                  >
                    <Copy size={13} className="mr-1.5" />
                    {copiedFailureJobId === job.jobId ? t('content.copied') : t('content.copyErrorCode')}
                  </Button>
                </div>
              )}
            </div>

            {presentation === 'COMPLETED' && generationType !== 'POSTER' && !isBrochureJob
              && (!isFixedGeneration || !fixedContentAssetId) && (
              /* FACTORY_TOUR / DIGITAL_HUMAN: the produced video is materialized as a
                 ContentAsset (no downloadable artifacts on the job), so point at the library. */
              <p className="rounded-md border border-pine-200 bg-pine-50 px-3 py-2 text-body-sm text-pine-800">
                {t('content.generatedAndSavedToLibrary')}
              </p>
            )}

            {presentation === 'COMPLETED' && isFixedGeneration && fixedContentAssetId && (
              <div className="space-y-5">
                {fixedVideoDownload.status === 'loading' && (
                  <p className="rounded-md border border-sand-200 bg-sand-50 px-3 py-2 text-body-sm text-sand-600">
                    {t('content.loadingVideoPreviewUrl')}
                  </p>
                )}
                {fixedVideoDownload.status === 'error' && fixedVideoDownload.assetId === fixedContentAssetId && (
                  <p role="alert" className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-body-sm text-red-700">
                    {fixedVideoDownloadError(fixedVideoDownload.error, t)}
                  </p>
                )}
                {fixedVideoDownload.status === 'ready' && fixedVideoDownload.assetId === fixedContentAssetId && (
                  <>
                    <OutputSection title={t('content.videoPreview')}>
                      <video
                        controls
                        src={fixedVideoDownload.signed.url}
                        aria-label={generationType === 'DIGITAL_HUMAN' ? t('content.digitalHumanExplainerVideo') : t('content.factoryTourVideo')}
                        className="max-h-[60vh] w-full rounded-lg border border-sand-200 bg-black"
                      />
                    </OutputSection>
                    <OutputSection title={t('content.mp4Download')}>
                      <a
                        href={fixedVideoDownload.signed.url}
                        download="content-asset.mp4"
                        className="inline-flex w-full items-center justify-center rounded-md border border-pine-700 bg-white px-4 py-3 text-body-sm font-medium text-pine-800 transition-colors hover:bg-pine-50"
                      >
                        <FileDown size={16} className="mr-2" />
                        {t('content.downloadMp4')}
                      </a>
                    </OutputSection>
                  </>
                )}
              </div>
            )}

            {presentation === 'COMPLETED' && generationType === 'POSTER' && (
              <div className="space-y-5">
                {missingPoster && (
                  <p className="rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-body-sm text-amber-800">
                    {t('content.missingEnglishPoster')}
                  </p>
                )}
                {englishPoster && (
                  <OutputSection title={t('content.posterPreview')}>
                    {/* 预览用 960 宽的 WebP：原图 1–2 MB 放在这里会一行行慢慢画出来。下面的「下载 PNG」仍是原图。 */}
                    <img
                      src={port.posterContentUrl(job.jobId, englishPoster.locale, 960)}
                      alt={t('content.englishPoster')}
                      className="max-h-[60vh] w-full rounded-lg border border-sand-200 bg-white object-contain"
                    />
                  </OutputSection>
                )}
                <OutputSection title={t('content.pngDownload')}>
                  {englishPoster && (
                    <a
                      href={port.posterContentUrl(job.jobId, englishLocale)}
                      download={englishPoster.filename}
                      className="inline-flex w-full items-center justify-center rounded-md border border-pine-700 bg-white px-4 py-3 text-body-sm font-medium text-pine-800 transition-colors hover:bg-pine-50"
                    >
                      <FileDown size={16} className="mr-2" />
                      {t('content.downloadEnglishPng')}
                    </a>
                  )}
                </OutputSection>
              </div>
            )}

            {presentation === 'COMPLETED' && generationType !== 'POSTER' && (
              <div className="space-y-5">
                {generationType === 'PRODUCT_MANUAL' && (
                  <p className="rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-body-sm text-amber-800">
                    {t('cx-assets.generatedVisualDisclaimer')}
                  </p>
                )}
                {missingPdf && (
                  <p className="rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-body-sm text-amber-800">
                    {t('content.missingEnglishPdf')}
                  </p>
                )}

                {outputs.png.length > 0 && (
                  <OutputSection title={t('content.generatedProductImages')}>
                    <div className="grid gap-3 sm:grid-cols-2">
                      {outputs.png.map((artifact) => (
                        <img
                          key={artifact.artifactId}
                          src={port.artifactContentUrl(artifact.artifactId)}
                          alt={artifact.filename}
                          className="w-full rounded-lg border border-sand-200 bg-white object-contain"
                        />
                      ))}
                    </div>
                  </OutputSection>
                )}

                {englishHtml && (
                  <OutputSection title={t('content.htmlPreview')}>
                    <div className="overflow-hidden rounded-lg border border-sand-200 bg-white">
                      <div className="border-b border-sand-200 px-3 py-2 text-body-sm font-medium text-sand-700">
                        {t('content.english')}
                      </div>
                      <iframe
                        title={t('content.englishHtmlPreview')}
                        src={port.artifactContentUrl(englishHtml.artifactId)}
                        sandbox=""
                        className="h-80 w-full bg-white"
                      />
                    </div>
                  </OutputSection>
                )}

                <OutputSection title={t('content.pdfDownload')}>
                  {englishPdf && (
                    <a
                      href={port.artifactContentUrl(englishPdf.artifactId)}
                      download={englishPdf.filename}
                      className="inline-flex w-full items-center justify-center rounded-md border border-pine-700 bg-white px-4 py-3 text-body-sm font-medium text-pine-800 transition-colors hover:bg-pine-50"
                    >
                      <FileDown size={16} className="mr-2" />
                      {t('content.downloadEnglishPdf')}
                    </a>
                  )}
                </OutputSection>
              </div>
            )}

            {(presentation === 'COMPLETED' || presentation === 'FAILED' || presentation === 'CANCELLED') && (
              <Button variant="outline" className="w-full" onClick={reset}>
                <RotateCcw size={15} className="mr-2" />
                {t('content.newTask')}
              </Button>
            )}
          </section>
        )}

        {errorMessage && (
          <p role="alert" className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-body-sm text-red-700">
            {errorMessage}
          </p>
        )}
        {!job && pendingRecoveryFailed && (
          <div className="space-y-2">
            <p className="text-caption text-sand-600">{t('cx-assets.pendingSubmissionNotice')}</p>
            <Button variant="outline" disabled={loading} onClick={() => { void retryPendingSubmission() }}>
              {t('cx-assets.recoverSubmission')}
            </Button>
          </div>
        )}
      </DialogContent>
    </Dialog>
  )
}

function OutputSection({ title, children }: { readonly title: string; readonly children: React.ReactNode }) {
  return (
    <section>
      <h3 className="mb-2 text-body-sm font-semibold text-sand-900">{title}</h3>
      {children}
    </section>
  )
}

type FixedVideoDownloadState =
  | { readonly status: 'idle' }
  | { readonly status: 'loading'; readonly assetId: string }
  | { readonly status: 'ready'; readonly assetId: string; readonly signed: SignedAssetDownload }
  | { readonly status: 'error'; readonly assetId: string; readonly error: unknown }

type Translate = (key: TranslationKey, vars?: TranslationVars) => string

function fixedVideoDownloadError(error: unknown, t: Translate): string {
  if (error instanceof Error) return error.message
  return t('content.videoPreviewUrlFailed')
}

function contentAssetErrorMessage(error: unknown, t: Translate): string {
  if (error instanceof ContentAssetClientError) {
    const key = Object.hasOwn(CONTENT_ASSET_ERROR_KEYS, error.code) ? CONTENT_ASSET_ERROR_KEYS[error.code] : undefined
    return key ? t(key) : t('content.generationFailedWithCode', { code: error.code })
  }
  return error instanceof Error ? error.message : t('content.operationFailedRetry')
}

function groupOutputs(artifacts: readonly ContentAssetArtifact[]): {
  png: ContentAssetArtifact[]
  html: ContentAssetArtifact[]
  pdf: ContentAssetArtifact[]
} {
  return {
    png: artifacts.filter(({ kind }) => kind === 'GENERATED_IMAGE'),
    html: artifacts.filter(({ kind }) => kind === 'HTML'),
    pdf: artifacts.filter(({ kind }) => kind === 'PDF'),
  }
}

function isEnglishPdfMissing(pdf: readonly ContentAssetArtifact[]): boolean {
  return !pdf.some(({ locale }) => locale === englishLocale)
}

function isEnglishPosterMissing(
  posters: ContentAssetJob['posterArtifacts'],
): boolean {
  return !posters.some(({ locale }) => locale === englishLocale)
}

function activeJobStorageKey(productId: string): string {
  return `${activeJobStorageKeyPrefix}${productId}`
}

// A restored job view carries no generation type, so the type is persisted alongside the
// active job id — without it a restored POSTER run renders as a manual (missing poster
// preview/downloads).
function isEnabledGenerationType(value: string): value is ContentAssetGenerationType {
  return enabledGenerationTypes.some(({ value: enabled }) => enabled === value)
}

function activeGenerationTypeStorageKey(productId: string): string {
  return `${activeJobStorageKeyPrefix}${productId}:generation-type`
}

function activeOperationStorageKey(productId: string): string {
  return `${activeOperationStorageKeyPrefix}${productId}`
}

function enabledGenerationType(candidate: ContentAssetGenerationType | undefined): ContentAssetGenerationType {
  return enabledGenerationTypes.some(({ value }) => value === candidate)
    ? candidate as ContentAssetGenerationType
    : defaultGenerationType
}

function operationId(): string {
  return typeof crypto.randomUUID === 'function'
    ? `content-asset-${crypto.randomUUID()}`
    : `content-asset-${Date.now()}`
}
