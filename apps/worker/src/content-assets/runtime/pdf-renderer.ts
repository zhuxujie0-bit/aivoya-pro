import { existsSync } from 'node:fs'

import puppeteer, { type Browser } from 'puppeteer'

import type { ContentAssetPdfRendererPort } from '../orchestration/types.js'

export interface PuppeteerPdfRenderer extends ContentAssetPdfRendererPort {
  close(): Promise<void>
}

/** Resolve a usable Chrome: env override, puppeteer's bundled browser, then the system Chrome. */
function resolveChromePath(): string | undefined {
  const override = process.env.PUPPETEER_EXECUTABLE_PATH
  if (override && existsSync(override)) return override
  try {
    const bundled = puppeteer.executablePath()
    if (bundled && existsSync(bundled)) return bundled
  } catch {
    // fall through to system Chrome
  }
  const systemCandidates = [
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/Applications/Chromium.app/Contents/MacOS/Chromium',
    '/Applications/Google Chrome Canary.app/Contents/MacOS/Google Chrome Canary',
  ]
  return systemCandidates.find((candidate) => existsSync(candidate))
}

/**
 * Deterministic HTML→PDF renderer backed by headless Chromium. The brochure HTML declares
 * `@page{size:A4;margin:0}` print CSS, so `preferCSSPageSize` honours the A4 geometry. A single
 * browser is reused across renders.
 */
export function createPuppeteerPdfRenderer(): PuppeteerPdfRenderer {
  let browserPromise: Promise<Browser> | undefined

  const getBrowser = (): Promise<Browser> => {
    if (!browserPromise) {
      const executablePath = resolveChromePath()
      browserPromise = puppeteer.launch({
        headless: true,
        args: ['--no-sandbox', '--disable-dev-shm-usage'],
        ...(executablePath ? { executablePath } : {}),
      })
    }
    return browserPromise
  }

  return {
    async render({ html, signal }) {
      if (signal.aborted) throw new Error('CONTENT_ASSET_PDF_RENDER_ABORTED')
      const browser = await getBrowser()
      const page = await browser.newPage()
      try {
        // 'load' (not 'networkidle0'): the brochure HTML is fully self-contained (base64 data-URI
        // images, inline CSS), so there is no real network to idle. Under a busy worker event loop /
        // reused browser, networkidle0's 500ms-idle detection can fail to fire → 60s Navigation timeout.
        await page.setContent(html, { waitUntil: 'load', timeout: 60_000 })
        const pdf = await page.pdf({
          format: 'A4',
          printBackground: true,
          preferCSSPageSize: true,
        })
        return Uint8Array.from(pdf)
      } finally {
        await page.close().catch(() => undefined)
      }
    },
    async close() {
      if (browserPromise) {
        const browser = await browserPromise
        browserPromise = undefined
        await browser.close().catch(() => undefined)
      }
    },
  }
}
