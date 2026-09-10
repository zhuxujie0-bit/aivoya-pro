import { describe, expect, it } from 'vitest'
import { openDesktopDatabase } from './database.js'
import { CandidateRepository } from './candidate-repository.js'

const taskId = '40000000-0000-4000-8000-000000000001'

/** 候选表有外键指向 tasks，直接插一行任务比构造完整计划省事。 */
function seedTask(database: ReturnType<typeof openDesktopDatabase>): void {
  database.raw.prepare(`
    INSERT INTO tasks(id, draft_json, status, created_at, updated_at, owner_user_id)
    VALUES (?, '{}', 'running', ?, ?, ?)
  `).run(taskId, '2026-09-04T00:00:00.000Z', '2026-09-04T00:00:00.000Z', '90000000-0000-4000-8000-00000000000a')
}

// 同一个 source_id 出现在两个候选身上是**会发生**的：去重合并让幸存者吃下落败方的来源，
// 而那些 source_id 是按落败方的 candidateId 算出来的。此前这会抛
// UNIQUE constraint failed: candidate_sources.source_id，整轮采集直接 failed，
// 已经抓到的几十条一起陪葬。
describe('来源记录的唯一约束不能杀掉整个任务', () => {
  const candidate = (id: string, sourceId: string) => ({
    candidateId: id,
    displayName: `Co ${id.slice(-1)}`,
    companyRoles: ['distributor' as const],
    contacts: [], externalIdentities: [], evidence: [], confidence: 0.8,
    sources: [{
      sourceId, provider: 'google_search' as const,
      sourceUrl: 'https://example.com/', collectedAt: '2026-09-04T00:00:00.000Z',
    }],
  })

  it('同一个 source_id 落到另一个候选时改挂过去，而不是抛错', () => {
    const database = openDesktopDatabase(':memory:')
    try {
      seedTask(database)
      const candidates = new CandidateRepository(database)
      const shared = '50000000-0000-4000-8000-0000000000ff'
      const a = '10000000-0000-4000-8000-00000000000a'
      const b = '10000000-0000-4000-8000-00000000000b'
      candidates.upsertSourceCandidate(taskId, candidate(a, shared) as never)

      expect(() => candidates.upsertSourceCandidate(taskId, candidate(b, shared) as never)).not.toThrow()

      const rows = database.raw.prepare('SELECT candidate_id FROM candidate_sources WHERE source_id = ?').all(shared)
      expect(rows).toHaveLength(1)
      expect((rows[0] as { candidate_id: string }).candidate_id).toBe(b)
    } finally {
      database.close()
    }
  })
})
