// 真机诊断：用与采集器完全相同的 Electron 会话（未登录、独立分区、同样的
// UA/Accept-Language 策略）打开各渠道起始页，执行**编译产物里真实的页面脚本**，
// 打印它实际抓到什么、以及 inspectCommonPage 给出的判定。
//
// 这条链路是单测覆盖不到的部分：fn.toString() 注入、真实 Chromium 的 DOM、
// 搜索引擎当天的反爬策略。跑之前先 `npm run build:main`。
//
//   npm run diag:crawl
const { appendFileSync, writeFileSync } = require('node:fs')
const { join } = require('node:path')
const { app, BrowserWindow, WebContentsView, session } = require('electron')

// `electron scripts/...` defaults to ~/Library/Application Support/Electron. Point diagnostics
// at the desktop app's real persistent partition so captcha/consent cookies match real runs.
app.setPath('userData', join(app.getPath('appData'), '@aivoya', 'desktop'))

const OUT = process.env.DIAG_OUT ?? '/tmp/crawl-diag.txt'
writeFileSync(OUT, '')
// stdout 重定向到文件时是块缓冲，app.exit() 不会 flush —— 逐步 append 才看得到进度。
const say = (line) => appendFileSync(OUT, line)
const withTimeout = (promise, ms, label) => Promise.race([
  promise,
  new Promise((_, reject) => setTimeout(() => reject(new Error(`TIMEOUT:${label}`)), ms)),
])
const dist = (file) => require('node:url').pathToFileURL(join(__dirname, '..', 'dist', 'main', file)).href

const TARGETS = [
  ['google_search', 'searchResultsScript', 'https://www.google.com/search?q=automotive%20stamping%20parts%20manufacturer%20Melbourne%2C%20Australia&hl=en'],
  ['google_maps', 'mapPlacesScript', 'https://www.google.com/maps/search/tire%20shop/@-37.8136,144.9631,11z?hl=en'],
  ['google_images', 'visualResultsScript', 'https://www.google.com/search?q=mosquito%20killer%20distributor&udm=2&hl=en'],
  ['bing_search', 'searchResultsScript', 'https://www.bing.com/search?q=automotive%20stamping%20parts%20manufacturer%20Melbourne%2C%20Australia'],
]

app.whenReady().then(async () => {
  let injectable, signals, scripts
  try {
    injectable = await import(dist('page/injectable.js'))
    signals = await import(dist('surfaces/page-signals.js'))
    scripts = {
      ...await import(dist('page/search-results.page.js')),
      ...await import(dist('page/map-places.page.js')),
      ...await import(dist('page/visual-results.page.js')),
    }
  } catch (error) {
    say(`无法加载 dist——先跑 npm run build:main\n${error.message}\n`)
    app.exit(1)
    return
  }

  const searchSession = session.fromPartition('persist:aivoya-public-search')
  searchSession.setUserAgent(searchSession.getUserAgent(), 'en-US,en')
  // 隐藏窗口会被后台节流，页面脚本可能永远不返回；诊断一律显示窗口。
  const window = new BrowserWindow({ width: 1440, height: 900, show: true })
  const view = new WebContentsView({ webPreferences: { session: searchSession, contextIsolation: true, sandbox: true } })
  window.contentView.addChildView(view)
  view.setBounds({ x: 0, y: 0, width: 1440, height: 900 })

  for (const [name, scriptName, url] of TARGETS.filter(([name]) => !process.env.DIAG_TARGET || name === process.env.DIAG_TARGET)) {
    say(`\n########## ${name}\n`)
    try {
      await withTimeout(view.webContents.loadURL(url), 45_000, 'load')
    } catch (error) {
      say(`LOAD_FAILED: ${error.message}\n`)
    }
    await new Promise((resolve) => setTimeout(resolve, 7_000))
    try {
      const source = injectable.buildInjectable(scripts[scriptName])
      const snapshot = await withTimeout(view.webContents.executeJavaScript(source, true), 20_000, 'probe')
      const signal = signals.inspectCommonPage(snapshot)
      const byKind = {}
      for (const element of snapshot.elements) byKind[element.kind] = (byKind[element.kind] ?? 0) + 1
      say(`${JSON.stringify({
        url: snapshot.url.slice(0, 140),
        title: snapshot.title.slice(0, 100),
        signal,
        elementsByKind: byKind,
        visibleTextChars: snapshot.visibleText.length,
        visibleTextHead: snapshot.visibleText.slice(0, 200),
        samples: snapshot.elements.filter((e) => e.kind !== 'next_page' && e.kind !== 'consent_reject')
          .slice(0, 5).map((e) => ({ text: e.text.slice(0, 60), href: e.href?.slice(0, 80), externalId: e.externalId, unwrapFailed: e.unwrapFailed })),
      }, null, 2)}\n`)
    } catch (error) {
      say(`PROBE_FAILED: ${error.message}\n`)
    }
  }
  say('\n########## done\n')
  app.exit(0)
}).catch((error) => { say(`FATAL ${error.stack}\n`); app.exit(1) })
