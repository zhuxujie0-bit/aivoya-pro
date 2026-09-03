import { execFile } from 'node:child_process'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'

import type { ContentAssetPosterComposerPort } from '../orchestration/types.js'

const execFileAsync = promisify(execFile)

// apps/worker/scripts/compose-poster.py, resolved relative to this file so it works from both
// src/content-assets/runtime (tsx/ts-node) and dist/content-assets/runtime (compiled) — both sit the
// same three directories below the package root.
const DEFAULT_SCRIPT_PATH = fileURLToPath(new URL('../../../scripts/compose-poster.py', import.meta.url))

/**
 * Real poster compositor: shells out to a Python/Pillow script (see compose-poster.py's header for
 * why — this machine's ffmpeg has no working drawtext, and Node has no built-in CJK-safe text
 * rasterizer). Every failure — missing python3, missing Pillow/font, a malformed request, a corrupt
 * source image — throws; there is no placeholder-image fallback. Kept as a real subprocess-backed
 * production adapter (parallel to createPuppeteerPdfRenderer) rather than inline pipeline code so
 * unit tests can inject a fake ContentAssetPosterComposerPort instead of depending on python3 being
 * installed.
 */
export function createPosterCompositor(
  options?: Readonly<{ pythonBin?: string; scriptPath?: string; timeoutMs?: number }>,
): ContentAssetPosterComposerPort {
  const pythonBin = options?.pythonBin ?? process.env.CONTENT_ASSET_POSTER_PYTHON_BIN ?? 'python3'
  const scriptPath = options?.scriptPath ?? DEFAULT_SCRIPT_PATH
  const timeoutMs = options?.timeoutMs ?? 30_000

  return {
    async compose({ locale, productImage, copy, signal }) {
      if (productImage.mimeType !== 'image/png') {
        throw new Error('CONTENT_ASSET_POSTER_IMAGE_TYPE_UNSUPPORTED')
      }
      const title = copy.title.text.trim()
      const summary = copy.summary.text.trim()
      const features = copy.visibleFeatures
        .map((feature) => feature.text.trim())
        .filter((text) => text.length > 0)
        .slice(0, 4)
      if (!title || !summary) throw new Error('CONTENT_ASSET_POSTER_TEXT_MISSING')

      const workDir = await mkdtemp(join(tmpdir(), 'aivoya-poster-'))
      try {
        const imagePath = join(workDir, 'product.png')
        const outputPath = join(workDir, 'poster.png')
        const requestPath = join(workDir, 'request.json')
        await writeFile(imagePath, productImage.bytes)
        await writeFile(requestPath, JSON.stringify({
          imagePath, outputPath, locale, title, summary, features,
        }), 'utf8')

        try {
          await execFileAsync(pythonBin, [scriptPath, requestPath], { signal, timeout: timeoutMs })
        } catch {
          // Subprocess stderr can echo the JSON request (including generated copy) or local paths.
          console.error(JSON.stringify({
            event: 'content_asset_runtime',
            stage: 'POSTER_COMPOSE',
            reason: 'UNKNOWN_POSTER_COMPOSE',
          }))
          throw new Error('CONTENT_ASSET_POSTER_COMPOSE_FAILED')
        }

        const bytes = await readFile(outputPath)
        if (!isPng(bytes)) throw new Error('CONTENT_ASSET_POSTER_OUTPUT_INVALID')
        return new Uint8Array(bytes)
      } finally {
        await rm(workDir, { recursive: true, force: true }).catch(() => undefined)
      }
    },
  }
}

function isPng(bytes: Uint8Array): boolean {
  return bytes.length > 8 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47
}
