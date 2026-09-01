/**
 * 桌面导入线索归属（docs/handoff/2026-09-01-desktop-import-lead-ownership.md）。
 *
 * 覆盖交接文档的边界语义：
 *  - 一条 desktop lead 出现在多个导入批次 → 取最早批次的导入者（谁先导进来算谁的）；
 *  - committed_lead_id 为 NULL（预览未提交/提交失败）→ 无归属，跳过；
 *  - 导入者没有 WorkspaceMember 记录 → 归属保持空、同步照常（upsertLead 接受 undefined）；
 *  - 30 秒轮询重同步不得覆盖手动改派 → upsertLead 只在既有归属为空时补写。
 */
import { describe, expect, it } from "vitest"

import { pickEarliestImporters } from "./desktop-lead-syncer"
import { createInMemorySearchLeadsRepository } from "./search-leads-api"

const batch = (createdById: string, createdAt: string) => ({ createdById, createdAt: new Date(createdAt) })

describe("pickEarliestImporters", () => {
  it("同一线索出现在多个批次时取最早批次的导入者", () => {
    const map = pickEarliestImporters([
      { committedLeadId: "dl-1", batch: batch("user-late", "2026-09-01T10:00:00Z") },
      { committedLeadId: "dl-1", batch: batch("user-early", "2026-08-30T08:00:00Z") },
      { committedLeadId: "dl-2", batch: batch("user-late", "2026-09-01T10:00:00Z") },
    ])
    expect(map.get("dl-1")).toBe("user-early")
    expect(map.get("dl-2")).toBe("user-late")
  })

  it("committedLeadId 为 NULL 的条目（预览未提交/失败）不产生归属", () => {
    const map = pickEarliestImporters([
      { committedLeadId: null, batch: batch("user-a", "2026-08-30T08:00:00Z") },
    ])
    expect(map.size).toBe(0)
  })
})

describe("upsertLead 归属语义（in-memory 与 Prisma 实现同约定）", () => {
  const baseLead = (ownerMemberId?: string) => ({
    companyId: "company-1",
    contactId: undefined,
    stage: "new",
    sourceIds: ["desktop:dl-1"],
    evidenceIds: ["evidence-desktop-dl-1"],
    scores: { credibility: 80, maturity: 0, priority: 0, reasons: ["桌面采集"] },
    verificationStatus: "unknown" as const,
    ownerMemberId,
  })

  it("导入者没有 WorkspaceMember 记录时（undefined）不写归属、正常同步", async () => {
    const repo = createInMemorySearchLeadsRepository()
    const { lead, duplicate } = await repo.upsertLead(baseLead(undefined))
    expect(duplicate).toBe(false)
    expect(lead.ownerMemberId).toBeUndefined()
  })

  it("新建时写入归属；重同步不同归属时保留原归属（不覆盖）", async () => {
    const repo = createInMemorySearchLeadsRepository()
    const first = await repo.upsertLead(baseLead("member-importer"))
    expect(first.lead.ownerMemberId).toBe("member-importer")

    // 模拟手动改派后（或另一导入者）30 秒轮询重同步：归属必须保持
    const resync = await repo.upsertLead(baseLead("member-other"))
    expect(resync.duplicate).toBe(true)
    expect(resync.lead.ownerMemberId).toBe("member-importer")
  })

  it("既有归属为空时重同步可以补写", async () => {
    const repo = createInMemorySearchLeadsRepository()
    await repo.upsertLead(baseLead(undefined))
    const resync = await repo.upsertLead(baseLead("member-importer"))
    expect(resync.duplicate).toBe(true)
    expect(resync.lead.ownerMemberId).toBe("member-importer")
  })
})
