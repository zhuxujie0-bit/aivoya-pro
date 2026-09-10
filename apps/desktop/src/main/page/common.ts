import type { PageSnapshot, RecognizedElement } from '../surfaces/surface-adapter.js'
import type { PageDocument, PageElement, PageNode } from './dom-types.js'

export interface PageHelpers {
  pageText(document: PageDocument): string
  elementText(node: PageNode | null | undefined): string
  unwrapRedirect(raw: string): string | undefined
  resultHref(anchor: PageElement): { href?: string; unwrapFailed: boolean }
  baseSnapshot(document: PageDocument, results: readonly RecognizedElement[]): PageSnapshot
}

/**
 * 页面侧共用工具的唯一载体。
 *
 * **为什么全挤在一个函数里**：注入靠 `fn.toString()`，而跨模块的函数引用会被打包器
 * （以及 vitest 的 SSR 变换）改写成 `__vite_ssr_import_0__.pageText(...)`——注入页面后
 * 那个符号不存在，必然 ReferenceError。写成一个自包含函数，内部互相调用属于同作用域的
 * 局部绑定，任何打包器都不会动它。各渠道脚本通过参数拿到这些工具，而不是 import。
 *
 * 这不是洁癖：主进程目前用 tsc 编译（不改写），所以旧写法在真机上碰巧是对的，
 * 却在测试里炸——正是「测试绿、真机红」那类问题的镜像版本，只是方向相反。
 */
export function pageHelpers(): PageHelpers {
  /**
   * 整页正文，供信号识别（验证码 / consent / loading）使用，必须是**完整**文本。
   *
   * 这里曾经和「取公司名要首行」共用同一个 helper：为了修多行脏公司名，helper 被改成
   * 只返回首行，于是 visibleText 一起塌缩成一行——Google 的 /sorry 验证码页只剩下
   * "About this page"，"unusual traffic" 关键词永远匹配不到，验证码被判成「页面无法识别」，
   * 重试两次后静默放弃，任务照常标记完成、0 条候选。两种用途从此分开，不要再合并。
   */
  function pageText(document: PageDocument): string {
    const body = document.body
    // jsdom 不实现 innerText，回退 textContent，保证同一份逻辑既能注入页面也能单测。
    const raw = body?.innerText ?? body?.textContent ?? ''
    return raw.replace(/\s+/gu, ' ').trim().slice(0, 500_000)
  }

  /**
   * 元素文本。刻意保留原样（可能多行）——首行归一和占位词剥离由 Node 侧的
   * `cleanCompanyName` 负责，那边有真实脏数据词表和测试守着。
   */
  function elementText(node: PageNode | null | undefined): string {
    const raw = node?.innerText ?? node?.textContent ?? ''
    return raw.trim().slice(0, 1_000)
  }

  /**
   * 拆搜索引擎的跳转壳。
   *
   * 未登录 / 无 Cookie 时 Google 自然结果的 href 是 `https://www.google.com/url?q=<真实地址>`，
   * Bing 是 `/ck/a?u=a1<base64url>`。不拆壳，下游看到的域名就是 google.com / bing.com，
   * 会被 `isExcludedHost` 的排除名单整批误杀。
   *
   * 拆不开时返回 undefined，**绝不静默回落成搜索引擎自己的域名**——那等于把「拆壳失败」
   * 伪装成「这就是一条 Google 的结果」，正是此前候选全灭却查不出原因的根源之一。
   */
  function unwrapRedirect(raw: string): string | undefined {
    try {
      const url = new URL(raw)
      const host = url.hostname.toLowerCase()
      // 任何 Google ccTLD 都算——代理出口在别的国家时 Google 会跳到 google.co.uk /
      // google.de，只认 .google.com 会让这些结果全部当成“搜索引擎自己的域名”被排除名单干掉。
      const isGoogle = /(^|\.)google\.[a-z]{2,}(\.[a-z]{2,})?$/u.test(host)
      const isBing = /(^|\.)bing\.com$/u.test(host)
      if (!isGoogle && !isBing) return raw
      // 地图商家链接本身就是我们要的地址，不是跳转壳。
      if (url.pathname.includes('/maps/place/')) return raw
      if (isBing && url.pathname.startsWith('/ck/')) {
        const encoded = url.searchParams.get('u')
        if (!encoded || !encoded.startsWith('a1')) return undefined
        try {
          const real = atob(encoded.slice(2).replace(/-/gu, '+').replace(/_/gu, '/'))
          return /^https?:\/\//iu.test(real) ? real.replace(/^http:\/\//iu, 'https://') : undefined
        } catch {
          return undefined
        }
      }
      // 2026-09 起部分 Google 国家站把图片落地页改成了不透明的
      // /goto?url=CAES...。页面脚本无法解这个 token，先保留给主进程通过 302
      // Location 安全解析；若这里直接标记失败，真实页面会 100 条全部丢光。
      if (isGoogle && url.pathname === '/goto' && url.searchParams.get('url')) return raw
      // Google Images 的 /imgres?imgurl= 是图片 CDN，imgrefurl 才是落地来源页。
      // 一旦把 imgurl 当官网，富化会去 CDN 空页面并把图片域名污染进候选。
      if (isGoogle && /\/imgres$/iu.test(url.pathname)) {
        const source = url.searchParams.get('imgrefurl')
        if (source && /^https?:\/\//iu.test(source)) return source.replace(/^http:\/\//iu, 'https://')
        return undefined
      }
      // 跳转壳的参数名不止一个：/url?q= 、/url?url= 、/aclk?adurl= 都出现过。
      // 逐个试，取第一个像 URL 的值；http 统一升到 https（浏览器策略只放行 https）。
      for (const key of ['q', 'url', 'u', 'adurl', 'imgrefurl', 'imgurl']) {
        const real = url.searchParams.get(key)
        if (real && /^https?:\/\//iu.test(real)) return real.replace(/^http:\/\//iu, 'https://')
      }
      // 是搜索引擎自己的地址，又拆不出真实目标——宁可标记失败，
      // 也不能把 google.com 当成企业域名传下去（那会被排除名单静默干掉，查都没法查）。
      return undefined
    } catch {
      return undefined
    }
  }

  /** 取结果锚点的真实目标地址；拆壳失败时标记，由 Node 侧记进丢弃日志而不是无声消失。 */
  function resultHref(anchor: PageElement): { href?: string; unwrapFailed: boolean } {
    const raw = anchor.href
    if (!raw || !/^https:\/\//iu.test(raw)) return { unwrapFailed: false }
    const unwrapped = unwrapRedirect(raw)
    return unwrapped ? { href: unwrapped, unwrapFailed: false } : { unwrapFailed: true }
  }

  /** 页面框架元素：翻页入口与 Cookie 同意页的「全部拒绝」按钮，runner 靠它们翻页和过墙。 */
  function chromeElements(document: PageDocument): RecognizedElement[] {
    const label = (node: PageNode | null | undefined) => (node?.innerText ?? node?.textContent ?? '').trim()
    const elements: RecognizedElement[] = []
    const next = [...document.querySelectorAll('a, button')]
      .find((node) => /^\s*(next|more results|more search results|下一页|更多结果|更多搜索结果)\s*$/iu.test(label(node)))
    if (next) {
      const href = next.href
      elements.push({
        id: 'next-page',
        kind: 'next_page',
        text: label(next),
        ...(href && /^https:\/\//iu.test(href) ? { href } : {}),
      })
    }
    const reject = [...document.querySelectorAll('button')]
      .find((node) => /^\s*(reject all|拒绝全部)\s*$/iu.test(label(node)))
    if (reject) elements.push({ id: 'consent-reject', kind: 'consent_reject', text: label(reject) })
    return elements
  }

  /** 把渠道自己的结果拼成完整快照。各渠道脚本的最后一步都走这里。 */
  function baseSnapshot(document: PageDocument, results: readonly RecognizedElement[]): PageSnapshot {
    return {
      url: document.location.href,
      title: document.title,
      visibleText: pageText(document),
      elements: [...results, ...chromeElements(document)],
    }
  }

  return { pageText, elementText, unwrapRedirect, resultHref, baseSnapshot }
}
