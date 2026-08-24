import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { _electron as electron, expect, test } from '@playwright/test'
import type { SearchPlan } from '@aivoya/contracts'

test('restart recovers an interrupted running task as paused', async () => {
  const userData = await mkdtemp(join(tmpdir(), 'aivoya-recovery-'))
  const databasePath = join(userData, 'lead-collector.sqlite')
  const { openDesktopDatabase } = await import('../../dist/main/storage/database.js')
  const { TaskRepository } = await import('../../dist/main/storage/task-repository.js')
  const database = openDesktopDatabase(databasePath)
  const tasks = new TaskRepository(database)
  const task = tasks.createDraft({
    originalInput: 'fabricated parts', companyRoles: ['buyer'], exclusions: [], location: { mode: 'global' },
    targetCount: 20, channels: ['google_search'], images: [],
    confirmedFields: ['company_roles', 'market', 'target_count', 'channels'],
  })
  const plan: SearchPlan = {
    id: task.id, originalInput: 'fabricated parts', translatedIntent: 'fabricated parts', companyRoles: ['buyer'],
    exclusions: [], location: { mode: 'global' }, targetCount: 20, images: [], tasks: [{
      id: '10000000-0000-4000-8000-000000000099', surface: 'google_search', englishQuery: 'fabricated parts buyers',
      resultLimit: 20, imageAssetIds: [], enabled: true, status: 'draft',
    }],
  }
  tasks.savePlan(task.id, plan)
  tasks.transition(task.id, 'ready'); tasks.transition(task.id, 'queued'); tasks.transition(task.id, 'running')
  database.close()

  const app = await electron.launch({ args: [join(process.cwd(), 'dist/main/app.js'), `--user-data-dir=${userData}`, '--no-sandbox'], env: { ...process.env, AIVOYA_DESKTOP_DEV_URL: 'http://127.0.0.1:3366/?preview=login' } })
  await app.firstWindow()
  await app.close()

  const reopened = openDesktopDatabase(databasePath)
  expect(new TaskRepository(reopened).get(task.id)?.status).toBe('paused')
  reopened.close()
})
