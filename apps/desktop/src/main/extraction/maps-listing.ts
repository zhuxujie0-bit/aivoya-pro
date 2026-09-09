/**
 * 地图渠道采到的候选，websiteUrl 一开始是 Google 地图的商家详情页，不是企业官网。
 * 富化会从地图面板解析出真官网并替换掉它——但合并回库时必须知道「哪个是地图链接」，
 * 否则库里那条非空的地图 URL 会一直赢（`left.websiteUrl ?? right.websiteUrl`），
 * 用户点「打开官网」跳回 Google 地图。
 */
export function isMapsListingUrl(value: string): boolean {
  try {
    const hostname = new URL(value).hostname.replace(/^www\./iu, '').toLowerCase()
    return hostname === 'google.com' || hostname.endsWith('.google.com')
      || hostname === 'bing.com' || hostname.endsWith('.bing.com')
  } catch {
    return false
  }
}

/**
 * 合并两条候选的 websiteUrl 时，真官网永远压过地图详情页链接。
 *
 * `left.websiteUrl ?? right.websiteUrl` 在地图渠道上是错的：库里那条是 Google 地图
 * 商家详情页（非空），于是富化从地图面板解析出的真官网永远赢不了。两个都是（或都不是）
 * 地图链接时保留先采到的那个（left）。合并路径只此一份——orchestrator 与 ipc 共用。
 */
export function preferRealWebsite(left: string | undefined, right: string | undefined): string | undefined {
  if (left && isMapsListingUrl(left) && right && !isMapsListingUrl(right)) return right
  return left ?? right
}

/**
 * 真正能当「官网」打开的地址（展示 / 导出 / 发往导入时用）。
 * 地图渠道的 websiteUrl 是 Google 地图商家详情页——已知域名时换成域名首页，
 * 不知道就返回 undefined（宁可不给链接，也不能把用户送去 Google 地图）。
 */
export function realWebsite(websiteUrl: string | undefined, primaryDomain: string | undefined): string | undefined {
  if (websiteUrl && !isMapsListingUrl(websiteUrl)) return websiteUrl
  return primaryDomain ? `https://${primaryDomain}/` : undefined
}
