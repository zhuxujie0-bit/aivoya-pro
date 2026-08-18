import { useMemo, useState } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import { AlertTriangle, Check, MoreHorizontal, Pencil, Trash2, X } from 'lucide-react'
import { toast } from 'sonner'
import { EvidenceChip, scoreColor } from '@/components/shared'
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent,
  AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { cn } from '@/lib/utils'
import { DIMENSIONS, DIMENSION_SCORES, PRODUCT_KNOWLEDGE, type DimensionKey, type KnowledgeEntry } from './data'

/* ============================== 知识卡 ============================== */

interface KnowledgeCardProps {
  entry: KnowledgeEntry
  index: number
  flagged?: boolean
  onSave: (id: string, title: string, body: string) => void
  onFlag: (id: string) => void
  onDelete: (id: string) => void
}

function KnowledgeCard({ entry, index, flagged = false, onSave, onFlag, onDelete }: KnowledgeCardProps) {
  const [editing, setEditing] = useState(false)
  const [draftTitle, setDraftTitle] = useState(entry.title)
  const [draftBody, setDraftBody] = useState(entry.body)
  const [confirmOpen, setConfirmOpen] = useState(false)

  const startEdit = () => {
    setDraftTitle(entry.title)
    setDraftBody(entry.body)
    setEditing(true)
  }
  const save = () => {
    onSave(entry.id, draftTitle.trim() || entry.title, draftBody.trim() || entry.body)
    setEditing(false)
    toast.success('已保存人工修订', { description: '该条目标记为「人工修订」，优先级高于 AI 生成版本' })
  }

  return (
    <motion.li
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, height: 0, marginBottom: 0, overflow: 'hidden' }}
      transition={{ duration: 0.25, ease: [0.16, 1, 0.3, 1], delay: 0.05 * index }}
      className="relative rounded-lg border border-sand-200 bg-white p-4 shadow-card"
    >
      {flagged && (
        <span
          className="absolute -left-1.5 -top-1.5 z-10 flex h-5 w-5 items-center justify-center rounded-full bg-warning text-white"
          title="存疑待复核"
        >
          <AlertTriangle size={11} />
        </span>
      )}
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0 flex-1">
          {editing ? (
            <input
              value={draftTitle}
              onChange={(e) => setDraftTitle(e.target.value)}
              className="w-full rounded-md border border-sand-300 px-2 py-1 text-body-sm font-semibold text-sand-900 focus:border-pine-600 focus:ring-2 focus:ring-pine-600/20"
            />
          ) : (
            <div className="flex flex-wrap items-center gap-2">
              <h4 className="text-body-sm font-semibold text-sand-900">{entry.title}</h4>
              {entry.revised && (
                <span className="rounded-full bg-amber-100 px-1.5 py-px text-[10px] font-medium text-amber-600">人工修订</span>
              )}
            </div>
          )}
        </div>
        {!editing && (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <button
                type="button"
                aria-label="条目操作"
                className="flex h-7 w-7 shrink-0 cursor-pointer items-center justify-center rounded-md text-sand-400 transition-colors duration-fast hover:bg-sand-100 hover:text-sand-700"
              >
                <MoreHorizontal size={15} />
              </button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-40 rounded-lg">
              <DropdownMenuItem className="cursor-pointer" onSelect={startEdit}>
                <Pencil size={13} className="mr-2 text-sand-500" />
                编辑
              </DropdownMenuItem>
              <DropdownMenuItem className="cursor-pointer" onSelect={() => onFlag(entry.id)}>
                <AlertTriangle size={13} className="mr-2 text-warning" />
                标记存疑
              </DropdownMenuItem>
              <DropdownMenuItem className="cursor-pointer text-danger" onSelect={() => setConfirmOpen(true)}>
                <Trash2 size={13} className="mr-2" />
                删除
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        )}
      </div>

      {editing ? (
        <div className="mt-2">
          <textarea
            value={draftBody}
            onChange={(e) => setDraftBody(e.target.value)}
            rows={3}
            className="w-full resize-none rounded-md border border-sand-300 px-2 py-1.5 text-body text-sand-800 focus:border-pine-600 focus:ring-2 focus:ring-pine-600/20"
          />
          <div className="mt-2 flex items-center gap-2">
            <button
              type="button"
              onClick={save}
              className="inline-flex cursor-pointer items-center gap-1 rounded-md bg-pine-800 px-2.5 py-1 text-caption font-medium text-white hover:bg-pine-700"
            >
              <Check size={12} /> 保存
            </button>
            <button
              type="button"
              onClick={() => setEditing(false)}
              className="inline-flex cursor-pointer items-center gap-1 rounded-md px-2.5 py-1 text-caption text-sand-500 hover:bg-sand-100"
            >
              <X size={12} /> 取消
            </button>
          </div>
        </div>
      ) : (
        <p className="mt-1.5 text-body text-sand-700">{entry.body}</p>
      )}

      {/* 底部：证据溯源链 + 置信度 */}
      {!editing && (
        <div className="mt-3 flex items-center gap-2">
          <EvidenceChip items={entry.evidence} />
          <span className="rounded-full bg-success-bg px-2 py-0.5 font-mono text-[11px] font-medium text-success">
            {entry.confidence}%
          </span>
          <span className="text-caption text-sand-400">AI 生成 · 可溯源</span>
        </div>
      )}

      <AlertDialog open={confirmOpen} onOpenChange={setConfirmOpen}>
        <AlertDialogContent className="rounded-xl">
          <AlertDialogHeader>
            <AlertDialogTitle>删除这条知识？</AlertDialogTitle>
            <AlertDialogDescription>
              「{entry.title}」将从档案中移除，关联的 {entry.evidence.length} 条证据绑定一并解除。此操作可在回收站恢复。
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel className="cursor-pointer">取消</AlertDialogCancel>
            <AlertDialogAction
              className="cursor-pointer bg-danger text-white hover:bg-danger/90"
              onClick={() => onDelete(entry.id)}
            >
              确认删除
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </motion.li>
  )
}

/* ============================== Section B1 ============================== */

interface KnowledgePanelProps {
  productId: string
  active: DimensionKey
  onChange: (dim: DimensionKey) => void
}

/** 七维价值结构（products.md B1：左 200px 维度导航 sticky + 右知识条目列表） */
export function KnowledgePanel({ productId, active, onChange }: KnowledgePanelProps) {
  const scores = DIMENSION_SCORES[productId] ?? DIMENSION_SCORES.gear
  const source = PRODUCT_KNOWLEDGE[productId] ?? PRODUCT_KNOWLEDGE.gear
  const [overrides, setOverrides] = useState<Record<string, KnowledgeEntry[]>>({})
  const [flagged, setFlagged] = useState<Record<string, boolean>>({})

  const entries = useMemo(() => overrides[active] ?? [...source[active]], [overrides, active, source])

  const update = (fn: (list: KnowledgeEntry[]) => KnowledgeEntry[]) => {
    setOverrides((prev) => {
      const base = prev[active] ?? [...source[active]]
      return { ...prev, [active]: fn(base) }
    })
  }

  const onSave = (id: string, title: string, body: string) =>
    update((list) => list.map((e) => (e.id === id ? { ...e, title, body, revised: true } : e)))
  const onFlag = (id: string) => {
    setFlagged((prev) => ({ ...prev, [id]: true }))
    toast.warning('已标记存疑', { description: '该条目将进入人工复核队列，复核前不用于内容生成' })
  }
  const onDelete = (id: string) => {
    update((list) => list.filter((e) => e.id !== id))
    toast.success('已删除', { description: '条目已移入回收站，30 天内可恢复' })
  }

  return (
    <div className="flex flex-col gap-4 lg:flex-row lg:items-start">
      {/* 左：维度导航（sticky top 88px） */}
      <nav className="shrink-0 rounded-lg border border-sand-200 bg-white p-2 shadow-card lg:sticky lg:top-[88px] lg:w-[200px]">
        <p className="px-2.5 pb-1.5 pt-1 text-micro-upper text-sand-400">七维价值结构</p>
        <ul className="flex gap-0.5 overflow-x-auto lg:flex-col lg:overflow-visible">
          {DIMENSIONS.map((d) => {
            const isActive = d.key === active
            const v = scores[d.key]
            const count = (overrides[d.key] ?? source[d.key]).length
            return (
              <li key={d.key} className="shrink-0">
                <button
                  type="button"
                  onClick={() => onChange(d.key)}
                  className={cn(
                    'relative flex w-full cursor-pointer items-center gap-2 rounded-md px-2.5 py-2 text-left text-body-sm transition-colors duration-fast',
                    isActive ? 'bg-pine-50 font-semibold text-pine-800' : 'text-sand-600 hover:bg-sand-100 hover:text-sand-800',
                  )}
                >
                  {isActive && (
                    <motion.span
                      layoutId="dim-indicator"
                      className="absolute left-0 top-1.5 h-[calc(100%-12px)] w-0.5 rounded-full bg-amber-500"
                      transition={{ duration: 0.25, ease: [0.16, 1, 0.3, 1] }}
                    />
                  )}
                  <span
                    className="h-1.5 w-1.5 shrink-0 rounded-full"
                    style={{ backgroundColor: scoreColor(v) }}
                    title={`完成度 ${v}%`}
                  />
                  <span className="min-w-0 flex-1 truncate">{d.label}</span>
                  <span className="shrink-0 rounded-full bg-sand-100 px-1.5 py-px font-mono text-[10px] text-sand-500">
                    {count}
                  </span>
                </button>
              </li>
            )
          })}
        </ul>
      </nav>

      {/* 右：知识条目列表（维度切换 250ms + stagger 50ms） */}
      <div className="min-w-0 flex-1">
        <div className="mb-3 flex items-center justify-between">
          <p className="text-caption text-sand-600">
            <span className="font-semibold text-sand-800">{DIMENSIONS.find((d) => d.key === active)?.label}</span>
            {' '}· {entries.length} 条知识 · 全部可溯源
          </p>
          <span className="text-caption text-sand-500">
            维度完成度 <span className="font-mono text-pine-700">{scores[active]}%</span>
          </span>
        </div>
        <AnimatePresence mode="wait">
          <motion.ul
            key={active}
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -4 }}
            transition={{ duration: 0.25, ease: [0.16, 1, 0.3, 1] }}
            data-lenis-prevent className="flex max-h-[640px] flex-col gap-3 overflow-y-auto pr-1"
          >
            {entries.map((e, i) => (
              <KnowledgeCard
                key={e.id}
                entry={e}
                index={i}
                flagged={Boolean(flagged[e.id])}
                onSave={onSave}
                onFlag={onFlag}
                onDelete={onDelete}
              />
            ))}
            {entries.length === 0 && (
              <li className="rounded-lg border border-dashed border-sand-300 p-8 text-center text-caption text-sand-500">
                该维度条目已全部移除，可通过「上传资料」补充解析。
              </li>
            )}
          </motion.ul>
        </AnimatePresence>
      </div>
    </div>
  )
}
