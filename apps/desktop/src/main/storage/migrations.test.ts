import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { describe, expect, it } from 'vitest'
import { applyDesktopMigrations, desktopMigrations } from './migrations.js'

// 仓库里第一个迁移测试。此前每条迁移都只在「全新空库」上跑过——
// 带数据回填的分支（v4 的 queue_seq、v5 的 import_marks 重建）从来没在真实数据上执行过。
// v5 尤其危险：STRICT 表的复合主键列隐式 NOT NULL，如果哨兵写成 NULL，
// INSERT…SELECT 会抛错 → 事务回滚 → schema_migrations 不推进 → 每次启动都失败，
// 用户只能删库。这个测试就是为了让那种情况在 CI 里而不是在用户机器上被发现。
function openAt(path: string, version: number): DatabaseSync {
  const database = new DatabaseSync(path)
  database.exec('PRAGMA foreign_keys=ON')
  database.exec(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      version INTEGER PRIMARY KEY,
      applied_at TEXT NOT NULL
    ) STRICT;
  `)
  for (const migration of desktopMigrations.filter((item) => item.version <= version)) {
    database.exec(migration.sql)
    database.prepare('INSERT INTO schema_migrations(version, applied_at) VALUES (?, ?)')
      .run(migration.version, '2026-09-01T00:00:00.000Z')
  }
  return database
}

const taskId = '40000000-0000-4000-8000-000000000001'
const candidateId = '40000000-0000-4000-8000-000000000002'

function seedLegacyRows(database: DatabaseSync): void {
  database.prepare(`
    INSERT INTO tasks(id, draft_json, plan_json, status, checkpoint_json, last_error, created_at, updated_at)
    VALUES (?, '{}', NULL, 'completed', NULL, NULL, ?, ?)
  `).run(taskId, '2026-08-01T00:00:00.000Z', '2026-08-01T00:00:00.000Z')
  database.prepare(`
    INSERT INTO candidates(id, task_id, payload_json, created_at, updated_at)
    VALUES (?, ?, '{}', ?, ?)
  `).run(candidateId, taskId, '2026-08-01T00:00:00.000Z', '2026-08-01T00:00:00.000Z')
  database.prepare(`
    INSERT INTO import_marks(candidate_id, lead_id, disposition, marked_at)
    VALUES (?, ?, 'enrich', ?)
  `).run(candidateId, '40000000-0000-4000-8000-000000000009', '2026-08-02T00:00:00.000Z')
}

describe('desktop migrations', () => {
  it('upgrades a populated v4 database to v5 without losing rows', async () => {
    const path = join(await mkdtemp(join(tmpdir(), 'aivoya-migrations-')), 'desktop.sqlite')
    const legacy = openAt(path, 4)
    seedLegacyRows(legacy)
    legacy.close()

    const database = new DatabaseSync(path)
    database.exec('PRAGMA foreign_keys=ON')
    applyDesktopMigrations(database)

    // 存量行留在「未认领」哨兵上，等第一个登录的账号来接管；迁移本身不回填。
    expect(database.prepare('SELECT owner_user_id FROM tasks WHERE id = ?').get(taskId))
      .toEqual({ owner_user_id: '' })
    expect(database.prepare('SELECT owner_user_id FROM candidates WHERE id = ?').get(candidateId))
      .toEqual({ owner_user_id: '' })
    // 重建过的表要把 lead_id / disposition / marked_at 原样带过来，一列都不能丢。
    expect(database.prepare('SELECT * FROM import_marks').all()).toEqual([{
      owner_user_id: '',
      candidate_id: candidateId,
      lead_id: '40000000-0000-4000-8000-000000000009',
      disposition: 'enrich',
      marked_at: '2026-08-02T00:00:00.000Z',
    }])
    expect(database.prepare('SELECT MAX(version) AS version FROM schema_migrations').get())
      .toEqual({ version: 6 })
    database.close()
  })

  it('keeps import marks per account after the composite primary key rebuild', async () => {
    const path = join(await mkdtemp(join(tmpdir(), 'aivoya-migrations-pk-')), 'desktop.sqlite')
    const legacy = openAt(path, 4)
    seedLegacyRows(legacy)
    legacy.close()

    const database = new DatabaseSync(path)
    applyDesktopMigrations(database)
    // 同一个 candidate_id 在两个账号下并存——单列主键时后写的会覆盖先写的。
    database.prepare('INSERT INTO import_marks VALUES (?, ?, NULL, ?, ?)')
      .run('90000000-0000-4000-8000-00000000000b', candidateId, 'unchanged', '2026-09-02T00:00:00.000Z')

    expect(database.prepare('SELECT COUNT(*) AS count FROM import_marks').get()).toEqual({ count: 2 })
    expect(() => database.prepare('INSERT INTO import_marks VALUES (?, ?, NULL, ?, ?)')
      .run('', candidateId, 'unchanged', '2026-09-02T00:00:00.000Z')).toThrow(/UNIQUE|PRIMARY/u)
    database.close()
  })

  it('is idempotent when every migration has already been applied', async () => {
    const path = join(await mkdtemp(join(tmpdir(), 'aivoya-migrations-idem-')), 'desktop.sqlite')
    const first = openAt(path, 4)
    seedLegacyRows(first)
    first.close()

    const database = new DatabaseSync(path)
    applyDesktopMigrations(database)
    applyDesktopMigrations(database)

    expect(database.prepare('SELECT COUNT(*) AS count FROM schema_migrations').get())
      .toEqual({ count: desktopMigrations.length })
    expect(database.prepare('SELECT COUNT(*) AS count FROM import_marks').get()).toEqual({ count: 1 })
    database.close()
  })
})
