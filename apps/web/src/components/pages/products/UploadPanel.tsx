import { useEffect, useRef, useState } from 'react'
import type { ChangeEvent, DragEvent, MutableRefObject } from 'react'
import { motion } from 'framer-motion'
import { Check, CloudUpload, FileSearch, FileText, Film, Gem, Grid3x3, Link2, Sparkles } from 'lucide-react'
import type { LucideIcon } from 'lucide-react'
import { toast } from 'sonner'
import { AgentAvatar, SectionCard } from '@/components/shared'
import { cn } from '@/lib/utils'
import { addAnalyzedProduct, makeThumbnailDataUrl, newAnalyzedId } from '@/lib/products/analyzed-store'
import { setGrowthRunRef } from '@/lib/products/growth-run-store'
import { GrowthRunPanel } from './GrowthRunPanel'

/* ============================== 类型 ============================== */

type StepState = 'done' | 'active' | 'pending'
type JobStage = 'text_extraction' | 'structuring' | 'value_extraction' | 'evidence_binding' | 'done'
type JobStatus = 'parsing' | 'done' | 'failed'

interface ParseStep {
  key: JobStage
  label: string
  icon: LucideIcon
  state: StepState
}

interface XiweiKnowledge {
  facts: string[]
  advantages: string[]
  benefits: string[]
  roles: string[]
  scenarios: string[]
  limits: string[]
  credibility: string[]
}

interface AnalysisResult {
  productName: string
  confidence: number
  summary: string
  knowledge: XiweiKnowledge
  knowledgeCount: number
}

interface QueueItem {
  id: string
  jobId: string
  file: string
  kind: 'pdf' | 'video' | 'image'
  /** 0-100 */
  progress: number
  status: JobStatus
  stage: JobStage
  error?: string
}

const ACCEPT_EXT = ['png', 'jpg', 'jpeg', 'webp', 'mp4', 'mov', 'pdf', 'zip', 'rar', 'doc', 'docx', 'ppt', 'pptx', 'xls', 'xlsx']
const MAX_UPLOAD_BYTES = 15 * 1024 * 1024

/** 四个 UI 步骤对应的作业阶段顺序 */
const STEP_DEFS: readonly { key: JobStage; label: string; icon: LucideIcon }[] = [
  { key: 'text_extraction', label: '文本提取', icon: FileSearch },
  { key: 'structuring', label: '结构化', icon: Grid3x3 },
  { key: 'value_extraction', label: '价值提炼', icon: Gem },
  { key: 'evidence_binding', label: '证据绑定', icon: Link2 },
]

const STAGE_ORDER: Record<JobStage, number> = {
  text_extraction: 0,
  structuring: 1,
  value_extraction: 2,
  evidence_binding: 3,
  done: 4,
}

function stepsForStage(stage: JobStage, status: JobStatus): readonly ParseStep[] {
  const current = STAGE_ORDER[stage]
  return STEP_DEFS.map((def) => {
    const idx = STAGE_ORDER[def.key]
    let state: StepState
    if (status === 'done' || idx < current) state = 'done'
    else if (idx === current && status === 'parsing') state = 'active'
    else state = 'pending'
    return { ...def, state }
  })
}

/* ============================== 文件 → base64 ============================== */

function fileToBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => {
      const result = reader.result
      if (typeof result !== 'string') return reject(new Error('读取文件失败'))
      const comma = result.indexOf(',')
      resolve(comma >= 0 ? result.slice(comma + 1) : result)
    }
    reader.onerror = () => reject(reader.error ?? new Error('读取文件失败'))
    reader.readAsDataURL(file)
  })
}

function kindOf(name: string): QueueItem['kind'] {
  if (/\.(mp4|mov)$/i.test(name)) return 'video'
  if (/\.(png|jpe?g|webp|gif)$/i.test(name)) return 'image'
  return 'pdf'
}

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
    const ok: File[] = []
    let rejected = 0
    let tooLarge = 0
    Array.from(files).forEach((f) => {
      const ext = f.name.split('.').pop()?.toLowerCase() ?? ''
      if (!ACCEPT_EXT.includes(ext)) rejected += 1
      else if (f.size > MAX_UPLOAD_BYTES) tooLarge += 1
      else ok.push(f)
    })
    if (ok.length > 0) onFiles(ok)
    if (rejected > 0) {
      toast.warning('部分文件格式不支持', {
        description: `已忽略 ${rejected} 个文件，支持 图片 / 视频 / PDF / Office / ZIP 资料包`,
      })
    }
    if (tooLarge > 0) {
      toast.warning('部分文件过大', { description: `已忽略 ${tooLarge} 个文件，单个文件请控制在 15MB 以内` })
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
      <p className="mt-1 text-caption text-sand-500">支持多模态资料，析微 Agent 将自动构建知识档案</p>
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
  const steps = stepsForStage(item.stage, item.status)
  const failed = item.status === 'failed'
  return (
    <motion.li
      initial={{ opacity: 0, y: 12 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.4, ease: [0.16, 1, 0.3, 1], delay: 0.08 * index }}
      className={cn('rounded-md border p-3', failed ? 'border-danger/40 bg-danger/5' : 'border-sand-200')}
    >
      <div className="flex items-center gap-2">
        <span className={cn('flex h-7 w-7 shrink-0 items-center justify-center rounded-md', item.status === 'parsing' ? 'bg-info-bg text-info' : failed ? 'bg-danger/10 text-danger' : 'bg-success/10 text-success')}>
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
            <div className={cn('h-full rounded-full', failed ? 'bg-danger' : 'bg-success')} style={{ width: `${item.progress}%` }} />
          )}
        </div>
        <span className="w-10 shrink-0 text-right font-mono text-caption text-sand-600">{item.progress}%</span>
      </div>

      {failed ? (
        <p className="mt-2 text-caption text-danger">{item.error ?? '解析失败，请重试'}</p>
      ) : (
        <div className="mt-2.5 flex flex-wrap items-center gap-y-1">
          {steps.map((s, i) => (
            <StepNode key={s.key} step={s} index={i} />
          ))}
        </div>
      )}
    </motion.li>
  )
}

/* ============================== 已完成分析卡片 ============================== */

const DIMENSION_LABELS: readonly { key: keyof XiweiKnowledge; label: string }[] = [
  { key: 'facts', label: '事实证据' },
  { key: 'advantages', label: '能力优势' },
  { key: 'benefits', label: '客户收益' },
  { key: 'roles', label: '适用角色' },
  { key: 'scenarios', label: '应用场景' },
  { key: 'limits', label: '限制条件' },
  { key: 'credibility', label: '可信度依据' },
]

function ResultCard({ result, index }: { result: AnalysisResult; index: number }) {
  return (
    <motion.li
      initial={{ opacity: 0, y: 12 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.4, ease: [0.16, 1, 0.3, 1], delay: 0.06 * index }}
      className="rounded-md border border-pine-200 bg-pine-50/40 p-3"
    >
      <div className="flex items-center gap-2">
        <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md bg-pine-100 text-pine-700">
          <Sparkles size={14} />
        </span>
        <p className="min-w-0 flex-1 truncate text-body-sm font-semibold text-sand-800">{result.productName}</p>
        <span className="shrink-0 rounded-full bg-pine-600/10 px-2 py-0.5 font-mono text-caption text-pine-700">
          可信度 {result.confidence}%
        </span>
      </div>
      {result.summary && <p className="mt-2 line-clamp-2 text-caption text-sand-600">{result.summary}</p>}
      <div className="mt-2.5 flex flex-wrap gap-1.5">
        {DIMENSION_LABELS.map((d) => {
          const n = result.knowledge[d.key]?.length ?? 0
          return (
            <span
              key={d.key}
              className={cn(
                'rounded-full px-2 py-0.5 text-caption',
                n > 0 ? 'bg-sand-100 text-sand-700' : 'bg-sand-50 text-sand-400',
              )}
            >
              {d.label} · {n}
            </span>
          )
        })}
      </div>
      <p className="mt-2 text-caption text-sand-500">
        共 <span className="font-mono text-pine-700">{result.knowledgeCount}</span> 条七维知识
      </p>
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
    const body = (await res.json()) as { ok?: boolean; runId?: string; error?: { message?: string } }
    if (!res.ok || !body.runId) {
      toast.error('增长工作流启动失败', { description: body.error?.message ?? '无法启动 8-Agent 链路' })
      return undefined
    }
    setGrowthRunRef({ productId, runId: body.runId, startedAt: new Date().toISOString() })
    return body.runId
  } catch (error) {
    toast.error('增长工作流启动失败', { description: error instanceof Error ? error.message : '网络错误' })
    return undefined
  }
}

export function UploadPanel() {
  const [queue, setQueue] = useState<readonly QueueItem[]>([])
  const [results, setResults] = useState<readonly AnalysisResult[]>([])
  const [runId, setRunId] = useState<string | undefined>(undefined)

  const patchItem = (id: string, patch: Partial<QueueItem>) => {
    setQueue((q) => q.map((it) => (it.id === id ? { ...it, ...patch } : it)))
  }

  const pollJob = (localId: string, jobId: string, file: File) => {
    const fileName = file.name
    const tick = async () => {
      let data: {
        status?: JobStatus
        progress?: number
        stage?: JobStage
        result?: AnalysisResult
        error?: string
        ok?: boolean
      }
      try {
        const res = await fetch(`/api/v1/product-analysis/jobs/${jobId}`)
        data = await res.json()
      } catch {
        window.setTimeout(tick, 1500)
        return
      }
      const status = (data.status ?? 'parsing') as JobStatus
      patchItem(localId, {
        status,
        ...(typeof data.progress === 'number' ? { progress: data.progress } : {}),
        ...(data.stage ? { stage: data.stage } : {}),
        ...(data.error ? { error: data.error } : {}),
      })
      if (status === 'done' && data.result) {
        const r = data.result
        setResults((prev) => [r, ...prev])
        // 落库：分析产品成为产品资料库网格中的真实卡片（含降采样缩略图）
        const thumbnailDataUrl = await makeThumbnailDataUrl(file)
        const analyzedId = newAnalyzedId()
        addAnalyzedProduct({
          id: analyzedId,
          productName: r.productName,
          confidence: r.confidence,
          summary: r.summary,
          knowledge: r.knowledge,
          knowledgeCount: r.knowledgeCount,
          thumbnailDataUrl,
          fileName,
          analyzedAt: new Date().toISOString(),
        })
        toast.success('析微分析完成', {
          description: `${r.productName} · ${r.knowledgeCount} 条七维知识 · 可信度 ${r.confidence}%`,
        })
        // 析微完成即自动接力：启动 8-Agent 增长工作流并在下方展示实时链路
        const newRunId = await triggerGrowthRun(analyzedId, r)
        if (newRunId) {
          setRunId(newRunId)
          toast.info('增长工作流已启动', { description: '观澜→猎影→知音→执笔→守衡→飞书→复盘 自动接力中' })
        }
        return
      }
      if (status === 'failed') {
        toast.error('析微分析失败', { description: data.error ?? `${fileName} 解析失败` })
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
        { id: localId, jobId: '', file: file.name, kind, progress: 3, status: 'parsing', stage: 'text_extraction' },
      ])
      try {
        const dataBase64 = await fileToBase64(file)
        const res = await fetch('/api/v1/product-analysis/jobs', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ fileName: file.name, mimeType: file.type || '', dataBase64 }),
        })
        const body = (await res.json()) as { ok?: boolean; jobId?: string; error?: { message?: string } }
        if (!res.ok || !body.jobId) {
          patchItem(localId, { status: 'failed', progress: 0, error: body.error?.message ?? '上传失败' })
          toast.error('上传失败', { description: body.error?.message ?? `${file.name} 无法上传` })
          continue
        }
        patchItem(localId, { jobId: body.jobId })
        pollJob(localId, body.jobId, file)
      } catch (error) {
        patchItem(localId, { status: 'failed', progress: 0, error: '上传失败' })
        toast.error('上传失败', { description: error instanceof Error ? error.message : `${file.name} 无法上传` })
      }
    }
  }

  const parsingCount = queue.filter((q) => q.status === 'parsing').length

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
              <span className="font-mono">{results.length}</span> 已完成
            </span>
          </div>
          {queue.length === 0 && results.length === 0 ? (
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

      {results.length > 0 && (
        <div className="mt-5">
          <p className="mb-2 text-caption font-medium text-sand-600">析微知识档案（本次分析）</p>
          <ul className="grid gap-2.5 md:grid-cols-2">
            {results.map((r, i) => (
              <ResultCard key={`${r.productName}-${i}`} result={r} index={i} />
            ))}
          </ul>
        </div>
      )}

      {runId && (
        <div className="mt-5">
          <p className="mb-2 text-caption font-medium text-sand-600">8-Agent 自主增长工作流（实时）</p>
          <GrowthRunPanel runId={runId} />
        </div>
      )}
    </SectionCard>
  )
}
