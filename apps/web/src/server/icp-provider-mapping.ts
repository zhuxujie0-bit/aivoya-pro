import { isIcpBuyerRole, type IcpBuyerRole } from "../lib/search-leads/icp-vocabulary"

/**
 * 内部 ICP 词表 → 供应商词汇。
 *
 * 这是 Apollo 私有词汇**唯一**应该出现的地方。浏览器只发我们自己的枚举
 * （见 `lib/search-leads/icp-vocabulary.ts`），到了这一层才翻译成
 * `person_titles` / `person_seniorities` / 部门这些 Apollo 认识的字符串。
 *
 * 将来接第二家供应商，就在这里再加一张表，前端和数据库一个字都不用动。
 */

export interface ProviderBuyerVocabulary {
  readonly personTitles: readonly string[]
  readonly seniorities: readonly string[]
  readonly departments: readonly string[]
}

const APOLLO_BY_ROLE: Readonly<Record<IcpBuyerRole, ProviderBuyerVocabulary>> = {
  procurement: {
    personTitles: ["Purchasing Manager", "Procurement Manager", "Head of Purchasing"],
    seniorities: ["manager", "head", "director"],
    departments: ["purchasing", "supply_chain"],
  },
  owner: {
    personTitles: ["Owner", "Founder", "President", "Managing Director"],
    seniorities: ["owner", "founder", "c_suite"],
    departments: [],
  },
  operations: {
    personTitles: ["Operations Manager", "Plant Manager", "Production Manager"],
    seniorities: ["manager", "head", "director"],
    departments: ["operations"],
  },
  engineering: {
    personTitles: ["Engineering Manager", "Design Engineer", "R&D Manager"],
    seniorities: ["manager", "head", "director"],
    departments: ["engineering"],
  },
  decision_maker: {
    personTitles: ["Head of Purchasing", "Procurement Director", "General Manager"],
    seniorities: ["head", "director", "vp", "c_suite"],
    departments: [],
  },
}

/** 拿不到已知角色时返回 undefined——绝不猜一个角色出来替用户做决定。 */
export function apolloBuyerVocabulary(role: unknown): ProviderBuyerVocabulary | undefined {
  return isIcpBuyerRole(role) ? APOLLO_BY_ROLE[role] : undefined
}
