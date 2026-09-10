import type { PublicPage } from '../extraction/contact-extractor.js'
import type { PageHelpers } from './common.js'
import type { PageDocument, PageElement, PageNode } from './dom-types.js'
import type { PageScript } from './injectable.js'

/**
 * 企业官网页面的公开信息抓取。产出契约见 `contact-extractor.ts` 的 `PublicPage`：
 * `links[].href` 允许是相对地址（Node 侧用 `new URL(href, page.url)` 解析），
 * `visibleText` 必须是空白归一后的完整正文（邮箱/电话正则直接扫它）。
 */
export function extractPublicPage(document: PageDocument, helpers: PageHelpers): Omit<PublicPage, 'collectedAt'> {
  const text = (node: PageNode | null | undefined): string => {
    const raw = node?.innerText ?? node?.textContent ?? ''
    return raw.replace(/\s+/gu, ' ').trim()
  }
  const hostnameOf = (href: string): string => {
    try { return new URL(href, document.location.href).hostname } catch { return '' }
  }
  // mailto/tel/社媒链接是采集目标，必须优先保留——页面链接超过上限时按 DOM 顺序
  // 截断会把页脚的联系链接丢掉（大导航 / 产品列表页很常见）。
  const isContactLink = (href: string): boolean => /^(mailto:|tel:)/iu.test(href)
    || /(?:^|\.)(facebook\.com|fb\.com|fb\.me|instagram\.com|linkedin\.(com|cn)|youtube\.com|youtu\.be|x\.com|twitter\.com|wa\.me|whatsapp\.com|api\.whatsapp\.com|tiktok\.com|pinterest\.[a-z.]{2,}|xing\.com)$/iu
      .test(hostnameOf(href))

  const anchors: readonly PageElement[] = [...document.querySelectorAll('a[href]')]
  const prioritized = [
    ...anchors.filter((node) => isContactLink(node.href ?? '')),
    ...anchors.filter((node) => !isContactLink(node.href ?? '')),
  ]
  const links = prioritized.slice(0, 1_200)
    .map((node) => ({ href: node.href ?? '', text: text(node).slice(0, 300) }))

  // Cloudflare 邮箱保护：邮箱只存在 data-cfemail 属性里，页面上看不见。
  // 解码算法是公开的：首字节为 key，后续每字节与 key 异或。
  const cfEmails = [...document.querySelectorAll('[data-cfemail]')].map((node) => {
    const hex = node.getAttribute('data-cfemail') ?? ''
    try {
      const key = Number.parseInt(hex.slice(0, 2), 16)
      let out = ''
      for (let index = 2; index + 2 <= hex.length; index += 2) {
        out += String.fromCharCode(Number.parseInt(hex.slice(index, index + 2), 16) ^ key)
      }
      return out
    } catch { return '' }
  }).filter(Boolean)

  // JSON-LD 必须限量：这里回传的是**解析后的对象树**，要跨进程做结构化克隆。
  // 电商分类页的 JSON-LD 常常塞着整份商品目录（所有变体、所有评论），单块几十 MB。
  // 此前只限了块数不限大小，渲染进程会崩在 v8::ValueSerializer 上（真实崩溃报告：
  // EXC_BREAKPOINT，栈顶是 ValueSerializer::WriteRawBytes），那一页的富化随之全丢。
  //
  // 超限的块直接跳过而不是截断——截断后的 JSON 根本解析不出来，还白白丢掉整块。
  // 我们要的 Organization / ContactPoint 信息本来就很小，被跳过的都是商品目录。
  const jsonLdMaxBlock = 120_000
  let jsonLdBudget = 300_000
  const jsonLd = [...document.querySelectorAll('script[type="application/ld+json"]')].slice(0, 20)
    .flatMap((node) => {
      const raw = node.textContent ?? ''
      if (raw.length > jsonLdMaxBlock || raw.length > jsonLdBudget) return []
      jsonLdBudget -= raw.length
      try { return [JSON.parse(raw) as unknown] } catch { return [] }
    })

  // 站点自称的名字。og:site_name 是各站最一致的「我叫什么」信号，
  // 比搜索结果卡片的标题（常常是商品名）可靠得多。
  const siteName = ['meta[property="og:site_name"]', 'meta[name="application-name"]']
    .map((selector) => document.querySelector(selector)?.getAttribute('content')?.trim())
    .find((value) => Boolean(value && value.length >= 2))

  return {
    url: document.location.href,
    title: document.title,
    ...(siteName ? { siteName } : {}),
    visibleText: helpers.pageText(document),
    links,
    jsonLd,
    cfEmails,
  }
}

export const publicPageScript: PageScript<Omit<PublicPage, 'collectedAt'>> = { entry: extractPublicPage }
