import { describe, expect, it } from 'vitest'
import { openDesktopDatabase } from './database.js'
import { DecisionMakerRepository } from './decision-maker-repository.js'

const OWNER = 'owner-1'
const OTHER = 'owner-2'
const TASK = '40000000-0000-4000-8000-000000000001'
const CANDIDATE = '40000000-0000-4000-8000-000000000002'
const NOW = '2026-09-08T00:00:00.000Z'

function harness() {
  const database = openDesktopDatabase(':memory:')
  database.raw.prepare('INSERT INTO tasks(id, draft_json, status, created_at, updated_at) VALUES (?, ?, ?, ?, ?)')
    .run(TASK, '{}', 'completed', NOW, NOW)
  database.raw.prepare('INSERT INTO candidates(id, task_id, payload_json, created_at, updated_at, owner_user_id) VALUES (?, ?, ?, ?, ?, ?)')
    .run(CANDIDATE, TASK, '{}', NOW, NOW, OWNER)
  return new DecisionMakerRepository(database, () => new Date(NOW))
}

describe('DecisionMakerRepository', () => {
  it('落库后能按候选/账号读回，邮箱数组原样往返', () => {
    const repo = harness()
    repo.replaceForCandidate(CANDIDATE, OWNER, [{
      candidateId: CANDIDATE, name: 'John Smith', title: 'Purchasing Manager', roleLabel: 'Purchasing',
      linkedinProfileUrl: 'https://www.linkedin.com/in/john/',
      emails: [
        { address: 'john.smith@acme.com', status: 'valid' },
        { address: 'john@acme.com', status: 'invalid' },
      ],
      derivedFromDomain: 'acme.com',
    }])
    const byCandidate = repo.listForCandidate(CANDIDATE, OWNER)
    expect(byCandidate).toHaveLength(1)
    expect(byCandidate[0]).toMatchObject({
      candidateId: CANDIDATE, name: 'John Smith', roleLabel: 'Purchasing',
      linkedinProfileUrl: 'https://www.linkedin.com/in/john/',
      emails: [
        { address: 'john.smith@acme.com', status: 'valid' },
        { address: 'john@acme.com', status: 'invalid' },
      ],
      derivedFromDomain: 'acme.com', createdAt: NOW,
    })
    expect(repo.listForOwner(OWNER)).toHaveLength(1)
  })

  it('重挖覆盖旧记录，不累积重复', () => {
    const repo = harness()
    repo.replaceForCandidate(CANDIDATE, OWNER, [
      { candidateId: CANDIDATE, name: 'Old One', title: '', roleLabel: 'Buyer', emails: [], derivedFromDomain: 'acme.com' },
    ])
    repo.replaceForCandidate(CANDIDATE, OWNER, [
      { candidateId: CANDIDATE, name: 'New One', title: '', roleLabel: 'Buyer', emails: [], derivedFromDomain: 'acme.com' },
    ])
    const rows = repo.listForCandidate(CANDIDATE, OWNER)
    expect(rows).toHaveLength(1)
    expect(rows[0]?.name).toBe('New One')
  })

  it('按账号隔离：别的账号读不到', () => {
    const repo = harness()
    repo.replaceForCandidate(CANDIDATE, OWNER, [
      { candidateId: CANDIDATE, name: 'John', title: '', roleLabel: 'Buyer', emails: [], derivedFromDomain: 'acme.com' },
    ])
    expect(repo.listForCandidate(CANDIDATE, OTHER)).toEqual([])
    expect(repo.listForOwner(OTHER)).toEqual([])
  })
})
