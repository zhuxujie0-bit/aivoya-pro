import { describe, expect, it } from 'vitest'
import { openDesktopDatabase } from './database.js'
import { SettingsRepository } from './settings-repository.js'

describe('SettingsRepository', () => {
  // 设置本身不按账号隔离（是本机工具配置），但「清除本地数据」删的是任务，必须按归属收窄。
  const owner = '90000000-0000-4000-8000-00000000000a'
  const otherOwner = '90000000-0000-4000-8000-00000000000b'

  it('persists validated preferences and removes only this account discovery data', () => {
    const database = openDesktopDatabase(':memory:')
    const settings = new SettingsRepository(database)
    settings.save({ analyticsEnabled: false, notificationSound: false, locale: 'en-US' })
    const seed = (id: string, ownerUserId: string) => database.raw
      .prepare('INSERT INTO tasks(id,draft_json,status,created_at,updated_at,owner_user_id) VALUES(?,?,?,?,?,?)')
      .run(id, '{}', 'draft', '2026-08-12T08:00:00.000Z', '2026-08-12T08:00:00.000Z', ownerUserId)
    seed('10000000-0000-4000-8000-000000000001', owner)
    seed('10000000-0000-4000-8000-000000000002', otherOwner)

    expect(settings.get()).toEqual({ analyticsEnabled: false, notificationSound: false, locale: 'en-US' })
    expect(settings.clearLocalDiscoveryData(owner)).toEqual({
      deletedTasks: 1,
      taskIds: ['10000000-0000-4000-8000-000000000001'],
    })
    // 此前这里是无条件 DELETE FROM tasks，一个账号点「删除本地数据」会连别人的一起删掉。
    expect(database.raw.prepare('SELECT id FROM tasks').all())
      .toEqual([{ id: '10000000-0000-4000-8000-000000000002' }])
    expect(settings.get().analyticsEnabled).toBe(false)
    database.close()
  })
})
