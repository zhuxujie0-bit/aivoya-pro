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
  // 归属属于另一个账号：崩溃恢复刻意保持全局，未登录启动也要把它从 running 拨回 paused。
  const otherOwner = '90000000-0000-4000-8000-00000000000b'
  const task = tasks.createDraft({
    originalInput: 'fabricated parts', companyRoles: ['buyer'], exclusions: [], location: { mode: 'global' },
    targetCount: 20, channels: ['google_search'], images: [],
    confirmedFields: ['company_roles', 'market', 'target_count', 'channels'],
  }, otherOwner)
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

// 本地库现在按登录账号隔离，而未登录启动是这个应用必须支持的状态
// （app.ts 的 restoreQueue() 就在启动路径上）。任何「没有归属就抛异常」的写法
// 都会让应用在这里崩掉，而且因为迁移事务回滚，之后每次启动都会重复崩。
test('boots signed out against a populated database', async () => {
  const userData = await mkdtemp(join(tmpdir(), 'aivoya-signedout-'))
  const databasePath = join(userData, 'lead-collector.sqlite')
  const { openDesktopDatabase } = await import('../../dist/main/storage/database.js')
  const { TaskRepository } = await import('../../dist/main/storage/task-repository.js')
  const database = openDesktopDatabase(databasePath)
  const tasks = new TaskRepository(database)
  // 无归属的存量行：迁移不回填，等第一个登录的账号来认领。
  const legacy = tasks.createDraft({
    originalInput: 'legacy leads', companyRoles: ['buyer'], exclusions: [], location: { mode: 'global' },
    targetCount: 20, channels: ['google_search'], images: [],
    confirmedFields: ['company_roles', 'market', 'target_count', 'channels'],
  }, '')
  database.close()

  const app = await electron.launch({
    args: [join(process.cwd(), 'dist/main/app.js'), `--user-data-dir=${userData}`, '--no-sandbox'],
    env: { ...process.env, AIVOYA_DESKTOP_DEV_URL: 'http://127.0.0.1:3366/?preview=login' },
  })
  const window = await app.firstWindow()
  expect(await window.title()).toBeDefined()
  await app.close()

  const reopened = openDesktopDatabase(databasePath)
  // 没人登录就没人认领，存量行原样留在哨兵上。
  expect(reopened.raw.prepare('SELECT owner_user_id FROM tasks WHERE id = ?').get(legacy.id))
    .toEqual({ owner_user_id: '' })
  reopened.close()
})
