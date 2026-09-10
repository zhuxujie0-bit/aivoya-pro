/**
 * 从候选名里救回官网域名。
 *
 * Google 图片搜索的结果链接是加密的 /goto?url=CAES… 跳转壳，匿名会话下拆不出真实
 * 目标（登录态才给直链）。Google 一旦改动这套编码或结果 DOM，整批候选就会带着
 * unwrapFailed 被丢光——真实故障里一轮图片搜索几百条全军覆没。
 *
 * 但其中很大一部分的**名字本身就是域名**：flowtron.com、mosqil.com、verk.store、
 * zevoinsect.com… 这些完全不需要跳转壳，直接从名字就能拿到官网。这条不依赖任何网络
 * 请求，也不受 Google 变动影响，是最稳的兜底。
 *
 * 只认「整个名字就是一个裸域名」。绝不从「Acme Corp - example.com」这种带公司名的
 * 文本里抠域名——那种更该走正常的富化去核实，从名字硬抠容易抠到 CDN 或图床域名。
 */
const BARE_DOMAIN = /^([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+)$/iu

// 常见公共后缀。要求最后一段是真 TLD，挡掉 "mosquito.killer" 这种被误当域名的普通短语。
const KNOWN_TLD = /\.(?:com|net|org|io|co|store|shop|us|uk|de|fr|es|it|nl|ca|au|nz|in|cn|jp|kr|sg|hk|tw|eu|biz|info|online|site|xyz|pro|app|dev|ai|me|tv|cc|asia|world|life|ltd|inc|gmbh|com\.[a-z]{2}|co\.[a-z]{2}|com\.cn|co\.uk|com\.au)$/iu

export function websiteFromName(name: string | undefined): string | undefined {
  if (!name) return undefined
  const cleaned = name.trim().toLowerCase().replace(/^https?:\/\//u, '').replace(/^www\./u, '').replace(/\/.*$/u, '')
  if (!BARE_DOMAIN.test(cleaned) || !KNOWN_TLD.test(cleaned)) return undefined
  // 单标签（"com"）或过短的不算。
  if (cleaned.split('.').length < 2 || cleaned.length < 4) return undefined
  return `https://${cleaned}/`
}
