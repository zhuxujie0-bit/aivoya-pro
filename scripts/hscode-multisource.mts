#!/usr/bin/env -S npx tsx
/**
 * HScode 多来源盲测 · 第一阶段
 *
 * 只回答一个问题：多个独立搜索来源对同一产品给出的 HS 编码，一致性有多高。
 *
 * 盲测纪律：每个通道独立抓取，跑完前互不可见。
 * 出处纪律：没有来源 URL 的候选一律丢弃，不进候选池。
 */
import { mkdir, writeFile } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import puppeteer, { type Browser, type Page } from 'puppeteer'

const HERE = dirname(fileURLToPath(import.meta.url))
const ROOT = resolve(HERE, '..')
const OUT_DIR = resolve(ROOT, 'data/hscode-multisource')

// ---------------------------------------------------------------- 样本

export type Sample = {
  id: string
  label: string
  /** 送进搜索引擎的英文品名描述 */
  queryEn: string
  /** 中文品名，中文引擎用 */
  queryZh: string
  /** 上一轮双模型盲审的结果，仅供最后比对，抓取阶段不可见 */
  priorLuna: string
  priorGemini: string
  /** 真实产品图，图搜图与识图通道用；没有则为 null */
  productImage: string | null
}

export const SAMPLES: Sample[] = [
  {
    id: 'aio-cooler',
    label: '360-ARGB 一体式水冷',
    queryEn: '360mm all-in-one liquid CPU cooler radiator pump ARGB',
    queryZh: '360 一体式水冷散热器 冷排 水泵',
    priorLuna: '841950',
    priorGemini: '847330',
    productImage: null,
  },
  {
    id: 'fineblank-plate',
    label: '精冲齿板',
    queryEn: 'fine blanked steel toothed plate gear plate stamped component',
    queryZh: '精冲齿板 冲压齿板 钢制',
    priorLuna: '848390',
    priorGemini: '940199',
    productImage: null,
  },
  {
    id: 'pet-sleeving',
    label: 'PET 编织套管',
    queryEn: 'PET braided expandable cable sleeving wire loom',
    queryZh: 'PET 编织网管 线束套管 伸缩编织套管',
    priorLuna: '580890',
    priorGemini: '392690',
    productImage: null,
  },
]

// ---------------------------------------------------------------- 候选

export type Candidate = {
  /** 抓到的 HS 编码，归一化为纯数字串 */
  code: string
  /** 归一到 6 位用于比对 */
  code6: string
  sourceUrl: string
  sourceDomain: string
  /** 编码出现处的原文片段，用于人工复核 */
  snippet: string
}

export type ChannelResult = {
  channel: string
  sampleId: string
  query: string
  capturedAt: string
  /** 结果条目数，用于判断是否被反爬（0 条通常意味着被拦） */
  resultCount: number
  /** 原始条目，保留用于诊断与人工复核 */
  rawItems: { title: string; url: string; snippet: string }[]
  /** 查询词在结果中的命中率，用于识别诱饵页 */
  relevance: number
  /** 被判为诱饵。该通道整体作废，不产出候选 */
  decoy: boolean
  candidates: Candidate[]
  error: string | null
}

/**
 * 编码上下文词。裸数字串必须靠近其中之一才算候选。
 *
 * 实测 2026-08-26：不要求上下文时，百度结果里抓出的 4 个"编码"全是噪声
 * ——202608 是日期、750000 是价格、2026080911 是文章 ID。
 * 六到十位数字在中文网页里太常见，无上下文的匹配基本是噪声。
 */
const CODE_CONTEXT =
  /(hs\s*code|hts|harmoni[sz]ed|tariff|commodity\s*code|customs\s*code|subheading|海关编码|商品编码|税则号|税号|归类|HS编码)/i

const CONTEXT_WINDOW = 40

/**
 * 明显不是 HS 编码的数字形态。
 *
 * 实测噪声来源：价格（300000 / 750000）、日期（20260809）、文章 ID。
 * 这些在中文页面里与"HS编码"等词共处一段的概率不低，光靠上下文词挡不住。
 */
function looksLikeNoise(digits: string): boolean {
  // 价格与整数：以四个及以上的 0 结尾
  if (/0{4}$/.test(digits)) return true
  // 日期：8 位且前四位是近年年份
  if (digits.length === 8) {
    const year = Number(digits.slice(0, 4))
    if (year >= 1990 && year <= 2100) return true
  }
  // 全同数字
  if (/^(\d)\1+$/.test(digits)) return true
  return false
}

/**
 * 从文本里抽 HS 编码。
 *
 * 两类接受：
 *   1. 带分隔的规范写法（8419.50 / 8419.50.10），本身就足够像编码
 *   2. 裸数字串，但前后 80 字符内出现编码上下文词
 */
export function extractCodes(text: string): { raw: string; code: string; dotted: boolean }[] {
  const out: { raw: string; code: string; dotted: boolean }[] = []
  const seen = new Set<string>()
  const re = /\b(\d{4})([.\s-])?(\d{2})(?:\2?(\d{2}))?(?:\2?(\d{2}))?\b/g
  let m: RegExpExecArray | null
  while ((m = re.exec(text)) !== null) {
    const digits = [m[1], m[3], m[4], m[5]].filter(Boolean).join('')
    if (digits.length < 6) continue
    const chapter = Number(digits.slice(0, 2))
    if (chapter < 1 || chapter > 97) continue
    if (looksLikeNoise(digits)) continue

    const dotted = m[2] === '.' || m[2] === '-'
    if (!dotted) {
      const from = Math.max(0, m.index - CONTEXT_WINDOW)
      const around = text.slice(from, m.index + m[0].length + CONTEXT_WINDOW)
      if (!CODE_CONTEXT.test(around)) continue
    }
    if (seen.has(digits)) continue
    seen.add(digits)
    out.push({ raw: m[0], code: digits, dotted })
  }
  return out
}

export function toCode6(code: string): string {
  return code.slice(0, 6)
}

function domainOf(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, '')
  } catch {
    return ''
  }
}

/**
 * 诱饵检测。
 *
 * 实测 2026-08-26：Bing 对自动化会话返回的不是错误页，而是 10 条结构完整、
 * 语义正常但与查询完全无关的结果（两次分别是 Facebook 与 War Thunder 论坛，
 * 诱饵内容随机）。resultCount 正常、error 为空，仅凭这两项无法识别。
 *
 * 判据：查询词里的实词有多少出现在结果文本中。诱饵页几乎命中不到。
 */
export function relevanceScore(query: string, items: { title: string; snippet: string }[]): number {
  const stop = new Set(['hs', 'code', 'the', 'and', 'for', 'with', 'all', 'in', 'one'])
  const terms = query
    .toLowerCase()
    .split(/[^a-z0-9一-龥]+/)
    .filter((t) => t.length > 2 && !stop.has(t))
  if (terms.length === 0) return 1
  const haystack = items.map((i) => `${i.title} ${i.snippet}`).join(' ').toLowerCase()
  const hit = terms.filter((t) => haystack.includes(t)).length
  return hit / terms.length
}

/** 低于此分判为诱饵，整个通道作废，不产出候选。 */
export const RELEVANCE_FLOOR = 0.25

/** 把搜索结果条目转成候选。无 URL 的一律丢弃。 */
export function harvest(
  items: { title: string; url: string; snippet: string }[],
): Candidate[] {
  const out: Candidate[] = []
  for (const item of items) {
    if (!item.url) continue
    const text = `${item.title} ${item.snippet}`
    for (const hit of extractCodes(text)) {
      out.push({
        code: hit.code,
        code6: toCode6(hit.code),
        sourceUrl: item.url,
        sourceDomain: domainOf(item.url),
        snippet: text.slice(0, 300),
      })
    }
  }
  return out
}

// ---------------------------------------------------------------- 引擎

type Engine = {
  name: string
  lang: 'en' | 'zh'
  url: (q: string) => string
  /** 在页面上下文里跑，返回结果条目 */
  scrape: () => { title: string; url: string; snippet: string }[]
}

const ENGINES: Engine[] = [
  {
    name: 'bing',
    lang: 'en',
    url: (q) => `https://www.bing.com/search?q=${encodeURIComponent(q)}&setlang=en`,
    scrape: () =>
      Array.from(document.querySelectorAll('li.b_algo')).map((li) => ({
        title: (li.querySelector('h2') as HTMLElement | null)?.innerText ?? '',
        url: (li.querySelector('h2 a') as HTMLAnchorElement | null)?.href ?? '',
        snippet:
          (li.querySelector('.b_caption p') as HTMLElement | null)?.innerText ??
          (li.querySelector('p') as HTMLElement | null)?.innerText ??
          '',
      })),
  },
  {
    name: 'duckduckgo',
    lang: 'en',
    url: (q) => `https://html.duckduckgo.com/html/?q=${encodeURIComponent(q)}`,
    scrape: () =>
      Array.from(document.querySelectorAll('div.result')).map((el) => ({
        title: (el.querySelector('.result__a') as HTMLElement | null)?.innerText ?? '',
        url: (el.querySelector('.result__a') as HTMLAnchorElement | null)?.href ?? '',
        snippet: (el.querySelector('.result__snippet') as HTMLElement | null)?.innerText ?? '',
      })),
  },
  {
    name: 'baidu',
    lang: 'zh',
    url: (q) => `https://www.baidu.com/s?wd=${encodeURIComponent(q)}`,
    scrape: () =>
      Array.from(document.querySelectorAll('div.result, div.c-container')).map((el) => ({
        title: (el.querySelector('h3') as HTMLElement | null)?.innerText ?? '',
        url: (el.querySelector('h3 a') as HTMLAnchorElement | null)?.href ?? '',
        snippet:
          (el.querySelector('.c-abstract') as HTMLElement | null)?.innerText ??
          (el.querySelector('[class*="content-right"]') as HTMLElement | null)?.innerText ??
          '',
      })),
  },
]

/**
 * 打开一个结果页，从正文里提编码。
 *
 * 必要性：实测搜索结果摘要几乎不含 HS 编码——DuckDuckGo 11 条结果 0 个编码。
 * 编码在目标页面正文里，不深入就等于什么都没抓到。
 */
async function deepenOne(
  browser: Browser,
  item: { title: string; url: string; snippet: string },
): Promise<Candidate[]> {
  const page = await browser.newPage()
  try {
    await page.setUserAgent(UA)
    // 正文抓取不等 networkidle，很多站点长连接不断
    await page.goto(item.url, { waitUntil: 'domcontentloaded', timeout: 25_000 })
    const body = await page.evaluate(() => document.body?.innerText?.slice(0, 20_000) ?? '')
    const finalUrl = page.url()
    const out: Candidate[] = []
    for (const hit of extractCodes(body)) {
      const at = body.indexOf(hit.raw)
      out.push({
        code: hit.code,
        code6: toCode6(hit.code),
        sourceUrl: finalUrl,
        sourceDomain: domainOf(finalUrl),
        snippet: body.slice(Math.max(0, at - 120), at + 180).replace(/\s+/g, ' '),
      })
    }
    return out
  } catch {
    return []
  } finally {
    await page.close().catch(() => {})
  }
}

const UA =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'

async function runChannel(
  page: Page,
  engine: Engine,
  sample: Sample,
): Promise<ChannelResult> {
  const query = `${engine.lang === 'zh' ? sample.queryZh : sample.queryEn} HS code`
  const base: ChannelResult = {
    channel: engine.name,
    sampleId: sample.id,
    query,
    capturedAt: new Date().toISOString(),
    resultCount: 0,
    rawItems: [],
    relevance: 0,
    decoy: false,
    candidates: [],
    error: null,
  }
  try {
    await page.goto(engine.url(query), { waitUntil: 'networkidle2', timeout: 45_000 })
    const items = await page.evaluate(engine.scrape)
    base.resultCount = items.length
    base.rawItems = items
    base.relevance = relevanceScore(query, items)
    if (items.length > 0 && base.relevance < RELEVANCE_FLOOR) {
      base.decoy = true
      return base
    }
    base.candidates = harvest(items)
  } catch (err) {
    base.error = err instanceof Error ? err.message : String(err)
  }
  return base
}

// ---------------------------------------------------------------- CLI

async function withBrowser<T>(fn: (b: Browser) => Promise<T>): Promise<T> {
  const browser = await puppeteer.launch({
    headless: true,
    args: ['--no-sandbox', '--disable-blink-features=AutomationControlled'],
  })
  try {
    return await fn(browser)
  } finally {
    await browser.close()
  }
}

async function main() {
  const cmd = process.argv[2] ?? 'probe'
  await mkdir(OUT_DIR, { recursive: true })

  if (cmd === 'probe') {
    // 最小验证：所有引擎跑同一个样本，看哪些能拿到与查询相关的真实结果
    const sample = SAMPLES[0]
    const DEEPEN = 5
    const results = await withBrowser(async (browser) => {
      const out: ChannelResult[] = []
      for (const engine of ENGINES) {
        const page = await browser.newPage()
        await page.setUserAgent(UA)
        const r = await runChannel(page, engine, sample)
        await page.close()
        if (!r.decoy && !r.error) {
          const targets = r.rawItems.filter((i) => i.url).slice(0, DEEPEN)
          for (const t of targets) {
            r.candidates.push(...(await deepenOne(browser, t)))
          }
        }
        out.push(r)
      }
      return out
    })
    const path = resolve(OUT_DIR, 'probe.json')
    await writeFile(path, JSON.stringify(results, null, 2))
    console.log(`样本 ${sample.label}`)
    for (const r of results) {
      const verdict = r.error ? `报错 ${r.error.slice(0, 60)}` : r.decoy ? '诱饵，作废' : '可用'
      console.log(
        `  ${r.channel.padEnd(12)} 条目 ${String(r.resultCount).padStart(2)}  相关性 ${r.relevance.toFixed(2)}  候选 ${r.candidates.length}  ${verdict}`,
      )
      for (const c of r.candidates.slice(0, 6)) {
        console.log(`      · ${c.code}  ${c.sourceDomain}`)
      }
    }
    console.log(`写入 ${path}`)
    return
  }

  console.error(`未知命令 ${cmd}`)
  process.exit(2)
}

const invokedDirectly = process.argv[1] === fileURLToPath(import.meta.url)
if (invokedDirectly) {
  main().catch((err) => {
    console.error(err)
    process.exit(1)
  })
}
