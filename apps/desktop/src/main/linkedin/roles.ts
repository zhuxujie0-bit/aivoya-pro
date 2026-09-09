/**
 * 目标决策人岗位关键词。
 *
 * 来自铭哥定的分销/出海获客口径：在公司领英 People 页里，只有这些职能才是能拍板采购的
 * 决策人。命中判据是「职位文本包含任一关键词」（大小写不敏感），因为领英职位五花八门
 * （"Senior Buyer"、"Head of Purchasing"、"Sales Manager, EMEA"），精确相等会漏掉绝大多数。
 *
 * 顺序即优先级：Branch Manager（分店经理）对分销公司最关键，排在最前，命中多个时用它排序。
 */
export interface TargetRole {
  /** 匹配用的关键词（小写）。 */
  readonly keyword: string
  /** 展示用标签。 */
  readonly label: string
  /** 数值越小优先级越高，用于同一人命中多个角色时取最高优先级。 */
  readonly priority: number
}

export const TARGET_ROLES: readonly TargetRole[] = [
  { keyword: 'branch manager', label: 'Branch Manager', priority: 0 },
  { keyword: '分店经理', label: '分店经理', priority: 0 },
  { keyword: 'purchasing', label: 'Purchasing', priority: 1 },
  { keyword: '采购', label: '采购', priority: 1 },
  { keyword: 'buyer', label: 'Buyer', priority: 2 },
  { keyword: '买手', label: '买手', priority: 2 },
  { keyword: 'product sourcing', label: 'Product Sourcing', priority: 3 },
  { keyword: 'sourcing', label: 'Sourcing', priority: 3 },
  { keyword: 'sales manager', label: 'Sales Manager', priority: 4 },
] as const

/**
 * 职位是否命中目标角色。返回命中的最高优先级角色（无命中返回 undefined）。
 *
 * 只做包含匹配、不做词边界：领英职位里 "Purchasing" 常和别的词粘在一起
 * （"Purchasing & Logistics"），要的是「含采购职能」，不是「等于某个词」。
 */
export function matchTargetRole(title: string | null | undefined): TargetRole | undefined {
  const text = (title ?? '').toLowerCase()
  if (!text.trim()) return undefined
  let best: TargetRole | undefined
  for (const role of TARGET_ROLES) {
    if (!text.includes(role.keyword)) continue
    if (!best || role.priority < best.priority) best = role
  }
  return best
}
