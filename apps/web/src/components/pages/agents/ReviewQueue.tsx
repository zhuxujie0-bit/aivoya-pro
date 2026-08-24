import { useMemo, useState } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import {
  Check, ChevronDown, CircleAlert, FileDown, Loader2, ShieldCheck, Undo2, X,
} from 'lucide-react'
import { toast } from 'sonner'
import type { AgentKey } from '@/data/mock'
import { AgentAvatar, EvidenceChip } from '@/components/shared'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Textarea } from '@/components/ui/textarea'
import { REVIEW_TYPE_LABEL, type ReviewItem, type ReviewState, type ReviewType } from './data'
import { cn } from '@/lib/utils'

const EASE = [0.16, 1, 0.3, 1] as [number, number, number, number]

const TYPE_CHIP: Record<ReviewType, string> = {
  content: 'bg-pine-100 text-pine-700',
  strategy: 'bg-info-bg text-info',
  data: 'bg-danger-bg text-danger',
}

interface ReviewQueueProps {
  items: readonly ReviewItem[]
  states: Record<string, ReviewState>
  onResolve: (id: string, state: ReviewState) => void
  /**
   * 真实活动审核项（来自后端 API）的 id 集合。命中时，通过/驳回会先调用后端，
   * 成功后再从列表中移除；失败则保持待处理并提示。Mock 项不受影响。
   */
  realItemIds?: ReadonlySet<string>
  /** 真实项落库回调：返回 true 表示后端成功，UI 才移除该项。 */
  onRealResolve?: (id: string, action: 'approve' | 'reject') => Promise<boolean>
}

/** 人机协同审核队列（agents.md §Section 4：12 条待审核，操作实时更新 + Toast） */
export function ReviewQueue({ items, states, onResolve, realItemIds, onRealResolve }: ReviewQueueProps) {
  const isReal = (id: string) => realItemIds?.has(id) ?? false
  const [tab, setTab] = useState<ReviewType>('content')
  const [processing, setProcessing] = useState<Record<string, 'approve' | 'rollback' | null>>({})
  const [rejectTarget, setRejectTarget] = useState<ReviewItem | null>(null)
  const [rejectReason, setRejectReason] = useState('')
  const [confirmTarget, setConfirmTarget] = useState<ReviewItem | null>(null)
  const [confirmReason, setConfirmReason] = useState('')
  const [confirmAllOpen, setConfirmAllOpen] = useState(false)
  const [confirmAllText, setConfirmAllText] = useState('')
  const [editingId, setEditingId] = useState<string | null>(null)
  const [editText, setEditText] = useState('')
  const [expandedId, setExpandedId] = useState<string | null>(null)

  const pending = useMemo(() => items.filter((i) => states[i.id] === 'pending'), [items, states])
  const countOf = (t: ReviewType) => pending.filter((i) => i.type === t).length
  const visible = useMemo(() => items.filter((i) => i.type === tab), [items, tab])

  const approve = (item: ReviewItem, opts?: { sensitive?: boolean }) => {
    if (opts?.sensitive) {
      setConfirmReason('')
      setConfirmTarget(item)
      return
    }
    if (isReal(item.id) && onRealResolve) {
      setProcessing((p) => ({ ...p, [item.id]: 'approve' }))
      void onRealResolve(item.id, 'approve').then((ok) => {
        setProcessing((p) => ({ ...p, [item.id]: null }))
        if (ok) {
          onResolve(item.id, 'approved')
          toast.success('已授权', { description: '飞书 Agent 将在下一发送窗口执行' })
        } else {
          toast.error('授权失败', { description: '后端未确认该操作，请稍后重试' })
        }
      })
      return
    }
    setProcessing((p) => ({ ...p, [item.id]: 'approve' }))
    window.setTimeout(() => {
      onResolve(item.id, 'approved')
      setProcessing((p) => ({ ...p, [item.id]: null }))
      toast.success('已授权', {
        description:
          item.type === 'content'
            ? '拾节 Agent 将在下一发送窗口执行'
            : item.type === 'strategy'
              ? '复盘 Agent 已应用策略变更，全链路留痕'
              : '操作已记录审计日志',
      })
    }, 600)
  }

  const rollback = (item: ReviewItem) => {
    setProcessing((p) => ({ ...p, [item.id]: 'rollback' }))
    window.setTimeout(() => {
      onResolve(item.id, 'rolledback')
      setProcessing((p) => ({ ...p, [item.id]: null }))
      toast.success('已回滚至人工版本', { description: `${item.title} · 操作留痕可撤销` })
    }, 600)
  }

  const submitReject = () => {
    if (!rejectTarget) return
    const target = rejectTarget
    const reason = rejectReason.trim()
    setRejectTarget(null)
    setRejectReason('')
    if (isReal(target.id) && onRealResolve) {
      setProcessing((p) => ({ ...p, [target.id]: 'approve' }))
      void onRealResolve(target.id, 'reject').then((ok) => {
        setProcessing((p) => ({ ...p, [target.id]: null }))
        if (ok) {
          onResolve(target.id, 'rejected')
          toast.success('已驳回', { description: reason ? `理由：${reason}` : '已转人工复核' })
        } else {
          toast.error('驳回失败', { description: '后端未确认该操作，请稍后重试' })
        }
      })
      return
    }
    onResolve(target.id, 'rejected')
    toast.success('已驳回', { description: reason ? `理由：${reason}` : '执笔 Agent 将按批注重新生成' })
  }

  const submitSensitive = () => {
    if (!confirmTarget) return
    onResolve(confirmTarget.id, 'approved')
    toast.success('已授权导出', { description: `理由已记录：${confirmReason.trim() || '业务需要'} · 全程审计留痕` })
    setConfirmTarget(null)
    setConfirmReason('')
  }

  const approveAll = () => {
    const targets = pending
    targets.forEach((item, i) => {
      if (isReal(item.id) && onRealResolve) {
        setProcessing((p) => ({ ...p, [item.id]: 'approve' }))
        void onRealResolve(item.id, 'approve').then((ok) => {
          setProcessing((p) => ({ ...p, [item.id]: null }))
          if (ok) onResolve(item.id, 'approved')
        })
      } else {
        window.setTimeout(() => onResolve(item.id, 'approved'), i * 120)
      }
    })
    setConfirmAllOpen(false)
    setConfirmAllText('')
    toast.success(`已批量授权 ${targets.length} 项`, { description: '拾节 Agent 将按发送窗口依次执行，全部留痕可回滚' })
  }

  const TABS: { key: ReviewType; label: string }[] = [
    { key: 'content', label: '内容外发' },
    { key: 'strategy', label: '策略变更' },
    { key: 'data', label: '数据操作' },
  ]

  return (
    <section id="review" className="scroll-mt-20">
      {/* 标题行 */}
      <div className="mb-4 flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="flex items-center gap-2 text-h2 text-sand-900">
            <span className="h-2.5 w-2.5 rounded-full bg-amber-500" />
            等待人工授权（{pending.length}）
          </h2>
          <p className="mt-1 text-caption text-sand-600">未授权内容不会外发 · 全部操作留痕可回滚</p>
        </div>
        <div className="flex items-center gap-2">
          {/* 筛选 Tabs（下划线式，计数实时更新） */}
          <div className="flex items-center gap-1 rounded-md border border-sand-200 bg-white p-1 shadow-card">
            {TABS.map((t) => (
              <button
                key={t.key}
                type="button"
                onClick={() => setTab(t.key)}
                className={cn(
                  'relative cursor-pointer rounded px-2.5 py-1.5 text-body-sm transition-colors duration-fast',
                  tab === t.key ? 'font-medium text-pine-800' : 'text-sand-600 hover:text-sand-800',
                )}
              >
                {t.label}
                <span className={cn(
                  'ml-1 rounded px-1 py-px font-mono text-[10px]',
                  tab === t.key ? 'bg-amber-100 text-amber-600' : 'bg-sand-100 text-sand-500',
                )}>
                  {countOf(t.key)}
                </span>
                {tab === t.key && (
                  <motion.span layoutId="review-tab" className="absolute inset-x-2 -bottom-1 h-0.5 rounded-full bg-amber-500" />
                )}
              </button>
            ))}
          </div>
          <Button
            variant="outline"
            size="sm"
            className="border-sand-300"
            disabled={pending.length === 0}
            onClick={() => setConfirmAllOpen(true)}
          >
            全部通过
          </Button>
        </div>
      </div>

      {/* 队列 */}
      {pending.length === 0 ? (
        <motion.div
          initial={{ opacity: 0, y: 12 }}
          animate={{ opacity: 1, y: 0 }}
          className="rounded-lg border border-sand-200 bg-white shadow-card"
        >
          <div className="flex flex-col items-center px-6 py-14 text-center">
            <span className="flex h-14 w-14 items-center justify-center rounded-full bg-success-bg text-success">
              <ShieldCheck size={28} />
            </span>
            <h3 className="mt-4 text-h3 text-sand-900">全部内容已处理，增长引擎持续运转</h3>
            <p className="mt-1.5 max-w-sm text-caption text-sand-600">
              八位 Agent 仍在后台协同工作，新的待授权事项会实时出现在这里。
            </p>
          </div>
        </motion.div>
      ) : countOf(tab) === 0 ? (
        <div className="rounded-lg border border-dashed border-sand-300 bg-white/60 px-6 py-10 text-center">
          <p className="text-body-sm text-sand-600">「{REVIEW_TYPE_LABEL[tab]}」分类暂无待审核事项</p>
          <p className="mt-1 text-caption text-sand-500">其他分类仍有 {pending.length} 项等待授权</p>
        </div>
      ) : (
        <div className="flex flex-col gap-3">
          <AnimatePresence initial={false}>
            {visible.map((item, idx) => {
              const state = states[item.id]
              if (state === 'approved') return null
              if (state === 'rejected' || state === 'rolledback') {
                return (
                  <ResolvedStrip key={item.id} item={item} state={state} onUndo={() => onResolve(item.id, 'pending')} />
                )
              }
              return item.featured ? (
                <motion.div
                  key={item.id}
                  layout="position"
                  initial={{ opacity: 0, y: 16 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, x: 48, transition: { duration: 0.4, ease: EASE } }}
                  transition={{ duration: 0.45, delay: idx * 0.08, ease: EASE }}
                  className={cn(
                    'grid gap-5 rounded-lg border bg-white p-5 shadow-card md:grid-cols-[7fr_5fr]',
                    item.sensitive ? 'border-danger/50' : item.compliance.level === 'warn' ? 'border-amber-400' : 'border-sand-200',
                  )}
                >
                  {/* 左：类型 + 标题 + 提交者 + 预览 + 预检结论 */}
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className={cn('rounded px-1.5 py-0.5 text-caption font-medium', TYPE_CHIP[item.type])}>
                        {REVIEW_TYPE_LABEL[item.type]}
                      </span>
                      <h3 className="text-body-sm font-semibold text-sand-900">{item.title}</h3>
                    </div>
                    <div className="mt-2 flex items-center gap-1.5 text-caption text-sand-500">
                      {item.submittedBy === 'human' ? (
                        <span className="flex h-5 w-5 items-center justify-center rounded-full bg-amber-200 text-[10px] font-semibold text-amber-600">
                          {item.submitterName?.charAt(0)}
                        </span>
                      ) : (
                        <AgentAvatar agent={item.submittedBy as AgentKey} size={20} />
                      )}
                      <span>{item.submittedBy === 'human' ? item.submitterName : undefined}</span>
                      <span>· {item.submittedAt}</span>
                    </div>

                    {item.preview && (
                      <div className="mt-3 rounded-md border border-sand-200 bg-sand-50 p-3">
                        {item.preview.subject && (
                          <p className="text-body-sm font-medium text-sand-800">主题：{item.preview.subject}</p>
                        )}
                        {editingId === item.id ? (
                          <div className="mt-1.5">
                            <Textarea
                              value={editText}
                              onChange={(e) => setEditText(e.target.value)}
                              className="min-h-[92px] border-sand-300 bg-white text-body-sm"
                            />
                            <div className="mt-2 flex gap-2">
                              <Button
                                size="sm"
                                className="bg-pine-800 text-white hover:bg-pine-700"
                                onClick={() => {
                                  setEditingId(null)
                                  approve(item)
                                }}
                              >
                                保存并授权
                              </Button>
                              <Button size="sm" variant="ghost" onClick={() => setEditingId(null)}>取消</Button>
                            </div>
                          </div>
                        ) : (
                          <>
                            <p className={cn('mt-1 text-body-sm text-sand-600', expandedId === item.id ? '' : 'line-clamp-2')}>
                              {item.preview.body}
                            </p>
                            <button
                              type="button"
                              onClick={() => setExpandedId((v) => (v === item.id ? null : item.id))}
                              className="mt-1 flex cursor-pointer items-center gap-0.5 text-caption text-pine-600 hover:text-pine-700"
                            >
                              {expandedId === item.id ? '收起' : '展开全文'}
                              <ChevronDown size={12} className={cn('transition-transform duration-fast', expandedId === item.id && 'rotate-180')} />
                            </button>
                          </>
                        )}
                      </div>
                    )}

                    {/* 守衡预检结论条 */}
                    <div
                      className={cn(
                        'mt-3 flex items-center gap-1.5 rounded-md px-2.5 py-2 text-caption',
                        item.compliance.level === 'pass' ? 'bg-success-bg text-success' : 'bg-warning-bg text-warning',
                      )}
                    >
                      {item.compliance.level === 'pass' ? <ShieldCheck size={13} /> : <CircleAlert size={13} />}
                      {item.compliance.text}
                    </div>
                  </div>

                  {/* 右：证据链 + 影响 + 操作 */}
                  <div className="flex flex-col gap-3 border-t border-sand-100 pt-4 md:border-l md:border-t-0 md:pl-5 md:pt-0">
                    {item.evidenceCount ? <EvidenceChip count={item.evidenceCount} /> : null}
                    <p className="text-caption leading-5 text-sand-600">
                      <span className="font-medium text-sand-700">影响说明：</span>
                      {item.impact}
                    </p>
                    <div className="mt-auto flex flex-col gap-2">
                      <Button
                        className="w-full bg-pine-800 text-white hover:bg-pine-700"
                        disabled={processing[item.id] != null}
                        onClick={() => approve(item, { sensitive: item.sensitive })}
                      >
                        {processing[item.id] === 'approve' ? (
                          <Loader2 size={14} className="animate-spin" />
                        ) : item.sensitive ? (
                          <FileDown size={14} />
                        ) : (
                          <Check size={14} />
                        )}
                        {item.type === 'content' ? '授权发送' : item.type === 'strategy' ? '批准策略' : '授权导出'}
                      </Button>
                      {item.type === 'content' && item.preview && editingId !== item.id && (
                        <Button
                          variant="outline"
                          className="w-full border-sand-300"
                          disabled={processing[item.id] != null}
                          onClick={() => {
                            setEditingId(item.id)
                            setEditText(item.preview?.body ?? '')
                          }}
                        >
                          编辑后授权
                        </Button>
                      )}
                      <div className="flex gap-2">
                        <Button
                          variant="ghost"
                          className="flex-1 text-danger hover:bg-danger-bg hover:text-danger"
                          disabled={processing[item.id] != null}
                          onClick={() => {
                            setRejectReason('')
                            setRejectTarget(item)
                          }}
                        >
                          <X size={14} />
                          驳回
                        </Button>
                        {item.type === 'content' && (
                          <Button
                            variant="ghost"
                            className="flex-1 text-sand-600 hover:bg-sand-100"
                            disabled={processing[item.id] != null}
                            onClick={() => rollback(item)}
                          >
                            {processing[item.id] === 'rollback' ? (
                              <Loader2 size={14} className="animate-spin" />
                            ) : (
                              <Undo2 size={14} />
                            )}
                            回滚
                          </Button>
                        )}
                      </div>
                    </div>
                  </div>
                </motion.div>
              ) : (
                /* 紧凑行 */
                <motion.div
                  key={item.id}
                  layout="position"
                  initial={{ opacity: 0, y: 16 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, x: 48, transition: { duration: 0.4, ease: EASE } }}
                  transition={{ duration: 0.4, delay: idx * 0.06, ease: EASE }}
                  className="flex flex-wrap items-center gap-3 rounded-lg border border-sand-200 bg-white px-4 py-3 shadow-card"
                >
                  <span className={cn('shrink-0 rounded px-1.5 py-0.5 text-caption font-medium', TYPE_CHIP[item.type])}>
                    {REVIEW_TYPE_LABEL[item.type]}
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-body-sm font-medium text-sand-900">{item.title}</p>
                    <p className="truncate text-caption text-sand-500">{item.impact}</p>
                  </div>
                  <div className="flex shrink-0 items-center gap-1.5 text-caption text-sand-500">
                    {item.submittedBy !== 'human' && <AgentAvatar agent={item.submittedBy as AgentKey} size={20} />}
                    <span className="hidden sm:inline">{item.submittedAt}</span>
                  </div>
                  <div className="flex shrink-0 gap-1.5">
                    <Button
                      size="sm"
                      className="h-8 bg-pine-800 px-3 text-white hover:bg-pine-700"
                      disabled={processing[item.id] != null}
                      onClick={() => approve(item)}
                    >
                      {processing[item.id] === 'approve' ? <Loader2 size={13} className="animate-spin" /> : <Check size={13} />}
                      通过
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      className="h-8 px-3 text-danger hover:bg-danger-bg hover:text-danger"
                      disabled={processing[item.id] != null}
                      onClick={() => {
                        setRejectReason('')
                        setRejectTarget(item)
                      }}
                    >
                      <X size={13} />
                      驳回
                    </Button>
                  </div>
                </motion.div>
              )
            })}
          </AnimatePresence>
        </div>
      )}

      {/* 驳回理由 Modal */}
      <Dialog open={rejectTarget != null} onOpenChange={(o) => !o && setRejectTarget(null)}>
        <DialogContent className="rounded-xl sm:max-w-[440px]">
          <DialogHeader>
            <DialogTitle>驳回并注明理由</DialogTitle>
            <DialogDescription>{rejectTarget?.title} · 理由将回传给生成 Agent 并记录审计日志</DialogDescription>
          </DialogHeader>
          <Textarea
            value={rejectReason}
            onChange={(e) => setRejectReason(e.target.value)}
            placeholder="例如：价格承诺表述需软化，避免绝对化用语…"
            className="min-h-[96px] border-sand-300"
          />
          <DialogFooter>
            <Button variant="ghost" onClick={() => setRejectTarget(null)}>取消</Button>
            <Button variant="destructive" onClick={submitReject}>确认驳回</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* 敏感数据操作二次确认 Modal */}
      <Dialog open={confirmTarget != null} onOpenChange={(o) => !o && setConfirmTarget(null)}>
        <DialogContent className="rounded-xl sm:max-w-[440px]">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-danger">
              <CircleAlert size={16} />
              二次确认 · 敏感数据操作
            </DialogTitle>
            <DialogDescription>{confirmTarget?.title} · {confirmTarget?.impact}</DialogDescription>
          </DialogHeader>
          <div>
            <label className="mb-1.5 block text-caption font-medium text-sand-700">操作理由（必填，写入审计日志）</label>
            <Textarea
              value={confirmReason}
              onChange={(e) => setConfirmReason(e.target.value)}
              placeholder="例如：德国展会邀约名单，用于 2 月线下活动…"
              className="min-h-[80px] border-sand-300"
            />
          </div>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setConfirmTarget(null)}>取消</Button>
            <Button variant="destructive" disabled={!confirmReason.trim()} onClick={submitSensitive}>确认导出</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* 全部通过二次确认 Modal */}
      <Dialog open={confirmAllOpen} onOpenChange={setConfirmAllOpen}>
        <DialogContent className="rounded-xl sm:max-w-[480px]">
          <DialogHeader>
            <DialogTitle>批量授权 {pending.length} 项待审核内容</DialogTitle>
            <DialogDescription>授权后将按发送窗口依次执行 · 全部留痕可回滚（演示环境可跳过输入）</DialogDescription>
          </DialogHeader>
          <div data-lenis-prevent className="max-h-[220px] overflow-y-auto rounded-md border border-sand-200 bg-sand-50 p-3">
            {pending.map((item) => (
              <div key={item.id} className="flex items-center gap-2 border-b border-sand-200 py-1.5 last:border-0">
                <span className={cn('shrink-0 rounded px-1 py-px text-[10px] font-medium', TYPE_CHIP[item.type])}>
                  {REVIEW_TYPE_LABEL[item.type]}
                </span>
                <p className="truncate text-caption text-sand-700">{item.title}</p>
              </div>
            ))}
          </div>
          <input
            value={confirmAllText}
            onChange={(e) => setConfirmAllText(e.target.value)}
            placeholder='输入「确认」二字（演示可跳过）'
            className="h-9 w-full rounded-md border border-sand-300 bg-white px-3 text-body-sm outline-none focus:border-pine-600 focus:ring-2 focus:ring-pine-600/20"
          />
          <DialogFooter>
            <Button variant="ghost" onClick={() => setConfirmAllOpen(false)}>取消</Button>
            <Button className="bg-pine-800 text-white hover:bg-pine-700" onClick={approveAll}>
              <Check size={14} />
              确认全部授权
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </section>
  )
}

/** 已驳回 / 已回滚 折叠条 */
function ResolvedStrip({
  item,
  state,
  onUndo,
}: {
  item: ReviewItem
  state: ReviewState
  onUndo: () => void
}) {
  const rejected = state === 'rejected'
  return (
    <motion.div
      layout="position"
      initial={{ opacity: 0, height: 0 }}
      animate={{ opacity: 1, height: 'auto' }}
      exit={{ opacity: 0 }}
      transition={{ duration: 0.3 }}
      className={cn(
        'flex items-center gap-3 overflow-hidden rounded-lg border bg-sand-50 px-4 py-2.5',
        rejected ? 'border-danger/40' : 'border-sand-200',
      )}
    >
      {rejected ? <X size={14} className="shrink-0 text-danger" /> : <Undo2 size={14} className="shrink-0 text-sand-500" />}
      <p className="min-w-0 flex-1 truncate text-body-sm text-sand-600">
        <span className="line-through opacity-70">{item.title}</span>
      </p>
      <span className={cn(
        'shrink-0 rounded-full px-2 py-0.5 text-caption font-medium',
        rejected ? 'bg-danger-bg text-danger' : 'bg-sand-200 text-sand-600',
      )}>
        {rejected ? '已驳回' : '已回滚至人工版本'}
      </span>
      <button
        type="button"
        onClick={onUndo}
        className="shrink-0 cursor-pointer text-caption text-pine-600 hover:text-pine-700"
      >
        撤销
      </button>
    </motion.div>
  )
}
