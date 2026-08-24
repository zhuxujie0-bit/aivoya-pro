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

describe('TaskRepository', () => {
  let database: DesktopDatabase | undefined
  afterEach(() => database?.close())

  it('rejects illegal transitions and recovers active tasks as paused', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'aivoya-tasks-'))
    database = openDesktopDatabase(join(directory, 'desktop.sqlite'))
    const tasks = new TaskRepository(database)
    const task = tasks.createDraft(draft)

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
    const task = new TaskRepository(database).createDraft(draft)
    new TaskRepository(database).savePlan(task.id, plan)
    database.close()

    database = openDesktopDatabase(path)
    expect(new TaskRepository(database).get(task.id)).toMatchObject({ draft, plan })
  })

  it('persists candidate contacts, sources, evidence, and user edits after reopening', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'aivoya-candidates-'))
    const path = join(directory, 'desktop.sqlite')
    database = openDesktopDatabase(path)
    const task = new TaskRepository(database).createDraft(draft)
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
