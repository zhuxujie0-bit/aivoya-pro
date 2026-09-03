import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { AlertCircle, FileDown, FileText, Loader2, RotateCcw } from 'lucide-react'

import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Progress } from '@/components/ui/progress'
import {
  ContentAssetClientError,
  createBrowserContentAssetWorkflowPort,
  mapContentAssetJobPresentation,
  type ContentAssetArtifact,
  type ContentAssetGenerationType,
  type ContentAssetJob,
  type ContentAssetWorkflowPort,
  userFacingError,
} from '@/lib/content-assets/client'
import { listProductFiles, listProducts, type ProductFileView, type ProductView } from '@/lib/products/client'
import { generationTypeOptions } from './content-asset-generation-types'
import { cn } from '@/lib/utils'

const legacyActiveJobStorageKey = 'aivoya.content-asset.active-job'
const legacyActiveOperationStorageKey = 'aivoya.content-asset.active-operation'
const activeJobStorageKeyPrefix = `${legacyActiveJobStorageKey}:`
const activeOperationStorageKeyPrefix = `${legacyActiveOperationStorageKey}:`
const defaultPort = createBrowserContentAssetWorkflowPort()

interface ContentAssetWorkflowDialogProps {
  readonly open: boolean
  readonly onOpenChange: (open: boolean) => void
  readonly port?: ContentAssetWorkflowPort
  readonly pollIntervalMs?: number
  /** Preselects a generation type when the dialog opens (e.g. a direct "工厂巡礼" menu entry). */
  readonly initialGenerationType?: ContentAssetGenerationType
  /** Preselects the canonical product when opened from a product detail page. */
  readonly initialProductId?: string
}

export function ContentAssetWorkflowDialog({
  open,
  onOpenChange,
  port = defaultPort,
  pollIntervalMs = 2_000,
  initialGenerationType,
  initialProductId,
}: ContentAssetWorkflowDialogProps) {
  const [products, setProducts] = useState<readonly ProductView[]>([])
  const [productId, setProductId] = useState('')
  const [productFiles, setProductFiles] = useState<readonly ProductFileView[]>([])
  const [filesLoading, setFilesLoading] = useState(false)
  const [generationType, setGenerationType] = useState<ContentAssetGenerationType>('PRODUCT_MANUAL')
  const [job, setJob] = useState<ContentAssetJob | null>(null)
  const [errorMessage, setErrorMessage] = useState('')
  const [restored, setRestored] = useState(false)
  const [loading, setLoading] = useState(false)
  const [pendingRecoveryFailed, setPendingRecoveryFailed] = useState(false)
  const restoringRef = useRef(false)
  const mountedRef = useRef(true)
  const presentation = job ? mapContentAssetJobPresentation(job.status) : undefined
  const activeJobId = job?.jobId
  const failureMessage = presentation === 'FAILED'
    ? job?.errorCode
      ? userFacingError(new ContentAssetClientError(job.errorCode))
      : '生成失败，请重试'
    : ''
  const parsedFiles = useMemo(
    () => productFiles.filter(({ status }) => status === 'PARSED'),
    [productFiles],
  )

  useEffect(() => () => {
    mountedRef.current = false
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
      setGenerationType(initialGenerationType ?? 'PRODUCT_MANUAL')
      if (initialProductId) {
        if (productId && productId !== initialProductId) {
          restoringRef.current = false
          setJob(null)
          setErrorMessage('')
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
        if (!cancelled && mountedRef.current) setProducts(page.items)
      })
      .catch((error: unknown) => {
        if (cancelled || !mountedRef.current) return
        console.error('[content-assets] product list loading failed', error)
        setErrorMessage('产品列表加载失败，请稍后重试')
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
        setErrorMessage('资料文件列表加载失败，请稍后重试')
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
      setErrorMessage('')
      if (isRestore) setRestored(true)
    } catch (error) {
      if (!signal?.aborted && mountedRef.current) setErrorMessage(userFacingError(error))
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
      setJob(recovered)
      setRestored(true)
      setErrorMessage('')
      setPendingRecoveryFailed(false)
    }).catch((error: unknown) => {
      if (!controller.signal.aborted && mountedRef.current) {
        setErrorMessage(userFacingError(error))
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
        setErrorMessage('')
        const next = mapContentAssetJobPresentation(refreshed.status)
        if (next === 'QUEUED' || next === 'RUNNING') schedule()
      } catch (error) {
        if (controller.signal.aborted || !mountedRef.current) return
        setErrorMessage(userFacingError(error))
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
    setErrorMessage('')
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
      setJob(created)
    } catch (error) {
      setErrorMessage(userFacingError(error))
      setPendingRecoveryFailed(port.hasPendingIntent(productId))
    } finally {
      setLoading(false)
    }
  }

  const reset = () => {
    if (productId) {
      window.localStorage.removeItem(activeJobStorageKey(productId))
      window.localStorage.removeItem(activeOperationStorageKey(productId))
      port.clearPendingIntent(productId)
    }
    restoringRef.current = false
    setProductId('')
    setProductFiles([])
    setGenerationType('PRODUCT_MANUAL')
    setJob(null)
    setErrorMessage('')
    setRestored(false)
    setLoading(false)
    setPendingRecoveryFailed(false)
  }

  const outputs = useMemo(() => groupOutputs(job?.artifacts ?? []), [job?.artifacts])
  // "missing PDF" only makes sense for the brochure pipeline, whose jobs always carry
  // checkpoints/artifacts. Fixed-generation jobs (FACTORY_TOUR / DIGITAL_HUMAN) complete with
  // both empty — their output is a ContentAsset, not job artifacts — so no PDF is "missing".
  const isBrochureJob = (job?.checkpoints.length ?? 0) > 0
    || outputs.png.length > 0 || outputs.html.length > 0 || outputs.pdf.length > 0
  const missingPdf = presentation === 'COMPLETED' && generationType === 'PRODUCT_MANUAL' && isBrochureJob
    ? missingPdfLabel(outputs.pdf)
    : ''
  const missingPoster = presentation === 'COMPLETED' && generationType === 'POSTER'
    ? missingPosterLabel(job?.posterArtifacts ?? [])
    : ''

  const handleOpenChange = (nextOpen: boolean) => {
    if (!nextOpen && (presentation === 'COMPLETED' || presentation === 'FAILED')) reset()
    onOpenChange(nextOpen)
  }

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent data-lenis-prevent className="max-h-[90vh] overflow-y-auto overscroll-contain sm:max-w-4xl">
        <DialogHeader>
          <DialogTitle>生成内容资产</DialogTitle>
          <DialogDescription>
            选择产品与生成类型，系统将自动绑定该产品全部已解析资料。
          </DialogDescription>
        </DialogHeader>

        {!job ? (
          <section className="space-y-4">
            <div>
              <label htmlFor="content-asset-product" className="mb-1.5 block text-body-sm font-medium text-sand-900">
                产品
              </label>
              <select
                id="content-asset-product"
                className="w-full rounded-md border border-sand-300 bg-white px-3 py-2 text-body-sm text-sand-900"
                value={productId}
                disabled={loading}
                onChange={(event) => {
                  setProductId(event.currentTarget.value)
                  setErrorMessage('')
                  setPendingRecoveryFailed(false)
                }}
              >
                <option value="">选择产品…</option>
                {products.map((product) => (
                  <option key={product.id} value={product.id}>{product.name}</option>
                ))}
              </select>
              {products.length === 0 && (
                <p className="mt-1.5 text-caption text-sand-500">暂无产品，请先在产品资料库创建产品并上传资料</p>
              )}
            </div>

            {productId && (
              <div className="rounded-lg border border-sand-200 bg-white p-3">
                <div className="mb-2 flex items-center justify-between">
                  <span className="text-body-sm font-medium text-sand-900">产品资料</span>
                  {filesLoading && <Loader2 size={14} className="animate-spin text-sand-400" />}
                </div>
                {!filesLoading && parsedFiles.length === 0 && (
                  <p className="text-body-sm text-sand-500">该产品还没有解析完成的资料文件，请先在产品资料库上传并解析</p>
                )}
                {!filesLoading && parsedFiles.length > 0 && (
                  <p className="text-body-sm text-sand-600">
                    将自动使用该产品已解析的 {parsedFiles.length} 份资料
                  </p>
                )}
              </div>
            )}

            <fieldset>
              <legend className="mb-1.5 text-body-sm font-medium text-sand-900">生成类型</legend>
              <div className="grid gap-2 sm:grid-cols-2">
                {generationTypeOptions.map((option) => (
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
                        setErrorMessage('')
                      }}
                    />
                    <span className="text-body-sm font-medium text-sand-900">{option.label}</span>
                    <span className="text-caption text-sand-500">{option.description}</span>
                  </label>
                ))}
              </div>
            </fieldset>

            <Button
              className="w-full bg-pine-800 text-white hover:bg-pine-700"
              disabled={!productId || parsedFiles.length < 1 || filesLoading || loading}
              onClick={() => void start()}
            >
              {loading ? <Loader2 size={15} className="mr-2 animate-spin" /> : null}
              开始生成
            </Button>
          </section>
        ) : (
          <section className="space-y-5">
            {restored && (
              <p className="rounded-md border border-pine-200 bg-pine-50 px-3 py-2 text-body-sm text-pine-800">
                已恢复上次任务
              </p>
            )}

            <div className={cn(
              'rounded-lg border p-4',
              presentation === 'FAILED' ? 'border-red-200 bg-red-50' : 'border-sand-200 bg-sand-50',
            )}>
              <div className="mb-2 flex items-center gap-2">
                {presentation === 'FAILED'
                  ? <AlertCircle size={17} className="text-red-600" />
                  : presentation === 'COMPLETED'
                    ? <FileText size={17} className="text-pine-700" />
                    : <Loader2 size={17} className="animate-spin text-pine-700" />}
                <span className="font-medium text-sand-900">
                  {presentation === 'FAILED' ? '生成失败' : job.statusMessage}
                </span>
              </div>
              {presentation !== 'FAILED' && <Progress value={job.progress} className="h-2" />}
              {(presentation === 'QUEUED' || presentation === 'RUNNING') && (
                <Button
                  variant="ghost"
                  size="sm"
                  className="mt-2 px-0 text-pine-700 hover:bg-transparent hover:text-pine-900"
                  onClick={() => void loadJob(job.jobId)}
                >
                  <RotateCcw size={14} className="mr-1.5" />
                  刷新状态
                </Button>
              )}
              {presentation === 'FAILED' && (
                <p className="text-body-sm text-red-700">{failureMessage}</p>
              )}
            </div>

            {presentation === 'COMPLETED' && generationType !== 'POSTER' && !isBrochureJob && (
              /* FACTORY_TOUR / DIGITAL_HUMAN: the produced video is materialized as a
                 ContentAsset (no downloadable artifacts on the job), so point at the library. */
              <p className="rounded-md border border-pine-200 bg-pine-50 px-3 py-2 text-body-sm text-pine-800">
                已生成并存入内容资产库，关闭本窗口后在内容页查看
              </p>
            )}

            {presentation === 'COMPLETED' && generationType === 'POSTER' && (
              <div className="space-y-5">
                {missingPoster && (
                  <p className="rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-body-sm text-amber-800">
                    {missingPoster}
                  </p>
                )}
                {job.posterArtifacts.length > 0 && (
                  <OutputSection title="海报预览">
                    <div className="grid gap-4 lg:grid-cols-2">
                      {job.posterArtifacts.map((poster) => (
                        <div key={poster.locale} className="space-y-2">
                          <p className="text-body-sm font-medium text-sand-700">{localeLabel(poster.locale)}</p>
                          <img
                            src={port.posterContentUrl(job.jobId, poster.locale)}
                            alt={`${localeLabel(poster.locale)}海报`}
                            className="max-h-[60vh] w-full rounded-lg border border-sand-200 bg-white object-contain"
                          />
                        </div>
                      ))}
                    </div>
                  </OutputSection>
                )}
                <OutputSection title="PNG 下载">
                  <div className="grid gap-3 sm:grid-cols-2">
                    {(['zh-CN', 'en-US'] as const).map((locale) => {
                      const poster = job.posterArtifacts.find((candidate) => candidate.locale === locale)
                      if (!poster) return null
                      return (
                        <a
                          key={locale}
                          href={port.posterContentUrl(job.jobId, locale)}
                          download={poster.filename}
                          className="inline-flex items-center justify-center rounded-md border border-pine-700 bg-white px-4 py-3 text-body-sm font-medium text-pine-800 transition-colors hover:bg-pine-50"
                        >
                          <FileDown size={16} className="mr-2" />
                          下载{localeLabel(locale)} PNG
                        </a>
                      )
                    })}
                  </div>
                </OutputSection>
              </div>
            )}

            {presentation === 'COMPLETED' && generationType !== 'POSTER' && (
              <div className="space-y-5">
                {missingPdf && (
                  <p className="rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-body-sm text-amber-800">
                    {missingPdf}
                  </p>
                )}

                {outputs.png.length > 0 && (
                  <OutputSection title="生成产品图">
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

                {outputs.html.length > 0 && (
                  <OutputSection title="HTML 预览">
                    <div className="grid gap-3 lg:grid-cols-2">
                      {outputs.html.map((artifact) => (
                        <div key={artifact.artifactId} className="overflow-hidden rounded-lg border border-sand-200 bg-white">
                          <div className="border-b border-sand-200 px-3 py-2 text-body-sm font-medium text-sand-700">
                            {localeLabel(artifact.locale)}
                          </div>
                          <iframe
                            title={`${localeLabel(artifact.locale)} HTML 预览`}
                            src={port.artifactContentUrl(artifact.artifactId)}
                            sandbox=""
                            className="h-80 w-full bg-white"
                          />
                        </div>
                      ))}
                    </div>
                  </OutputSection>
                )}

                <OutputSection title="PDF 下载">
                  <div className="grid gap-3 sm:grid-cols-2">
                    {(['zh-CN', 'en-US'] as const).map((locale) => {
                      const artifact = outputs.pdf.find((candidate) => candidate.locale === locale)
                      if (!artifact) return null
                      return (
                        <a
                          key={locale}
                          href={port.artifactContentUrl(artifact.artifactId)}
                          download={artifact.filename}
                          className="inline-flex items-center justify-center rounded-md border border-pine-700 bg-white px-4 py-3 text-body-sm font-medium text-pine-800 transition-colors hover:bg-pine-50"
                        >
                          <FileDown size={16} className="mr-2" />
                          下载{localeLabel(locale)} PDF
                        </a>
                      )
                    })}
                  </div>
                </OutputSection>
              </div>
            )}

            {(presentation === 'COMPLETED' || presentation === 'FAILED') && (
              <Button variant="outline" className="w-full" onClick={reset}>
                <RotateCcw size={15} className="mr-2" />
                新建任务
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
          <Button variant="outline" onClick={reset}>
            放弃旧尝试
          </Button>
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

function missingPdfLabel(pdf: readonly ContentAssetArtifact[]): string {
  const locales = new Set(pdf.map(({ locale }) => locale))
  const missing = [
    ...(!locales.has('zh-CN') ? ['中文 PDF'] : []),
    ...(!locales.has('en-US') ? ['英文 PDF'] : []),
  ]
  return missing.length > 0 ? `输出不完整：缺少${missing.join('、')}` : ''
}

function missingPosterLabel(
  posters: ContentAssetJob['posterArtifacts'],
): string {
  const locales = new Set(posters.map(({ locale }) => locale))
  const missing = [
    ...(!locales.has('zh-CN') ? ['中文海报'] : []),
    ...(!locales.has('en-US') ? ['英文海报'] : []),
  ]
  return missing.length > 0 ? `输出不完整：缺少${missing.join('、')}` : ''
}

function activeJobStorageKey(productId: string): string {
  return `${activeJobStorageKeyPrefix}${productId}`
}

function activeOperationStorageKey(productId: string): string {
  return `${activeOperationStorageKeyPrefix}${productId}`
}

function localeLabel(locale: ContentAssetArtifact['locale']): string {
  return locale === 'zh-CN' ? '中文' : '英文'
}

function operationId(): string {
  return typeof crypto.randomUUID === 'function'
    ? `content-asset-${crypto.randomUUID()}`
    : `content-asset-${Date.now()}`
}
