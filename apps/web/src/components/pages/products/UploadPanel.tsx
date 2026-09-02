import { useEffect, useRef, useState } from 'react'
import type { ChangeEvent, DragEvent, MutableRefObject } from 'react'
import { motion } from 'framer-motion'
import { CloudUpload, FileText, Film } from 'lucide-react'
import { toast } from 'sonner'
import { AgentAvatar, SectionCard } from '@/components/shared'
import { cn } from '@/lib/utils'
import {
  createProductWithFile,
  getProductJob,
  parseProductFile,
  type ProductJob,
} from '@/lib/products/client'
import { ProductEvidencePanel } from './ProductEvidencePanel'
import { productEvidenceFromJob, type ProductEvidenceViewModel } from './product-evidence'

/* ============================== 类型 ============================== */

type JobStatus = 'ACCEPTED' | 'QUEUED' | 'RUNNING' | 'SUCCEEDED' | 'DEAD' | 'CANCELLED' | 'BLOCKED'
interface QueueItem {
  id: string
  jobId: string
  productId?: string
  file: string
  kind: 'pdf' | 'video' | 'image'
  /** 0-100 */
  progress: number
  status: JobStatus
  error?: string
  evidence?: ProductEvidenceViewModel
}

const ACCEPT_EXT: readonly string[] = ['pdf', 'docx', 'xlsx', 'pptx', 'png', 'jpg', 'jpeg', 'webp', 'mp4', 'mov', 'txt', 'csv', 'zip']
const ACCEPT_ATTRIBUTE = ACCEPT_EXT.map((extension) => `.${extension}`).join(',')

/* ============================== 文件 → base64 ============================== */

function kindOf(name: string): QueueItem['kind'] {
  if (/\.(mp4|mov)$/i.test(name)) return 'video'
  if (/\.(png|jpe?g|webp|gif)$/i.test(name)) return 'image'
  return 'pdf'
}

function productNameFromFile(name: string): string {
  const withoutExtension = name.replace(/\.[^.]+$/u, '').trim()
  return withoutExtension.slice(0, 160) || '未命名产品'
}

/* ============================== 上传区 ============================== */

interface UploadZoneProps {
  onFiles: (files: File[]) => void
  /** Lets a parent (e.g. the page's upload buttons) open the native file picker. */
  openPickerRef?: MutableRefObject<() => void>
}

function UploadZone({ onFiles, openPickerRef }: UploadZoneProps) {
  const [dragActive, setDragActive] = useState(false)
  const inputRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    if (openPickerRef) openPickerRef.current = () => inputRef.current?.click()
  }, [openPickerRef])

  const handleFiles = (files: FileList | null) => {
    if (!files || files.length === 0) return
    const ok: File[] = []
    let rejected = 0
    Array.from(files).forEach((f) => {
      const ext = f.name.split('.').pop()?.toLowerCase() ?? ''
      if (!ACCEPT_EXT.includes(ext)) rejected += 1
      else ok.push(f)
    })
    if (ok.length > 0) onFiles(ok)
    if (rejected > 0) {
      toast.warning('部分文件格式不支持', {
        description: `已忽略 ${rejected} 个文件，支持 图片 / 视频 / PDF / Office / ZIP 资料包`,
      })
    }
  }

  const onDrop = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault()
    setDragActive(false)
    handleFiles(e.dataTransfer.files)
  }
  const onPick = (e: ChangeEvent<HTMLInputElement>) => {
    handleFiles(e.target.files)
    e.target.value = ''
  }

  return (
    <motion.div
      role="button"
      tabIndex={0}
      aria-label="上传产品资料"
      onClick={() => inputRef.current?.click()}
      onKeyDown={(e) => e.key === 'Enter' && inputRef.current?.click()}
      onDragOver={(e) => {
        e.preventDefault()
        setDragActive(true)
      }}
      onDragLeave={() => setDragActive(false)}
      onDrop={onDrop}
      animate={{ scale: dragActive ? 1.01 : 1 }}
      transition={{ duration: 0.2, ease: [0.16, 1, 0.3, 1] }}
      className={cn(
        'flex h-[160px] cursor-pointer flex-col items-center justify-center rounded-lg border-2 border-dashed px-6 text-center transition-colors duration-fast',
        dragActive ? 'border-amber-500 bg-amber-50' : 'border-sand-300 hover:border-pine-600 hover:bg-pine-50',
      )}
    >
      <input ref={inputRef} type="file" accept={ACCEPT_ATTRIBUTE} multiple className="hidden" onChange={onPick} />
      <CloudUpload size={32} className={cn('transition-colors duration-fast', dragActive ? 'text-amber-500' : 'text-sand-400')} />
      <p className="mt-3 text-body-sm font-semibold text-sand-800">
        拖拽图片 / 视频 / PDF / 产品手册 / ZIP 资料包到此处
      </p>
      <p className="mt-1 text-caption text-sand-500">支持多模态资料，析微 Agent 将自动构建知识档案</p>
      <span className="mt-2.5 cursor-pointer text-body-sm font-medium text-pine-700 hover:text-pine-600">
        选择文件
      </span>
    </motion.div>
  )
}

/* ============================== 解析队列项 ============================== */

function QueueRow({ item, index }: { item: QueueItem; index: number }) {
  const FileIcon = item.kind === 'video' ? Film : FileText
  const failed = item.status === 'DEAD' || item.status === 'CANCELLED' || item.status === 'BLOCKED'
  const running = item.status === 'ACCEPTED' || item.status === 'QUEUED' || item.status === 'RUNNING'
  const statusLabel = JOB_STATUS_LABELS[item.status]
  return (
    <motion.li
      initial={{ opacity: 0, y: 12 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.4, ease: [0.16, 1, 0.3, 1], delay: 0.08 * index }}
      className={cn('rounded-md border p-3', failed ? 'border-danger/40 bg-danger/5' : 'border-sand-200')}
    >
      <div className="flex items-center gap-2">
        <span className={cn('flex h-7 w-7 shrink-0 items-center justify-center rounded-md', running ? 'bg-info-bg text-info' : failed ? 'bg-danger/10 text-danger' : 'bg-success/10 text-success')}>
          <FileIcon size={14} />
        </span>
        <p className="min-w-0 flex-1 truncate text-body-sm font-medium text-sand-800">{item.file}</p>
        <span className="flex shrink-0 items-center gap-1.5 text-caption text-sand-500">
          <AgentAvatar agent="xiwei" size={20} />
          析微 · 产品分析 Agent
        </span>
      </div>

      {/* 进度条 */}
      <div className="mt-2.5 flex items-center gap-2">
        <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-sand-200">
          {running ? (
            <motion.div
              className="h-full rounded-full"
              style={{
                backgroundImage:
                  'repeating-linear-gradient(45deg, #265947 0px, #265947 6px, #327058 6px, #327058 12px)',
                backgroundSize: '17px 100%',
              }}
              initial={{ width: 0 }}
              animate={{ width: `${item.progress}%`, backgroundPosition: ['0px 0px', '17px 0px'] }}
              transition={{
                width: { duration: 0.8, ease: [0.16, 1, 0.3, 1] },
                backgroundPosition: { duration: 1.2, ease: 'linear', repeat: Infinity },
              }}
            />
          ) : (
            <div className={cn('h-full rounded-full', failed ? 'bg-danger' : 'bg-success')} style={{ width: `${item.progress}%` }} />
          )}
        </div>
        <span className="w-10 shrink-0 text-right font-mono text-caption text-sand-600">{item.progress}%</span>
      </div>

      {failed ? (
        <p className="mt-2 text-caption text-danger">{item.error ?? UPLOAD_FAILURE_MESSAGE}</p>
      ) : (
        <p className="mt-2.5 text-caption text-sand-500">{statusLabel}</p>
      )}
    </motion.li>
  )
}

const JOB_STATUS_LABELS: Readonly<Record<JobStatus, string>> = {
  ACCEPTED: '已接收',
  QUEUED: '排队中',
  RUNNING: '正在读取内容',
  SUCCEEDED: '已读取完成',
  DEAD: '读取失败',
  CANCELLED: '已取消',
  BLOCKED: '已暂停',
}

/** 后端错误码只用于排查，不直接展示给用户。 */
const UPLOAD_FAILURE_MESSAGE = '这份资料没有读取成功，换一份再试'

interface UploadPanelProps {
  /** Lets the page's upload buttons open the native file picker. */
  openPickerRef?: MutableRefObject<() => void>
}

export function UploadPanel({ openPickerRef }: UploadPanelProps = {}) {
  const [queue, setQueue] = useState<readonly QueueItem[]>([])

  const patchItem = (id: string, patch: Partial<QueueItem>) => {
    setQueue((q) => q.map((it) => (it.id === id ? { ...it, ...patch } : it)))
  }

  const pollJob = (localId: string, jobId: string, fileName: string, productId: string) => {
    const tick = async () => {
      let data: ProductJob
      try {
        data = await getProductJob(jobId)
      } catch {
        window.setTimeout(tick, 1500)
        return
      }
      const status = data.status
      patchItem(localId, {
        status,
        progress: data.progress,
        ...(data.errorCode ? { error: UPLOAD_FAILURE_MESSAGE } : {}),
      })
      if (status === 'SUCCEEDED' && data.type === 'product.prepare-evidence.v2' && data.result) {
        patchItem(localId, { evidence: productEvidenceFromJob(data, fileName, { productId, jobId }) })
        toast.success('资料已读取', {
          description: fileName,
        })
        return
      }
      if (status === 'DEAD' || status === 'CANCELLED' || status === 'BLOCKED') {
        toast.error('资料读取失败', { description: `${fileName} · ${UPLOAD_FAILURE_MESSAGE}` })
        return
      }
      window.setTimeout(tick, 1500)
    }
    window.setTimeout(tick, 1500)
  }

  const onFiles = async (files: File[]) => {
    for (const file of files) {
      const localId = `q-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`
      const kind = kindOf(file.name)
      // 先占位入队
      setQueue((q) => [
        ...q,
        { id: localId, jobId: '', file: file.name, kind, progress: 0, status: 'ACCEPTED' },
      ])
      try {
        const attached = await createProductWithFile({ name: productNameFromFile(file.name), file })
        const { product } = attached
        patchItem(localId, { productId: product.id })
        const accepted = await parseProductFile(product.id, attached.file.id, {}, {
          idempotencyKey: `product-evidence:${product.id}:${attached.file.id}`,
        })
        patchItem(localId, { jobId: accepted.jobId, status: accepted.status })
        window.dispatchEvent(new CustomEvent('aivoya:product-created', {
          detail: { productId: product.id },
        }))
        pollJob(localId, accepted.jobId, file.name, product.id)
      } catch (error) {
        patchItem(localId, { status: 'DEAD', progress: 0, error: error instanceof Error ? error.message : '上传失败' })
        toast.error('上传失败', { description: error instanceof Error ? error.message : `${file.name} 无法上传` })
      }
    }
  }

  const parsingCount = queue.filter((q) => q.status === 'ACCEPTED' || q.status === 'QUEUED' || q.status === 'RUNNING').length
  const completedCount = queue.filter((q) => q.status === 'SUCCEEDED').length

  return (
    <SectionCard
      title="上传与解析"
      description="多模态资料 → 析微 Agent 自动构建七维知识档案"
      contentClassName="p-5"
    >
      <div className="grid gap-5 lg:grid-cols-2">
        <UploadZone onFiles={onFiles} openPickerRef={openPickerRef} />
        <div>
          <div className="mb-2 flex items-center justify-between">
            <p className="text-caption font-medium text-sand-600">解析队列</p>
            <span className="text-caption text-sand-500">
              <span className="font-mono text-info">{parsingCount}</span> 解析中 ·{' '}
              <span className="font-mono">{completedCount}</span> 已完成
            </span>
          </div>
          {queue.length === 0 ? (
            <div className="flex h-[160px] items-center justify-center rounded-md border border-dashed border-sand-200 text-caption text-sand-400">
              上传产品资料后，析微 Agent 将在此实时展示解析进度
            </div>
          ) : (
            <ul className="flex flex-col gap-2.5">
              {queue.map((item, i) => (
                <QueueRow key={item.id} item={item} index={i} />
              ))}
            </ul>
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
