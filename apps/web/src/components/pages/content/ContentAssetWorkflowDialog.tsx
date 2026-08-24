import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { AlertCircle, FileDown, FileText, ImageIcon, Loader2, RotateCcw, Upload } from 'lucide-react'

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
  type ContentAssetJob,
  type ContentAssetWorkflowPort,
} from '@/lib/content-assets/client'
import { cn } from '@/lib/utils'

const activeJobStorageKey = 'aivoya.content-asset.active-job'
const activeOperationStorageKey = 'aivoya.content-asset.active-operation'
const defaultPort = createBrowserContentAssetWorkflowPort()

interface ContentAssetWorkflowDialogProps {
  readonly open: boolean
  readonly onOpenChange: (open: boolean) => void
  readonly port?: ContentAssetWorkflowPort
  readonly pollIntervalMs?: number
}

export function ContentAssetWorkflowDialog({
  open,
  onOpenChange,
  port = defaultPort,
  pollIntervalMs = 2_000,
}: ContentAssetWorkflowDialogProps) {
  const [files, setFiles] = useState<readonly File[]>([])
  const [job, setJob] = useState<ContentAssetJob | null>(null)
  const [uploadProgress, setUploadProgress] = useState('')
  const [errorMessage, setErrorMessage] = useState('')
  const [restored, setRestored] = useState(false)
  const [loading, setLoading] = useState(false)
  const [pendingRecoveryFailed, setPendingRecoveryFailed] = useState(false)
  const restoringRef = useRef(false)
  const mountedRef = useRef(true)
  const presentation = job ? mapContentAssetJobPresentation(job.status) : undefined
  const activeJobId = job?.jobId

  useEffect(() => () => {
    mountedRef.current = false
  }, [])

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
    if (!open || job || restoringRef.current) return
    const storedJobId = window.localStorage.getItem(activeJobStorageKey)
    restoringRef.current = true
    const controller = new AbortController()
    if (storedJobId) {
      void loadJob(storedJobId, true, controller.signal)
      return () => {
        controller.abort()
        restoringRef.current = false
      }
    }
    void port.resumePending(controller.signal).then((recovered) => {
      if (controller.signal.aborted || !mountedRef.current || !recovered) return
      window.localStorage.setItem(activeJobStorageKey, recovered.jobId)
      setJob(recovered)
      setRestored(true)
      setErrorMessage('')
      setPendingRecoveryFailed(false)
    }).catch((error: unknown) => {
      if (!controller.signal.aborted && mountedRef.current) {
        setErrorMessage(userFacingError(error))
        setPendingRecoveryFailed(port.hasPendingIntent())
      }
    }).finally(() => {
      if (!controller.signal.aborted) restoringRef.current = false
    })
    return () => {
      controller.abort()
      restoringRef.current = false
    }
  }, [job, loadJob, open, port])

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
    if (files.length < 1) return
    setLoading(true)
    setErrorMessage('')
    setRestored(false)
    setPendingRecoveryFailed(false)
    try {
      const idempotencyKey = window.localStorage.getItem(activeOperationStorageKey) ?? operationId()
      window.localStorage.setItem(activeOperationStorageKey, idempotencyKey)
      const created = await port.start(files, idempotencyKey, {
        onProgress: ({ stage, completedFiles, totalFiles }) => {
          setUploadProgress(stage === 'UPLOADING'
            ? `正在上传 ${completedFiles} / ${totalFiles}`
            : '正在创建生成任务')
        },
      })
      window.localStorage.setItem(activeJobStorageKey, created.jobId)
      setJob(created)
      setUploadProgress(`正在上传 ${files.length} / ${files.length}`)
    } catch (error) {
      setErrorMessage(userFacingError(error))
      setPendingRecoveryFailed(port.hasPendingIntent())
    } finally {
      setLoading(false)
    }
  }

  const chooseFiles = (nextFiles: FileList | null) => {
    const selected = nextFiles ? Array.from(nextFiles) : []
    window.localStorage.removeItem(activeOperationStorageKey)
    if (selected.length > 8) {
      setFiles([])
      setErrorMessage('一次最多上传 8 张图片')
      return
    }
    setFiles(selected)
    setErrorMessage('')
  }

  const reset = () => {
    window.localStorage.removeItem(activeJobStorageKey)
    window.localStorage.removeItem(activeOperationStorageKey)
    port.clearPendingIntent()
    restoringRef.current = false
    setFiles([])
    setJob(null)
    setUploadProgress('')
    setErrorMessage('')
    setRestored(false)
    setLoading(false)
    setPendingRecoveryFailed(false)
  }

  const outputs = useMemo(() => groupOutputs(job?.artifacts ?? []), [job?.artifacts])
  const missingPdf = presentation === 'COMPLETED'
    ? missingPdfLabel(outputs.pdf)
    : ''

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-4xl">
        <DialogHeader>
          <DialogTitle>产品内容套装</DialogTitle>
          <DialogDescription>
            上传 1–8 张产品图，系统将自动生成产品图、中英文网页与 PDF。
          </DialogDescription>
        </DialogHeader>

        {!job ? (
          <section className="space-y-4">
            <label className="flex cursor-pointer flex-col items-center justify-center rounded-lg border border-dashed border-sand-300 bg-sand-50 px-6 py-8 text-center transition-colors hover:border-pine-500 hover:bg-pine-50/50">
              <Upload className="mb-3 text-pine-700" size={24} />
              <span className="font-medium text-sand-900">上传产品图片</span>
              <span className="mt-1 text-caption text-sand-500">JPEG、PNG 或 WebP，每张不超过 15MB</span>
              <input
                aria-label="上传产品图片"
                type="file"
                accept="image/jpeg,image/png,image/webp"
                multiple
                className="sr-only"
                disabled={loading}
                onChange={(event) => chooseFiles(event.currentTarget.files)}
              />
            </label>

            {files.length > 0 && (
              <div className="rounded-lg border border-sand-200 bg-white p-3">
                <div className="mb-2 flex items-center justify-between">
                  <span className="text-body-sm font-medium text-sand-900">已选 {files.length} / 8 张</span>
                  <button type="button" className="text-caption text-pine-700 hover:underline" onClick={() => setFiles([])}>
                    清空
                  </button>
                </div>
                <ul className="grid gap-2 sm:grid-cols-2">
                  {files.map((file, index) => (
                    <li key={`${file.name}:${file.size}:${index}`} className="flex items-center gap-2 rounded-md bg-sand-50 px-3 py-2 text-body-sm text-sand-700">
                      <ImageIcon size={14} className="shrink-0 text-sand-400" />
                      <span className="truncate">{file.name}</span>
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {uploadProgress && <p className="text-body-sm text-pine-700">{uploadProgress}</p>}
            <Button
              className="w-full bg-pine-800 text-white hover:bg-pine-700"
              disabled={files.length < 1 || loading}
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
              {uploadProgress && presentation === 'QUEUED' && (
                <p className="mt-2 text-caption text-sand-500">{uploadProgress}</p>
              )}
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
                <p className="text-body-sm text-red-700">{job.statusMessage || '生成失败，请重试'}</p>
              )}
            </div>

            {presentation === 'COMPLETED' && (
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

function localeLabel(locale: ContentAssetArtifact['locale']): string {
  return locale === 'zh-CN' ? '中文' : '英文'
}

function operationId(): string {
  return typeof crypto.randomUUID === 'function'
    ? `content-asset-${crypto.randomUUID()}`
    : `content-asset-${Date.now()}`
}

function userFacingError(error: unknown): string {
  if (error instanceof ContentAssetClientError) {
    const messages: Record<string, string> = {
      CONTENT_ASSET_API_NOT_CONFIGURED: '内容资产 API 未配置，请联系管理员',
      CONTENT_ASSET_IMAGE_COUNT_INVALID: '请选择 1–8 张产品图片',
      CONTENT_ASSET_IMAGE_TYPE_UNSUPPORTED: '仅支持 JPEG、PNG 和 WebP 图片',
      CONTENT_ASSET_IMAGE_SIZE_INVALID: '每张图片需小于 15MB 且不能为空',
      CONTENT_ASSET_WORKFLOW_UNAVAILABLE: '内容资产生成服务暂不可用',
    }
    return messages[error.code] ?? error.message
  }
  return error instanceof Error ? error.message : '操作失败，请重试'
}
