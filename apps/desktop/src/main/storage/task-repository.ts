import {
  SearchPlanSchema,
  TaskDraftSchema,
  TaskStatusSchema,
  type SearchPlan,
  type TaskDraft,
  type TaskStatus,
} from '@aivoya/contracts'
import {
  CollectionTaskSchema,
  SearchCheckpointSchema,
  type CollectionTask,
  type SearchCheckpoint,
} from '../../shared/models.js'
import type { DesktopDatabase } from './database.js'

export const allowedTransitions = {
  draft: ['ready', 'cancelled'],
  ready: ['queued', 'draft', 'cancelled'],
  queued: ['running', 'failed', 'cancelled'],
  running: ['paused', 'needs_user', 'completed', 'failed', 'cancelled'],
  paused: ['running', 'cancelled'],
  needs_user: ['user_controlled', 'running', 'cancelled'],
  user_controlled: ['running', 'cancelled'],
  completed: [],
  cancelled: [],
  failed: [],
} as const satisfies Record<TaskStatus, readonly TaskStatus[]>

interface TaskRow {
  id: string
  draft_json: string
  plan_json: string | null
  status: string
  queue_seq: number | null
  checkpoint_json: string | null
  last_error: string | null
  created_at: string
  updated_at: string
}

export class TaskRepository {
  constructor(
    private readonly database: DesktopDatabase,
    private readonly now: () => Date = () => new Date(),
  ) {}

  createDraft(value: TaskDraft, owner: string, requestedId: string = crypto.randomUUID()): CollectionTask {
    const draft = TaskDraftSchema.parse(value)
    const id = /^[0-9a-f-]{36}$/iu.test(requestedId) ? requestedId : (() => { throw new Error('TASK_ID_INVALID') })()
    const timestamp = this.now().toISOString()
    this.database.raw.prepare(`
      INSERT INTO tasks(id, draft_json, plan_json, status, checkpoint_json, last_error, created_at, updated_at, owner_user_id)
      VALUES (?, ?, NULL, 'draft', NULL, NULL, ?, ?, ?)
    `).run(id, JSON.stringify(draft), timestamp, timestamp, owner)
    return this.getRequired(id)
  }

  savePlan(id: string, value: SearchPlan): CollectionTask {
    const plan = SearchPlanSchema.parse(value)
    return this.database.transaction(() => {
      this.getRequired(id)
      this.writePlan(id, plan)
      return this.getRequired(id)
    })
  }

  savePlanAndEnqueue(id: string, draftValue: TaskDraft, planValue: SearchPlan, owner: string): CollectionTask {
    const draft = TaskDraftSchema.parse(draftValue)
    const plan = SearchPlanSchema.parse(planValue)
    if (plan.id !== id) throw new Error('TASK_PLAN_ID_MISMATCH')
    return this.database.transaction(() => {
      const existing = this.get(id)
      if (!existing) this.createDraft(draft, owner, id)
      else if (JSON.stringify(existing.draft) !== JSON.stringify(draft)) throw new Error('TASK_DRAFT_CHANGED')

      const current = this.getRequired(id)
      if (['completed', 'failed', 'cancelled'].includes(current.status)) throw new Error('TASK_TERMINAL')
      if (current.plan && JSON.stringify(current.plan) !== JSON.stringify(plan)) throw new Error('TASK_PLAN_CHANGED')
      if (!current.plan) this.writePlan(id, plan)

      if (current.status === 'draft' || current.status === 'ready') {
        this.assertQueueCapacity(owner)
        this.database.raw.prepare(`
          UPDATE tasks
          SET status = 'queued', queue_seq = COALESCE(queue_seq, ?), last_error = NULL, updated_at = ?
          WHERE id = ?
        `).run(this.nextQueueSeq(owner), this.now().toISOString(), id)
      }
      return this.getRequired(id)
    })
  }

  enqueueExisting(id: string): CollectionTask {
    return this.database.transaction(() => {
      const current = this.getRequired(id)
      if (!current.plan) throw new Error('TASK_PLAN_REQUIRED')
      if (['completed', 'failed', 'cancelled'].includes(current.status)) throw new Error('TASK_TERMINAL')
      if (current.status === 'draft') throw new Error('TASK_NOT_READY')
      if (current.status === 'ready') {
        const owner = this.ownerOf(id)
        this.assertQueueCapacity(owner)
        this.database.raw.prepare(`
          UPDATE tasks
          SET status = 'queued', queue_seq = COALESCE(queue_seq, ?), last_error = NULL, updated_at = ?
          WHERE id = ?
        `).run(this.nextQueueSeq(owner), this.now().toISOString(), id)
      }
      return this.getRequired(id)
    })
  }

  listQueued(owner: string): CollectionTask[] {
    return this.listByStatuses(owner, ['queued'])
  }

  listBlocking(owner: string): CollectionTask[] {
    return this.listByStatuses(owner, ['running', 'paused', 'needs_user', 'user_controlled'])
  }

  cancelQueued(id: string): CollectionTask {
    return this.database.transaction(() => {
      const current = this.getRequired(id)
      if (current.status !== 'queued') throw new Error('TASK_NOT_QUEUED')
      this.database.raw.prepare(`
        UPDATE tasks SET status = 'cancelled', last_error = NULL, updated_at = ? WHERE id = ?
      `).run(this.now().toISOString(), id)
      return this.getRequired(id)
    })
  }

  transition(
    id: string,
    nextValue: TaskStatus,
    options: { readonly error?: string; readonly checkpoint?: SearchCheckpoint } = {},
  ): CollectionTask {
    const next = TaskStatusSchema.parse(nextValue)
    return this.database.transaction(() => {
      const current = this.getRequired(id)
      if (!(allowedTransitions[current.status] as readonly TaskStatus[]).includes(next)) {
        throw new Error(`TASK_TRANSITION_INVALID:${current.status}:${next}`)
      }
      if (next === 'ready' && current.plan === null) throw new Error('TASK_PLAN_REQUIRED')
      if (next === 'queued' && current.queueSeq === null) {
        const owner = this.ownerOf(id)
        this.assertQueueCapacity(owner)
        this.database.raw.prepare('UPDATE tasks SET queue_seq = ? WHERE id = ?')
          .run(this.nextQueueSeq(owner), id)
      }
      if (options.checkpoint) this.writeCheckpoint(id, options.checkpoint)
      this.database.raw.prepare(`
        UPDATE tasks SET status = ?, last_error = ?, updated_at = ? WHERE id = ?
      `).run(next, options.error ?? null, this.now().toISOString(), id)
      return this.getRequired(id)
    })
  }

  saveCheckpoint(id: string, value: SearchCheckpoint): CollectionTask {
    const checkpoint = SearchCheckpointSchema.parse(value)
    return this.database.transaction(() => {
      this.getRequired(id)
      this.writeCheckpoint(id, checkpoint)
      return this.getRequired(id)
    })
  }

  // 刻意不按归属收窄：这是崩溃恢复，把「进程已经没了却还标着 running」的不可能状态
  // 抹平。它在启动早期、任何登录判定之前跑，收窄了反而会让上一个账号的任务永远卡在 running。
  // 只改状态、不读内容，不存在跨账号泄漏。
  recoverInterruptedTasks(at: Date): number {
    const result = this.database.raw.prepare(`
      UPDATE tasks
      SET status = 'paused', updated_at = ?
      WHERE status IN ('running', 'user_controlled')
    `).run(at.toISOString())
    return Number(result.changes)
  }

  get(id: string): CollectionTask | null {
    const row = this.database.raw.prepare('SELECT * FROM tasks WHERE id = ?').get(id) as TaskRow | undefined
    return row ? parseTask(row) : null
  }

  /** 任务归属。按 id 寻址的方法用它自查，不去读当前会话——采集途中掉线也不会改写归属。 */
  ownerOf(id: string): string {
    const row = this.database.raw.prepare('SELECT owner_user_id FROM tasks WHERE id = ?')
      .get(id) as { owner_user_id: string } | undefined
    if (!row) throw new Error('TASK_NOT_FOUND')
    return row.owner_user_id
  }

  list(owner: string, limit = 100): CollectionTask[] {
    const rows = this.database.raw.prepare(
      'SELECT * FROM tasks WHERE owner_user_id = ? ORDER BY updated_at DESC LIMIT ?',
    ).all(owner, Math.max(1, Math.min(500, limit))) as unknown as TaskRow[]
    return rows.map(parseTask)
  }

  /** 清除本地数据要按归属删任务，同时把 task id 交出去，好只删这些任务的图片素材目录。 */
  listTaskIds(owner: string): string[] {
    const rows = this.database.raw.prepare('SELECT id FROM tasks WHERE owner_user_id = ?')
      .all(owner) as unknown as Array<{ id: string }>
    return rows.map(({ id }) => id)
  }

  private assertQueueCapacity(owner: string): void {
    const row = this.database.raw.prepare(
      "SELECT COUNT(*) AS count FROM tasks WHERE owner_user_id = ? AND status = 'queued'",
    ).get(owner) as { count: number }
    if (Number(row.count) >= 100) throw new Error('TASK_QUEUE_FULL')
  }

  // 队列序号按归属独立递增。此前这段 SQL 在三处重复，加归属参数会让三处的位置参数
  // 各自错位——抽出来是为了让那类错位不可能发生。
  private nextQueueSeq(owner: string): number {
    const row = this.database.raw.prepare(
      'SELECT COALESCE(MAX(queue_seq), 0) + 1 AS next FROM tasks WHERE owner_user_id = ?',
    ).get(owner) as { next: number }
    return Number(row.next)
  }

  private listByStatuses(owner: string, statuses: readonly TaskStatus[]): CollectionTask[] {
    if (statuses.length === 0) return []
    const placeholders = statuses.map(() => '?').join(', ')
    const rows = this.database.raw.prepare(`
      SELECT * FROM tasks
      WHERE owner_user_id = ? AND status IN (${placeholders})
      ORDER BY queue_seq IS NULL, queue_seq, created_at, id
    `).all(owner, ...statuses) as unknown as TaskRow[]
    return rows.map(parseTask)
  }

  private writePlan(id: string, plan: SearchPlan): void {
    this.database.raw.prepare('DELETE FROM search_tasks WHERE task_id = ?').run(id)
    const insert = this.database.raw.prepare(`
      INSERT INTO search_tasks(id, task_id, ordinal, surface, query, status, result_limit, payload_json)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `)
    for (const [index, task] of plan.tasks.entries()) {
      insert.run(task.id, id, index, task.surface, task.englishQuery, task.status, task.resultLimit, JSON.stringify(task))
    }
    for (const image of plan.images) {
      this.database.raw.prepare(`
        INSERT INTO images(local_asset_id, task_id, upload_id, sha256, mime_type, size, app_path, created_at)
        VALUES (?, ?, ?, ?, ?, ?, NULL, ?)
        ON CONFLICT(local_asset_id) DO UPDATE SET
          task_id = excluded.task_id,
          upload_id = excluded.upload_id,
          sha256 = excluded.sha256,
          mime_type = excluded.mime_type,
          size = excluded.size
      `).run(image.localAssetId, id, image.uploadId, image.sha256, image.mimeType, image.size, this.now().toISOString())
    }
    this.database.raw.prepare('UPDATE tasks SET plan_json = ?, updated_at = ? WHERE id = ?')
      .run(JSON.stringify(plan), this.now().toISOString(), id)
  }

  private getRequired(id: string): CollectionTask {
    const task = this.get(id)
    if (!task) throw new Error('TASK_NOT_FOUND')
    return task
  }

  private writeCheckpoint(id: string, value: SearchCheckpoint): void {
    const checkpoint = SearchCheckpointSchema.parse(value)
    const timestamp = this.now().toISOString()
    const payload = JSON.stringify(checkpoint)
    this.database.raw.prepare(`
      INSERT INTO checkpoints(task_id, payload_json, updated_at)
      VALUES (?, ?, ?)
      ON CONFLICT(task_id) DO UPDATE SET payload_json = excluded.payload_json, updated_at = excluded.updated_at
    `).run(id, payload, timestamp)
    this.database.raw.prepare('UPDATE tasks SET checkpoint_json = ?, updated_at = ? WHERE id = ?')
      .run(payload, timestamp, id)
  }
}

function parseTask(row: TaskRow): CollectionTask {
  return CollectionTaskSchema.parse({
    id: row.id,
    draft: JSON.parse(row.draft_json) as unknown,
    plan: row.plan_json ? JSON.parse(row.plan_json) as unknown : null,
    status: row.status,
    queueSeq: row.queue_seq,
    checkpoint: row.checkpoint_json ? JSON.parse(row.checkpoint_json) as unknown : null,
    lastError: row.last_error,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  })
}
