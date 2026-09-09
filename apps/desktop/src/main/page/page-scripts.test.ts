import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { JSDOM } from 'jsdom'
import { describe, expect, it } from 'vitest'
import { inspectCommonPage } from '../surfaces/page-signals.js'
import type { PageSnapshot } from '../surfaces/surface-adapter.js'
import { clickTargetScript, scrollScript } from './click-target.page.js'
import { imageUploadInputScript } from './file-input.page.js'
import { buildInjectable, type PageScript } from './injectable.js'
import { mapPlaceDetailsScript } from './map-place-details.page.js'
import { mapPlacesScript } from './map-places.page.js'
import { publicPageScript } from './public-page.page.js'
import { searchResultsScript } from './search-results.page.js'
import { visualResultsScript } from './visual-results.page.js'

/**
 * 这些固件是从**应用自己的 Electron 会话**（未登录、无 Cookie、同一个 persist 分区）
 * 真机抓下来的结果页，不是手写的。搜索引擎改版时这里会先红，而不是等用户报
 * “怎么一家都抓不出来”。重新抓取：`npm run diag:fixtures`。
 */
const fixturesDir = join(import.meta.dirname, '__fixtures__')

function loadFixture(name: string): JSDOM {
  const html = readFileSync(join(fixturesDir, name), 'utf8')
  // 抓取时把真实 URL 写进了首行注释——URL 参与信号判定（/sorry 就是靠它认出来的）。
  const url = /<!-- (?:captured|synthetic(?:-from-live-shape)?) (\S+)/u.exec(html)?.[1]
  if (!url) throw new Error(`fixture ${name} 缺少 captured 或 synthetic URL 注释`)
  return new JSDOM(html, { url })
}

/**
 * 在 jsdom 里执行**注入脚本本身**（而不是直接调函数）。
 * 直接调函数测不出注入链路的问题：符号没被一起注入、被打包器改写成
 * __vite_ssr_import_0__.xxx，都只有走这条路才会暴露。
 */
function runScript<T>(script: PageScript<T>, dom: JSDOM, ...args: readonly unknown[]): T {
  const source = buildInjectable(script, ...args)
  // 注入页面时 document / atob 是全局的；这里用同名参数喂等价实现。
  return new Function('document', 'atob', `return ${source}`)(
    dom.window.document, dom.window.atob.bind(dom.window),
  ) as T
}

describe('Google 反爬页（真实抓取）', () => {
  it('被 /sorry 拦下时判定为需要人工验证', () => {
    const dom = loadFixture('google-sorry.html')
    const snapshot = runScript(searchResultsScript, dom)

    expect(snapshot.elements.filter(({ kind }) => kind === 'search_result')).toHaveLength(0)
    expect(inspectCommonPage(snapshot)).toEqual({ kind: 'verification', reason: 'captcha' })
  })

  it('visibleText 是完整正文，不是首行', () => {
    // 回归守卫：为了修多行公司名，页面侧的 text() 曾被改成只取首行，
    // visibleText 一起塌缩成 "About this page"，"unusual traffic" 再也匹配不到，
    // 验证码页被当成“页面无法识别”，采集静默归零。
    const dom = loadFixture('google-sorry.html')
    const snapshot = runScript(searchResultsScript, dom)

    expect(snapshot.visibleText).toMatch(/unusual traffic/iu)
    expect(snapshot.visibleText.split(/\s+/u).length).toBeGreaterThan(20)
  })

  it('即使 URL 判定失效，正文关键词仍能兜住', () => {
    const dom = loadFixture('google-sorry.html')
    const snapshot = runScript(searchResultsScript, dom)
    const withoutSorryUrl: PageSnapshot = { ...snapshot, url: 'https://www.google.com/search?q=x' }

    expect(inspectCommonPage(withoutSorryUrl)).toEqual({ kind: 'verification', reason: 'captcha' })
  })
})

describe('Google 地图结果（真实抓取）', () => {
  it('抓出商家、真实坐标和稳定地点 ID', () => {
    const dom = loadFixture('google-maps-results.html')
    const snapshot = runScript(mapPlacesScript, dom)
    const places = snapshot.elements.filter(({ kind }) => kind === 'map_place')

    expect(places.length).toBeGreaterThanOrEqual(7)
    expect(inspectCommonPage(snapshot)).toEqual({ kind: 'ready' })
    // 商号取自 aria-label，不是锚点里那一坨多行文本
    expect(places.map(({ text }) => text)).toContain('Goodyear Autocare Richmond Victoria')
    // 每条都要有坐标（半径过滤靠它）和 placeId（跨网格去重靠它）
    for (const place of places) {
      expect(place.latitude).toBeTypeOf('number')
      expect(place.longitude).toBeTypeOf('number')
      expect(place.externalId).toMatch(/^0x[0-9a-f]+:0x[0-9a-f]+$/iu)
      expect(place.href).toContain('/maps/place/')
      expect(place.unwrapFailed).toBeUndefined()
    }
  })

  it('把卡片上的电话、地址、类目一起取走，不留到富化阶段', () => {
    // 结果卡片本来就写着这些，此前只取商号就走，后面还要再打开一次详情页去拿。
    const dom = loadFixture('google-maps-results.html')
    const snapshot = runScript(mapPlacesScript, dom)
    const places = snapshot.elements.filter(({ kind }) => kind === 'map_place')

    const goodyear = places.find(({ text }) => text.startsWith('Goodyear Autocare'))
    expect(goodyear).toMatchObject({
      phone: '+61 3 9429 4136',
      address: '435 Bridge Rd',
      category: 'Tire shop',
    })
    // 绝大多数卡片都该拿到电话，否则说明选择器又漂了
    expect(places.filter(({ phone }) => phone).length).toBeGreaterThanOrEqual(places.length - 1)
  })

  it('卡片上的「Website」按钮直接给出企业官网', () => {
    // 有官网就不必再打开地图详情页，每个候选省一次导航。
    // 用美国 pest control 那份固件——墨尔本那批轮胎店本身没有官网按钮。
    const dom = loadFixture('google-maps-results-us.html')
    const snapshot = runScript(mapPlacesScript, dom)
    const places = snapshot.elements.filter(({ kind }) => kind === 'map_place')

    expect(places.length).toBeGreaterThan(5)
    // 不是每家企业都有官网，按比例断言——低于六成就说明选择器漂了
    const withSite = places.filter(({ siteUrl }) => siteUrl)
    expect(withSite.length / places.length).toBeGreaterThan(0.6)
    for (const place of withSite) {
      // 必须是企业自己的域名，不能是 google.com——那正是排除名单会整批误杀的情形
      expect(new URL(place.siteUrl!).hostname).not.toMatch(/(^|\.)google\./u)
      expect(place.siteUrl).toMatch(/^https:\/\//u)
    }
  })
})

describe('Bing 搜索结果（真实抓取）', () => {
  it('拆开 ck/a 跳转壳，落到企业自己的域名', () => {
    const dom = loadFixture('bing-search-results.html')
    const snapshot = runScript(searchResultsScript, dom)
    const results = snapshot.elements.filter(({ kind }) => kind === 'search_result')

    expect(results.length).toBeGreaterThan(0)
    for (const result of results) {
      if (!result.href) continue
      // 不拆壳的话下游看到的域名是 bing.com，会被排除名单整批误杀
      expect(new URL(result.href).hostname).not.toMatch(/(^|\.)bing\.com$/u)
    }
    expect(results.some(({ href }) => href && !href.includes('bing.com'))).toBe(true)
  })
})

describe('Google Images 结果（代表性真实结构）', () => {
  it('从真实两行卡片分离品牌与标题，并选择产品缩略图而不是 favicon', () => {
    const dom = loadFixture('google-images-results.html')
    const snapshot = runScript(visualResultsScript, dom)
    const results = snapshot.elements.filter(({ kind }) => kind === 'image_result')

    expect(results).toHaveLength(3)
    expect(results[0]).toMatchObject({
      text: 'Robust Special Metals',
      resultTitle: 'Stainless Steel Fasteners Manufacturer, Supplier in Germany',
      href: 'https://www.robustspecialmetals.example/stainless-steel-fasteners-manufacturer-supplier-in-germany/',
      imageUrl: 'https://www.robustspecialmetals.example/wp-content/uploads/2021/04/bolts.jpg?size=large&from=images',
    })
    expect(results[0]?.imageUrl).not.toMatch(/^data:/u)
    expect(results[0]?.imageUrl).not.toMatch(/encrypted-tbn.*gstatic/iu)
    expect(results[1]).toMatchObject({
      text: 'Powertelcom', resultTitle: 'Top 11 Fastener Suppliers in Germany',
      imageUrl: 'https://encrypted-tbn0.gstatic.com/images?q=tbn:top-fastener-suppliers',
    })
    expect(results[2]).toMatchObject({
      text: 'Source Fasteners', href: 'https://www.source-fasteners.example/products/bolt',
      imageUrl: 'https://encrypted-tbn0.gstatic.com/images?q=tbn:source-fasteners',
    })
    expect(results[2]?.href).not.toContain('cdn.example')
  })

  it('opaque /goto 且卡片无可见域名时不保留 goto，标记 unwrapFailed（避免整批被判 google 排除）', () => {
    const token = `CAES${'a'.repeat(40)}`
    const page = new JSDOM(`<html><body>
      <div class="offbPb" data-attrid="images universal"><div class="N54PNb">
        <img src="https://encrypted-tbn0.gstatic.com/images?q=tbn:opaque">
        <a class="LBcIee" href="/goto?url=${token}">Mosquito killer distributor\nAcme</a>
      </div></div></body></html>`, { url: 'https://www.google.com.hk/search?q=x&udm=2' })
    const result = runScript(visualResultsScript, page).elements.find(({ kind }) => kind === 'image_result')

    expect(result).toMatchObject({ text: 'Acme', unwrapFailed: true })
    // 加密 goto 解不出真实站，绝不能当官网留着——否则 host=google.* 会让整批 excluded_host。
    expect(result?.href).toBeUndefined()
  })

  it('opaque /goto 时从卡片 cite 恢复「图背后官网」的真实域名', () => {
    const token = `CAES${'b'.repeat(40)}`
    const page = new JSDOM(`<html><body>
      <div class="offbPb" data-attrid="images universal"><div class="N54PNb">
        <img src="https://encrypted-tbn0.gstatic.com/images?q=tbn:opaque">
        <a class="LBcIee" href="/goto?url=${token}">Flowtron bug zapper\nFlowtron</a>
        <cite>https://www.flowtron.com › bug-zappers</cite>
      </div></div></body></html>`, { url: 'https://www.google.com/search?q=x&udm=2' })
    const result = runScript(visualResultsScript, page).elements.find(({ kind }) => kind === 'image_result')

    expect(result).toMatchObject({ text: 'Flowtron', href: 'https://www.flowtron.com' })
    expect(result?.unwrapFailed).toBeUndefined()
  })

  it('从图片页状态 JSON 收割源站页 URL（匿名 goto 会话也能拿到图背后官网）', () => {
    const pad = ' '.repeat(2200)
    const state = `["https://encrypted-tbn0.gstatic.com/images?q=tbn:z",554,554],`
      + `["https://i0.wp.com/www.acmepest.com/img.png",1000,1000],`
      + `[null,"www.acmepest.com","216KB"],`
      + `[null,"ID1","https://www.acmepest.com/product/zapper","Acme Bug Zapper - Acme Pest"],`
      + `[null,"ID2","https://www.buglabs.io/shop/trap","BugLabs Trap - BugLabs"]${pad}`
    const page = new JSDOM(`<html><body>
      <div class="offbPb" data-attrid="images universal"><div class="N54PNb">
        <a class="LBcIee" href="/goto?url=CAES${'a'.repeat(40)}">Acme Bug Zapper\nAcme Pest</a>
      </div></div><script>window.__d=[${state}]</script></body></html>`, { url: 'https://www.google.com/search?q=x&udm=2' })
    const results = runScript(visualResultsScript, page).elements.filter(({ kind }) => kind === 'image_result')
    const hrefs = results.map(({ href }) => href)
    // 匿名会话锚点是加密 goto、拆不出；但状态 JSON 里的真实源站页被收割进来了。
    expect(hrefs).toContain('https://www.acmepest.com/product/zapper')
    expect(hrefs).toContain('https://www.buglabs.io/shop/trap')
    // gstatic 缩略图 / i0.wp.com 原图不是「url,标题」结构，不会被误收成线索。
    expect(hrefs.some((href) => (href ?? '').includes('gstatic') || (href ?? '').includes('i0.wp.com'))).toBe(false)
  })

  it('safely falls back to a card HTTP thumbnail when state is absent, malformed, or capped', () => {
    const card = (script: string) => new JSDOM(`<html><body>
      <div class="offbPb" data-attrid="images universal"><div class="N54PNb">
        <img src="https://encrypted-tbn0.gstatic.com/images?q=tbn:fallback" width="320" height="180">
        <a class="LBcIee" href="https://fallback.example/product">Fallback title\nFallback Inc<img class="zr758c" src="data:image/png;base64,x" width="16" height="16"></a>
      </div></div><script>${script}</script></body></html>`, { url: 'https://www.google.com/search?q=x&udm=2' })
    for (const script of ['', 'not [valid state', 'x'.repeat(1_100_000)]) {
      const result = runScript(visualResultsScript, card(script)).elements.find(({ kind }) => kind === 'image_result')
      expect(result).toMatchObject({ imageUrl: 'https://encrypted-tbn0.gstatic.com/images?q=tbn:fallback' })
      expect(JSON.stringify(result)).not.toContain('data:image')
    }
  })
})

describe('未登录时的结果链接兜底', () => {
  // 真机实测：未登录 / 无 Cookie 时 Google 把真实地址从 href 里拿走了，锚点指向
  // Google 内部地址、任何参数都拆不出目标（一轮 24 条全判 redirect_unwrap_failed）。
  // 但域名一定以文本渲染在 cite 里。结构取自 2026-09-01 真机确认：
  // div.MjjYud > cite "https://www.clarke.com › mosquito-equipment"
  const serp = (href: string, cite: string) => new JSDOM(`
    <html><body><div id="rso">
      <div class="MjjYud">
        <div><cite>${cite}</cite></div>
        <a data-ved="x" href="${href}"><h3>Mosquito Control Equipment - Clarke</h3></a>
      </div>
    </div></body></html>`, { url: 'https://www.google.com/search?q=x' })

  it('href 拆不出目标时，从 cite 里取企业域名', () => {
    const snapshot = runScript(searchResultsScript, serp(
      'https://www.google.com/search?q=x#ref', 'https://www.clarke.com › mosquito-equipment',
    ))
    const results = snapshot.elements.filter(({ kind }) => kind === 'search_result')

    expect(results).toHaveLength(1)
    expect(results[0]?.href).toBe('https://www.clarke.com/')
    expect(results[0]?.unwrapFailed).toBeUndefined()
  })

  it('href 正常时不动用 cite', () => {
    const snapshot = runScript(searchResultsScript, serp(
      'https://megacatch.com/traps', 'https://megacatch.com',
    ))
    expect(snapshot.elements[0]?.href).toBe('https://megacatch.com/traps')
  })

  it('cite 区域是播放量之类的文本时不当成域名', () => {
    // 真实脏数据：视频结果的 cite 写着 "YouTube · 32.5K+ views"，
    // 取到 "32.5k+" 后 new URL 照样解析得出 hostname，于是它被写进了库当域名。
    const snapshot = runScript(searchResultsScript, serp(
      'https://www.google.com/search?q=x', 'YouTube · 32.5K+ views',
    ))
    expect(snapshot.elements[0]?.href).toBeUndefined()
    expect(snapshot.elements[0]?.unwrapFailed).toBe(true)
  })

  it('cite 也拿不到时标记拆壳失败，绝不把 google.com 当成企业域名', () => {
    // AI Mode 那类块就是这种：有 h3，但没有任何指向企业的地址
    const snapshot = runScript(searchResultsScript, serp('https://www.google.com/search?q=x', ''))
    expect(snapshot.elements[0]?.href).toBeUndefined()
    expect(snapshot.elements[0]?.unwrapFailed).toBe(true)
  })
})

describe('注入脚本的自身约束', () => {
  const scripts: ReadonlyArray<[string, PageScript<unknown>, readonly unknown[]]> = [
    ['searchResults', searchResultsScript, []],
    ['mapPlaces', mapPlacesScript, []],
    ['visualResults', visualResultsScript, []],
    ['publicPage', publicPageScript, []],
    ['mapPlaceDetails', mapPlaceDetailsScript, []],
    ['imageUploadInput', imageUploadInputScript, []],
    ['clickTarget', clickTargetScript, ['next-page']],
    ['scroll', scrollScript, [700]],
  ]

  it.each(scripts)('%s 不含模块语法（注入后页面里没有模块系统）', (_name, script, args) => {
    const source = buildInjectable(script, ...args)
    expect(source).not.toMatch(/\bimport\s/u)
    expect(source).not.toMatch(/\brequire\(/u)
    expect(source).not.toMatch(/\bexport\s/u)
  })

  it.each(scripts)('%s 不含跨模块引用（打包器会把它改写成注入后不存在的符号）', (_name, script, args) => {
    // 真实踩过：跨模块调用被 vitest 的 SSR 变换改写成 __vite_ssr_import_0__.pageText，
    // 注入页面后直接 ReferenceError。主进程现在用 tsc 编译碰巧不改写，
    // 但换任何打包器就会静默失效——这条断言把它钉死。
    expect(buildInjectable(script, ...args)).not.toMatch(/__vite_ssr_import|__webpack_require__/u)
  })

  it.each(scripts)('%s 自包含：注入后不抛 ReferenceError', (_name, script, args) => {
    const dom = loadFixture('google-maps-results.html')
    // clickTarget 在这张固件上找不到目标、fileInput 找不到上传框，抛业务错误属正常；
    // 只要求不是 ReferenceError —— 那才说明有符号没被一起注入。
    try {
      runScript(script, dom, ...args)
    } catch (error) {
      expect(error).not.toBeInstanceOf(ReferenceError)
    }
  })
})

describe('页面契约与 Node 侧的对接', () => {
  it('官网抓取产出 contact-extractor 需要的字段', () => {
    const dom = new JSDOM(`
      <html><head><title>Foo Stamping</title>
      <script type="application/ld+json">{"@type":"Organization","name":"Foo Stamping Pty Ltd"}</script>
      </head><body>
        <p>Call us on +61 3 9429 4136 or email sales@foostamping.com.au</p>
        <a href="mailto:sales@foostamping.com.au">Email</a>
        <a href="/contact">Contact us</a>
        <a href="https://www.linkedin.com/company/foo-stamping">LinkedIn</a>
        <span data-cfemail="8ae5e9e2f9caefe2ebefe4a4e9e5e7">[email&#160;protected]</span>
      </body></html>`, { url: 'https://foostamping.com.au/' })
    const page = runScript(publicPageScript, dom)

    expect(page.url).toBe('https://foostamping.com.au/')
    expect(page.title).toBe('Foo Stamping')
    expect(page.visibleText).toContain('sales@foostamping.com.au')
    expect(page.jsonLd[0]).toMatchObject({ name: 'Foo Stamping Pty Ltd' })
    // 联系类链接必须排在前面——页面链接超上限时按 DOM 顺序截断会丢掉页脚的联系方式
    expect(page.links[0]?.href).toBe('mailto:sales@foostamping.com.au')
    expect(page.cfEmails?.length).toBeGreaterThan(0)
  })

  it('跳过超大的 JSON-LD，保留公司信息块', () => {
    // 回传的是**解析后的对象树**，跨进程要做结构化克隆。电商分类页会把整份商品目录
    // 塞进 JSON-LD，渲染进程就崩在 v8::ValueSerializer 上（真实崩溃报告：EXC_BREAKPOINT），
    // 那一页的富化随之全丢。超限的块跳过而不是截断——截断后的 JSON 解析不出来。
    const catalog = JSON.stringify({
      '@type': 'ItemList',
      itemListElement: Array.from({ length: 3_000 }, (_, index) => ({ position: index, name: 'x'.repeat(40) })),
    })
    expect(catalog.length).toBeGreaterThan(120_000)
    const dom = new JSDOM(`
      <html><head><title>Shop</title>
      <script type="application/ld+json">${catalog}</script>
      <script type="application/ld+json">{"@type":"Organization","name":"Acme Ltd"}</script>
      </head><body><p>hello</p></body></html>`, { url: 'https://acme.example/' })
    const page = runScript(publicPageScript, dom)

    expect(page.jsonLd).toHaveLength(1)
    expect(page.jsonLd[0]).toMatchObject({ name: 'Acme Ltd' })
  })

  it('读得出地图商家面板的官网 / 电话 / 地址，并剥掉本地化前缀', () => {
    const dom = new JSDOM(`
      <html><body>
        <a data-item-id="authority" href="https://harringtonindustries.com.au/">harringtonindustries.com.au</a>
        <button data-item-id="phone:tel:+61394294136">Phone: +61 3 9429 4136</button>
        <button data-item-id="address">Address: 435 Bridge Rd, Richmond VIC</button>
      </body></html>`, { url: 'https://www.google.com/maps/place/Harrington/' })
    const details = runScript(mapPlaceDetailsScript, dom)

    expect(details.websiteUrl).toBe('https://harringtonindustries.com.au/')
    expect(details.phone).toBe('+61 3 9429 4136')
    expect(details.address).toBe('435 Bridge Rd, Richmond VIC')
  })
})

