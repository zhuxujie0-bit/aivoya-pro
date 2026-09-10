import { randomUUID } from 'node:crypto'
import type { VerifiedEmail } from '../linkedin/email-verify.js'
import type { DesktopDatabase } from './database.js'

/**
 * 领英决策人存取。
 *
 * 一条决策人 = 在某线索（candidate）的公司领英 People 页里命中目标岗位的负责人，
 * 连同推导出的（未验证）邮箱。owner_user_id 与候选一致做账号隔离。
 *
 * ⚠️ emails 是推测值、未经投递验证——展示与导出都必须标「推测」，不进「有效邮箱」口径。
 */
export interface DecisionMaker {
  readonly id: string
  readonly candidateId: string
  readonly name: string
  readonly title: string
  readonly roleLabel: string
  readonly linkedinProfileUrl?: string
  readonly emails: readonly VerifiedEmail[]
  readonly derivedFromDomain: string
  readonly createdAt: string
}

export interface DecisionMakerInput {
  readonly candidateId: string
  readonly name: string
  readonly title: string
  readonly roleLabel: string
  readonly linkedinProfileUrl?: string
  readonly emails: readonly VerifiedEmail[]
  readonly derivedFromDomain: string
}

interface DecisionMakerRow {
  id: string
  candidate_id: string
  name: string
  title: string
  role_label: string
  linkedin_profile_url: string | null
  emails_json: string
  derived_from_domain: string
  created_at: string
}

function toDecisionMaker(row: DecisionMakerRow): DecisionMaker {
  return {
    id: row.id,
    candidateId: row.candidate_id,
    name: row.name,
    title: row.title,
    roleLabel: row.role_label,
    ...(row.linkedin_profile_url ? { linkedinProfileUrl: row.linkedin_profile_url } : {}),
    emails: normalizeEmails(JSON.parse(row.emails_json)),
    derivedFromDomain: row.derived_from_domain,
    createdAt: row.created_at,
  }
}

// 兼容早期可能写入的纯字符串数组：统一成 {address,status}。当前 emails 一律是对象数组。
function normalizeEmails(value: unknown): VerifiedEmail[] {
  if (!Array.isArray(value)) return []
  return value.map((entry) => typeof entry === 'string'
    ? { address: entry, status: 'unknown' as const }
    : { address: String(entry.address ?? ''), status: (entry.status ?? 'unknown') as VerifiedEmail['status'] })
    .filter((entry) => entry.address.length > 0)
}

export class DecisionMakerRepository {
  constructor(
    private readonly database: DesktopDatabase,
    private readonly now: () => Date = () => new Date(),
  ) {}

  /** 用一批新挖到的决策人替换某线索的旧记录（重挖即覆盖，不累积重复）。 */
  replaceForCandidate(candidateId: string, ownerUserId: string, makers: readonly DecisionMakerInput[]): void {
    this.database.transaction(() => {
      this.database.raw.prepare('DELETE FROM lead_decision_makers WHERE candidate_id = ? AND owner_user_id = ?')
        .run(candidateId, ownerUserId)
      const insert = this.database.raw.prepare(`
        INSERT INTO lead_decision_makers(
          id, candidate_id, owner_user_id, name, title, role_label,
          linkedin_profile_url, emails_json, derived_from_domain, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `)
      const timestamp = this.now().toISOString()
      for (const maker of makers) {
        insert.run(
          randomUUID(), maker.candidateId, ownerUserId, maker.name, maker.title, maker.roleLabel,
          maker.linkedinProfileUrl ?? null, JSON.stringify(maker.emails), maker.derivedFromDomain, timestamp,
        )
      }
    })
  }

  listForCandidate(candidateId: string, ownerUserId: string): readonly DecisionMaker[] {
    const rows = this.database.raw.prepare(
      'SELECT * FROM lead_decision_makers WHERE candidate_id = ? AND owner_user_id = ? ORDER BY created_at, name',
    ).all(candidateId, ownerUserId) as unknown as DecisionMakerRow[]
    return rows.map(toDecisionMaker)
  }

  listForOwner(ownerUserId: string): readonly DecisionMaker[] {
    const rows = this.database.raw.prepare(
      'SELECT * FROM lead_decision_makers WHERE owner_user_id = ? ORDER BY created_at DESC, name',
    ).all(ownerUserId) as unknown as DecisionMakerRow[]
    return rows.map(toDecisionMaker)
  }
}
