import { z } from 'zod'

export const BrowserCommandSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('navigate'), url: z.string().url() }).strict(),
  z.object({ kind: z.literal('submit_query'), query: z.string().trim().min(1).max(500) }).strict(),
  z.object({ kind: z.literal('click_recognized'), targetId: z.string().min(1).max(100) }).strict(),
  z.object({
    kind: z.literal('scroll'),
    direction: z.enum(['down', 'up']),
    pixels: z.number().int().min(100).max(1_200),
  }).strict(),
  z.object({ kind: z.literal('go_back') }).strict(),
  z.object({ kind: z.literal('upload_plan_image'), localAssetId: z.string().uuid() }).strict(),
])

export type AllowedBrowserCommand = z.infer<typeof BrowserCommandSchema>

/**
 * Chromium 的导航中止（ERR_ABORTED / -3）。
 *
 * 必须同时认错误码：Electron 的 loadURL 拒绝消息格式是
 * `${errorDescription} (${errorCode}) loading '${url}'`，而 errorDescription
 * **可能是空字符串**——真实跑里拿到过 " (-3) loading 'https://www.google.com/search?…'"。
 * 只按 /ERR_ABORTED/ 匹配就会漏掉这种，把一次自己发起的中止（换检索式、过验证码后
 * 重启、跨国家站跳转）当成真实导航失败，整个采集任务被判 failed。
 */
export function isAbortedNavigation(value: unknown): boolean {
  const message = value instanceof Error ? value.message : String(value)
  if (/ERR_ABORTED/iu.test(message)) return true
  if (/\(\s*-3\s*\)/u.test(message)) return true
  return typeof value === 'object' && value !== null && (value as { errno?: unknown }).errno === -3
}
