import { session, WebContentsView, type BrowserWindow, type Session } from 'electron'
import { BrowserCommandSchema, type AllowedBrowserCommand } from './commands.js'
import { isAllowedBrowserNavigation, safeBrowserBounds, type RectangleBounds } from '../security.js'
import { boundedSnapshot, type PageSnapshot } from '../surfaces/surface-adapter.js'
import type { ImageTransfer } from './image-transfer.js'
import type { PublicPage } from '../extraction/contact-extractor.js'

export interface BrowserHostState {
  readonly attached: boolean
  readonly url: string
  readonly title: string
  readonly loading: boolean
}

const configuredSessions = new WeakSet<Session>()

export class BrowserHost {
  readonly view: WebContentsView
  readonly discoveredUrls = new Set<string>()
  #activeAbort: AbortController | undefined
  #recognizedTargetIds = new Set<string>()
  #state: BrowserHostState = { attached: false, url: '', title: '', loading: false }

  constructor(
    private readonly window: BrowserWindow,
    private readonly imageTransfer?: ImageTransfer,
  ) {
    const searchSession = session.fromPartition('persist:aivoya-public-search')
    if (!configuredSessions.has(searchSession)) {
      searchSession.setPermissionRequestHandler((_webContents, _permission, callback) => callback(false))
      searchSession.setPermissionCheckHandler(() => false)
      searchSession.on('will-download', (event) => event.preventDefault())
      // 代理出口国家决定 Google 的界面语言（如土耳其出口给土耳其语）——
      // 请求头固定英文，和 startUrl 里的 hl=en 双保险。
      searchSession.setUserAgent(searchSession.getUserAgent(), 'en-US,en')
      configuredSessions.add(searchSession)
    }
    this.view = new WebContentsView({
      webPreferences: {
        session: searchSession,
        nodeIntegration: false,
        contextIsolation: true,
        sandbox: true,
      },
    })
    this.window.contentView.addChildView(this.view)
    this.installPolicy()
  }

  state(): BrowserHostState {
    return this.#state
  }

  setBounds(value: RectangleBounds): void {
    const bounds = safeBrowserBounds(value, this.window.getContentBounds())
    if (!bounds) throw new Error('BROWSER_BOUNDS_INVALID')
    this.view.setBounds(bounds)
    this.#state = { ...this.#state, attached: bounds.width > 0 && bounds.height > 0 }
  }

  async navigate(value: string): Promise<void> {
    const url = new URL(value).toString()
    if (!isAllowedBrowserNavigation(url, this.discoveredUrls)) throw new Error('BROWSER_NAVIGATION_FORBIDDEN')
    await this.view.webContents.loadURL(url)
  }

  allowDiscoveredUrl(value: string): void {
    const url = new URL(value)
    if (url.protocol !== 'https:' || url.username || url.password) throw new Error('DISCOVERED_URL_FORBIDDEN')
    this.discoveredUrls.add(url.toString())
  }

  allowDiscoveredOrigin(value: string): void {
    const url = new URL(value)
    if (url.protocol !== 'https:' || url.username || url.password) throw new Error('DISCOVERED_URL_FORBIDDEN')
    this.discoveredUrls.add(url.origin)
  }

  async execute(value: AllowedBrowserCommand): Promise<void> {
    const command = BrowserCommandSchema.parse(value)
    this.abortActive()
    this.#activeAbort = new AbortController()
    if (command.kind === 'navigate') await this.navigate(command.url)
    else if (command.kind === 'go_back' && this.view.webContents.navigationHistory.canGoBack()) {
      this.view.webContents.navigationHistory.goBack()
    } else if (command.kind === 'scroll') {
      // Google 地图的结果列表是独立的 div[role="feed"]，window 本身不滚动；
      // 滚错对象会导致加载不出更多结果。instant 滚动避免平滑动画拖慢采集。
      await this.view.webContents.executeJavaScript(
        `(input => {
          const delta = input.direction === 'down' ? input.pixels : -input.pixels
          const feed = document.querySelector('div[role="feed"]')
          if (feed) feed.scrollBy({ top: delta, behavior: 'auto' })
          else window.scrollBy({ top: delta, behavior: 'auto' })
          return true
        })(${JSON.stringify(command)})`,
        true,
      )
    } else if (command.kind === 'click_recognized') {
      if (!this.#recognizedTargetIds.has(command.targetId)) throw new Error('BROWSER_TARGET_NOT_RECOGNIZED')
      await this.view.webContents.executeJavaScript(`(targetId => {
        const text = node => (node?.innerText || node?.textContent || '').trim()
        if (targetId === 'consent-reject') {
          const button = [...document.querySelectorAll('button')].find(node => /^(reject all|拒绝全部)$/i.test(text(node)))
          if (!button) throw new Error('RECOGNIZED_TARGET_MISSING')
          button.click(); return
        }
        if (targetId === 'next-page') {
          const node = [...document.querySelectorAll('a, button')].find(node => /^(next|下一页|更多结果)$/i.test(text(node)))
          if (!node) throw new Error('RECOGNIZED_TARGET_MISSING')
          node.click(); return
        }
        throw new Error('RECOGNIZED_TARGET_UNSUPPORTED')
      })(${JSON.stringify(command.targetId)})`, true)
    } else if (command.kind === 'upload_plan_image') {
      if (!this.imageTransfer) throw new Error('IMAGE_TRANSFER_UNAVAILABLE')
      const materialized = await this.imageTransfer.materializeForUpload(command.localAssetId)
      try {
        const chooser = this.view.webContents.debugger
        if (!chooser.isAttached()) chooser.attach('1.3')
        await chooser.sendCommand('DOM.setFileInputFiles', {
          files: [materialized.path],
          objectId: await this.fileInputObjectId(chooser),
        })
        // Chrome 在表单真正提交时才异步读取待上传文件；立即删除临时文件会让
        // lens v3/upload 导航报 ERR_FILE_NOT_FOUND。等页面跳走（或超时）再清理。
        await new Promise<void>((resolve) => {
          const timer = setTimeout(resolve, 15_000)
          this.view.webContents.once('did-navigate', () => { clearTimeout(timer); resolve() })
        })
      } finally {
        await materialized.dispose()
      }
    } else if (command.kind !== 'submit_query') {
      throw new Error('BROWSER_COMMAND_UNSUPPORTED')
    }
    this.#activeAbort = undefined
  }

  abortActive(): void {
    this.#activeAbort?.abort()
    this.#activeAbort = undefined
    this.view.webContents.stop()
  }

  focus(): void {
    this.view.webContents.focus()
  }

  async snapshot(): Promise<PageSnapshot> {
    const value = await this.view.webContents.executeJavaScript(`(() => {
      // 结果卡片的 innerText 是多行的（站点名 + 页面标题 + 商品名 + In stock）。
      // publicPage 那边早就做了空白归一，snapshot 这边漏了，多行会一路写进公司名。
      // 这里只取第一行非空内容——它才是站点/企业名。
      const text = (node) => {
        const raw = (node?.innerText || node?.textContent || '').trim()
        const first = raw.split(/[\\r\\n]+/).map(s => s.trim()).find(s => s.length >= 2)
        return (first || raw).slice(0, 1000)
      }
      const href = (node) => node?.href && /^https:\\/\\//i.test(node.href) ? node.href : undefined
      // Lens 结果页只认结果卡片 a.LBcIee，否则会混入 AI Mode / Exact matches 等页面框架链接。
      const isLensResults = /lens\\.google\\.com\\/|\\/visualsearch|[?&](udm=26|vsrid=)/i.test(location.href)
      const selector = isLensResults
        ? 'a.LBcIee[href]'
        : 'a[data-ved][href], #b_results li.b_algo h2 a[href], a.hfpxzc[href], a[data-entityid][href], a[href*="/maps/place/"]'
      const results = [...document.querySelectorAll(selector)].slice(0, 300).map((node, index) => {
        const link = href(node)
        // 地图商家链接里带 !3d纬度!4d经度，解析出来供采集端做真实半径过滤
        const coords = link ? link.match(/!3d(-?\\d+(?:\\.\\d+)?)!4d(-?\\d+(?:\\.\\d+)?)/) : null
        // 地图商家链接里 !1s0x...:0x... 是 Google 的稳定地点 ID，同一门店在不同网格格子里
        // 链接的 @视野坐标 会变、但这个 ID 不变——用它做跨格子去重的身份。
        const placeId = link ? (link.match(/!1s(0x[0-9a-f]+:0x[0-9a-f]+)/i) || [])[1] : undefined
        const isMapPlace = node.matches('a.hfpxzc, a[data-entityid], a[href*="/maps/place/"]')
        // Google 结果页里 a[data-ved] 挂在几乎所有埋点链接上——站内 sitelink、People also ask、
        // 相关搜索、顶部标签栏。自然结果的标题一定在 h3 里，没有 h3 的一律不是结果条目，
        // 否则会把 "About us"、"Products" 这类站内链接当成公司采进来。
        // （Bing 走 li.b_algo h2 a，锚点本身就是标题，不适用这条。）
        const heading = node.querySelector('h3')
        const isGoogleOrganic = !isLensResults && !isMapPlace && node.matches('a[data-ved]')
        if (isGoogleOrganic && !heading) return null
        return {
          id: 'result-' + index,
          kind: isLensResults ? 'image_result' : isMapPlace ? 'map_place' : 'search_result',
          // 地图商家卡片的 aria-label 就是商号，最准；Google 自然结果只认 h3，
          // 不能退到 closest('div,li')——那会连摘要和站内链接文字一起吃进来。
          text: isGoogleOrganic ? text(heading)
            : node.getAttribute('aria-label') || text(node.querySelector('h3, h2') || node) || text(node.closest('div, li') || node),
          href: link,
          externalId: node.getAttribute('data-entityid') || placeId || undefined,
          latitude: coords ? parseFloat(coords[1]) : undefined,
          longitude: coords ? parseFloat(coords[2]) : undefined,
        }
      }).filter((item) => item && item.text)
      const next = [...document.querySelectorAll('a, button')].find((node) => /^(next|下一页|更多结果)$/i.test(text(node)))
      if (next) results.push({ id: 'next-page', kind: 'next_page', text: text(next), href: href(next) })
      const reject = [...document.querySelectorAll('button')].find((node) => /^(reject all|拒绝全部)$/i.test(text(node)))
      if (reject) results.push({ id: 'consent-reject', kind: 'consent_reject', text: text(reject) })
      return { url: location.href, title: document.title, visibleText: text(document.body).slice(0, 500000), elements: results }
    })()`, true) as PageSnapshot
    const snapshot = boundedSnapshot(value)
    this.#recognizedTargetIds = new Set(snapshot.elements.map(({ id }) => id))
    return snapshot
  }

  async publicPage(): Promise<PublicPage> {
    const value = await this.view.webContents.executeJavaScript(`(() => {
      const text = node => (node?.innerText || node?.textContent || '').replace(/\\s+/g, ' ').trim()
      // mailto/tel/社媒链接是采集目标，必须优先保留——页面链接超过 1000 条时
      // 按 DOM 顺序截断会把页脚的联系链接丢掉（大导航/产品列表页常见）。
      const hostnameOf = href => { try { return new URL(href, location.href).hostname } catch { return '' } }
      const contactHref = href => /^(mailto:|tel:)/i.test(href || '')
        || /(?:^|\\.)(facebook\\.com|fb\\.com|fb\\.me|instagram\\.com|linkedin\\.(com|cn)|youtube\\.com|youtu\\.be|x\\.com|twitter\\.com|wa\\.me|whatsapp\\.com|api\\.whatsapp\\.com|tiktok\\.com|pinterest\\.[a-z.]{2,}|xing\\.com)$/i.test(hostnameOf(href || ''))
      const anchors = [...document.querySelectorAll('a[href]')]
      const priority = anchors.filter(node => contactHref(node.href))
      const rest = anchors.filter(node => !contactHref(node.href))
      const links = [...priority, ...rest].slice(0, 1200).map(node => ({ href: node.href, text: text(node).slice(0, 300) }))
      // Cloudflare 邮箱保护：邮箱只存在 data-cfemail 属性里，页面上看不见。
      // 解码算法是公开的：首字节为 key，后续每字节与 key 异或。
      const cfEmails = [...document.querySelectorAll('[data-cfemail]')].map(node => {
        const hex = node.getAttribute('data-cfemail') || ''
        let out = ''
        try {
          const key = parseInt(hex.slice(0, 2), 16)
          for (let i = 2; i + 2 <= hex.length; i += 2) out += String.fromCharCode(parseInt(hex.slice(i, i + 2), 16) ^ key)
        } catch { return '' }
        return out
      }).filter(Boolean)
      const jsonLd = [...document.querySelectorAll('script[type="application/ld+json"]')].slice(0, 50).flatMap(node => {
        try { return [JSON.parse(node.textContent || '')] } catch { return [] }
      })
      return { url: location.href, title: document.title, visibleText: text(document.body).slice(0, 500000), links, jsonLd, cfEmails }
    })()`, true) as Omit<PublicPage, 'collectedAt'>
    return { ...value, collectedAt: new Date().toISOString() }
  }

  async mapsPlaceDetails(): Promise<{ websiteUrl?: string; phone?: string; address?: string }> {
    // Google 地图商家页：官网链接在 data-item-id="authority" 的锚点上，
    // 电话 / 地址在对应 data-item-id 的按钮上。aria-label 带本地化前缀，需要剥掉。
    return this.view.webContents.executeJavaScript(`(() => {
      const raw = (node) => ((node?.innerText || node?.textContent || node?.getAttribute?.('aria-label') || '') + '').trim()
      // 私有区图标字符（\ue0c8 定位钉、\ue0b0 电话听筒）会混进 innerText，先剥掉再剥离本地化前缀
      const clean = (value) => value
        ? value.replace(/[\\ue000-\\uf8ff]/g, ' ').replace(/^[^:：\\d+]{0,24}[:：]\\s*/u, '').replace(/\\s+/g, ' ').trim() || undefined
        : undefined
      const website = document.querySelector('a[data-item-id="authority"]')?.href
      const phone = clean(raw(document.querySelector('[data-item-id^="phone:tel:"]')))
      const address = clean(raw(document.querySelector('button[data-item-id="address"]')))
      return { websiteUrl: website || undefined, phone: phone || undefined, address: address || undefined }
    })()`, true) as Promise<{ websiteUrl?: string; phone?: string; address?: string }>
  }

  private installPolicy(): void {
    const contents = this.view.webContents
    contents.setWindowOpenHandler(() => ({ action: 'deny' }))
    contents.on('will-navigate', (event, url) => {
      if (!isAllowedBrowserNavigation(url, this.discoveredUrls)) event.preventDefault()
    })
    contents.on('will-redirect', (event, url) => {
      if (!isAllowedBrowserNavigation(url, this.discoveredUrls)) event.preventDefault()
    })
    contents.on('login', (event) => event.preventDefault())
    contents.on('did-start-loading', () => {
      this.#state = { ...this.#state, loading: true }
    })
    contents.on('did-stop-loading', () => {
      this.#state = {
        ...this.#state,
        loading: false,
        url: contents.getURL(),
        title: contents.getTitle(),
      }
    })
  }

  private async fileInputObjectId(debuggerApi: Electron.Debugger): Promise<string> {
    const result = await debuggerApi.sendCommand('Runtime.evaluate', {
      expression: `(() => {
        const inputs = [...document.querySelectorAll('input[type="file"]')]
        // Google Lens 的经典上传字段是 encoded_image；首页新版上传框在它前面，优先选它。
        const input = inputs.find(node => node.name === 'encoded_image') ?? inputs.find(node => {
          const rect = node.getBoundingClientRect(); return rect.width >= 0 && rect.height >= 0
        })
        if (!input) throw new Error('RECOGNIZED_FILE_INPUT_MISSING')
        return input
      })()`,
    }) as { result?: { objectId?: string } }
    const objectId = result.result?.objectId
    if (!objectId) throw new Error('RECOGNIZED_FILE_INPUT_MISSING')
    return objectId
  }
}
