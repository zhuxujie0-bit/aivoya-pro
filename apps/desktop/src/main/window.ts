import { join, resolve, sep } from 'node:path'
import { access } from 'node:fs/promises'
import { pathToFileURL } from 'node:url'
import { BrowserWindow, net, protocol, shell } from 'electron'
import { classifyNavigation, safeRendererPath } from './security.js'
import { BrowserHost } from './automation/browser-host.js'
import type { ImageTransfer } from './automation/image-transfer.js'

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
}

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
  const composition = { window, browser: new BrowserHost(window, imageTransfer) }
  beforeLoad?.(composition)
  const devUrl = process.env.AIVOYA_DESKTOP_DEV_URL
  await window.loadURL(devUrl ?? 'app://aivoya/index.html')
  return composition
}
