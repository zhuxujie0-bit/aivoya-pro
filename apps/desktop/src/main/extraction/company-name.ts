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

// 在若干候选名里挑一个可用的：现有名字不是占位就保留（避免无谓抖动），
// 否则取第一个清洗后仍然像样的候选。
export function betterDisplayName(current: string, candidates: readonly string[]): string {
  const cleanedCurrent = cleanCompanyName(current)
  if (!looksLikeGarbageName(cleanedCurrent)) return cleanedCurrent
  for (const value of candidates) {
    const cleaned = cleanCompanyName(value)
    if (cleaned && !looksLikeGarbageName(cleaned)) return cleaned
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
