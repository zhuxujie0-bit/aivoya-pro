import type { DatabaseSync } from 'node:sqlite'
import type { LeadCandidatePayload } from '@aivoya/contracts'
import { betterDisplayName, cleanCompanyName, looksLikeGarbageName, nameFromDomain } from '../extraction/company-name.js'

interface Row {
  readonly id: string
  readonly payload_json: string
}

// 存量修复：名字在采集时被写成占位词的候选（真实案例：显示名 "Website"、
// 官网 chicago-tire-mccook.com），此后不会再被富化，需要在启动时就地修正。
// 更可靠的名字其实早就存在库里——candidate_sources.page_title 记着
// "Chicago Tire MCCook"、"Contact | Chicago Tire MCCook"。
export function repairPlaceholderNames(database: DatabaseSync): { repaired: number } {
  const rows = database.prepare('SELECT id, payload_json FROM candidates').all() as unknown as Row[]
  // page_title 不是独立列，存在 payload_json 里（表只有 source_id / candidate_id /
  // provider / source_url / payload_json 五列）。
  const titles = database.prepare(
    "SELECT json_extract(payload_json, '$.pageTitle') AS title FROM candidate_sources WHERE candidate_id = ?",
  )
  const update = database.prepare('UPDATE candidates SET payload_json = ? WHERE id = ?')
  let repaired = 0

  database.exec('BEGIN IMMEDIATE')
  try {
    for (const row of rows) {
      const payload = JSON.parse(row.payload_json) as LeadCandidatePayload
      // 多行名（商品标题型）不是占位词，原条件不触发。只要清洗后有变化就修。
      const cleaned = cleanCompanyName(payload.displayName)
      if (!looksLikeGarbageName(payload.displayName) && cleaned === payload.displayName) continue
      const pageTitles = (titles.all(row.id) as unknown as Array<{ title: string | null }>)
        .map(({ title }) => title)
        .filter((title): title is string => typeof title === 'string' && title.length > 0)
      const fallback = nameFromDomain(payload.primaryDomain)
      const next = betterDisplayName(payload.displayName, [
        ...(payload.legalName ? [payload.legalName] : []),
        ...pageTitles,
        ...(fallback ? [fallback] : []),
      ])
      if (next === payload.displayName) continue
      update.run(JSON.stringify({ ...payload, displayName: next }), row.id)
      repaired += 1
    }
    database.exec('COMMIT')
  } catch (error) {
    database.exec('ROLLBACK')
    throw error
  }
  return { repaired }
}
