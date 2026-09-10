import {
  LeadCandidatePayloadSchema,
  LeadEvidencePayloadSchema,
  type LeadCandidatePayload,
  type LeadEvidencePayload,
} from '@aivoya/contracts'
import { StoredCandidateSchema, type StoredCandidate } from '../../shared/models.js'
import type { DesktopDatabase } from './database.js'

interface CandidateRow {
  id: string
  task_id: string
  payload_json: string
  created_at: string
  updated_at: string
}

export class CandidateRepository {
  constructor(
    private readonly database: DesktopDatabase,
    private readonly now: () => Date = () => new Date(),
  ) {}

  upsertSourceCandidate(taskId: string, value: LeadCandidatePayload): StoredCandidate {
    const candidate = LeadCandidatePayloadSchema.parse(value)
    return this.database.transaction(() => {
      const timestamp = this.now().toISOString()
      // 归属从父任务取，不取当前会话：采集途中令牌过期/用户登出（desktop-session 会清掉
      // 内存主体）时，这一轮的结果仍然算发起采集的那个账号的，不会被劈成两半。
      this.database.raw.prepare(`
        INSERT INTO candidates(id, task_id, payload_json, created_at, updated_at, owner_user_id)
        VALUES (?, ?, ?, ?, ?, COALESCE((SELECT owner_user_id FROM tasks WHERE id = ?), ''))
        ON CONFLICT(id) DO UPDATE SET task_id = excluded.task_id, payload_json = excluded.payload_json, updated_at = excluded.updated_at
      `).run(candidate.candidateId, taskId, JSON.stringify(candidate), timestamp, timestamp, taskId)
      this.replaceRelations(candidate)
      return this.getRequired(candidate.candidateId)
    })
  }

  appendEvidence(candidateId: string, value: LeadEvidencePayload): void {
    const evidence = LeadEvidencePayloadSchema.parse(value)
    this.database.transaction(() => {
      const stored = this.getRequired(candidateId)
      const candidate = LeadCandidatePayloadSchema.parse({
        ...stored.candidate,
        evidence: [...stored.candidate.evidence, evidence].slice(-200),
      })
      this.database.raw.prepare('UPDATE candidates SET payload_json = ?, updated_at = ? WHERE id = ?')
        .run(JSON.stringify(candidate), this.now().toISOString(), candidateId)
      this.database.raw.prepare(`
        INSERT INTO candidate_evidence(candidate_id, field, source_url, payload_json, created_at)
        VALUES (?, ?, ?, ?, ?)
      `).run(candidateId, evidence.field, evidence.sourceUrl, JSON.stringify(evidence), evidence.collectedAt)
      this.database.raw.prepare(`
        DELETE FROM candidate_evidence
        WHERE candidate_id = ? AND id NOT IN (
          SELECT id FROM candidate_evidence WHERE candidate_id = ? ORDER BY id DESC LIMIT 200
        )
      `).run(candidateId, candidateId)
    })
  }

  applyUserEdit(candidateId: string, field: string, value: unknown): void {
    if (!/^[A-Za-z][A-Za-z0-9]{0,79}$/u.test(field)) throw new Error('USER_EDIT_FIELD_INVALID')
    this.getRequired(candidateId)
    this.database.raw.prepare(`
      INSERT INTO user_edits(candidate_id, field, value_json, edited_at)
      VALUES (?, ?, ?, ?)
      ON CONFLICT(candidate_id, field) DO UPDATE SET value_json = excluded.value_json, edited_at = excluded.edited_at
    `).run(candidateId, field, JSON.stringify(value), this.now().toISOString())
  }

  userEdit(candidateId: string, field: string): unknown {
    const row = this.database.raw.prepare(`
      SELECT value_json FROM user_edits WHERE candidate_id = ? AND field = ?
    `).get(candidateId, field) as { value_json: string } | undefined
    return row ? JSON.parse(row.value_json) as unknown : undefined
  }

  replaceCandidate(value: LeadCandidatePayload): StoredCandidate {
    const stored = this.getRequired(value.candidateId)
    return this.upsertSourceCandidate(stored.taskId, value)
  }

  // 行业相关性判定为“非目标”时把候选整条移除：留在库里只会污染线索池。
  remove(candidateId: string): void {
    this.database.transaction(() => {
      for (const table of ['candidate_contacts', 'candidate_sources', 'candidate_evidence']) {
        this.database.raw.prepare(`DELETE FROM ${table} WHERE candidate_id = ?`).run(candidateId)
      }
      this.database.raw.prepare('DELETE FROM candidates WHERE id = ?').run(candidateId)
    })
  }

  get(id: string): StoredCandidate | null {
    const row = this.database.raw.prepare('SELECT * FROM candidates WHERE id = ?').get(id) as CandidateRow | undefined
    return row ? parseCandidate(row) : null
  }

  listByTask(taskId: string): StoredCandidate[] {
    const rows = this.database.raw.prepare('SELECT * FROM candidates WHERE task_id = ? ORDER BY updated_at DESC')
      .all(taskId) as unknown as CandidateRow[]
    return rows.map(parseCandidate)
  }

  listAll(owner: string): StoredCandidate[] {
    const rows = this.database.raw.prepare(
      'SELECT * FROM candidates WHERE owner_user_id = ? ORDER BY updated_at DESC',
    ).all(owner) as unknown as CandidateRow[]
    return rows.map(parseCandidate)
  }

  /**
   * 有发现配图的候选（id + 图片地址）。
   *
   * 用 json_extract 直接在 SQL 里取，避免为了回填把几百条候选的完整 payload
   * 解析并 zod 校验一遍——这是启动期跑的，不该为它付那份开销。
   */
  listDiscoveredImages(): Array<{ candidateId: string; imageUrl: string }> {
    const rows = this.database.raw.prepare(`
      SELECT id, json_extract(payload_json, '$.sources[0].metadata.imageUrl') AS image_url
      FROM candidates
      WHERE image_url IS NOT NULL
      ORDER BY updated_at DESC
    `).all() as unknown as Array<{ id: string; image_url: string }>
    return rows.map((row) => ({ candidateId: row.id, imageUrl: row.image_url }))
  }

  /**
   * 被排除的候选 id（去重合并的落败方、相关性判定判为非目标的）。
   *
   * 一次 JOIN 取全量：线索池每 5 秒轮询一次、几百条候选，逐条查 user_edits
   * 就是几百次查询。排除的候选不能进线索池，也不能被导入。
   */
  excludedIds(owner: string): ReadonlySet<string> {
    const rows = this.database.raw.prepare(`
      SELECT e.candidate_id AS id
      FROM user_edits e
      JOIN candidates c ON c.id = e.candidate_id
      WHERE c.owner_user_id = ? AND e.field = 'excluded' AND e.value_json = 'true'
    `).all(owner) as unknown as Array<{ id: string }>
    return new Set(rows.map(({ id }) => id))
  }

  saveDuplicateDecision(
    taskId: string,
    candidateIds: readonly string[],
    decision: 'possible_duplicate' | 'merge' | 'keep_both' | 'exclude',
  ): string {
    if (candidateIds.length < 2 || new Set(candidateIds).size !== candidateIds.length) {
      throw new Error('DUPLICATE_DECISION_CANDIDATES_INVALID')
    }
    for (const candidateId of candidateIds) {
      if (this.getRequired(candidateId).taskId !== taskId) throw new Error('DUPLICATE_DECISION_TASK_MISMATCH')
    }
    const id = crypto.randomUUID()
    this.database.raw.prepare(`
      INSERT INTO duplicate_decisions(id, task_id, candidate_ids_json, decision, decided_at)
      VALUES (?, ?, ?, ?, ?)
    `).run(id, taskId, JSON.stringify(candidateIds), decision, this.now().toISOString())
    return id
  }

  duplicateDecisions(taskId: string): Array<{
    id: string; candidateIds: string[]; decision: string; decidedAt: string
  }> {
    const rows = this.database.raw.prepare(`
      SELECT id, candidate_ids_json, decision, decided_at
      FROM duplicate_decisions WHERE task_id = ? ORDER BY decided_at DESC, rowid DESC
    `).all(taskId) as unknown as Array<{
      id: string; candidate_ids_json: string; decision: string; decided_at: string
    }>
    return rows.map((row) => ({
      id: row.id,
      candidateIds: JSON.parse(row.candidate_ids_json) as string[],
      decision: row.decision,
      decidedAt: row.decided_at,
    }))
  }

  private replaceRelations(candidate: LeadCandidatePayload): void {
    this.database.raw.prepare('DELETE FROM candidate_contacts WHERE candidate_id = ?').run(candidate.candidateId)
    this.database.raw.prepare('DELETE FROM candidate_sources WHERE candidate_id = ?').run(candidate.candidateId)
    this.database.raw.prepare('DELETE FROM candidate_evidence WHERE candidate_id = ?').run(candidate.candidateId)
    const contactInsert = this.database.raw.prepare(`
      INSERT INTO candidate_contacts(candidate_id, kind, normalized_value, payload_json) VALUES (?, ?, ?, ?)
    `)
    for (const contact of candidate.contacts) {
      contactInsert.run(candidate.candidateId, contact.kind, contact.normalizedValue, JSON.stringify(contact))
    }
    // source_id 是全局主键，而去重合并会让幸存者吃下落败方的来源——那些 source_id
    // 是按**落败方**的 candidateId 算出来的，落败行还在时就会撞唯一约束。
    // 真实后果：整轮采集直接 failed（UNIQUE constraint failed: candidate_sources.source_id），
    // 已经抓到的几十条一起陪葬。一条重复的来源记录不配让整个任务死掉——
    // 让它改挂到当前候选名下即可，这也和 candidates 表 ON CONFLICT(id) DO UPDATE 的写法一致。
    const sourceInsert = this.database.raw.prepare(`
      INSERT INTO candidate_sources(source_id, candidate_id, provider, source_url, payload_json)
      VALUES (?, ?, ?, ?, ?)
      ON CONFLICT(source_id) DO UPDATE SET
        candidate_id = excluded.candidate_id,
        provider = excluded.provider,
        source_url = excluded.source_url,
        payload_json = excluded.payload_json
    `)
    for (const source of candidate.sources) {
      sourceInsert.run(source.sourceId, candidate.candidateId, source.provider, source.sourceUrl, JSON.stringify(source))
    }
    const evidenceInsert = this.database.raw.prepare(`
      INSERT INTO candidate_evidence(candidate_id, field, source_url, payload_json, created_at) VALUES (?, ?, ?, ?, ?)
    `)
    for (const evidence of candidate.evidence) {
      evidenceInsert.run(candidate.candidateId, evidence.field, evidence.sourceUrl, JSON.stringify(evidence), evidence.collectedAt)
    }
  }

  private getRequired(id: string): StoredCandidate {
    const candidate = this.get(id)
    if (!candidate) throw new Error('CANDIDATE_NOT_FOUND')
    return candidate
  }
}

function parseCandidate(row: CandidateRow): StoredCandidate {
  return StoredCandidateSchema.parse({
    taskId: row.task_id,
    candidate: JSON.parse(row.payload_json) as unknown,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  })
}
