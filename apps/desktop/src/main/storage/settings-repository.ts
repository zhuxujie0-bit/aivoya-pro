import { z } from 'zod'
import type { DesktopDatabase } from './database.js'

export const DesktopSettingsSchema = z.object({
  analyticsEnabled: z.boolean(),
  notificationSound: z.boolean(),
  locale: z.enum(['zh-CN', 'en-US']),
  deepseekApiKey: z.string().max(200).optional(),
}).strict()

export type DesktopSettings = z.infer<typeof DesktopSettingsSchema>

const defaults: DesktopSettings = { analyticsEnabled: true, notificationSound: true, locale: 'zh-CN' }

export class SettingsRepository {
  constructor(private readonly database: DesktopDatabase) {}

  get(): DesktopSettings {
    const row = this.database.raw.prepare('SELECT value_json FROM settings WHERE key = ?').get('preferences') as { value_json: string } | undefined
    return row ? DesktopSettingsSchema.parse(JSON.parse(row.value_json) as unknown) : defaults
  }

  save(value: DesktopSettings): DesktopSettings {
    const settings = DesktopSettingsSchema.parse(value)
    this.database.raw.prepare(`
      INSERT INTO settings(key,value_json,updated_at) VALUES('preferences',?,?)
      ON CONFLICT(key) DO UPDATE SET value_json=excluded.value_json,updated_at=excluded.updated_at
    `).run(JSON.stringify(settings), new Date().toISOString())
    return settings
  }

  clearLocalDiscoveryData(): { deletedTasks: number } {
    return this.database.transaction(() => {
      const count = this.database.raw.prepare('SELECT COUNT(*) AS count FROM tasks').get() as { count: number }
      this.database.raw.prepare('DELETE FROM conversations').run()
      this.database.raw.prepare('DELETE FROM tasks').run()
      return { deletedTasks: count.count }
    })
  }
}
