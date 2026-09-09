import { session, WebContentsView, type BrowserWindow, type Session } from 'electron'
import { BrowserCommandSchema, isAbortedNavigation, type AllowedBrowserCommand } from './commands.js'
import { isAllowedBrowserNavigation, isFollowableRedirect, safeBrowserBounds, type RectangleBounds } from '../security.js'

// 页面脚本最长执行时间。比导航的 30 秒短：脚本只是读 DOM，超过这个数说明渲染进程已经不行了。
const PAGE_SCRIPT_TIMEOUT_MS = 20_000
import { registrableDomain } from '../extraction/registrable-domain.js'
import { boundedSnapshot, type PageSnapshot } from '../surfaces/surface-adapter.js'
import { buildInjectable } from '../page/injectable.js'
import { clickTargetScript, scrollScript } from '../page/click-target.page.js'
import { imageUploadInputScript } from '../page/file-input.page.js'
import { mapPlaceDetailsScript, type MapPlaceDetails } from '../page/map-place-details.page.js'
import { linkedInPeopleScript, type LinkedInPeopleResult } from '../page/linkedin-people.page.js'
import { publicPageScript } from '../page/public-page.page.js'
import type { ImageTransfer } from './image-transfer.js'
import type { PublicPage } from '../extraction/contact-extractor.js'
import { isEquivalentSearchRedirect } from './navigation-redirect.js'
import { isOpaqueGoogleRedirect, safeGoogleRedirectDestination } from './google-redirect-resolver.js'
import { realisticUserAgent } from './user-agent.js'

export interface BrowserHostState {
  readonly attached: boolean
  readonly url: string
  readonly title: string
  readonly loading: boolean
}

const configuredSessions = new WeakSet<Session>()
const redirectTrackers = new WeakMap<Session, SearchRedirectTracker>()

interface SearchRedirectTracker {
  resolve(value: string): Promise<string | undefined>
}

function trackerFor(searchSession: Session): SearchRedirectTracker {
  const existing = redirectTrackers.get(searchSession)
  if (existing) return existing

  const pending = new Map<string, Set<(value: string | undefined) => void>>()
  searchSession.webRequest.onBeforeRedirect((details) => {
    const waiters = pending.get(details.url)
    if (!waiters) return
    const destination = safeGoogleRedirectDestination(details.redirectURL)
    for (const finish of [...waiters]) finish(destination)
  })

  const tracker: SearchRedirectTracker = {
    resolve(value) {
      if (!isOpaqueGoogleRedirect(value)) return Promise.resolve(undefined)
      return new Promise((resolve) => {
        const controller = new AbortController()
        let settled = false
        const finish = (destination: string | undefined) => {
          if (settled) return
          settled = true
          clearTimeout(timer)
          const waiters = pending.get(value)
          waiters?.delete(finish)
          if (waiters?.size === 0) pending.delete(value)
          controller.abort()
          resolve(destination)
        }
        const timer = setTimeout(() => finish(undefined), 8_000)
        const waiters = pending.get(value) ?? new Set()
        waiters.add(finish)
        pending.set(value, waiters)
        // webRequest 事件能看到 302 的 redirectURL；Node fetch 不走 Chromium 代理，
        // Session.fetch 的 Response 又不暴露手动 redirect Location，只能在这里截获。
        void searchSession.fetch(value, { signal: controller.signal })
          .then((response) => { void response.body?.cancel() })
          .catch(() => finish(undefined))
      })
    },
  }
  redirectTrackers.set(searchSession, tracker)
  return tracker
}


/**
 * 值得跟随的服务端重定向目标：必须是干净的 https（无凭据、无显式端口）。
 * 只把「协议/凭据/端口」这道基本闸留着——是否跨域由调用点的 #followingRedirects 决定。
 * 判定逻辑放在 security.ts，与 isAllowedBrowserNavigation 同处并一起单测。
 */

export class BrowserHost {
  readonly view: WebContentsView
  readonly discoveredUrls = new Set<string>()
  // 已放行 URL 的可注册域。裸域/www/m. 互跳属于同一站点，必须一起放行。
  readonly discoveredDomains = new Set<string>()
  #activeAbort: AbortController | undefined
  #recognizedTargetIds = new Set<string>()
  #mounted = false
  // 只在「我们主动发起、且起点已放行」的一次 loadURL 期间为 true。用于放行官网**服务端**
  // 跨可注册域重定向（见 will-redirect 处的说明），窗口之外一律 false。
  #followingRedirects = false
  #state: BrowserHostState = { attached: false, url: '', title: '', loading: false }
  readonly #redirectTracker: SearchRedirectTracker

  constructor(
    private readonly window: BrowserWindow,
    private readonly imageTransfer?: ImageTransfer,
    options: { readonly visible?: boolean; readonly sessionPartition?: string } = {},
  ) {
    const searchSession = session.fromPartition(options.sessionPartition ?? 'persist:aivoya-public-search')
    this.#redirectTracker = trackerFor(searchSession)
    if (!configuredSessions.has(searchSession)) {
      searchSession.setPermissionRequestHandler((_webContents, _permission, callback) => callback(false))
      searchSession.setPermissionCheckHandler(() => false)
      searchSession.on('will-download', (event) => event.preventDefault())
      // 代理出口国家决定 Google 的界面语言（如土耳其出口给土耳其语）——
      // 请求头固定英文，和 startUrl 里的 hl=en 双保险。
      // UA 去掉 Electron/AppName 标记，伪装成干净 Chrome：默认 Electron UA 会被 LinkedIn/Google
      // 判成「内嵌/非标准浏览器」→ 强制升级验证（passkey/安全密钥）甚至判定不安全。
      // 领英登录窗口与后台富化共用这个 session，一处改全生效。
      searchSession.setUserAgent(realisticUserAgent(searchSession.getUserAgent()), 'en-US,en')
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
    // 官网富化必须有自己的 WebContents：打开官网不能把用户正在查看、可接管的
    // 搜索结果页替换掉。隐藏视图仍是正常 Chromium context，只是不挂到窗口树。
    if (options.visible !== false) {
      this.window.contentView.addChildView(this.view)
      this.#mounted = true
    }
    this.installPolicy()
  }

  dispose(): void {
    this.abortActive()
    if (this.#mounted && !this.window.isDestroyed()) this.window.contentView.removeChildView(this.view)
    if (!this.view.webContents.isDestroyed()) this.view.webContents.close()
  }

  state(): BrowserHostState {
    return this.#state
  }

  setBounds(value: RectangleBounds): void {
    const content = this.window.getContentBounds()
    const bounds = safeBrowserBounds(value, content)
    if (!bounds) throw new Error('BROWSER_BOUNDS_INVALID')
    const visible = bounds.width > 0 && bounds.height > 0
    if (visible) {
      this.view.setBounds(bounds)
      this.view.setVisible(true)
    } else {
      // 面积为 0 = 界面把浏览器收起了（评审浮层 / 设置 / 对话式找客户模式）。
      // 不要真的缩成 0×0——那样地图/搜索结果列表只渲染第一条（见 App.tsx 提交注释）。
      // 但也不用整窗那么大：大显示器上整窗渲染会显著吃内存。给一个够渲染完整结果列表的固定尺寸，
      // 再 setVisible(false) 让它不可见、不挡聊天，采集照常在后台出结果。
      this.view.setBounds({ x: 0, y: 0, width: 1280, height: 900 })
      this.view.setVisible(false)
    }
    this.#state = { ...this.#state, attached: visible }
  }

  async navigate(value: string): Promise<void> {
    const url = new URL(value).toString()
    if (!isAllowedBrowserNavigation(url, this.discoveredUrls, this.discoveredDomains)) throw new Error('BROWSER_NAVIGATION_FORBIDDEN')
    // 起点已放行，这一趟里跟随站点自己的服务端重定向（含跨可注册域）。窗口很窄：
    // loadURL 在重定向链走完、最终页加载后才 resolve，finally 立刻关掉。
    this.#followingRedirects = true
    try {
      await this.view.webContents.loadURL(url)
    } catch (error) {
      if (!isAbortedNavigation(error)) throw error

      // Google 的跨国家站跳转会让初始 loadURL promise 以 -3 结束，但新页面继续加载。
      // 等它稳定后核对检索身份，绝不能把仍停在上一轮页面也误当成成功。
      await this.waitForRedirectAfterAbort()
      if (!isEquivalentSearchRedirect(url, this.view.webContents.getURL(), this.discoveredUrls)) throw error
    } finally {
      this.#followingRedirects = false
    }
  }

  async resolveSearchRedirect(value: string): Promise<string | undefined> {
    return this.#redirectTracker.resolve(value)
  }

  allowDiscoveredUrl(value: string): void {
    const url = new URL(value)
    if (url.protocol !== 'https:' || url.username || url.password) throw new Error('DISCOVERED_URL_FORBIDDEN')
    this.discoveredUrls.add(url.toString())
    this.allowDomainOf(url)
  }

  allowDiscoveredOrigin(value: string): void {
    const url = new URL(value)
    if (url.protocol !== 'https:' || url.username || url.password) throw new Error('DISCOVERED_URL_FORBIDDEN')
    this.discoveredUrls.add(url.origin)
    this.allowDomainOf(url)
  }

  // 放行同一可注册域，让裸域 ↔ www ↔ m. 之间的 301 能走完。
  // 不放行的后果实测过：站点 curl 得到 200，我们这里 0 秒 ERR_FAILED。
  private allowDomainOf(url: URL): void {
    this.discoveredDomains.add(registrableDomain(url.hostname))
  }

  async execute(value: AllowedBrowserCommand): Promise<void> {
    const command = BrowserCommandSchema.parse(value)
    this.abortActive()
    this.#activeAbort = new AbortController()
    if (command.kind === 'navigate') await this.navigate(command.url)
    else if (command.kind === 'go_back' && this.view.webContents.navigationHistory.canGoBack()) {
      this.view.webContents.navigationHistory.goBack()
    } else if (command.kind === 'scroll') {
      const delta = command.direction === 'down' ? command.pixels : -command.pixels
      await this.view.webContents.executeJavaScript(buildInjectable(scrollScript, delta), true)
    } else if (command.kind === 'click_recognized') {
      if (!this.#recognizedTargetIds.has(command.targetId)) throw new Error('BROWSER_TARGET_NOT_RECOGNIZED')
      await this.view.webContents.executeJavaScript(buildInjectable(clickTargetScript, command.targetId), true)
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

  /**
   * 执行渠道自己的页面脚本取快照。
   *
   * 选择器不再由 BrowserHost 决定——它只负责“把脚本跑在页面里”。哪些 DOM 算结果
   * 是渠道适配器的职责（见 surfaces/*.ts 的 pageScript()），页面侧实现在 page/ 下，
   * 有类型、能 lint、能用 jsdom + 真实 HTML 固件单测。
   */
  /**
   * 在页面里跑脚本，**必须有超时**。
   *
   * executeJavaScript 在渲染进程卡住时永远不 settle——只有导航被 30 秒兜住了，
   * 取页面内容这一步没有。真实后果：富化 worker 永久挂死，它占的浏览器槽位再也回不来，
   * 攒够几次整个富化池就没了，界面上表现为「已提取 1/2 家」卡死不动、
   * 上一个任务的候选永远停在「抓取中」。
   */
  private async runPageScript<T>(source: string): Promise<T> {
    let timer: NodeJS.Timeout | undefined
    try {
      return await Promise.race([
        this.view.webContents.executeJavaScript(source, true) as Promise<T>,
        new Promise<never>((_, reject) => {
          timer = setTimeout(() => reject(new Error('PAGE_SCRIPT_TIMEOUT')), PAGE_SCRIPT_TIMEOUT_MS)
        }),
      ])
    } finally {
      if (timer) clearTimeout(timer)
    }
  }

  async snapshot(script: string): Promise<PageSnapshot> {
    const value = await this.runPageScript<PageSnapshot>(script)
    const snapshot = boundedSnapshot(value)
    this.#recognizedTargetIds = new Set(snapshot.elements.map(({ id }) => id))
    return snapshot
  }

  async publicPage(): Promise<PublicPage> {
    const value = await this.runPageScript<Omit<PublicPage, 'collectedAt'>>(buildInjectable(publicPageScript))
    return { ...value, collectedAt: new Date().toISOString() }
  }

  async mapsPlaceDetails(): Promise<MapPlaceDetails> {
    return await this.view.webContents.executeJavaScript(
      buildInjectable(mapPlaceDetailsScript), true,
    ) as MapPlaceDetails
  }

  /**
   * 进公司领英 People 页，滚动加载后只读抽取员工卡片。
   *
   * People 列表懒加载：不滚动只拿得到首屏几条。滚动几次（复用 scrollScript）再取快照。
   * 全程只读，绝不点关注/加好友/发消息——见 page/linkedin-people.page.ts 的约束。
   */
  async linkedinPeople(url: string): Promise<LinkedInPeopleResult> {
    await this.navigate(url)
    for (let round = 0; round < 4; round += 1) {
      await this.view.webContents
        .executeJavaScript(buildInjectable(scrollScript, 1_600), true)
        .catch(() => { /* 滚动失败不致命，仍取当前已加载的卡片 */ })
      await new Promise<void>((resolve) => setTimeout(resolve, 900))
    }
    return await this.runPageScript<LinkedInPeopleResult>(buildInjectable(linkedInPeopleScript))
  }


  private async waitForRedirectAfterAbort(): Promise<void> {
    const contents = this.view.webContents
    if (!contents.isLoading()) return
    await new Promise<void>((resolve) => {
      const done = () => {
        clearTimeout(timer)
        contents.removeListener('did-stop-loading', done)
        resolve()
      }
      const timer = setTimeout(done, 5_000)
      contents.once('did-stop-loading', done)
    })
  }

  private installPolicy(): void {
    const contents = this.view.webContents
    contents.setWindowOpenHandler(() => ({ action: 'deny' }))
    contents.on('will-navigate', (event, url) => {
      if (!isAllowedBrowserNavigation(url, this.discoveredUrls, this.discoveredDomains)) event.preventDefault()
    })
    contents.on('will-redirect', (event, url) => {
      if (isAllowedBrowserNavigation(url, this.discoveredUrls, this.discoveredDomains)) return
      // 服务端 301/302 是站点自己说「内容搬到这了」。同源/同可注册域已放行；官网**跨可注册域**
      // 跳转（Shopify/Wix/Squarespace 托管、品牌换域、.com→国家站）此前被这里 preventDefault，
      // loadURL 以 ERR_ABORTED(-3) 结束，富化判「官网暂不可达」，而用户贴进浏览器一点就开。
      // 仅当这次加载是我们主动发起、起点已放行时（#followingRedirects）跟随它，并记住落地
      // 可注册域好让后续子页照常爬。will-navigate（页面/脚本主动跳转）仍严格拦截——
      // 放宽的只是「站点对我们指定的 URL 做的服务端重定向」，页面无法借此劫持自动化浏览器。
      if (this.#followingRedirects && isFollowableRedirect(url)) {
        this.allowDomainOf(new URL(url))
        return
      }
      event.preventDefault()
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
      expression: buildInjectable(imageUploadInputScript),
    }) as { result?: { objectId?: string } }
    const objectId = result.result?.objectId
    if (!objectId) throw new Error('RECOGNIZED_FILE_INPUT_MISSING')
    return objectId
  }
}
