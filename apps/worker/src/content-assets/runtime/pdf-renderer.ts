import puppeteer, { type Browser } from 'puppeteer'

import type { ContentAssetPdfRendererPort } from '../orchestration/types.js'

export interface PuppeteerPdfRenderer extends ContentAssetPdfRendererPort {
  close(): Promise<void>
}

/**
 * Deterministic HTML→PDF renderer backed by headless Chromium (puppeteer's bundled
 * Chrome for Testing). The brochure HTML declares `@page{size:A4;margin:0}` print CSS,
 * so `preferCSSPageSize` honours the A4 geometry. A single browser is reused across renders.
 */
export function createPuppeteerPdfRenderer(): PuppeteerPdfRenderer {
  let browserPromise: Promise<Browser> | undefined

  const getBrowser = (): Promise<Browser> => {
    if (!browserPromise) {
      browserPromise = puppeteer.launch({
        headless: true,
        args: ['--no-sandbox', '--disable-dev-shm-usage'],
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
        await page.setContent(html, { waitUntil: 'networkidle0', timeout: 60_000 })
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
