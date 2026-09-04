import { _electron as electron, expect, test, type Page } from '@playwright/test'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fakeAccounts, startFakeAivoyaApi } from '../fixtures/fake-aivoya-api.js'

// 本地库此前完全没有身份维度：换个云端账号登录就能看到上一个账号采集的全部线索。
// 这条用例走真实主进程 + 真实 SQLite，覆盖两件事：
//   1. 升级后第一个登录的账号认领全部存量数据；
//   2. 第二个账号登录后看到的是空池，且抢不走第一个账号的数据。
test('local leads stay with the account that collected them', async () => {
  const api = await startFakeAivoyaApi()
  const userData = await mkdtemp(join(tmpdir(), 'aivoya-isolation-e2e-'))
  const databasePath = join(userData, 'lead-collector.sqlite')
  const { openDesktopDatabase } = await import('../../dist/main/storage/database.js')
  const { TaskRepository } = await import('../../dist/main/storage/task-repository.js')
  const { CandidateRepository } = await import('../../dist/main/storage/candidate-repository.js')

  // 迁移前就存在的无归属数据：owner_user_id 停在 '' 哨兵上。
  const seed = openDesktopDatabase(databasePath)
  const tasks = new TaskRepository(seed)
  const legacy = tasks.createDraft({
    originalInput: '蜜蜂养殖设备', companyRoles: ['buyer'], exclusions: [], location: { mode: 'global' },
    targetCount: 20, channels: ['google_search'], images: [],
    confirmedFields: ['company_roles', 'market', 'target_count', 'channels'],
  }, '')
  new CandidateRepository(seed).upsertSourceCandidate(legacy.id, {
    candidateId: '70000000-0000-4000-8000-000000000001',
    displayName: 'Legacy Beekeeping Co',
    companyRoles: ['buyer'],
    primaryDomain: 'legacy-bees.example',
    contacts: [{ kind: 'email', value: 'sales@legacy-bees.example', normalizedValue: 'sales@legacy-bees.example' }],
    externalIdentities: [],
    sources: [],
    evidence: [],
    confidence: 0.8,
  })
  seed.close()

  const launch = async () => electron.launch({
    args: [join(process.cwd(), 'dist/main/app.js'), '--no-sandbox', `--user-data-dir=${userData}`],
    env: {
      ...process.env,
      AIVOYA_API_BASE_URL: `${api.origin}/api/v1`,
      AIVOYA_WEB_ORIGIN: api.origin,
      AIVOYA_DESKTOP_DEV_URL: 'http://127.0.0.1:3366',
      ELECTRON_DISABLE_SECURITY_WARNINGS: 'true',
    },
  })

  const signIn = async (page: Page, email: string) => {
    await page.getByLabel('邮箱', { exact: true }).fill(email)
    await page.getByLabel('密码').fill('a-secure-admin-password')
    await page.getByRole('button', { name: '登录 Aivoya' }).click()
    await expect(page.getByRole('heading', { name: '智能找客户' })).toBeVisible()
  }

  const app = await launch()
  try {
    const page = await app.firstWindow()
    await page.waitForLoadState('domcontentloaded')

    // 第一个账号登录：认领存量数据，线索池里看得到那条历史线索。
    await signIn(page, fakeAccounts.admin.email)
    await page.getByRole('button', { name: '线索池' }).click()
    await expect(page.getByText('Legacy Beekeeping Co')).toBeVisible()

    // 走真实的登出 → 登录路径，顺带覆盖 detachForAccountSwitch。
    await page.getByRole('button', { name: '设置' }).click()
    await page.getByRole('button', { name: '退出登录' }).click()
    await expect(page.getByRole('button', { name: '登录 Aivoya' })).toBeVisible()

    // 第二个账号登录：认领已经发生过，什么都抢不到，线索池必须是空的。
    await signIn(page, fakeAccounts.sales.email)
    await page.getByRole('button', { name: '线索池' }).click()
    await expect(page.getByText('还没有采集到线索，先去发起一次采集')).toBeVisible()
    await expect(page.getByText('Legacy Beekeeping Co')).toHaveCount(0)
  } finally {
    await app.close()
  }

  const reopened = openDesktopDatabase(databasePath)
  try {
    // 存量数据归第一个登录的账号；第二个账号抢不走，也没被删掉——隔离是「看不到」。
    expect(reopened.raw.prepare('SELECT owner_user_id FROM tasks WHERE id = ?').get(legacy.id))
      .toEqual({ owner_user_id: fakeAccounts.admin.userId })
    expect(reopened.raw.prepare('SELECT owner_user_id FROM candidates').all())
      .toEqual([{ owner_user_id: fakeAccounts.admin.userId }])
  } finally {
    reopened.close()
    await api.close()
    await rm(userData, { recursive: true, force: true })
  }
})
