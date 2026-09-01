/**
 * 买方角色：产品事实按接收者关注点改写时的受众标签。
 *
 * 这里是全站唯一来源。此前同一组概念在四处各自定义，条目数 4/4/3/2、叫法三种
 * （工程师 / 工程主管、采购 / 采购负责人 / 采购经理、渠道商 / 经销商），
 * 谁改了哪一处都不会波及其余，客户在不同页面看到不同措辞。
 *
 * 注意与 `@aivoya/contracts` 的 `BUYING_ROLES` 区分：那套是买方委员会的合规判定
 * （六档英文枚举，带证据链与 confidence，回答"谁是决策人"），本文件是内容生成的
 * 受众标签（回答"这段话写给谁看"）。两者粒度和用途都不同，不要互相替代。
 */

export type BuyerRoleKey = 'buyer' | 'engineer' | 'executive' | 'dealer'

export interface BuyerRole {
  readonly key: BuyerRoleKey
  /** 传给生成侧的值。后端把它直接拼进 prompt，所以是中文而非 key。 */
  readonly label: string
}

export const BUYER_ROLES: readonly BuyerRole[] = [
  { key: 'buyer', label: '采购负责人' },
  { key: 'engineer', label: '工程师' },
  { key: 'executive', label: '企业高管' },
  { key: 'dealer', label: '经销商' },
] as const

/**
 * 各场景开放哪些角色，是显式的产品判断，不是"四个地方都得一样"。
 *
 * 之前触达活动只有两项、内容生成只有三项，看起来像漏写，但冷触达的实际收件人
 * 就是采购与决策层，技术细节通常等对方回信后才展开。把这件事写成常量而不是
 * 让它散在组件里，是为了下次改动时能看见"这里为什么少一项"。
 */
export const VALUE_PROP_ROLE_KEYS: readonly BuyerRoleKey[] = ['buyer', 'engineer', 'executive', 'dealer']
export const CONTENT_GEN_ROLE_KEYS: readonly BuyerRoleKey[] = ['buyer', 'engineer', 'executive']
export const CAMPAIGN_ROLE_KEYS: readonly BuyerRoleKey[] = ['buyer', 'executive']

export function rolesFor(keys: readonly BuyerRoleKey[]): readonly BuyerRole[] {
  return BUYER_ROLES.filter((role) => keys.includes(role.key))
}

export function roleLabelsFor(keys: readonly BuyerRoleKey[]): readonly string[] {
  return rolesFor(keys).map((role) => role.label)
}

/**
 * 历史叫法 → 规范 key。
 *
 * 库里和用户已保存的模板中存着这些旧值，不能靠字符串替换一刀切：读到旧值要能
 * 解析，写出去一律用规范 label。
 */
const ROLE_ALIASES: Readonly<Record<string, BuyerRoleKey>> = {
  采购负责人: 'buyer',
  采购经理: 'buyer',
  采购工程师: 'buyer',
  采购: 'buyer',
  工程师: 'engineer',
  工程主管: 'engineer',
  技术负责人: 'engineer',
  企业高管: 'executive',
  高管: 'executive',
  经销商: 'dealer',
  渠道商: 'dealer',
  分销商: 'dealer',
}

/** 解析任意历史写法；无法识别时返回 null，由调用方决定回退，不猜。 */
export function resolveBuyerRole(value: string | null | undefined): BuyerRole | null {
  if (!value) return null
  const trimmed = value.trim()
  const byKey = BUYER_ROLES.find((role) => role.key === trimmed)
  if (byKey) return byKey
  const key = ROLE_ALIASES[trimmed]
  return key ? (BUYER_ROLES.find((role) => role.key === key) ?? null) : null
}

/** 把任意历史写法归一为规范 label；无法识别时原样返回，不丢用户数据。 */
export function normalizeBuyerRoleLabel(value: string): string {
  return resolveBuyerRole(value)?.label ?? value
}
