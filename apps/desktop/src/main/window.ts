import { join, resolve, sep } from 'node:path'
import { access } from 'node:fs/promises'
import { pathToFileURL } from 'node:url'
import { BrowserWindow, net, protocol, shell } from 'electron'
import { classifyNavigation, safeRendererPath } from './security.js'
import { thumbnailRequestFile, type CandidateThumbnailStore } from './images/candidate-thumbnails.js'
import { BrowserHost } from './automation/browser-host.js'
import type { ImageTransfer } from './automation/image-transfer.js'

/**
 * 候选缩略图协议：media://thumbnail/<candidateId>.<ext>。
 *
 * 只从缩略图目录按「uuid.后缀」精确取文件，不接受任何路径拼接——
 * 这条链路一旦能被拼出 ..，就是一个任意文件读取。
 */
export function registerThumbnailProtocol(store: CandidateThumbnailStore): void {
  protocol.handle('media', async (request) => {
    const fileName = thumbnailRequestFile(request.url)
    if (!fileName) return new Response('Not found', { status: 404 })
    const bytes = await store.read(fileName)
    // 没抓到配图是常态（非图片搜索的候选本来就没有），404 让界面回落首字母头像。
    if (!bytes) return new Response('Not found', { status: 404 })
    return new Response(new Uint8Array(bytes), {
      status: 200,
      headers: { 'content-type': 'image/jpeg', 'cache-control': 'private, max-age=86400' },
    })
  })
}

export function registerRendererProtocol(): void {
  protocol.handle('app', async (request) => {
    const relativePath = safeRendererPath(request.url)
    if (!relativePath) return new Response('Not found', { status: 404 })
    const rendererRoot = resolve(import.meta.dirname, '../renderer')
    const target = resolve(rendererRoot, relativePath)
    if (target !== rendererRoot && !target.startsWith(`${rendererRoot}${sep}`)) {
      return new Response('Not found', { status: 404 })
    }
    try {
      await access(target)
      return net.fetch(pathToFileURL(target).toString())
    } catch {
      return new Response('Not found', { status: 404 })
    }
  })
}

export interface DesktopWindowComposition {
  readonly window: BrowserWindow
  readonly browser: BrowserHost
  /** 不挂到窗口的独立 WebContents，专供官网联系方式富化。取池中第一个，兼容旧调用。 */
  readonly enrichmentBrowser: BrowserHost
  /**
   * 富化浏览器池。串行富化是整轮采集的主要耗时——每家要打开官网、等渲染、抽联系方式，
   * 20 家就是几分钟。每个都是独立 WebContents（独立渲染进程），所以池子不能开太大：
   * 这里取 5，够把耗时压到五分之一，又不至于把内存吃爆。
   */
  readonly enrichmentBrowsers: readonly BrowserHost[]
}

const ENRICHMENT_POOL_SIZE = 8

export async function createDesktopWindow(
  beforeLoad?: (composition: DesktopWindowComposition) => void,
  imageTransfer?: ImageTransfer,
): Promise<DesktopWindowComposition> {
  const window = new BrowserWindow({
    width: 1280,
    height: 800,
    minWidth: 1100,
    minHeight: 700,
    backgroundColor: '#FAF8F3',
    title: 'Aivoya Lead Collector',
    webPreferences: {
      preload: join(import.meta.dirname, '../preload/index.cjs'),
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true,
    },
  })
  window.webContents.setWindowOpenHandler(({ url }) => {
    if (classifyNavigation(url) === 'external_web') void shell.openExternal(url)
    return { action: 'deny' }
  })
  window.webContents.on('will-navigate', (event, url) => {
    if (classifyNavigation(url) !== 'trusted_renderer') event.preventDefault()
  })
  // 把渲染进程的 console 转到主进程 stdout：白屏 / 未捕获错误能在开发日志里看到，
  // 否则渲染错误只进 DevTools，终端完全看不到。
  window.webContents.on('console-message', (event) => {
    const detail = event as unknown as { level?: string; message?: string; sourceId?: string; lineNumber?: number }
    process.stderr.write(`RENDERER[${detail.level ?? 'log'}] ${detail.message ?? ''} @${detail.sourceId ?? ''}:${detail.lineNumber ?? 0}\n`)
  })
  const browser = new BrowserHost(window, imageTransfer)
  const enrichmentBrowsers = Array.from({ length: ENRICHMENT_POOL_SIZE }, () => new BrowserHost(window, undefined, {
    visible: false,
    // 全部 WebContents 共用前台搜索 session：用户在可见 Google 页面完成的
    // consent/captcha Cookie 必须让后台地图详情/官网富化继续可用。
    sessionPartition: 'persist:aivoya-public-search',
  }))
  const enrichmentBrowser = enrichmentBrowsers[0]!
  window.once('closed', () => {
    browser.dispose()
    for (const host of enrichmentBrowsers) host.dispose()
  })
  const composition = { window, browser, enrichmentBrowser, enrichmentBrowsers }
  beforeLoad?.(composition)
  const devUrl = process.env.AIVOYA_DESKTOP_DEV_URL
  await window.loadURL(devUrl ?? 'app://aivoya/index.html')
  return composition
}
