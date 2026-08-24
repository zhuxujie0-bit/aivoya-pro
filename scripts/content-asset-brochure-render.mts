import { createHash } from 'node:crypto'
import { chmod, mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname, isAbsolute, join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

import {
  contentAssetRegionalCopySchema,
  validateContentAssetBrochurePair,
  type ContentAssetBrochureManifest,
  type ContentAssetRegionalCopy,
} from '@aivoya/contracts'

import {
  buildContentAssetBrochureManifest,
  renderContentAssetBrochureHtml,
} from '../apps/worker/src/generation/content-asset-brochure.ts'

export interface BrochurePdfPage {
  setContent(html: string, options?: { waitUntil?: 'load' }): Promise<unknown>
  pdf(options: { printBackground: boolean; format: 'A4'; preferCSSPageSize: boolean }): Promise<Uint8Array>
  close(): Promise<unknown>
}

export interface BrochureBrowser {
  newPage(): Promise<BrochurePdfPage>
  close(): Promise<unknown>
}

export interface BrochureRenderOptions {
  readonly zhSpecPath: string
  readonly enSpecPath: string
  readonly zhCopyPath: string
  readonly enCopyPath: string
  readonly imagesPath: string
  readonly outputDirectory: string
  readonly launchBrowser?: () => Promise<BrochureBrowser>
}

export interface BrochureRenderOutcome {
  readonly manifest: ContentAssetBrochureManifest
  readonly manifestPath: string
}

export async function runBrochureRender(options: BrochureRenderOptions): Promise<BrochureRenderOutcome> {
  const zhSpec = await readJson(options.zhSpecPath)
  const enSpec = await readJson(options.enSpecPath)
  const zhCopy = contentAssetRegionalCopySchema.parse(await readJson(options.zhCopyPath))
  const enCopy = contentAssetRegionalCopySchema.parse(await readJson(options.enCopyPath))
  const pair = validateContentAssetBrochurePair({
    specs: [zhSpec, enSpec] as never,
    copies: [zhCopy, enCopy] as [ContentAssetRegionalCopy, ContentAssetRegionalCopy],
  })
  const images = await loadImageSources(options.imagesPath)

  const renders = pair.specs.map((spec) => ({
    spec,
    render: renderContentAssetBrochureHtml(spec, images),
  }))

  await mkdir(options.outputDirectory, { recursive: true })
  const htmlEntries = []
  for (const { spec, render } of renders) {
    const path = join(options.outputDirectory, `brochure-${spec.locale}.html`)
    await writeSecure(path, render.html)
    htmlEntries.push({ locale: spec.locale, path, sha256: render.htmlFingerprint })
  }

  const launch = options.launchBrowser ?? launchChromium
  const pdfEntries = []
  let browser: BrochureBrowser | undefined
  try {
    browser = await launch()
    for (const { spec, render } of renders) {
      const page = await browser.newPage()
      try {
        await page.setContent(render.html, { waitUntil: 'load' })
        const pdf = await page.pdf({ printBackground: true, format: 'A4', preferCSSPageSize: true })
        const path = join(options.outputDirectory, `brochure-${spec.locale}.pdf`)
        await writeSecure(path, pdf)
        pdfEntries.push({
          locale: spec.locale,
          path,
          sha256: createHash('sha256').update(pdf).digest('hex'),
        })
      } finally {
        await page.close()
      }
    }
  } catch (error) {
    throw new Error(`CONTENT_ASSET_BROCHURE_PDF_FAILED: ${error instanceof Error ? error.message : String(error)}`)
  } finally {
    await browser?.close().catch(() => undefined)
  }

  const manifest = buildContentAssetBrochureManifest({
    specs: pair.specs as [typeof pair.specs[number], typeof pair.specs[number]],
    html: htmlEntries,
    pdf: pdfEntries,
    imageDecisions: renders.flatMap(({ render }) => render.imageDecisions),
  })
  const manifestPath = join(options.outputDirectory, 'brochure-manifest.json')
  await writeSecure(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`)
  return { manifest, manifestPath }
}

async function launchChromium(): Promise<BrochureBrowser> {
  const { default: puppeteer } = await import('puppeteer')
  const executablePath = process.env.AIVOYA_BROCHURE_CHROME_EXECUTABLE_PATH ?? puppeteer.executablePath()
  return puppeteer.launch({
    headless: true,
    executablePath,
    args: ['--no-sandbox', '--disable-dev-shm-usage'],
  }) as unknown as BrochureBrowser
}

async function loadImageSources(imagesPath: string): Promise<ReadonlyMap<string, string>> {
  const mapping = await readJson(imagesPath)
  if (!mapping || typeof mapping !== 'object' || Array.isArray(mapping)) {
    throw new Error('CONTENT_ASSET_BROCHURE_IMAGES_INVALID')
  }
  const base = dirname(imagesPath)
  const entries = []
  for (const [assetId, rawPath] of Object.entries(mapping)) {
    if (typeof rawPath !== 'string') throw new Error('CONTENT_ASSET_BROCHURE_IMAGES_INVALID')
    const filePath = isAbsolute(rawPath) ? rawPath : resolve(base, rawPath)
    const bytes = await readFile(filePath)
    entries.push([assetId, `data:${mimeTypeFor(filePath)};base64,${bytes.toString('base64')}`] as const)
  }
  return new Map(entries)
}

function mimeTypeFor(filePath: string): string {
  if (filePath.endsWith('.png')) return 'image/png'
  if (filePath.endsWith('.jpg') || filePath.endsWith('.jpeg')) return 'image/jpeg'
  if (filePath.endsWith('.webp')) return 'image/webp'
  throw new Error(`CONTENT_ASSET_BROCHURE_IMAGE_TYPE_UNSUPPORTED: ${filePath}`)
}

async function readJson(path: string): Promise<unknown> {
  return JSON.parse(await readFile(path, 'utf8'))
}

async function writeSecure(path: string, content: string | Uint8Array): Promise<void> {
  await writeFile(path, content, { mode: 0o600 })
  await chmod(path, 0o600)
}

const invokedAsScript = typeof process.argv[1] === 'string'
  && import.meta.url === pathToFileURL(process.argv[1]).href

if (invokedAsScript) {
  const required = (name: string): string => {
    const index = process.argv.indexOf(name)
    const value = index >= 0 ? process.argv[index + 1] : undefined
    if (!value) throw new Error(`CONTENT_ASSET_BROCHURE_RENDER_USAGE: missing ${name}`)
    return value
  }
  const { manifestPath } = await runBrochureRender({
    zhSpecPath: required('--zh-spec'),
    enSpecPath: required('--en-spec'),
    zhCopyPath: required('--zh-copy'),
    enCopyPath: required('--en-copy'),
    imagesPath: required('--images'),
    outputDirectory: required('--out'),
  })
  process.stdout.write(`${JSON.stringify({ manifestPath })}\n`)
}
