import type { DatabaseSync } from 'node:sqlite'
import type { LeadCandidatePayload } from '@aivoya/contracts'
import { isValidEmail, sanitizePhone } from '../extraction/contact-extractor.js'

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
      let dirty = false
      for (const contact of payload.contacts) {
        if (contact.kind === 'phone') {
          const cleaned = sanitizePhone(contact.value, 'visible_text')
          // 电话按纯数字去重（"+49 711 …" 和 "49711…" 视为同号）
          const key = cleaned ? `phone:${cleaned.normalizedValue.replace(/\D/gu, '')}` : undefined
          if (!cleaned || !key || seen.has(key)) { dirty = true; continue }
          seen.set(key, { kind: 'phone', value: cleaned.value, normalizedValue: cleaned.normalizedValue })
          continue
        }
        if (contact.kind === 'email') {
          const key = `email:${contact.value.toLowerCase()}`
          if (!isValidEmail(contact.value) || seen.has(key)) { dirty = true; continue }
          seen.set(key, { ...contact, normalizedValue: contact.value.toLowerCase() })
          continue
        }
        const key = `${contact.kind}:${contact.normalizedValue}`
        if (seen.has(key)) { dirty = true; continue }
        seen.set(key, contact)
      }
      if (!dirty) continue
      updatedCandidates += 1
      const cleaned = [...seen.values()]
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
