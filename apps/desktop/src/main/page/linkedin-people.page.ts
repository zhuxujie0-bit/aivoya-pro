import type { PageHelpers } from './common.js'
import type { PageDocument, PageElement } from './dom-types.js'
import type { PageScript } from './injectable.js'

/**
 * 公司领英 People 页的人员卡片提取。
 *
 * 用途：线索已带 LinkedIn 公司主页链接 → 进 `/company/{slug}/people/` → 读出员工姓名+职位，
 * 供 Node 侧按目标岗位筛决策人、再推导邮箱（见 linkedin/roles.ts、linkedin/email-derivation.ts）。
 *
 * 只读：绝不点关注/加好友/发消息。此脚本只 querySelector 读取，不触发任何写操作。
 *
 * 登录态判定同时带回来：未登录时 LinkedIn 给 authwall/登录表单而不是员工列表，
 * Node 侧要据此提示用户「先在浏览器里登录领英」，而不是把空列表当成「这家没人」。
 *
 * 会被注入页面执行，只能用 document / helpers / 局部声明（见 injectable.ts）。
 */
export interface LinkedInPerson {
  readonly name: string
  readonly title: string
  readonly profileUrl?: string
}

export interface LinkedInPeopleResult {
  readonly url: string
  readonly loggedIn: boolean
  readonly challenge: boolean
  readonly people: readonly LinkedInPerson[]
  readonly diagnostics: { readonly cards: number, readonly withName: number, readonly selector: string | null }
}

export function snapshotLinkedInPeople(document: PageDocument, helpers: PageHelpers): LinkedInPeopleResult {
  const url = document.location.href
  const bodyText = helpers.pageText(document).toLowerCase()

  // 未登录：authwall / 登录 / 注册表单，或 URL 落在 authwall/login/signup。
  const authwall = Boolean(
    document.querySelector('.authwall, form.login__form, input#session_key, [data-id="sign-in-form"], .join-form, .guest-homepage'),
  ) || /\/(authwall|login|signup|checkpoint\/lg)/u.test(url)
  // 已登录：顶栏「我」头像 / Feed 主链接。
  const meNav = Boolean(
    document.querySelector('.global-nav__me, img.global-nav__me-photo, a.global-nav__primary-link[href*="/feed"], [data-control-name="identity_welcome_message"]'),
  )
  // 安全挑战 / 验证码：拿不到数据但也不是「没登录」，要单独提示。
  const challenge = Boolean(document.querySelector('[data-security-challenge], [id*="captcha" i], #challenge'))
    || /security verification|quick security check|let'?s do a quick|captcha|安全验证|请完成验证/u.test(bodyText)

  // 人员卡片容器：LinkedIn 的类名会变，按已知选择器依次尝试，用第一个命中。
  const containerSelectors = [
    'li.org-people-profile-card',
    '.org-people-profile-card',
    'li.grid-list__item',
    '.artdeco-entity-lockup',
  ]
  let cards: PageElement[] = []
  let usedSelector: string | null = null
  for (const selector of containerSelectors) {
    const found = [...document.querySelectorAll(selector)]
    if (found.length > 0) { cards = found; usedSelector = selector; break }
  }
  // 兜底：没有已知容器，就用所有指向个人主页的锚点去重当卡片。
  if (cards.length === 0) {
    const seen = new Set<string>()
    const anchors: PageElement[] = []
    for (const anchor of document.querySelectorAll('a[href*="/in/"]')) {
      const key = (anchor.href ?? '').split('?')[0] ?? ''
      if (!key || seen.has(key)) continue
      seen.add(key)
      anchors.push(anchor.closest('li') ?? anchor.parentElement ?? anchor)
    }
    if (anchors.length > 0) { cards = anchors; usedSelector = 'a[href*="/in/"]' }
  }

  const nameSelectors = '.org-people-profile-card__profile-title, .artdeco-entity-lockup__title, .entity-result__title-text, .lt-line-clamp--single-line'
  const titleSelectors = '.org-people-profile-card__profile-info, .artdeco-entity-lockup__subtitle, .entity-result__primary-subtitle, .t-14.t-black--light'

  const firstText = (card: PageElement, selectors: string): string => {
    for (const node of card.querySelectorAll(selectors)) {
      const text = helpers.elementText(node).replace(/\s+/gu, ' ').trim()
      if (text) return text
    }
    return ''
  }

  const cleanProfileUrl = (raw: string | undefined): string | undefined => {
    if (!raw) return undefined
    try {
      const parsed = new URL(raw)
      if (parsed.hostname.replace(/^www\./u, '') !== 'linkedin.com') return undefined
      if (!/^\/in\//u.test(parsed.pathname)) return undefined
      return `https://www.linkedin.com${parsed.pathname.replace(/\/$/u, '')}/`
    } catch { return undefined }
  }

  const people: LinkedInPerson[] = []
  const seenNames = new Set<string>()
  for (const card of cards) {
    if (people.length >= 200) break
    const anchor = card.querySelector('a[href*="/in/"]')
    const profileUrl = cleanProfileUrl(anchor?.href)
    let name = firstText(card, nameSelectors)
    // 名称退化：卡片没有已知标题类名时，用个人主页锚点自己的文本。
    if (!name && anchor) name = helpers.elementText(anchor).split(/[\r\n]+/u)[0]?.trim() ?? ''
    name = name.replace(/\s+/gu, ' ').trim()
    // "LinkedIn Member" 是圈外不可见联系人，没有真实姓名，跳过。
    if (!name || /^linkedin member$/iu.test(name) || /^领英会员$/u.test(name)) continue
    const dedupeKey = `${name}::${profileUrl ?? ''}`.toLowerCase()
    if (seenNames.has(dedupeKey)) continue
    seenNames.add(dedupeKey)
    const title = firstText(card, titleSelectors)
    people.push({ name, title, ...(profileUrl ? { profileUrl } : {}) })
  }

  const loggedIn = meNav || (!authwall && people.length > 0)
  return {
    url,
    loggedIn,
    challenge,
    people,
    diagnostics: { cards: cards.length, withName: people.length, selector: usedSelector },
  }
}

export const linkedInPeopleScript: PageScript<LinkedInPeopleResult> = { entry: snapshotLinkedInPeople }
