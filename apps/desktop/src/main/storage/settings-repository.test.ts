import { describe, expect, it } from 'vitest'
import { openDesktopDatabase } from './database.js'
import { defaultSettings, SettingsRepository } from './settings-repository.js'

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

describe('首次启动的默认语言', () => {
  it('系统是中文时默认简体中文', () => {
    expect(defaultSettings('zh-CN').locale).toBe('zh-CN')
    expect(defaultSettings('zh-Hans-CN').locale).toBe('zh-CN')
  })

  it('其它系统语言默认英文', () => {
    expect(defaultSettings('en-US').locale).toBe('en-US')
    expect(defaultSettings('de-DE').locale).toBe('en-US')
  })

  it('取不到系统语言时默认英文', () => {
    // 面向海外发行，读不到就按英文走比按中文走更稳妥。
    expect(defaultSettings(undefined).locale).toBe('en-US')
  })

  it('库里已有设置时不受系统语言影响', () => {
    // 老用户升级后语言不能被悄悄改掉。
    const database = openDesktopDatabase(':memory:')
    try {
      new SettingsRepository(database, 'en-US').save({ analyticsEnabled: true, notificationSound: true, locale: 'zh-CN' })
      expect(new SettingsRepository(database, 'en-US').get().locale).toBe('zh-CN')
    } finally {
      database.close()
    }
  })
})
