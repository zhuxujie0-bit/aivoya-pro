// 抓取真实结果页 HTML 作为回归固件。只截取结果容器（不是整页 2MB），
// 保证固件足够小又仍然是真实 DOM。
const { writeFileSync } = require('node:fs')
const { join } = require('node:path')
const { app, BrowserWindow, WebContentsView, session } = require('electron')

// `electron scripts/...` defaults to ~/Library/Application Support/Electron. Point diagnostics
// at the desktop app's real persistent partition so captcha/consent cookies match real runs.
app.setPath('userData', join(app.getPath('appData'), '@aivoya', 'desktop'))

const OUT_DIR = join(__dirname, '..', 'src', 'main', 'page', '__fixtures__')
const LOG = '/tmp/capture-fixtures.log'
writeFileSync(LOG, '')
const say = (line) => require('node:fs').appendFileSync(LOG, line)

const TARGETS = [
  ['google-search-results', 'https://www.google.com/search?q=automotive%20stamping%20parts%20manufacturer%20Melbourne%2C%20Australia&filter=0&hl=en', '#rso, #search, #main'],
  ['google-maps-results', 'https://www.google.com/maps/search/tire%20shop/@-37.8136,144.9631,11z?hl=en', 'div[role="feed"]'],
  // 墨尔本那批轮胎店没有官网按钮，另存一份美国 pest control 的——卡片上带 Website，
  // 官网提取的回归全靠它。
  ['google-maps-results-us', 'https://www.google.com/maps/search/pest%20control/@34.0007,-81.0348,11z?hl=en', 'div[role="feed"]'],
  ['bing-search-results', 'https://www.bing.com/search?q=automotive%20stamping%20parts%20manufacturer%20Melbourne%2C%20Australia', '#b_results'],
  // 真实 Google Images DOM 变化快；日志会记录 a.LBcIee 命中数，固件只在人工脱敏后提交。
  ['google-images-results', 'https://www.google.com/search?q=stainless%20steel%20fasteners&udm=2&hl=en', '#islrg, div[data-attrid="images universal"]'],
]

app.whenReady().then(async () => {
  const searchSession = session.fromPartition('persist:aivoya-public-search')
  searchSession.setUserAgent(searchSession.getUserAgent(), 'en-US,en')
  // 窗口宽度决定地图结果面板的布局：窄面板是紧凑卡片，宽面板才渲染
  // Website / Directions 按钮。按用户实际使用的宽度抓，否则固件里根本没有官网链接。
  const window = new BrowserWindow({ width: 2200, height: 1200, show: true })
  const view = new WebContentsView({ webPreferences: { session: searchSession, contextIsolation: true, sandbox: true } })
  window.contentView.addChildView(view)
  view.setBounds({ x: 0, y: 0, width: 2200, height: 1200 })

  const only = process.env.ONLY
  for (const [name, url, selector] of TARGETS.filter(([n]) => !only || n === only)) {
    try {
      await Promise.race([
        view.webContents.loadURL(url),
        new Promise((_, reject) => setTimeout(() => reject(new Error('TIMEOUT')), 45_000)),
      ])
    } catch (error) { say(`${name}: LOAD ${error.message}\n`) }
    await new Promise((resolve) => setTimeout(resolve, 7_000))
    const captured = await view.webContents.executeJavaScript(`(() => {
      const blocked = /\\/sorry\\//.test(location.href)
      // 被验证码拦下时，整页 body 就是我们要的 /sorry 固件（很小）
      if (blocked) return { blocked: true, html: document.body.outerHTML, url: location.href, imageAnchorCount: 0 }
      const node = document.querySelector(${JSON.stringify(selector)})
      return { blocked: false, html: node ? node.outerHTML : document.body.outerHTML, url: location.href, found: !!node,
        imageAnchorCount: document.querySelectorAll('a.LBcIee[href]').length }
    })()`, true)
    const file = captured.blocked ? 'google-sorry.html' : `${name}.html`
    writeFileSync(join(OUT_DIR, file), `<!-- captured ${captured.url}\n     from the app's own logged-out Electron session -->\n${captured.html}`)
    say(`${name} -> ${file} blocked=${captured.blocked} found=${captured.found} a.LBcIee=${captured.imageAnchorCount} bytes=${captured.html.length}\n`)
  }
  say('done\n')
  app.exit(0)
}).catch((error) => { say(`FATAL ${error.stack}\n`); app.exit(1) })
