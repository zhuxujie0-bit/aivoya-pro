/**
 * ICP 词表：我们自己的枚举，不是供应商的。
 *
 * 起因：把中文查询拆成结构化检索条件这件事本身是对的，但之前拆出来的值
 * 直接就是 Apollo 的私有词汇——`'Purchasing Manager'`、`'manager'/'head'/'director'`、
 * `'purchasing'/'supply_chain'` 硬编码在浏览器里（`components/pages/search/data.ts`），
 * 服务端还另有一份 `APOLLO_DEFAULT_BUYER_TITLES`。同一个词表两份副本、没有共同定义，
 * 再加上界面的下拉和智能填充就是第三份，字段对不上只是时间问题。
 *
 * 而且落库的 `SearchJob.queryJson` 是裸 JSON，没有任何约束——前端发什么就存什么，
 * 于是供应商换一家、或者 Apollo 改一次词汇，历史数据就解释不了了。
 *
 * 所以这里定义**稳定的内部枚举**，向三个方向各做一次映射：
 *
 *   界面文案（`icpRoleLabelKey` → i18n 中英标签、下拉、智能填充）
 *   落库（存这里的枚举值，可校验、可筛选、可迁移）
 *   供应商（`server/icp-provider-mapping.ts`，Apollo 一套，将来别家另一套）
 *
 * 浏览器只认识这里的词。Apollo 的词汇只出现在服务端的映射表里。
 */

// 服务端也要 import 这个模块，用相对路径而不是 @/ 别名——服务端那条编译路径没有别名。
import type { TranslationKey } from '../../i18n/types'

/** 决策人角色。取值是我们自己的，换供应商不用改。 */
export const ICP_BUYER_ROLES = [
  'procurement',
  'owner',
  'operations',
  'engineering',
  'decision_maker',
] as const

export type IcpBuyerRole = (typeof ICP_BUYER_ROLES)[number]

const ROLE_LABEL_KEY: Readonly<Record<IcpBuyerRole, TranslationKey>> = {
  procurement: 'search.icpRole.procurement',
  owner: 'search.icpRole.owner',
  operations: 'search.icpRole.operations',
  engineering: 'search.icpRole.engineering',
  decision_maker: 'search.icpRole.decisionMaker',
}

/** 界面展示用的文案键。下拉、智能填充、策略卡都读它，不要直接显示枚举值。 */
export function icpRoleLabelKey(role: IcpBuyerRole): TranslationKey {
  return ROLE_LABEL_KEY[role]
}

export function isIcpBuyerRole(value: unknown): value is IcpBuyerRole {
  return typeof value === 'string' && (ICP_BUYER_ROLES as readonly string[]).includes(value)
}

/**
 * 页面上那套人读的角色说法（`inferRole` 的产物）→ 内部枚举。
 * 这一层存在是因为策略卡的 role 字段早于词表，短期内两者并存。
 */
export function icpRoleFromDisplayRole(displayRole: string): IcpBuyerRole | undefined {
  if (displayRole === 'Purchasing / Procurement') return 'procurement'
  if (displayRole === 'Owner / Founder') return 'owner'
  if (displayRole === 'Operations Manager') return 'operations'
  return undefined
}
