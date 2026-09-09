import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { SearchPlan, TaskDraft } from '@aivoya/contracts'
import { afterEach, describe, expect, it } from 'vitest'
import { openDesktopDatabase, type DesktopDatabase } from './database.js'
import { CandidateRepository } from './candidate-repository.js'
import { TaskRepository } from './task-repository.js'

const draft: TaskDraft = {
  originalInput: '汽车冲压件',
  companyRoles: ['buyer'],
  exclusions: [],
  location: { mode: 'global' },
  targetCount: 50,
  channels: ['google_search'],
  images: [],
  confirmedFields: ['company_roles', 'market', 'target_count', 'channels'],
}

const plan: SearchPlan = {
  id: '10000000-0000-4000-8000-000000000001',
  originalInput: draft.originalInput,
  translatedIntent: 'automotive stamping parts',
  companyRoles: draft.companyRoles,
  exclusions: [],
  location: draft.location,
  targetCount: 50,
  images: [],
  tasks: [{
    id: '10000000-0000-4000-8000-000000000002',
    surface: 'google_search',
    englishQuery: 'automotive stamping parts buyers Germany',
    resultLimit: 50,
    imageAssetIds: [],
    enabled: true,
    status: 'draft',
  }],
}

// 本地库按登录账号隔离，仓储的每个枚举都带归属谓词。
const owner = '90000000-0000-4000-8000-00000000000a'
const otherOwner = '90000000-0000-4000-8000-00000000000b'

describe('TaskRepository', () => {
  let database: DesktopDatabase | undefined
  afterEach(() => database?.close())

  it('rejects illegal transitions and recovers active tasks as paused', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'aivoya-tasks-'))
    database = openDesktopDatabase(join(directory, 'desktop.sqlite'))
    const tasks = new TaskRepository(database)
    const task = tasks.createDraft(draft, owner)

    expect(() => tasks.transition(task.id, 'completed')).toThrow('TASK_TRANSITION_INVALID')
    tasks.savePlan(task.id, plan)
    tasks.transition(task.id, 'ready')
    tasks.transition(task.id, 'queued')
    tasks.transition(task.id, 'running')
    tasks.saveCheckpoint(task.id, {
      activeSearchTaskId: plan.tasks[0]!.id,
      url: 'https://www.google.com/search?q=automotive+stamping',
      collectedCount: 7,
      navigationCount: 2,
    })

    tasks.recoverInterruptedTasks(new Date('2026-08-12T08:00:00.000Z'))

    expect(() => tasks.transition(task.id, 'queued')).toThrow('TASK_TRANSITION_INVALID')
    expect(tasks.get(task.id)).toMatchObject({
      status: 'paused',
      checkpoint: {
        url: 'https://www.google.com/search?q=automotive+stamping',
        collectedCount: 7,
      },
    })
  })

  it('persists validated draft, plan, and checkpoint after reopening the database', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'aivoya-tasks-'))
    const path = join(directory, 'desktop.sqlite')
    database = openDesktopDatabase(path)
    const task = new TaskRepository(database).createDraft(draft, owner)
    new TaskRepository(database).savePlan(task.id, plan)
    database.close()

    database = openDesktopDatabase(path)
    expect(new TaskRepository(database).get(task.id)).toMatchObject({ draft, plan })
  })

  it('persists candidate contacts, sources, evidence, and user edits after reopening', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'aivoya-candidates-'))
    const path = join(directory, 'desktop.sqlite')
    database = openDesktopDatabase(path)
    const task = new TaskRepository(database).createDraft(draft, owner)
    const candidates = new CandidateRepository(database)
    const collectedAt = '2026-08-12T08:00:00.000Z'
    const source = {
      sourceId: '20000000-0000-4000-8000-000000000001',
      provider: 'google_search' as const,
      sourceUrl: 'https://example.de/',
      pageTitle: 'Example Stamping',
      collectedAt,
    }
    candidates.upsertSourceCandidate(task.id, {
      candidateId: '20000000-0000-4000-8000-000000000002',
      displayName: 'Example Stamping GmbH',
      companyRoles: ['buyer'],
      primaryDomain: 'example.de',
      websiteUrl: 'https://example.de/',
      contacts: [{ kind: 'email', value: 'sales@example.de', normalizedValue: 'sales@example.de' }],
      externalIdentities: [],
      sources: [source],
      evidence: [{
        field: 'displayName',
        value: 'Example Stamping GmbH',
        sourceUrl: source.sourceUrl,
        pageTitle: source.pageTitle,
        collectedAt,
        method: 'search_snippet',
        excerpt: 'Example Stamping GmbH',
      }],
      confidence: 0.9,
    })
    candidates.applyUserEdit('20000000-0000-4000-8000-000000000002', 'companyRoles', ['buyer'])
    candidates.upsertSourceCandidate(task.id, {
      candidateId: '20000000-0000-4000-8000-000000000003',
      displayName: 'Example Stamping Germany',
      companyRoles: ['buyer'],
      contacts: [],
      externalIdentities: [],
      sources: [{ ...source, sourceId: '20000000-0000-4000-8000-000000000004' }],
      evidence: [],
      confidence: 0.55,
    })
    candidates.saveDuplicateDecision(task.id, [
      '20000000-0000-4000-8000-000000000002',
      '20000000-0000-4000-8000-000000000003',
    ], 'possible_duplicate')
    database.close()

    database = openDesktopDatabase(path)
    const reopened = new CandidateRepository(database).get('20000000-0000-4000-8000-000000000002')
    expect(reopened?.candidate).toMatchObject({
      primaryDomain: 'example.de',
      contacts: [{ normalizedValue: 'sales@example.de' }],
      sources: [{ sourceId: source.sourceId }],
      evidence: [{ field: 'displayName' }],
    })
    expect(database.raw.prepare('SELECT value_json FROM user_edits').get()).toEqual({
      value_json: '["buyer"]',
    })
    expect(new CandidateRepository(database).duplicateDecisions(task.id)).toMatchObject([{
      candidateIds: [
        '20000000-0000-4000-8000-000000000002',
        '20000000-0000-4000-8000-000000000003',
      ],
      decision: 'possible_duplicate',
    }])
  })
})

describe('TaskRepository persistent queue', () => {
  let database: DesktopDatabase | undefined
  afterEach(() => database?.close())

  const queuedPlan = (id: string, searchId: string): SearchPlan => ({
    ...plan,
    id,
    tasks: [{ ...plan.tasks[0]!, id: searchId }],
  })

  it('atomically saves new plans and assigns stable FIFO sequence numbers', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'aivoya-queue-'))
    database = openDesktopDatabase(join(directory, 'desktop.sqlite'))
    const tasks = new TaskRepository(database, () => new Date('2026-09-01T00:00:00.000Z'))
    const firstId = '30000000-0000-4000-8000-000000000001'
    const secondId = '30000000-0000-4000-8000-000000000002'

    const first = tasks.savePlanAndEnqueue(
      firstId,
      draft,
      queuedPlan(firstId, '30000000-0000-4000-8000-000000000011'),
      owner,
    )
    const second = tasks.savePlanAndEnqueue(
      secondId,
      draft,
      queuedPlan(secondId, '30000000-0000-4000-8000-000000000012'),
      owner,
    )

    expect(first).toMatchObject({ status: 'queued', queueSeq: 1 })
    expect(second).toMatchObject({ status: 'queued', queueSeq: 2 })
    expect(tasks.listQueued(owner).map(({ id }) => id)).toEqual([firstId, secondId])
  })

  it('assigns FIFO sequence when legacy callers transition ready directly to queued', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'aivoya-queue-'))
    database = openDesktopDatabase(join(directory, 'desktop.sqlite'))
    const tasks = new TaskRepository(database)
    const firstId = '30000000-0000-4000-8000-000000000031'
    const secondId = '30000000-0000-4000-8000-000000000032'
    tasks.createDraft(draft, owner, firstId)
    tasks.savePlan(firstId, queuedPlan(firstId, '30000000-0000-4000-8000-000000000041'))
    tasks.transition(firstId, 'ready')
    tasks.transition(firstId, 'queued')
    tasks.savePlanAndEnqueue(
      secondId,
      draft,
      queuedPlan(secondId, '30000000-0000-4000-8000-000000000042'),
      owner,
    )

    expect(tasks.get(firstId)?.queueSeq).toBe(1)
    expect(tasks.get(secondId)?.queueSeq).toBe(2)
    expect(tasks.listQueued(owner).map(({ id }) => id)).toEqual([firstId, secondId])
  })

  it('keeps identical enqueue idempotent and rejects changed plans or drafts', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'aivoya-queue-'))
    database = openDesktopDatabase(join(directory, 'desktop.sqlite'))
    const tasks = new TaskRepository(database)
    const id = '30000000-0000-4000-8000-000000000003'
    const value = queuedPlan(id, '30000000-0000-4000-8000-000000000013')

    const first = tasks.savePlanAndEnqueue(id, draft, value, owner)
    const repeated = tasks.savePlanAndEnqueue(id, draft, value, owner)

    expect(repeated.queueSeq).toBe(first.queueSeq)
    expect(() => tasks.savePlanAndEnqueue(id, { ...draft, originalInput: 'changed' }, value, owner))
      .toThrow('TASK_DRAFT_CHANGED')
    expect(() => tasks.savePlanAndEnqueue(id, draft, { ...value, targetCount: 20 }, owner))
      .toThrow('TASK_PLAN_CHANGED')
    expect(() => tasks.savePlanAndEnqueue(id, draft, { ...value, id: crypto.randomUUID() }, owner))
      .toThrow('TASK_PLAN_ID_MISMATCH')
  })

  it('cancels only queued tasks and preserves the remaining order after reopen', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'aivoya-queue-'))
    const path = join(directory, 'desktop.sqlite')
    database = openDesktopDatabase(path)
    const tasks = new TaskRepository(database)
    const ids = [
      '30000000-0000-4000-8000-000000000004',
      '30000000-0000-4000-8000-000000000005',
      '30000000-0000-4000-8000-000000000006',
    ]
    ids.forEach((id, index) => tasks.savePlanAndEnqueue(
      id,
      draft,
      queuedPlan(id, `30000000-0000-4000-8000-00000000002${index}`),
      owner,
    ))
    tasks.cancelQueued(ids[1]!)
    tasks.transition(ids[0]!, 'running')
    expect(() => tasks.cancelQueued(ids[0]!)).toThrow('TASK_NOT_QUEUED')
    database.close()

    database = openDesktopDatabase(path)
    const reopened = new TaskRepository(database)
    expect(reopened.listBlocking(owner).map(({ id }) => id)).toEqual([ids[0]])
    expect(reopened.listQueued(owner).map(({ id }) => id)).toEqual([ids[2]])
    expect(reopened.get(ids[1]!)?.status).toBe('cancelled')
  })

  it('rejects submissions beyond the IPC queue capacity without leaving a draft', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'aivoya-queue-'))
    database = openDesktopDatabase(join(directory, 'desktop.sqlite'))
    const tasks = new TaskRepository(database)
    for (let index = 0; index < 100; index += 1) {
      const suffix = String(index + 100).padStart(12, '0')
      const id = `60000000-0000-4000-8000-${suffix}`
      const searchId = `61000000-0000-4000-8000-${suffix}`
      tasks.savePlanAndEnqueue(id, draft, queuedPlan(id, searchId), owner)
    }
    const rejectedId = '60000000-0000-4000-8000-000000000999'

    expect(() => tasks.savePlanAndEnqueue(
      rejectedId,
      draft,
      queuedPlan(rejectedId, '61000000-0000-4000-8000-000000000999'),
      owner,
    )).toThrow('TASK_QUEUE_FULL')
    expect(tasks.get(rejectedId)).toBeNull()
    expect(tasks.listQueued(owner)).toHaveLength(100)
  })

  it('keeps the legacy save-plan path in ready instead of auto-queueing it', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'aivoya-queue-'))
    database = openDesktopDatabase(join(directory, 'desktop.sqlite'))
    const tasks = new TaskRepository(database)
    const id = '30000000-0000-4000-8000-000000000007'
    tasks.createDraft(draft, owner, id)
    tasks.savePlan(id, queuedPlan(id, '30000000-0000-4000-8000-000000000030'))
    tasks.transition(id, 'ready')

    expect(tasks.get(id)).toMatchObject({ status: 'ready', queueSeq: null })
    expect(tasks.listQueued(owner)).toEqual([])
  })

  // 本地库此前完全没有身份维度：换个云端账号登录就能看到上一个账号采集的全部任务。
  it('never lists another account tasks and keeps queue numbering independent', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'aivoya-owner-'))
    database = openDesktopDatabase(join(directory, 'desktop.sqlite'))
    const tasks = new TaskRepository(database)
    const mine = '31000000-0000-4000-8000-000000000001'
    const theirs = '31000000-0000-4000-8000-000000000002'
    tasks.savePlanAndEnqueue(mine, draft, queuedPlan(mine, '31000000-0000-4000-8000-000000000011'), owner)
    tasks.savePlanAndEnqueue(theirs, draft, queuedPlan(theirs, '31000000-0000-4000-8000-000000000012'), otherOwner)

    expect(tasks.list(owner).map(({ id }) => id)).toEqual([mine])
    expect(tasks.list(otherOwner).map(({ id }) => id)).toEqual([theirs])
    expect(tasks.listQueued(owner).map(({ id }) => id)).toEqual([mine])
    expect(tasks.listTaskIds(owner)).toEqual([mine])
    // 队列序号按归属独立递增：两个账号各自的第一个任务都是 1，
    // 而不是第二个账号的任务莫名其妙排在第 2 位。
    expect(tasks.get(mine)?.queueSeq).toBe(1)
    expect(tasks.get(theirs)?.queueSeq).toBe(1)
    expect(tasks.ownerOf(theirs)).toBe(otherOwner)
  })

  // 崩溃恢复刻意保持全局：它在任何登录判定之前跑，收窄了会让上一个账号的任务永远卡在 running。
  it('recovers interrupted tasks across every account', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'aivoya-recover-'))
    database = openDesktopDatabase(join(directory, 'desktop.sqlite'))
    const tasks = new TaskRepository(database)
    const theirs = '32000000-0000-4000-8000-000000000001'
    tasks.savePlanAndEnqueue(theirs, draft, queuedPlan(theirs, '32000000-0000-4000-8000-000000000011'), otherOwner)
    tasks.transition(theirs, 'running')

    expect(tasks.recoverInterruptedTasks(new Date('2026-09-02T00:00:00.000Z'))).toBe(1)
    expect(tasks.get(theirs)?.status).toBe('paused')
  })
})
