import { z } from 'zod'
import type { DesktopDatabase } from './database.js'

export const DesktopSettingsSchema = z.object({
  analyticsEnabled: z.boolean(),
  notificationSound: z.boolean(),
  locale: z.enum(['zh-CN', 'en-US']),
  deepseekApiKey: z.string().max(200).optional(),
  modelId: z.string().max(60).optional(),
}).strict()

export type DesktopSettings = z.infer<typeof DesktopSettingsSchema>

/**
 * 首次启动跟随系统语言：系统是中文就中文，否则英文。
 *
 * 只影响**没有存过设置**的新安装——老用户库里已经有 preferences 行，走不到这里。
 * 传入 systemLocale 而不是直接调 app.getLocale()：仓储层不该依赖 Electron，
 * 单测也就不需要造一个 app 对象。
 */
export function defaultSettings(systemLocale?: string): DesktopSettings {
  return {
    analyticsEnabled: true,
    notificationSound: true,
    locale: systemLocale?.toLowerCase().startsWith('zh') ? 'zh-CN' : 'en-US',
  }
}

export class SettingsRepository {
  constructor(private readonly database: DesktopDatabase, private readonly systemLocale?: string) {}

  get(): DesktopSettings {
    const row = this.database.raw.prepare('SELECT value_json FROM settings WHERE key = ?').get('preferences') as { value_json: string } | undefined
    return row ? DesktopSettingsSchema.parse(JSON.parse(row.value_json) as unknown) : defaultSettings(this.systemLocale)
  }

  save(value: DesktopSettings): DesktopSettings {
    const settings = DesktopSettingsSchema.parse(value)
    this.database.raw.prepare(`
      INSERT INTO settings(key,value_json,updated_at) VALUES('preferences',?,?)
      ON CONFLICT(key) DO UPDATE SET value_json=excluded.value_json,updated_at=excluded.updated_at
    `).run(JSON.stringify(settings), new Date().toISOString())
    return settings
  }

  // 只删当前账号的任务：此前是无条件 DELETE FROM tasks，一个账号点「删除本地数据」
  // 会连级删掉本机所有账号的候选。返回 task id 是为了让调用方只删这些任务的图片素材目录，
  // 而不是把整个 task-assets 根目录 rm 掉。
  // 设置行本身不按账号隔离（是本机工具配置），所以这里不碰 settings。
  clearLocalDiscoveryData(owner: string): { deletedTasks: number; taskIds: string[] } {
    return this.database.transaction(() => {
      const rows = this.database.raw.prepare('SELECT id FROM tasks WHERE owner_user_id = ?')
        .all(owner) as unknown as Array<{ id: string }>
      const taskIds = rows.map(({ id }) => id)
      this.database.raw.prepare('DELETE FROM conversations WHERE task_id IN (SELECT id FROM tasks WHERE owner_user_id = ?)').run(owner)
      this.database.raw.prepare('DELETE FROM tasks WHERE owner_user_id = ?').run(owner)
      return { deletedTasks: taskIds.length, taskIds }
    })
  }
}
