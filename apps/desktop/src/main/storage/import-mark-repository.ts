import type { LeadImportCommitResponse, LeadImportPreviewResponse } from '@aivoya/contracts/lead-import'
import type { DesktopDatabase } from './database.js'

export interface ImportMarkItem {
  readonly candidateId: string
  readonly leadId?: string | null
  readonly disposition: string
}

type PreviewItem = LeadImportPreviewResponse['items'][number]
type CommitItem = LeadImportCommitResponse['items'][number]

// preview 里这些 disposition 代表线上库已存在同一家企业：本地记住，线索池标「已汇入」。
// create / invalid 不算：create 尚未导入，invalid 是数据问题。
const alreadyInLibrary = new Set(['enrich', 'unchanged', 'conflict', 'forbidden'])

export function previewImportMarks(items: readonly PreviewItem[]): ImportMarkItem[] {
  return items
    .filter((item) => alreadyInLibrary.has(item.disposition))
    .map((item) => ({ candidateId: item.candidateId, leadId: item.matchLeadId, disposition: item.disposition }))
}

export function commitImportMarks(items: readonly CommitItem[]): ImportMarkItem[] {
  return items
    .filter((item) => item.leadId !== null)
    .map((item) => ({ candidateId: item.candidateId, leadId: item.leadId, disposition: item.disposition }))
}

// 导入标记：candidate_id 不挂外键，候选被清除后标记仍保留（id 是 UUID，不会误伤新候选）。
// 主键是 (owner_user_id, candidate_id)：单列主键时，B 账号对同一候选的标记会经 ON CONFLICT
// 直接覆盖 A 的，而「已汇入」说的是导入到各自的线上客户库，本就该各记各的。
export class ImportMarkRepository {
  constructor(
    private readonly database: DesktopDatabase,
    private readonly now: () => Date = () => new Date(),
  ) {}

  markImported(owner: string, items: readonly ImportMarkItem[]): void {
    if (items.length === 0) return
    const timestamp = this.now().toISOString()
    this.database.transaction(() => {
      const statement = this.database.raw.prepare(`
        INSERT INTO import_marks(owner_user_id, candidate_id, lead_id, disposition, marked_at)
        VALUES (?, ?, ?, ?, ?)
        ON CONFLICT(owner_user_id, candidate_id) DO UPDATE SET
          lead_id = COALESCE(excluded.lead_id, import_marks.lead_id),
          disposition = excluded.disposition,
          marked_at = excluded.marked_at
      `)
      for (const item of items) {
        statement.run(owner, item.candidateId, item.leadId ?? null, item.disposition, timestamp)
      }
    })
  }

  listImportedCandidateIds(owner: string): ReadonlySet<string> {
    const rows = this.database.raw.prepare('SELECT candidate_id FROM import_marks WHERE owner_user_id = ?')
      .all(owner) as unknown as Array<{ candidate_id: string }>
    return new Set(rows.map((row) => row.candidate_id))
  }
}
