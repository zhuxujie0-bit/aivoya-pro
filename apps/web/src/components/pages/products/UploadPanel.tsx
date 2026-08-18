import { useEffect, useRef, useState } from 'react'
import type { ChangeEvent, DragEvent, MutableRefObject } from 'react'
import { motion } from 'framer-motion'
import { Check, CloudUpload, FileSearch, FileText, Film, Gem, Grid3x3, Link2 } from 'lucide-react'
import type { LucideIcon } from 'lucide-react'
import { toast } from 'sonner'
import { AgentAvatar, SectionCard } from '@/components/shared'
import { createProduct } from '@/lib/products/client'
import { cn } from '@/lib/utils'

/* ============================== 解析队列数据 ============================== */

type StepState = 'done' | 'active' | 'pending'

interface ParseStep {
  label: string
  icon: LucideIcon
  state: StepState
}

interface QueueItem {
  id: string
  file: string
  kind: 'pdf' | 'video'
  /** 0-100；queued 时为 0 */
  progress: number
  status: 'parsing' | 'queued'
  steps?: readonly ParseStep[]
  note?: string
}

const INITIAL_QUEUE: readonly QueueItem[] = [
  {
    id: 'whitepaper',
    file: '《2024 产能与交付白皮书.pdf》',
    kind: 'pdf',
    progress: 78,
    status: 'parsing',
    steps: [
      { label: '文本提取', icon: FileSearch, state: 'done' },
      { label: '结构化', icon: Grid3x3, state: 'done' },
      { label: '价值提炼', icon: Gem, state: 'active' },
      { label: '证据绑定', icon: Link2, state: 'pending' },
    ],
  },
  {
    id: 'factory-video',
    file: '工厂巡礼视频.mp4',
    kind: 'video',
    progress: 0,
    status: 'queued',
    note: '等待 析微 Agent 调度',
  },
]

const ACCEPT_EXT = ['png', 'jpg', 'jpeg', 'webp', 'mp4', 'mov', 'pdf', 'zip', 'rar', 'doc', 'docx', 'ppt', 'pptx', 'xls', 'xlsx']

/* ============================== 上传区 ============================== */

interface UploadZoneProps {
  onFiles: (names: string[]) => void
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
    const ok: string[] = []
    let rejected = 0
    Array.from(files).forEach((f) => {
      const ext = f.name.split('.').pop()?.toLowerCase() ?? ''
      if (ACCEPT_EXT.includes(ext)) ok.push(f.name)
      else rejected += 1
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
      <input ref={inputRef} type="file" multiple className="hidden" onChange={onPick} />
      <CloudUpload size={32} className={cn('transition-colors duration-fast', dragActive ? 'text-amber-500' : 'text-sand-400')} />
      <p className="mt-3 text-body-sm font-semibold text-sand-800">
        拖拽图片 / 视频 / PDF / 产品手册 / ZIP 资料包到此处
      </p>
      <p className="mt-1 text-caption text-sand-500">支持多模态资料，AI 将自动构建知识档案</p>
      <span className="mt-2.5 cursor-pointer text-body-sm font-medium text-pine-700 hover:text-pine-600">
        选择文件
      </span>
    </motion.div>
  )
}

/* ============================== 解析队列项 ============================== */

function StepNode({ step, index }: { step: ParseStep; index: number }) {
  const Icon = step.icon
  return (
    <span className="flex items-center gap-1.5">
      {index > 0 && <span className="mr-1.5 h-px w-4 bg-sand-300" />}
      <motion.span
        initial={step.state === 'done' ? { scale: 0.8 } : false}
        animate={step.state === 'done' ? { scale: 1 } : undefined}
        transition={{ duration: 0.3, ease: [0.34, 1.56, 0.64, 1], delay: 0.15 * index }}
        className={cn(
          'relative flex h-5 w-5 items-center justify-center rounded-full',
          step.state === 'done' && 'bg-success text-white',
          step.state === 'active' && 'bg-amber-100 text-amber-600',
          step.state === 'pending' && 'bg-sand-100 text-sand-400',
        )}
      >
        {step.state === 'active' && (
          <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-amber-500 opacity-30" />
        )}
        {step.state === 'done' ? <Check size={11} strokeWidth={3} /> : <Icon size={11} />}
      </motion.span>
      <span
        className={cn(
          'text-caption',
          step.state === 'done' && 'text-sand-600',
          step.state === 'active' && 'font-medium text-amber-600',
          step.state === 'pending' && 'text-sand-400',
        )}
      >
        {step.label}
        {step.state === 'active' && ' · 进行中'}
        {step.state === 'pending' && ' · 待执行'}
      </span>
    </span>
  )
}

function QueueRow({ item, index }: { item: QueueItem; index: number }) {
  const FileIcon = item.kind === 'video' ? Film : FileText
  return (
    <motion.li
      initial={{ opacity: 0, y: 12 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.4, ease: [0.16, 1, 0.3, 1], delay: 0.08 * index }}
      className="rounded-md border border-sand-200 p-3"
    >
      <div className="flex items-center gap-2">
        <span className={cn('flex h-7 w-7 shrink-0 items-center justify-center rounded-md', item.status === 'parsing' ? 'bg-info-bg text-info' : 'bg-sand-100 text-sand-500')}>
          <FileIcon size={14} />
        </span>
        <p className="min-w-0 flex-1 truncate text-body-sm font-medium text-sand-800">{item.file}</p>
        <span className="flex shrink-0 items-center gap-1.5 text-caption text-sand-500">
          <AgentAvatar agent="xiwei" size={20} />
          析微 · 产品分析 Agent
        </span>
      </div>

      {/* 进度条（解析中：pine-600 + stripe 流动） */}
      <div className="mt-2.5 flex items-center gap-2">
        <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-sand-200">
          {item.status === 'parsing' ? (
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
            <div className="h-full rounded-full bg-sand-400" style={{ width: `${item.progress}%` }} />
          )}
        </div>
        <span className="w-10 shrink-0 text-right font-mono text-caption text-sand-600">
          {item.status === 'parsing' ? `${item.progress}%` : '0%'}
        </span>
      </div>

      {/* 4 步解析进度 / 排队提示 */}
      {item.steps ? (
        <div className="mt-2.5 flex flex-wrap items-center gap-y-1">
          {item.steps.map((s, i) => (
            <StepNode key={s.label} step={s} index={i} />
          ))}
        </div>
      ) : (
        <p className="mt-2 text-caption text-sand-500">{item.note}</p>
      )}
    </motion.li>
  )
}

/* ============================== Section A1 ============================== */

interface UploadPanelProps {
  /** Called after a real product record is created, so a parent can refresh its list. */
  onProductCreated?: () => void
  /** Lets the page's upload buttons open the native file picker. */
  openPickerRef?: MutableRefObject<() => void>
}

function productNameFromFile(fileName: string): string {
  const base = fileName.replace(/\.[^.]+$/, '').trim()
  return (base || fileName).slice(0, 160)
}

export function UploadPanel({ onProductCreated, openPickerRef }: UploadPanelProps = {}) {
  const [queue, setQueue] = useState<readonly QueueItem[]>(INITIAL_QUEUE)

  const onFiles = (names: string[]) => {
    const items: QueueItem[] = names.map((name, i) => ({
      id: `new-${Date.now()}-${i}`,
      file: name,
      kind: /\.(mp4|mov)$/i.test(name) ? 'video' : 'pdf',
      progress: 0,
      status: 'queued',
      note: '等待 析微 Agent 调度',
    }))
    setQueue((q) => [...q, ...items])
    toast.success('已加入解析队列', {
      description: `${names.length} 个文件等待 析微 Agent 调度解析`,
    })

    // Create a real product record for each uploaded file so it can be selected
    // and used for image generation.
    void Promise.allSettled(
      names.map((name) => createProduct({ name: productNameFromFile(name) })),
    ).then((results) => {
      const created = results.filter((r) => r.status === 'fulfilled').length
      const failed = results.length - created
      if (created > 0) {
        toast.success(`已创建 ${created} 个产品档案`, { description: '现在可在「AI 生成内容」中选择该产品生成海报 / 产品图' })
        onProductCreated?.()
      }
      if (failed > 0) {
        toast.error(`${failed} 个产品创建失败`, { description: '请确认已登录并具备产品管理权限' })
      }
    })
  }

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
              <span className="font-mono text-info">{queue.filter((q) => q.status === 'parsing').length}</span> 解析中 ·{' '}
              <span className="font-mono">{queue.filter((q) => q.status === 'queued').length}</span> 排队中
            </span>
          </div>
          <ul className="flex flex-col gap-2.5">
            {queue.map((item, i) => (
              <QueueRow key={item.id} item={item} index={i} />
            ))}
          </ul>
        </div>
      </div>
    </SectionCard>
  )
}
