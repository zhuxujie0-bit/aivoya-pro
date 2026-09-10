/**
 * 同站待爬清单。
 *
 * 富化只打开搜索命中的那一个 URL 是不够的：命中的经常是商品详情页
 * （samstores.com/product-palone-mws-035-… 是真实案例），而邮箱、电话、社媒
 * 绝大多数只在首页页脚或联系页。此前只顺着当前页里匹配 contact/about 的链接走，
 * 商品页页脚没有这类链接时就一条都抓不到——那家站明明首页全都有。
 *
 * 三条策略，按命中率排序：
 *   1. 站点首页（权重 200）——最稳，且顺带把首页页脚的联系链接带出来
 *   2. 命中页在非 www 子域时，再加主域首页（权重 150）——shop./store./us. 这类
 *      商店子域常常不放公司联系方式，主站才放
 *   3. 关键词匹配的同站链接（联系类 100 / 其它 50）
 */

// 多语种 + 常见变体。此前只有 contact|kontakt|about|unternehmen|company|
// locations|standorte|legal|impressum，漏掉了 support、imprint、contatti、
// contacto、nous-contacter 这些同样常见的写法，以及 privacy/terms——
// 那两类页面按法规通常必须写明公司实体、地址和一个可联系的邮箱。
const CONTACT_WORDS = 'contact|kontakt|contatti|contacto|contato|contactez|nous-contacter|iletisim|联系我们|聯絡|お問い合わせ|문의'
const SUPPORT_WORDS = 'support|customer-?service|customer-?care|help-?cent|get-in-touch|reach-us|enquir|inquir|客服|支持'
const ABOUT_WORDS = 'about|unternehmen|company|nosotros|chi-siamo|qui-sommes|locations|standorte|关于我们|公司简介'
const LEGAL_WORDS = 'legal|impressum|imprint|privacy|datenschutz|terms|mentions-legales|隐私|条款'

const priorityPattern = new RegExp(`${CONTACT_WORDS}|${SUPPORT_WORDS}|${ABOUT_WORDS}|${LEGAL_WORDS}`, 'iu')
const contactPattern = new RegExp(`${CONTACT_WORDS}|${SUPPORT_WORDS}`, 'iu')
// 法务/隐私页只当兜底：它们确实常含公司邮箱，但也常只有一个 privacy@ 地址，
// 优先级必须低于真正的联系页与关于页。
const legalPattern = new RegExp(LEGAL_WORDS, 'iu')

const MAX_PAGES = 6

export function prioritizedSameSiteLinks(
  originUrl: string,
  links: readonly { href: string; text: string }[],
): string[] {
  const origin = new URL(originUrl)
  if (origin.protocol !== 'https:') throw new Error('CRAWL_HTTPS_REQUIRED')
  const accepted = new Map<string, number>()
  const consider = (url: string, score: number) => {
    accepted.set(url, Math.max(score, accepted.get(url) ?? 0))
  }

  const root = `${origin.origin}/`
  if (root !== origin.toString()) consider(root, 200)
  // shop.example.com / us.example.com 这类商店子域常常不放公司联系方式，主站才放。
  const apex = apexOf(origin.hostname)
  if (apex && apex !== origin.hostname) consider(`https://${apex}/`, 150)

  for (const link of links) {
    try {
      const url = new URL(link.href, origin)
      if (url.protocol !== 'https:' || registrableProjection(url.hostname) !== registrableProjection(origin.hostname)) continue
      url.hash = ''
      // 查询串会让同一个联系页被当成多条（?lang=en&utm_source=…），白白吃掉页面预算。
      url.search = ''
      if (url.toString() === origin.toString()) continue
      const haystack = `${url.pathname} ${link.text}`
      if (!priorityPattern.test(haystack)) continue
      consider(url.toString(), contactPattern.test(haystack) ? 100 : legalPattern.test(haystack) ? 30 : 50)
    } catch { /* ignore malformed public links */ }
  }
  return [...accepted]
    .sort((left, right) => right[1] - left[1])
    .map(([url]) => url)
    .slice(0, MAX_PAGES)
}

/** 去掉最前面的子域标签，得到主域首页；已经是主域或只有两段时返回 undefined。 */
function apexOf(hostname: string): string | undefined {
  const labels = hostname.toLowerCase().split('.')
  if (labels.length <= 2) return undefined
  // www 已经由 root 覆盖，不必再加一条。
  if (labels[0] === 'www') return undefined
  // 两段后缀（co.uk / com.au / com.cn）要保留三段才是主域。
  const twoPartSuffix = /^(co|com|net|org|gov|edu|ac)\.[a-z]{2}$/u.test(labels.slice(-2).join('.'))
  const keep = twoPartSuffix ? 3 : 2
  return labels.length > keep ? labels.slice(-keep).join('.') : undefined
}

function registrableProjection(hostname: string): string {
  const labels = hostname.toLowerCase().split('.')
  return labels.slice(-2).join('.')
}
