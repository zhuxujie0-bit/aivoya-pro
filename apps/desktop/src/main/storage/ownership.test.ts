import { describe, expect, it } from 'vitest'
import { openDesktopDatabase } from './database.js'
import { claimUnownedLocalData } from './ownership.js'

const first = '90000000-0000-4000-8000-00000000000a'
const second = '90000000-0000-4000-8000-00000000000b'
const taskId = (n: number) => `40000000-0000-4000-8000-00000000000${n}`

function seed(database: ReturnType<typeof openDesktopDatabase>, id: string, owner: string): void {
  database.raw.prepare(`
    INSERT INTO tasks(id, draft_json, status, created_at, updated_at, owner_user_id)
    VALUES (?, '{}', 'completed', ?, ?, ?)
  `).run(id, '2026-08-01T00:00:00.000Z', '2026-08-01T00:00:00.000Z', owner)
  database.raw.prepare(`
    INSERT INTO candidates(id, task_id, payload_json, created_at, updated_at, owner_user_id)
    VALUES (?, ?, '{}', ?, ?, ?)
  `).run(`c${id.slice(1)}`, id, '2026-08-01T00:00:00.000Z', '2026-08-01T00:00:00.000Z', owner)
  database.raw.prepare('INSERT INTO import_marks VALUES (?, ?, NULL, ?, ?)')
    .run(owner, `c${id.slice(1)}`, 'enrich', '2026-08-02T00:00:00.000Z')
}

describe('claimUnownedLocalData', () => {
  it('gives every unowned row to the first account that signs in', () => {
    const database = openDesktopDatabase(':memory:')
    seed(database, taskId(1), '')
    seed(database, taskId(2), '')

    expect(claimUnownedLocalData(database.raw, first)).toEqual({ tasks: 2, candidates: 2, importMarks: 2 })
    expect(database.raw.prepare("SELECT COUNT(*) AS count FROM tasks WHERE owner_user_id = ''").get())
      .toEqual({ count: 0 })
    expect(database.raw.prepare('SELECT COUNT(*) AS count FROM tasks WHERE owner_user_id = ?').get(first))
      .toEqual({ count: 2 })
    database.close()
  })

  it('cannot be stolen by a second account and is safe to run on every login', () => {
    const database = openDesktopDatabase(':memory:')
    seed(database, taskId(1), '')
    claimUnownedLocalData(database.raw, first)

    // 第二个账号登录时已经没有 '' 行可认领，抢不走任何东西。
    expect(claimUnownedLocalData(database.raw, second)).toEqual({ tasks: 0, candidates: 0, importMarks: 0 })
    // 幂等：同一个账号反复登录也不会重复计数或改写别人的行。
    expect(claimUnownedLocalData(database.raw, first)).toEqual({ tasks: 0, candidates: 0, importMarks: 0 })
    expect(database.raw.prepare('SELECT owner_user_id FROM tasks WHERE id = ?').get(taskId(1)))
      .toEqual({ owner_user_id: first })
    database.close()
  })

  it('leaves rows that already belong to someone alone', () => {
    const database = openDesktopDatabase(':memory:')
    seed(database, taskId(1), second)
    seed(database, taskId(2), '')

    expect(claimUnownedLocalData(database.raw, first)).toEqual({ tasks: 1, candidates: 1, importMarks: 1 })
    expect(database.raw.prepare('SELECT owner_user_id FROM tasks WHERE id = ?').get(taskId(1)))
      .toEqual({ owner_user_id: second })
    database.close()
  })

  it('does nothing without a signed-in account', () => {
    const database = openDesktopDatabase(':memory:')
    seed(database, taskId(1), '')

    // 未登录启动会走到这里，绝不能把存量数据认领给空账号。
    expect(claimUnownedLocalData(database.raw, '')).toEqual({ tasks: 0, candidates: 0, importMarks: 0 })
    expect(database.raw.prepare("SELECT COUNT(*) AS count FROM tasks WHERE owner_user_id = ''").get())
      .toEqual({ count: 1 })
    database.close()
  })
})
