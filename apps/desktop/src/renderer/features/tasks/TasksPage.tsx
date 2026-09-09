import { useEffect, useMemo, useRef, useState } from 'react'
import { Building2, CheckCircle2, History, Loader2, Pause, Play, Search, X } from 'lucide-react'
import { z } from 'zod'
import type { AivoyaDesktopBridge, TaskQueueState } from '../../../shared/ipc.js'
import { CollectionTaskSchema, type CollectionTask } from '../../../shared/models.js'
import './tasks.css'
import { useT } from '../../i18n/use-locale.js'
import type { MessageKey } from '../../i18n/messages.zh.js'

const surfaceLabels: Record<string, string> = {
  google_search: 'tk.ch.google_search', bing_search: 'tk.ch.bing_search',
  google_maps: 'tk.ch.google_maps', bing_maps: 'tk.ch.bing_maps',
  google_lens: 'tk.ch.google_lens', bing_visual_search: 'tk.ch.bing_visual_search',
}

// 状态徽章配色沿用参考原型的 pill 语言：绿=完成、蓝=运行、琥珀=等待/接管、灰=终止、红=失败。
const statusMeta: Record<CollectionTask['status'], { readonly labelKey: MessageKey; readonly tone: string }> = {
  draft: { labelKey: 'tk.st.draft', tone: 'gray' },
  ready: { labelKey: 'tk.st.ready', tone: 'amber' },
  queued: { labelKey: 'tk.st.queued', tone: 'amber' },
  running: { labelKey: 'tk.st.running', tone: 'blue' },
  paused: { labelKey: 'tk.st.paused', tone: 'gray' },
  needs_user: { labelKey: 'tk.st.needs_user', tone: 'amber' },
  user_controlled: { labelKey: 'tk.st.user_controlled', tone: 'amber' },
  completed: { labelKey: 'tk.st.completed', tone: 'green' },
  failed: { labelKey: 'tk.st.failed', tone: 'red' },
  cancelled: { labelKey: 'tk.st.cancelled', tone: 'gray' },
}

const activeStatuses = new Set<CollectionTask['status']>(['running', 'needs_user', 'user_controlled'])

function formatTime(iso: string): string {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return iso
  return date.toLocaleString('zh-CN', { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' })
}

// 任务记录页：同时读取持久化任务与调度器快照，队列位置只由有序 queued rows 推导。
export function TasksPage({ bridge, onNewSearch }: { readonly bridge: AivoyaDesktopBridge; readonly onNewSearch?: () => void }) {
  const t = useT()
  const [tasks, setTasks] = useState<readonly CollectionTask[]>([])
  const [queue, setQueue] = useState<TaskQueueState>({ activePlanId: null, queued: [] })
  const [reloadToken, setReloadToken] = useState(0)
  const [pendingTaskId, setPendingTaskId] = useState<string>()
  const [actionError, setActionError] = useState<string>()
  const pollGeneration = useRef(0)

  useEffect(() => {
    let cancelled = false
    const load = async () => {
      const generation = ++pollGeneration.current
      try {
        const [taskResult, queueResult] = await Promise.all([
          bridge.tasks.list(),
          bridge.tasks.queueState(),
        ])
        if (!cancelled && generation === pollGeneration.current) {
          setTasks(z.array(CollectionTaskSchema).parse(taskResult))
          setQueue(queueResult)
        }
      } catch { /* 下一轮自动恢复 */ }
    }
    void load()
    const timer = window.setInterval(() => void load(), 2_000)
    return () => { cancelled = true; pollGeneration.current += 1; window.clearInterval(timer) }
  }, [bridge, reloadToken])

  const sorted = useMemo(
    () => [...tasks].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)),
    [tasks],
  )
  const queuePositions = useMemo(
    () => new Map(queue.queued.map(({ taskId, position }) => [taskId, position])),
    [queue],
  )
  const stats = useMemo(() => ({
    running: tasks.filter(({ status }) => activeStatuses.has(status)).length,
    queued: queue.queued.length,
    completed: tasks.filter(({ status }) => status === 'completed').length,
    collected: tasks.reduce((sum, { checkpoint }) => sum + (checkpoint?.collectedCount ?? 0), 0),
  }), [queue.queued.length, tasks])

  async function runAction(task: CollectionTask, action: 'cancel' | 'resume') {
    if (pendingTaskId) return
    setPendingTaskId(task.id)
    setActionError(undefined)
    try {
      if (action === 'resume') {
        await bridge.tasks.resume({ taskId: task.id })
      } else {
        // 始终携带行 taskId；若轮询期间 active 已切换，主进程会拒绝旧行而不会误取消新任务。
        await bridge.tasks.cancel({ taskId: task.id })
      }
      setReloadToken((value) => value + 1)
    } catch {
      setActionError(action === 'resume' ? t('tk.resumeFailed') : t('tk.cancelFailed'))
    } finally {
      setPendingTaskId(undefined)
    }
  }

  return <section className="tasks-page">
    <header className="panel-header">
      <div>
        <span className="eyebrow">TASKS</span>
        <h1>{t('tk.title')}</h1>
        <p className="tasks-sub">{t('tk.sub')}</p>
      </div>
    </header>
    <div className="tasks-body">
      {actionError && <div className="tasks-action-error" role="alert">{actionError}</div>}
      <div className="tasks-stats">
        <article className="tasks-stat">
          <span className="tasks-stat-ic blue"><Loader2 size={16} /></span>
          <strong>{stats.running}</strong>
          <span>{t('tk.running')}</span>
        </article>
        <article className="tasks-stat">
          <span className="tasks-stat-ic amber"><Pause size={16} /></span>
          <strong>{stats.queued}</strong>
          <span>{t('tk.queued')}</span>
        </article>
        <article className="tasks-stat">
          <span className="tasks-stat-ic green"><CheckCircle2 size={16} /></span>
          <strong>{stats.completed}</strong>
          <span>{t('tk.completed')}</span>
        </article>
        <article className="tasks-stat">
          <span className="tasks-stat-ic pine"><Building2 size={16} /></span>
          <strong>{stats.collected}</strong>
          <span>{t('tk.candidateTotal')}</span>
        </article>
      </div>
      <div className="tasks-table" role="table" aria-label={t('tk.tableLabel')}>
        <div className="tasks-row tasks-head" role="row">
          <span>{t('tk.col.name')}</span><span>{t('tk.col.channel')}</span><span>{t('tk.col.status')}</span><span>{t('tk.col.target')}</span><span>{t('tk.col.created')}</span><span>{t('tk.col.updated')}</span><span>{t('tk.col.actions')}</span>
        </div>
        {sorted.length === 0 && <div className="live-empty tasks-empty">
          <span className="live-empty-radar"><History size={22} /></span>
          <p>{t('tk.empty')}</p>
          {onNewSearch && <button type="button" className="tasks-empty-cta" onClick={onNewSearch}><Search size={14} /> {t('tk.goFind')}</button>}
        </div>}
        {sorted.map((task) => <TaskRow
          key={task.id}
          task={task}
          queuePosition={queuePositions.get(task.id)}
          active={queue.activePlanId === task.id}
          pending={pendingTaskId === task.id}
          onAction={(action) => void runAction(task, action)}
        />)}
      </div>
    </div>
  </section>
}

function TaskRow({
  task,
  queuePosition,
  active,
  pending,
  onAction,
}: {
  readonly task: CollectionTask
  readonly queuePosition?: number
  readonly active: boolean
  readonly pending: boolean
  readonly onAction: (action: 'cancel' | 'resume') => void
}) {
  const t = useT()
  const meta = statusMeta[task.status]
  const surfaces = task.plan
    ? [...new Set(task.plan.tasks.map(({ surface }) => surface))]
    : task.draft.channels
  const progress = task.status === 'running' && task.checkpoint
    ? Math.min(100, Math.round(task.checkpoint.collectedCount / Math.max(1, task.draft.targetCount) * 100))
    : undefined
  const canCancel = task.status === 'queued' || (active && ['running', 'paused', 'needs_user', 'user_controlled'].includes(task.status))

  return <div className="tasks-row" role="row">
    <span className="tasks-name">
      <strong>{task.draft.originalInput}</strong>
      {task.status === 'failed' && task.lastError && <small className="tasks-error" title={task.lastError}>{t('tk.failReason', { reason: task.lastError })}</small>}
    </span>
    <span className="tasks-channels">
      {surfaces.length === 0
        ? <small className="tasks-missing">{t('tk.unplanned')}</small>
        : surfaces.map((surface) => <em key={surface}>{surfaceLabels[surface] ?? surface}</em>)}
    </span>
    <span>
      {progress === undefined
        ? <span className="tasks-status-stack">
            <span className={`tasks-pill ${meta.tone}`}><i />{t(meta.labelKey)}</span>
            {queuePosition !== undefined && <small>{t('tk.queuePosition', { n: queuePosition })}</small>}
          </span>
        : <span className="tasks-run">
            <span className={`tasks-pill ${meta.tone}`}><i />{t(meta.labelKey)}</span>
            <span className="tasks-run-bar"><i style={{ width: `${progress}%` }} /></span>
            <small>{task.checkpoint?.collectedCount ?? 0}/{task.draft.targetCount}</small>
          </span>}
    </span>
    <span>{task.draft.targetCount}</span>
    <span className="tasks-time">{formatTime(task.createdAt)}</span>
    <span className="tasks-time">{formatTime(task.updatedAt)}</span>
    <span className="tasks-actions">
      {task.status === 'paused' && active && <button type="button" disabled={pending} onClick={() => onAction('resume')}><Play size={12} />{t('tk.resume')}</button>}
      {canCancel && <button type="button" className="danger" disabled={pending} onClick={() => onAction('cancel')}><X size={12} />{task.status === 'queued' ? t('tk.cancelQueued') : t('tk.cancel')}</button>}
    </span>
  </div>
}
