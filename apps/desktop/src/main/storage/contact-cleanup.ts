import type { DatabaseSync } from 'node:sqlite'
import type { LeadCandidatePayload } from '@aivoya/contracts'
import { dropRedundantCompanyProfiles, isValidEmail, regionFromUrl, sanitizePhone, socialProfile } from '../extraction/contact-extractor.js'

interface CandidateRow {
  readonly id: string
  readonly payload_json: string
}

// 存量数据清洗：提取规则升级前采进来的脏电话（年份区间、邮编碎片、坐标等）和脏邮箱，
// 在每次启动时幂等清理。candidates.payload_json 与 candidate_contacts 两边同步。
export function cleanupDirtyContacts(database: DatabaseSync): { removedContacts: number; updatedCandidates: number } {
  const candidates = database.prepare('SELECT id, payload_json FROM candidates').all() as unknown as CandidateRow[]
  let removedContacts = 0
  let updatedCandidates = 0
  const deleteContact = database.prepare('DELETE FROM candidate_contacts WHERE candidate_id = ?')
  const insertContact = database.prepare('INSERT INTO candidate_contacts(candidate_id, kind, normalized_value, payload_json) VALUES (?, ?, ?, ?)')
  const updateCandidate = database.prepare('UPDATE candidates SET payload_json = ? WHERE id = ?')

  database.exec('BEGIN IMMEDIATE')
  try {
    for (const row of candidates) {
      const payload = JSON.parse(row.payload_json) as LeadCandidatePayload
      const seen = new Map<string, LeadCandidatePayload['contacts'][number]>()
      // 存量记录没有页面上下文，用企业官网域名反推地区。
      const region = payload.websiteUrl ? regionFromUrl(payload.websiteUrl)
        : payload.primaryDomain ? regionFromUrl(`https://${payload.primaryDomain}`) : undefined
      let dirty = false
      for (const contact of payload.contacts) {
        if (contact.kind === 'phone') {
          const cleaned = sanitizePhone(contact.value, 'visible_text', region)
          // normalizedValue 现在是 E.164，本身就是稳定的去重键。
          const key = cleaned ? `phone:${cleaned.normalizedValue}` : undefined
          if (!cleaned || !key || seen.has(key)) { dirty = true; continue }
          // 号码没被丢弃、只是归一值从裸数字变成 E.164 时也必须重写，
          // 否则候选不会被标记为 dirty，旧的归一值会留在库里（实测残留 11 条）。
          if (cleaned.normalizedValue !== contact.normalizedValue) dirty = true
          seen.set(key, { kind: 'phone', value: cleaned.value, normalizedValue: cleaned.normalizedValue })
          continue
        }
        if (contact.kind === 'email') {
          const key = `email:${contact.value.toLowerCase()}`
          if (!isValidEmail(contact.value) || seen.has(key)) { dirty = true; continue }
          seen.set(key, { ...contact, normalizedValue: contact.value.toLowerCase() })
          continue
        }
        // 社媒也要按新的收敛规则重算：存量里同一账号会因追踪参数（?trk=tyah）
        // 或子页面（/about）留下多条，UI 上表现为同一平台出现两个图标。
        // 顺带清掉分享链接（/shareArticle）和 YouTube 视频这类误采。
        if (contact.kind !== 'contact_page') {
          let profile
          try { profile = socialProfile(new URL(contact.value), contact.kind) } catch { profile = undefined }
          if (!profile) { dirty = true; continue }
          const socialKey = `${contact.kind}:${profile.normalizedValue}`
          if (seen.has(socialKey)) { dirty = true; continue }
          if (profile.normalizedValue !== contact.normalizedValue) dirty = true
          seen.set(socialKey, { ...contact, normalizedValue: profile.normalizedValue })
          continue
        }
        const key = `${contact.kind}:${contact.normalizedValue}`
        if (seen.has(key)) { dirty = true; continue }
        seen.set(key, contact)
      }
      // 跨条目的收敛（LinkedIn 数字 ID vs slug）必须在 dirty 判定**之前**做，
      // 否则一条早已归一、单看每条都合法的候选会被 `if (!dirty) continue` 直接跳过。
      const cleaned = dropRedundantCompanyProfiles([...seen.values()])
      if (cleaned.length !== seen.size) dirty = true
      if (!dirty) continue
      updatedCandidates += 1
      removedContacts += payload.contacts.length - cleaned.length
      deleteContact.run(row.id)
      for (const contact of cleaned) {
        insertContact.run(row.id, contact.kind, contact.normalizedValue, JSON.stringify(contact))
      }
      updateCandidate.run(JSON.stringify({ ...payload, contacts: cleaned }), row.id)
    }
    database.exec('COMMIT')
  } catch (error) {
    database.exec('ROLLBACK')
    throw error
  }
  return { removedContacts, updatedCandidates }
}
