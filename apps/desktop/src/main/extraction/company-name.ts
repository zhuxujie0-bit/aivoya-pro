// 公司名的来源按可靠性从低到高：搜索结果锚文本 < 页面标题 < 官网 JSON-LD 的 Organization.name。
// 采集时只能拿到最低可靠性的那个，因此需要一个统一的“这名字是不是占位/导航残留”判断，
// 让后续更可靠的来源有权覆盖它。站内提取和 AI 清洗共用这里的规则。

// 导航栏、面包屑、页签标题会被当成公司名采进来。下面这批词全部取自真实库里的脏数据：
// 搜索引擎结果页顶部的类型标签（Web / News / Maps / Books / Images / Videos / Forums /
// Shopping / AI Mode）会被整排采成“企业”；地图和目录站的“Website”按钮会成为公司名
// （真实案例：显示名 "Website"，官网 chicago-tire-mccook.com）。
const placeholderNames = new RegExp(
  '^(?:'
  // 站内导航 / 页面标题
  + 'startseite|home|homepage|index|main|about|about\\s?us|über\\s?uns|uber\\s?uns'
  + '|company|unternehmen|contact|contact\\s?us|kontakt|impressum|imprint'
  + '|products?|produkte|services?|leistungen|news|blog|shop|wiki|wikipedia'
  // 搜索引擎结果页的类型标签栏
  + '|web|maps|images|videos|books|forums|shopping|flights|finance|ai\\s?mode'
  + '|all|more|tools|settings|search'
  // 链接按钮文字
  + '|website|web\\s?site|site|visit\\s?website|official\\s?site|link|menu'
  + '|login|log\\s?in|sign\\s?in|register|read\\s?more|learn\\s?more|click\\s?here'
  + '|untitled|new\\s?page|page\\s?not\\s?found'
  // 中文
  + '|首页|主页|关于我们|关于|联系我们|联系方式|产品中心|新闻中心|公司简介'
  + '|网站|官网|官方网站|网页|图片|视频|地图|购物|更多|详情|登录|注册|搜索'
  + ')$',
  'iu',
)

// "Foo Stamping Ltd - Wikipedia" / "Foo GmbH | LinkedIn"：平台名不是公司名的一部分。
const platformSuffix = /\s*[|｜\-–—·•]\s*(?:wikipedia|wikidata|linkedin|facebook|instagram|youtube|tiktok|pinterest|xing|crunchbase|yelp|tripadvisor|europages|kompass|alibaba|indiamart|made-in-china|thomasnet|zoominfo)\s*$/iu

// "Home - Foo GmbH" / "关于我们 | 某某公司"：前缀是页面名，后面才是公司名。
const placeholderPrefix = /^(?:home|startseite|index|about\s?us|about|über\s?uns|kontakt|contact\s?us|contact|impressum|welcome|首页|关于我们|联系我们)\s*[|｜\-–—·•:：]\s*/iu

export function looksLikeGarbageName(name: string): boolean {
  const value = name.trim()
  return value.length < 2 || placeholderNames.test(value)
}

// 搜索结果卡片的 innerText 常常是多行：第一行是站点/企业名，后面挂着页面标题、
// 商品名、"In stock" 等。真实样本：
//   "Simple Treasures for sale\nVictoria Secret Bombshell ... 3.4 fl ...\nIn stock"
//   "Asab Perú – Asesores y Abastecedores E.I.R.L.\nSOLVENTE DIELÉCTRICO ASAB-35 ..."
// 整串会一路写进 Postgres 的 display_name。取第一行非空内容即可。
function firstLine(raw: string): string {
  for (const line of raw.split(/[\r\n]+/u)) {
    const value = line.trim()
    if (value.length >= 2) return value
  }
  return raw.trim()
}

// 只做确定性的削减：取首行、剥掉已知平台后缀和页面名前缀。不猜测、不拼接。
export function cleanCompanyName(raw: string): string {
  const value = firstLine(raw).replace(platformSuffix, '').replace(placeholderPrefix, '').trim()
  return value.length >= 2 ? value : firstLine(raw)
}

// 搜索结果卡片给的「名字」经常是商品标题而不是企业名——图片搜索尤其严重：
// "PALONE MWS-035 Electric Insect Killer, Mosquito Trap" 被当成了 samstores.com 的公司名。
// 这类串不是占位词，逃得过 looksLikeGarbageName，于是官网上真实的名字反而没资格顶替它。
const productModel = /\b[A-Z]{2,}[- ]?\d{2,}\b|\b\d{2,}\s?(?:W|V|ML|L|KG|G|PCS|PACK)\b/u
const productWords = /\b(?:killer|trap|lamp|zapper|repellent|spray|machine|device|kit|set|model|for sale|buy|price|sale|discount|free shipping|in stock)\b/iu

/**
 * 看起来是商品标题而不是企业名。
 * 判据取交集而不是并集：单看长度会误伤 "Guangdong DP Electric Appliance Co., Ltd."，
 * 单看关键词会误伤 "Mosquito Magnet"（真实品牌）。
 */
export function looksLikeProductTitle(name: string): boolean {
  const value = name.trim()
  if (value.length < 12) return false
  const hasModel = productModel.test(value)
  const hasProductWord = productWords.test(value)
  const wordCount = value.split(/\s+/u).length
  // 型号 + 商品词，或者又长又带商品词，都当成商品标题。
  return (hasModel && hasProductWord) || (wordCount >= 6 && hasProductWord)
}

// og:site_name / <title> 里普遍夹着标语：
//   "Advancing Healthy Environments | Envu U.S."  → Envu U.S.
//   "Compostwerks | Products & Services for ..."  → Compostwerks
// 取分隔符两侧里更短、更像品牌的那一段。只在整串明显偏长时才动手，
// 免得把 "Smith | Jones Ltd" 这种本来就带分隔符的公司名切坏。
// 法人后缀：判断某一段到底是不是公司名的最强信号。
const legalEntity = /\b(?:inc|llc|ltd|limited|co|corp|corporation|gmbh|ag|bv|nv|sarl|srl|s\.?a\.?|pty|plc|kg|oy|ab|as)\b\.?/iu
const TITLE_SEPARATOR = /\s+[|｜–—·•]\s+|\s+-\s+/u

export function brandFromTitle(raw: string): string {
  const value = cleanCompanyName(raw)
  if (value.length <= 24 || !TITLE_SEPARATOR.test(value)) return value
  const parts = value.split(TITLE_SEPARATOR).map((part) => part.trim())
    .filter((part) => part.length >= 3 && !looksLikeGarbageName(part) && !looksLikeProductTitle(part))
  if (parts.length === 0) return value
  // 带法人后缀的那段一定是公司名，优先级高于「更短」：
  // "Zapper | Acme Manufacturing Company Ltd" 按最短会取到 Zapper，把真名丢掉。
  const incorporated = parts.find((part) => legalEntity.test(part))
  if (incorporated) return incorporated
  // 都没有法人后缀时取更短的那段——标语总是比品牌长
  // （"Advancing Healthy Environments | Envu U.S." → Envu U.S.）。
  return parts.reduce((shortest, part) => part.length < shortest.length ? part : shortest)
}

// 「Best Outdoor Mosquito Traps In The US & Canada」这类整句营销文案没有分隔符可切，
// 但它带着明确的推销词，且不含任何法人后缀——判为标语，不能当公司名。
// 只认这些证据、不单看长度：中文制造商的真名本来就长（"Shanghai … Industry And Trade"）。
const marketingWords = /\b(?:best|top|leading|premium|#1|no\.?\s?1|official\s+(?:site|website)|welcome\s+to|buy|shop\s+(?:now|online)|free\s+shipping)\b/iu

export function looksLikeTagline(name: string): boolean {
  const value = name.trim()
  if (value.split(/\s+/u).length < 5) return false
  if (legalEntity.test(value)) return false
  return marketingWords.test(value)
}

/**
 * 用官网自报的名字覆盖现有名字。
 *
 * betterDisplayName 的口径是「现有名字不算垃圾就别动」，这对搜索阶段是对的——
 * 那时没有更权威的来源。但富化打开官网之后就不一样了：og:site_name 和 JSON-LD 的
 * Organization.name 是这家公司对自己的称呼，比搜索结果锚文本权威得多。
 * 此前它们只被当作兜底候选，于是任何「长得像模像样但其实不对」的搜索标题
 * （商品页标题、经销商页标题、目录站条目名）都会被永久固化，用户看到的公司名一直是错的。
 *
 * authoritative 只放官网自报的名字；pageTitle、域名反推这类仍走原来的保守规则。
 */
export function officialDisplayName(
  current: string,
  authoritative: readonly string[],
  fallbacks: readonly string[],
): string {
  for (const value of authoritative) {
    const cleaned = brandFromTitle(value)
    if (!cleaned || looksLikeGarbageName(cleaned) || looksLikeProductTitle(cleaned)) continue
    if (looksLikeTagline(cleaned)) continue
    return cleaned
  }
  return betterDisplayName(current, fallbacks)
}

// 在若干候选名里挑一个可用的：现有名字不是占位就保留（避免无谓抖动），
// 否则取第一个清洗后仍然像样的候选。
export function betterDisplayName(current: string, candidates: readonly string[]): string {
  const cleanedCurrent = cleanCompanyName(current)
  if (!looksLikeGarbageName(cleanedCurrent) && !looksLikeProductTitle(cleanedCurrent)) return cleanedCurrent
  for (const value of candidates) {
    // 候选多半是页面标题，同样要剥标语：兜底路径此前直接照收，
    // 于是 "Advancing Healthy Environments | Envu U.S." 原样成了公司名。
    const cleaned = brandFromTitle(value)
    if (!cleaned || looksLikeGarbageName(cleaned) || looksLikeProductTitle(cleaned)) continue
    if (looksLikeTagline(cleaned)) continue
    return cleaned
  }
  return cleanedCurrent
}


// 名字彻底不可用（占位词）且连官网都没有时，可以从域名反推一个可读名：
// chicago-tire-mccook.com → Chicago Tire Mccook。只作为最后兜底。
export function nameFromDomain(domain: string | undefined): string | undefined {
  if (!domain) return undefined
  const brand = domain.replace(/^www\./u, '').split('.')[0]
  if (!brand || brand.length < 3) return undefined
  const words = brand.split(/[-_]+/u).filter(Boolean)
  if (words.length === 0) return undefined
  return words.map((word) => word.charAt(0).toUpperCase() + word.slice(1)).join(' ')
}
