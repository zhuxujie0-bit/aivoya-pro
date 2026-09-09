import { deriveEmails, normalizeDomain } from './email-derivation.js'
import { matchTargetRole } from './roles.js'
import type { EmailStatus } from './email-verify.js'
import type { LinkedInPerson } from '../page/linkedin-people.page.js'
import type { DecisionMakerInput } from '../storage/decision-maker-repository.js'

/**
 * 领英决策人挖掘的纯逻辑：候选是否可挖、People 名单如何筛成决策人并推导邮箱。
 *
 * 浏览器导航/抓取由 IPC 层驱动（getBrowser().linkedinPeople）；本文件不碰浏览器，
 * 只做「输入 → 结果」的纯变换，可单测。
 */

/** 一个可挖掘目标：某候选 + 它的公司 People 页 URL + 用于推导邮箱的可发件域。 */
export interface MineTarget {
  readonly candidateId: string
  readonly peopleUrl: string
  readonly domain: string
}

/** 候选身上挖掘要用到的最小字段（避免和候选完整类型耦合）。 */
export interface MineableCandidate {
  readonly candidateId: string
  readonly primaryDomain?: string
  readonly websiteUrl?: string
  readonly contacts: readonly { readonly kind: string, readonly value: string }[]
}

/** 把公司领英链接规整成 People 页 URL；不是 linkedin 公司页则返回 undefined。 */
export function companyPeopleUrl(linkedinUrl: string): string | undefined {
  let parsed: URL
  try { parsed = new URL(linkedinUrl) } catch { return undefined }
  if (parsed.protocol !== 'https:') return undefined
  if (parsed.hostname.replace(/^www\./u, '') !== 'linkedin.com') return undefined
  // 只认公司页：/company/{slug}[/...]。个人页 /in/ 没有 People 名单，挖不了。
  const match = /^\/company\/([^/]+)/u.exec(parsed.pathname)
  if (!match) return undefined
  return `https://www.linkedin.com/company/${match[1]}/people/`
}

/** 候选是否可挖掘：既要有公司领英链接，又要有可发件域（推导邮箱要用）。 */
export function mineTargetFor(candidate: MineableCandidate): MineTarget | undefined {
  const linkedinContact = candidate.contacts.find(
    ({ kind, value }) => kind === 'linkedin' && companyPeopleUrl(value),
  )
  if (!linkedinContact) return undefined
  const peopleUrl = companyPeopleUrl(linkedinContact.value)
  if (!peopleUrl) return undefined
  const domain = normalizeDomain(candidate.primaryDomain ?? candidate.websiteUrl ?? '')
  if (!domain) return undefined
  return { candidateId: candidate.candidateId, peopleUrl, domain }
}

/**
 * People 名单 → 命中目标岗位的决策人 + 推测邮箱。
 *
 * 只保留 matchTargetRole 命中的人（采购/买手/Sourcing/Sales Manager/分店经理）；
 * 每人按 first.last@ / first@ / last.first@ 推导邮箱，初始状态 unknown（未验证）。
 * 姓名推不出邮箱的仍保留，让用户至少看到「这家有个采购负责人叫 X」。
 */
export function buildDecisionMakers(
  candidateId: string,
  people: readonly LinkedInPerson[],
  domain: string,
): readonly DecisionMakerInput[] {
  const makers: DecisionMakerInput[] = []
  for (const person of people) {
    const role = matchTargetRole(person.title)
    if (!role) continue
    makers.push({
      candidateId,
      name: person.name,
      title: person.title,
      roleLabel: role.label,
      ...(person.profileUrl ? { linkedinProfileUrl: person.profileUrl } : {}),
      emails: deriveEmails(person.name, domain).map((address) => ({ address, status: 'unknown' as const })),
      derivedFromDomain: domain,
    })
  }
  return makers
}

/** 用验证结果（address → 状态）改写决策人邮箱状态；map 里没有的地址保持 unknown。 */
export function attachEmailStatuses(
  makers: readonly DecisionMakerInput[],
  statuses: ReadonlyMap<string, EmailStatus>,
): readonly DecisionMakerInput[] {
  return makers.map((maker) => ({
    ...maker,
    emails: maker.emails.map((email) => {
      const status = statuses.get(email.address)
      return status ? { ...email, status } : email
    }),
  }))
}

/** 收集一批决策人里的全部邮箱地址（去重），供批量验证用。 */
export function collectEmailAddresses(makers: readonly DecisionMakerInput[]): readonly string[] {
  return [...new Set(makers.flatMap((maker) => maker.emails.map((email) => email.address)))]
}
