// 富化批量诊断：用**编译产物里真实的 SiteEnricher**，对一批企业官网跑一遍联系方式提取，
// 输出每家抓到什么、以及整体的产出率。
//
// 这条链路单测覆盖不到：真实 Chromium 的 DOM、页脚懒加载、各站千奇百怪的联系页写法。
// 一个一个点检永远补不完，只有跑语料才知道改动到底有没有用。
//
//   npm run build:main
//   npm run diag:enrich                       # 跑内置语料
//   ENRICH_URLS=/path/to/urls.txt npm run diag:enrich   # 每行一个 URL
//
// 输出 /tmp/enrich-diag.txt（可用 ENRICH_OUT 改）。
const { appendFileSync, readFileSync, writeFileSync } = require('node:fs')
const { join } = require('node:path')
const { app, BrowserWindow } = require('electron')

app.setPath('userData', join(app.getPath('appData'), '@aivoya', 'desktop'))

const OUT = process.env.ENRICH_OUT ?? '/tmp/enrich-diag.txt'
const CONCURRENCY = Number(process.env.ENRICH_CONCURRENCY ?? 5)
writeFileSync(OUT, '')
// stdout 重定向到文件时是块缓冲，app.exit() 不会 flush —— 逐步 append 才看得到进度。
const say = (line) => appendFileSync(OUT, line)
const dist = (file) => require('node:url').pathToFileURL(join(__dirname, '..', 'dist', 'main', file)).href

// 内置语料：全部来自真实采集中出现过的站点，含已知抓得到的和已知抓不到的，
// 这样任何一次改动都能看出是真的变好还是只是换了一批站。
const BUILTIN = [
  // 报过「明明有邮箱社媒却抓到 0」的
  'https://www.samstores.com/product-palone-mws-035-electric-insect-killer',
  'https://flowtron.com/pages/about-us',
  'https://www.thermacell.com/',
  'https://www.domyown.com/mosquitoes-c-94.html',
  // 已知抓得到的，作为不能退化的基准
  'https://us.envu.com/',
  'https://www.mgk.com/',
  'https://cedarcide.com/',
  'https://www.megacatch.com/',
  'https://eu-shop.biogents.com/',
  'https://www.inzecto.com/',
  // 深层页命中，考验「是否回首页」
  'https://shop.naturalwaterscapes.com/products/skeeter',
  'https://www.compostwerks.com/organics/organic-pest-controls/',
]

function readTargets() {
  const path = process.env.ENRICH_URLS
  if (!path) return BUILTIN
  return readFileSync(path, 'utf8').split('\n').map((line) => line.trim())
    .filter((line) => line && !line.startsWith('#'))
}

app.whenReady().then(async () => {
  let BrowserHost, SiteEnricher
  try {
    ;({ BrowserHost } = await import(dist('automation/browser-host.js')))
    ;({ SiteEnricher } = await import(dist('extraction/site-enricher.js')))
  } catch (error) {
    say(`无法加载 dist——先跑 npm run build:main\n${error.message}\n`)
    app.exit(1)
    return
  }

  const targets = readTargets()
  say(`语料 ${targets.length} 个站点，并发 ${CONCURRENCY}\n\n`)
  // 隐藏窗口会被后台节流，页面脚本可能永远不返回；诊断一律显示窗口。
  const window = new BrowserWindow({ width: 1440, height: 900, show: true })
  const pool = Array.from({ length: CONCURRENCY }, () => new BrowserHost(window, undefined, {
    visible: false,
    sessionPartition: 'persist:aivoya-public-search',
  }))

  const results = []
  const queue = [...targets]
  const startedAt = Date.now()
  await Promise.all(pool.map(async (host) => {
    const enricher = new SiteEnricher(host)
    while (queue.length > 0) {
      const url = queue.shift()
      const began = Date.now()
      const candidate = {
        candidateId: require('node:crypto').randomUUID(),
        // 故意用一个「商品标题」当初始名，模拟图片搜索命中商品页的真实情况，
        // 检验富化能不能用官网上的真名把它纠正回来。
        displayName: process.env.ENRICH_FAKE_NAME || new URL(url).hostname.replace(/^www\./u, ''),
        companyRoles: ['distributor'],
        websiteUrl: url,
        contacts: [],
        externalIdentities: [],
        sources: [{
          sourceId: require('node:crypto').randomUUID(),
          provider: 'google_search',
          sourceUrl: url,
          collectedAt: new Date().toISOString(),
        }],
        evidence: [],
        confidence: 0.8,
      }
      let row
      try {
        const result = await enricher.enrich(candidate)
        const kinds = {}
        for (const contact of result.candidate.contacts) kinds[contact.kind] = (kinds[contact.kind] ?? 0) + 1
        row = {
          url: url.slice(0, 70),
          // 公司名是否被官网纠正过来——图片搜索命中的常常是商品标题。
          name: result.candidate.displayName.slice(0, 46),
          status: result.status,
          email: kinds.email ?? 0,
          phone: kinds.phone ?? 0,
          social: result.candidate.contacts.filter((c) => !['email', 'phone'].includes(c.kind)).length,
          seconds: Math.round((Date.now() - began) / 1000),
        }
      } catch (error) {
        row = { url: url.slice(0, 90), status: 'THREW', error: String(error?.message).slice(0, 120), seconds: Math.round((Date.now() - began) / 1000) }
      }
      results.push(row)
      say(`${JSON.stringify(row)}\n`)
    }
  }))

  const withEmail = results.filter((r) => r.email > 0).length
  const withAny = results.filter((r) => r.email > 0 || r.phone > 0).length
  const byStatus = {}
  for (const r of results) byStatus[r.status] = (byStatus[r.status] ?? 0) + 1
  say(`\n########## 汇总\n${JSON.stringify({
    总数: results.length,
    有邮箱: withEmail,
    有邮箱或电话: withAny,
    邮箱产出率: `${Math.round((withEmail / results.length) * 100)}%`,
    状态分布: byStatus,
    总耗时秒: Math.round((Date.now() - startedAt) / 1000),
  }, null, 2)}\n`)
  app.exit(0)
}).catch((error) => { say(`FATAL ${error.stack}\n`); app.exit(1) })
