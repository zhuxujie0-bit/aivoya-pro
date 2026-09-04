import { useEffect, useMemo, useRef, useState } from 'react'
import { Building2, CheckCircle2, History, Loader2, Pause, Play, Search, X } from 'lucide-react'
import { z } from 'zod'
import type { AivoyaDesktopBridge, TaskQueueState } from '../../../shared/ipc.js'
import { CollectionTaskSchema, type CollectionTask } from '../../../shared/models.js'
import './tasks.css'

const surfaceLabels: Record<string, string> = {
  google_search: '关键词', bing_search: 'Bing 关键词',
  google_maps: '地图', bing_maps: 'Bing 地图',
  google_lens: '以图搜图', bing_visual_search: 'Bing 识图',
}

// 状态徽章配色沿用参考原型的 pill 语言：绿=完成、蓝=运行、琥珀=等待/接管、灰=终止、红=失败。
const statusMeta: Record<CollectionTask['status'], { readonly label: string; readonly tone: string }> = {
  draft: { label: '草稿', tone: 'gray' },
  ready: { label: '就绪', tone: 'amber' },
  queued: { label: '排队中', tone: 'amber' },
  running: { label: '运行中', tone: 'blue' },
  paused: { label: '已暂停', tone: 'gray' },
  needs_user: { label: '需要接管', tone: 'amber' },
  user_controlled: { label: '接管中', tone: 'amber' },
  completed: { label: '已完成', tone: 'green' },
  failed: { label: '失败', tone: 'red' },
  cancelled: { label: '已取消', tone: 'gray' },
}

const activeStatuses = new Set<CollectionTask['status']>(['running', 'needs_user', 'user_controlled'])

function formatTime(iso: string): string {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return iso
  return date.toLocaleString('zh-CN', { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' })
}

// 任务记录页：同时读取持久化任务与调度器快照，队列位置只由有序 queued rows 推导。
export function TasksPage({ bridge, onNewSearch }: { readonly bridge: AivoyaDesktopBridge; readonly onNewSearch?: () => void }) {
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
      setActionError(action === 'resume' ? '恢复任务失败，请重试。' : '取消任务失败，请重试。')
    } finally {
      setPendingTaskId(undefined)
    }
  }

  return <section className="tasks-page">
    <header className="panel-header">
      <div>
        <span className="eyebrow">TASKS</span>
        <h1>任务</h1>
        <p className="tasks-sub">采集任务记录 · 全部在可见浏览器中串行执行</p>
      </div>
    </header>
    <div className="tasks-body">
      {actionError && <div className="tasks-action-error" role="alert">{actionError}</div>}
      <div className="tasks-stats">
        <article className="tasks-stat">
          <span className="tasks-stat-ic blue"><Loader2 size={16} /></span>
          <strong>{stats.running}</strong>
          <span>运行中</span>
        </article>
        <article className="tasks-stat">
          <span className="tasks-stat-ic amber"><Pause size={16} /></span>
          <strong>{stats.queued}</strong>
          <span>排队中</span>
        </article>
        <article className="tasks-stat">
          <span className="tasks-stat-ic green"><CheckCircle2 size={16} /></span>
          <strong>{stats.completed}</strong>
          <span>已完成</span>
        </article>
        <article className="tasks-stat">
          <span className="tasks-stat-ic pine"><Building2 size={16} /></span>
          <strong>{stats.collected}</strong>
          <span>候选企业累计</span>
        </article>
      </div>
      <div className="tasks-table" role="table" aria-label="任务列表">
        <div className="tasks-row tasks-head" role="row">
          <span>任务名</span><span>渠道</span><span>状态</span><span>目标数量</span><span>创建时间</span><span>更新时间</span><span>操作</span>
        </div>
        {sorted.length === 0 && <div className="live-empty tasks-empty">
          <span className="live-empty-radar"><History size={22} /></span>
          <p>还没有任务记录，先去发起一次采集</p>
          {onNewSearch && <button type="button" className="tasks-empty-cta" onClick={onNewSearch}><Search size={14} /> 去找客户</button>}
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
      {task.status === 'failed' && task.lastError && <small className="tasks-error" title={task.lastError}>失败原因:{task.lastError}</small>}
    </span>
    <span className="tasks-channels">
      {surfaces.length === 0
        ? <small className="tasks-missing">未规划</small>
        : surfaces.map((surface) => <em key={surface}>{surfaceLabels[surface] ?? surface}</em>)}
    </span>
    <span>
      {progress === undefined
        ? <span className="tasks-status-stack">
            <span className={`tasks-pill ${meta.tone}`}><i />{meta.label}</span>
            {queuePosition !== undefined && <small>队列第 {queuePosition} 个</small>}
          </span>
        : <span className="tasks-run">
            <span className={`tasks-pill ${meta.tone}`}><i />{meta.label}</span>
            <span className="tasks-run-bar"><i style={{ width: `${progress}%` }} /></span>
            <small>{task.checkpoint?.collectedCount ?? 0}/{task.draft.targetCount}</small>
          </span>}
    </span>
    <span>{task.draft.targetCount}</span>
    <span className="tasks-time">{formatTime(task.createdAt)}</span>
    <span className="tasks-time">{formatTime(task.updatedAt)}</span>
    <span className="tasks-actions">
      {task.status === 'paused' && active && <button type="button" disabled={pending} onClick={() => onAction('resume')}><Play size={12} />继续</button>}
      {canCancel && <button type="button" className="danger" disabled={pending} onClick={() => onAction('cancel')}><X size={12} />{task.status === 'queued' ? '取消排队' : '取消'}</button>}
    </span>
  </div>
}
