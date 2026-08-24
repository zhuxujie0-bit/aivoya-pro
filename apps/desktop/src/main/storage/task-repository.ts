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
  needs_user: ['user_controlled', 'queued', 'cancelled'],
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

  createDraft(value: TaskDraft, requestedId: string = crypto.randomUUID()): CollectionTask {
    const draft = TaskDraftSchema.parse(value)
    const id = /^[0-9a-f-]{36}$/iu.test(requestedId) ? requestedId : (() => { throw new Error('TASK_ID_INVALID') })()
    const timestamp = this.now().toISOString()
    this.database.raw.prepare(`
      INSERT INTO tasks(id, draft_json, plan_json, status, checkpoint_json, last_error, created_at, updated_at)
      VALUES (?, ?, NULL, 'draft', NULL, NULL, ?, ?)
    `).run(id, JSON.stringify(draft), timestamp, timestamp)
    return this.getRequired(id)
  }

  savePlan(id: string, value: SearchPlan): CollectionTask {
    const plan = SearchPlanSchema.parse(value)
    return this.database.transaction(() => {
      this.getRequired(id)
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

  list(limit = 100): CollectionTask[] {
    const rows = this.database.raw.prepare('SELECT * FROM tasks ORDER BY updated_at DESC LIMIT ?')
      .all(Math.max(1, Math.min(500, limit))) as unknown as TaskRow[]
    return rows.map(parseTask)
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
    checkpoint: row.checkpoint_json ? JSON.parse(row.checkpoint_json) as unknown : null,
    lastError: row.last_error,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  })
}
