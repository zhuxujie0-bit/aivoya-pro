#!/usr/bin/env -S npx tsx
/**
 * HS 编码数据源可用性探测
 *
 * 对每个候选源回答四件事：
 *   1. 能不能打开（裸 HTTP 打不开的，浏览器能不能）
 *   2. 要不要登录
 *   3. 页面背后有没有可直接调用的 JSON 接口
 *   4. 能不能真的搜到东西
 *
 * 只看状态码会误判：中国海关归类决定页裸请求返回 412，但浏览器可正常打开。
 */
import { mkdir, writeFile } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import puppeteer, { type Browser } from 'puppeteer'

const HERE = dirname(fileURLToPath(import.meta.url))
const OUT_DIR = resolve(HERE, '..', 'data/hscode-multisource')

const UA =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'

type Source = {
  id: string
  label: string
  url: string
  /** 页面上应当出现的字样，用于确认打开的是目标内容而非拦截页 */
  expect: string[]
  /** 登录墙特征 */
  loginHints?: string[]
}

const SOURCES: Source[] = [
  {
    id: 'cn-customs-rulings',
    label: '中国海关 归类决定和行政裁定',
    url: 'http://www.customs.gov.cn/customs/302427/302442/gljdhcd/index.html',
    expect: ['归类决定', '行政裁定'],
    loginHints: ['登录', '注册'],
  },
  {
    id: 'cn-customs-search',
    label: '中国海关 我要查',
    url: 'https://online.customs.gov.cn/mySearch/',
    expect: ['查询'],
    loginHints: ['登录'],
  },
  {
    id: 'wco-trade-tools',
    label: 'WCO Trade Tools HS 检索',
    url: 'https://www.wcotradetools.org/en/harmonized-system/search',
    expect: ['Harmonized System'],
    loginHints: ['Sign in', 'Log in', 'Subscribe'],
  },
  {
    id: 'wto-goods-schedules',
    label: 'WTO Goods Schedules',
    url: 'https://goods-schedules.wto.org/',
    expect: ['schedule', 'tariff', 'Goods'],
    loginHints: ['Sign in', 'Log in'],
  },
]

type Probe = {
  id: string
  label: string
  url: string
  finalUrl: string
  httpStatus: number | null
  /** 页面是否含预期字样 */
  contentOk: boolean
  /** 是否检出登录墙特征 */
  loginWall: boolean
  /** 页面加载期间观察到的 JSON 接口 */
  jsonEndpoints: string[]
  textSample: string
  error: string | null
}

async function probe(browser: Browser, src: Source): Promise<Probe> {
  const page = await browser.newPage()
  const jsonEndpoints = new Set<string>()
  const out: Probe = {
    id: src.id,
    label: src.label,
    url: src.url,
    finalUrl: '',
    httpStatus: null,
    contentOk: false,
    loginWall: false,
    jsonEndpoints: [],
    textSample: '',
    error: null,
  }
  try {
    await page.setUserAgent(UA)
    page.on('response', (res) => {
      const ct = res.headers()['content-type'] ?? ''
      if (ct.includes('json') && res.request().resourceType() !== 'document') {
        jsonEndpoints.add(`${res.request().method()} ${res.url().split('?')[0]}`)
      }
    })
    const resp = await page.goto(src.url, { waitUntil: 'networkidle2', timeout: 45_000 })
    out.httpStatus = resp?.status() ?? null
    out.finalUrl = page.url()
    const text = await page.evaluate(() => document.body?.innerText ?? '')
    out.textSample = text.replace(/\s+/g, ' ').slice(0, 400)
    out.contentOk = src.expect.some((e) => text.includes(e))
    out.loginWall = (src.loginHints ?? []).some((h) => text.includes(h))
    out.jsonEndpoints = [...jsonEndpoints].slice(0, 25)
  } catch (err) {
    out.error = err instanceof Error ? err.message : String(err)
  } finally {
    await page.close().catch(() => {})
  }
  return out
}

async function main() {
  await mkdir(OUT_DIR, { recursive: true })
  const browser = await puppeteer.launch({
    headless: true,
    args: ['--no-sandbox', '--disable-blink-features=AutomationControlled'],
  })
  try {
    const results: Probe[] = []
    for (const src of SOURCES) {
      const r = await probe(browser, src)
      results.push(r)
      const verdict = r.error
        ? `打不开 ${r.error.slice(0, 50)}`
        : !r.contentOk
          ? '打开了但内容不对'
          : r.loginWall
            ? '内容可见但检出登录字样'
            : '可用'
      console.log(`${r.label}`)
      console.log(`  HTTP ${r.httpStatus ?? '-'}  ${verdict}`)
      if (r.jsonEndpoints.length > 0) {
        console.log(`  JSON 接口 ${r.jsonEndpoints.length} 个：`)
        for (const e of r.jsonEndpoints.slice(0, 6)) console.log(`    ${e}`)
      } else {
        console.log('  未观察到 JSON 接口')
      }
    }
    const path = resolve(OUT_DIR, 'sources-probe.json')
    await writeFile(path, JSON.stringify(results, null, 2))
    console.log(`\n写入 ${path}`)
  } finally {
    await browser.close()
  }
}

main().catch((err) => {
  console.error(err)
  process.exit(1)
})
