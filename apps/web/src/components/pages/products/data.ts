/**
 * 产品资料库页面私有数据（products.md）。
 * 产品主数据口径来自 @/data/mock（design.md §10），此处仅补充七维明细与知识条目。
 */
import type { EvidenceItem } from '@/components/shared'
import type { BuyerRole, BuyerRoleKey } from '@/lib/audience/buyer-roles'

/* ============================== 七维定义 ============================== */

export type DimensionKey =
  | 'facts' | 'advantages' | 'benefits' | 'roles' | 'scenarios' | 'limits' | 'credibility'

export interface DimensionDef {
  key: DimensionKey
  label: string
}

/** 七维知识结构（products.md B1） */
export const DIMENSIONS: readonly DimensionDef[] = [
  { key: 'facts', label: '事实证据' },
  { key: 'advantages', label: '能力优势' },
  { key: 'benefits', label: '客户收益' },
  { key: 'roles', label: '适用角色' },
  { key: 'scenarios', label: '应用场景' },
  { key: 'limits', label: '限制条件' },
  { key: 'credibility', label: '可信度' },
] as const

/**
 * 界面上呈现的维度：与雷达图一一对应的六维。
 *
 * 「事实证据」仍然入库、仍然驱动产品简介，但不作为第七个并列维度展示——它和另外六个
 * 不是同类：六维是对产品的评价，事实证据是评价的原料。并排列出来会让读者以为雷达图
 * 少画了一根轴。
 */
export const VISIBLE_DIMENSIONS: readonly DimensionDef[] = DIMENSIONS.filter(({ key }) => key !== 'facts')

/* ============================== 知识条目 ============================== */

export interface KnowledgeEntry {
  id: string
  /** 条目可溯源证据（EvidenceChip Popover 内容） */
  evidence: readonly EvidenceItem[]
  /** 置信度徽章数值 */
  confidence: number
  title: string
  body: string
  /** 编辑态标记：人工修订 */
  revised?: boolean
}

/* ============================== 价值主张生成器（products.md B3 原文） ============================== */

/* 角色词表已收敛到 @/lib/audience/buyer-roles，此处只做转发以免改动现有 import 面。 */
export type RoleKey = BuyerRoleKey
export type RoleOption = BuyerRole

export interface ValueProp {
  roleKey: RoleKey
  roleLabel: string
  title: string
  body: string
  evidence: readonly EvidenceItem[]
}
