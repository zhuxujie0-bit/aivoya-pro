import type { LeadCandidatePayload } from '@aivoya/contracts'
import { mergeCandidates } from '../automation/collection-orchestrator.js'
import { registrableDomain } from '../extraction/registrable-domain.js'

// 服务端 desktop_leads 上有部分唯一索引 (tenant_id, primary_domain) WHERE primary_domain IS NOT NULL——
// 一个域名只允许一条线索。而本地候选里同域重复是常态：
//   地图渠道收候选时 websiteUrl 还是 google.com/maps/place/…，primaryDomain 为空，
//   采集阶段的去重按域名比不出来；等富化解析出官网时，同一连锁的多家门店
//   （doitbest.com ×4、tractorsupply.com ×3）才暴露出同域。
//
// 预览接口只和**库里已有**的线索比对，不查本批内部冲突，于是 154 条全被判为 create，
// 提交到第二条同域就撞唯一索引 → 整批 500 回滚。
// 这里在发出前按可注册域合并，保证批次内不含同域重复。
export function dedupeForImport(
  candidates: readonly LeadCandidatePayload[],
): { readonly candidates: LeadCandidatePayload[]; readonly merged: number } {
  const byDomain = new Map<string, LeadCandidatePayload>()
  const withoutDomain: LeadCandidatePayload[] = []
  let merged = 0

  for (const candidate of candidates) {
    const domain = candidate.primaryDomain ? registrableDomain(candidate.primaryDomain) : undefined
    if (!domain) {
      withoutDomain.push(candidate)
      continue
    }
    const existing = byDomain.get(domain)
    if (!existing) {
      byDomain.set(domain, candidate)
      continue
    }
    // 保留联系方式更全的一条作为主体，另一条并入——避免丢掉门店级的电话/邮箱。
    const [primary, secondary] = existing.contacts.length >= candidate.contacts.length
      ? [existing, candidate]
      : [candidate, existing]
    byDomain.set(domain, capToContractLimits(mergeCandidates(primary, secondary)))
    merged += 1
  }

  return { candidates: [...byDomain.values(), ...withoutDomain], merged }
}

/**
 * 合并会把两条候选的联系方式/证据/来源直接拼起来，但契约对这些数组有上限
 * （contacts 100 / evidence 200 / sources 100）。超了之后 preload 的 zod 解析会抛错，
 * 渲染层只显示「读取线索失败，请重试」——真实原因（Too big: contacts）完全看不到。
 * 真实案例：连锁门店同域合并后 contacts 超过 100，整个导入流程打不开。
 */
function capToContractLimits(candidate: LeadCandidatePayload): LeadCandidatePayload {
  return {
    ...candidate,
    // 上限取自 packages/contracts 的 LeadCandidatePayloadSchema，改那边要同步这里
    contacts: candidate.contacts.slice(0, 100),
    evidence: candidate.evidence.slice(-200),
    sources: candidate.sources.slice(0, 100),
    externalIdentities: candidate.externalIdentities.slice(0, 20),
  }
}

// commit 成功后的本地清理范围：成功条目本身 + 本地同可注册域的其它候选。
// 发出前 dedupeForImport 已把同域候选合并进主体，门店级候选的数据随主体进了线上库，
// 不一起删掉的话线索池里还会剩下它们。
export function committedRemovalIds(
  stored: readonly { candidate: LeadCandidatePayload }[],
  committedCandidateIds: readonly string[],
): Set<string> {
  const committed = new Set(committedCandidateIds)
  const domains = new Set<string>()
  for (const { candidate } of stored) {
    if (committed.has(candidate.candidateId) && candidate.primaryDomain) {
      domains.add(registrableDomain(candidate.primaryDomain))
    }
  }
  return new Set(stored
    .filter(({ candidate }) => committed.has(candidate.candidateId)
      || (candidate.primaryDomain !== undefined && domains.has(registrableDomain(candidate.primaryDomain))))
    .map(({ candidate }) => candidate.candidateId))
}
