import { describe, expect, it } from 'vitest'
import { openDesktopDatabase } from './database.js'
import { SettingsRepository } from './settings-repository.js'

describe('SettingsRepository', () => {
  it('persists validated preferences and removes all local discovery data', () => {
    const database = openDesktopDatabase(':memory:')
    const settings = new SettingsRepository(database)
    settings.save({ analyticsEnabled: false, notificationSound: false, locale: 'en-US' })
    database.raw.prepare(`INSERT INTO tasks(id,draft_json,status,created_at,updated_at) VALUES(?,?,?,?,?)`)
      .run('10000000-0000-4000-8000-000000000001', '{}', 'draft', '2026-08-12T08:00:00.000Z', '2026-08-12T08:00:00.000Z')

    expect(settings.get()).toEqual({ analyticsEnabled: false, notificationSound: false, locale: 'en-US' })
    expect(settings.clearLocalDiscoveryData()).toEqual({ deletedTasks: 1 })
    expect(database.raw.prepare('SELECT COUNT(*) AS count FROM tasks').get()).toEqual({ count: 0 })
    expect(settings.get().analyticsEnabled).toBe(false)
    database.close()
  })
})
