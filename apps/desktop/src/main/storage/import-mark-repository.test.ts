import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type {
  LeadImportCommitResponse,
  LeadImportDisposition,
  LeadImportPreviewResponse,
} from '@aivoya/contracts/lead-import'
import type { TaskDraft } from '@aivoya/contracts'
import { afterEach, describe, expect, it } from 'vitest'
import { openDesktopDatabase, type DesktopDatabase } from './database.js'
import { CandidateRepository } from './candidate-repository.js'
import { committedRemovalIds } from './import-batch.js'
import {
  commitImportMarks,
  ImportMarkRepository,
  previewImportMarks,
} from './import-mark-repository.js'
import { TaskRepository } from './task-repository.js'

const id = (n: number) => `20000000-0000-4000-8000-00000000000${n}`

// 导入标记按登录账号隔离：「已汇入」说的是导入到各自的线上客户库，本就该各记各的。
const owner = '90000000-0000-4000-8000-00000000000a'
const otherOwner = '90000000-0000-4000-8000-00000000000b'

const draft: TaskDraft = {
  originalInput: '汽车冲压件',
  companyRoles: ['buyer'],
  exclusions: [],
  location: { mode: 'global' },
  targetCount: 50,
  channels: ['google_search'],
  images: [],
  confirmedFields: ['company_roles', 'market', 'target_count', 'channels'],
}

type PreviewItem = LeadImportPreviewResponse['items'][number]
type CommitItem = LeadImportCommitResponse['items'][number]

function previewItem(candidateId: string, disposition: LeadImportDisposition, matchLeadId: string | null = null): PreviewItem {
  return { candidateId, disposition, matchLeadId, conflicts: [], errors: [] }
}

function commitItem(candidateId: string, disposition: LeadImportDisposition, leadId: string | null): CommitItem {
  return { candidateId, disposition, leadId, webUrl: null, errors: [] }
}

describe('previewImportMarks', () => {
  it('只记录线上已存在的 disposition，create/invalid 不记', () => {
    const marks = previewImportMarks([
      previewItem(id(1), 'create'),
      previewItem(id(2), 'enrich', id(9)),
      previewItem(id(3), 'unchanged', id(9)),
      previewItem(id(4), 'conflict', id(9)),
      previewItem(id(5), 'invalid'),
      previewItem(id(6), 'forbidden', id(9)),
    ])
    expect(marks).toEqual([
      { candidateId: id(2), leadId: id(9), disposition: 'enrich' },
      { candidateId: id(3), leadId: id(9), disposition: 'unchanged' },
      { candidateId: id(4), leadId: id(9), disposition: 'conflict' },
      { candidateId: id(6), leadId: id(9), disposition: 'forbidden' },
    ])
  })
})

describe('commitImportMarks', () => {
  it('只记录拿到 leadId 的条目', () => {
    const marks = commitImportMarks([
      commitItem(id(1), 'create', id(9)),
      commitItem(id(2), 'invalid', null),
      commitItem(id(3), 'enrich', id(8)),
    ])
    expect(marks).toEqual([
      { candidateId: id(1), leadId: id(9), disposition: 'create' },
      { candidateId: id(3), leadId: id(8), disposition: 'enrich' },
    ])
  })
})

describe('ImportMarkRepository', () => {
  let database: DesktopDatabase | undefined
  afterEach(() => database?.close())

  it('persists marks across reopen and keeps lead_id when a later mark has none', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'aivoya-import-marks-'))
    const path = join(directory, 'desktop.sqlite')
    database = openDesktopDatabase(path)
    const marks = new ImportMarkRepository(database)

    expect(marks.listImportedCandidateIds(owner)).toEqual(new Set())
    marks.markImported(owner, [
      { candidateId: id(1), leadId: id(9), disposition: 'enrich' },
      { candidateId: id(2), disposition: 'unchanged' },
    ])
    expect(marks.listImportedCandidateIds(owner)).toEqual(new Set([id(1), id(2)]))

    // 重复标记不丢已知的 leadId，只更新 disposition。
    marks.markImported(owner, [{ candidateId: id(1), disposition: 'forbidden' }])
    const row = database.raw.prepare('SELECT lead_id, disposition FROM import_marks WHERE candidate_id = ?')
      .get(id(1)) as { lead_id: string; disposition: string }
    expect(row).toEqual({ lead_id: id(9), disposition: 'forbidden' })

    database.close()
    database = openDesktopDatabase(path)
    expect(new ImportMarkRepository(database).listImportedCandidateIds(owner)).toEqual(new Set([id(1), id(2)]))
  })

  it('ignores empty batches', () => {
    database = openDesktopDatabase(':memory:')
    const marks = new ImportMarkRepository(database)
    marks.markImported(owner, [])
    expect(marks.listImportedCandidateIds(owner)).toEqual(new Set())
  })

  // 主键此前是单列 candidate_id：B 对同一候选的标记会经 ON CONFLICT 直接覆盖 A 的。
  // candidateId 现在带 owner 盐所以实际不会撞，但正确性不能靠这个巧合。
  it('keeps each account marks separate for the same candidate id', () => {
    database = openDesktopDatabase(':memory:')
    const marks = new ImportMarkRepository(database)
    marks.markImported(owner, [{ candidateId: id(1), leadId: id(9), disposition: 'enrich' }])
    marks.markImported(otherOwner, [{ candidateId: id(1), leadId: id(8), disposition: 'unchanged' }])

    expect(marks.listImportedCandidateIds(owner)).toEqual(new Set([id(1)]))
    expect(marks.listImportedCandidateIds(otherOwner)).toEqual(new Set([id(1)]))
    expect(database.raw.prepare('SELECT lead_id FROM import_marks WHERE owner_user_id = ? AND candidate_id = ?')
      .get(owner, id(1))).toEqual({ lead_id: id(9) })
    expect(database.raw.prepare('SELECT lead_id FROM import_marks WHERE owner_user_id = ? AND candidate_id = ?')
      .get(otherOwner, id(1))).toEqual({ lead_id: id(8) })
  })
})

// commit 成功后的本地清理（对应 ipc.ts leadsCommit 处理器）：成功的连同被
// dedupeForImport 合并掉的同域候选一起从线索池删掉，failed 的保留供重试。
describe('commit cleanup', () => {
  let database: DesktopDatabase | undefined
  afterEach(() => database?.close())

  it('removes committed and same-domain candidates, keeps failed ones', () => {
    database = openDesktopDatabase(':memory:')
    const task = new TaskRepository(database).createDraft(draft, owner)
    const candidates = new CandidateRepository(database)
    const seed = (candidateId: string, displayName: string, primaryDomain?: string) => {
      candidates.upsertSourceCandidate(task.id, {
        candidateId,
        displayName,
        companyRoles: ['buyer'],
        ...(primaryDomain ? { primaryDomain } : {}),
        contacts: [{ kind: 'email', value: `sales@${primaryDomain ?? 'nodomain.test'}`, normalizedValue: `sales@${primaryDomain ?? 'nodomain.test'}` }],
        externalIdentities: [],
        sources: [],
        evidence: [],
        confidence: 0.8,
      })
    }
    // id1：commit 成功；id2：同可注册域的门店级候选（发出前被合并进 id1）；id3：commit 失败；id4：无域名的成功项。
    seed(id(1), 'Example Stamping', 'example.com')
    seed(id(2), 'Example Stamping 门店', 'shop.example.com')
    seed(id(3), 'Other Metals', 'other-metals.org')
    seed(id(4), 'No Domain Co')

    const items = [
      commitItem(id(1), 'create', id(9)),
      commitItem(id(3), 'invalid', null),
      commitItem(id(4), 'create', id(8)),
    ]
    new ImportMarkRepository(database).markImported(owner, commitImportMarks(items))

    const committedIds = items.filter((item) => item.leadId !== null).map((item) => item.candidateId)
    const removal = committedRemovalIds(candidates.listAll(owner), committedIds)
    expect(removal).toEqual(new Set([id(1), id(2), id(4)]))
    for (const candidateId of removal) candidates.remove(candidateId)

    // failed 的 id3 留在池里；被删候选的关联表记录也一并清掉，只剩 id3 的。
    expect(candidates.listAll(owner).map(({ candidate }) => candidate.candidateId)).toEqual([id(3)])
    expect(database.raw.prepare('SELECT candidate_id FROM candidate_contacts').all())
      .toEqual([{ candidate_id: id(3) }])
    // import_marks 不因候选删除而消失。
    expect(new ImportMarkRepository(database).listImportedCandidateIds(owner)).toEqual(new Set([id(1), id(4)]))
  })
})
