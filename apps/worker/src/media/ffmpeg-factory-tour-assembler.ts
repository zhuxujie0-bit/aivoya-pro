import { createHash } from 'node:crypto'
import { spawn } from 'node:child_process'
import { mkdir, mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import type {
  FactoryTourArtifactCandidate,
  FactoryTourAssemblyClip,
  FactoryTourAssemblerPort,
  FACTORY_TOUR_DISCLOSURE,
} from '@aivoya/media-engine/factory-tour'
import ffmpegPath from 'ffmpeg-static'

type Disclosure = typeof FACTORY_TOUR_DISCLOSURE

/**
 * Concatenates ordered factory-tour clips into one MP4.
 *
 * It does NOT burn any disclosure band or watermark into the frames, and never did as a load-bearing
 * mechanism: factory-tour compliance (no fabricated certification numbers, test reports, brand
 * endorsements, sales figures, ratings, or awards) is enforced upstream, in the storyboard — the
 * `COMPLIANCE_RULE` injected into the writer prompt and the "合规" dimension the storyboard judges
 * score against (`packages/media-engine/src/video/genres.ts`), the same approach the migration source
 * (Aivo) used. See `docs/factory-tour-ai-disclosure-open-question.md` for the history and the pending
 * legal follow-up; a pixel-level burn-in was tried and removed here, not left dormant, so it does not
 * look like a second compliance path to the next reader.
 *
 * `-map_metadata 0` on both ffmpeg calls below exists for a different reason and stays regardless:
 * this pipeline must never be the reason a provider-embedded disclosure disappears — re-encoding
 * without it silently drops container metadata, and "we didn't do anything" would quietly mean "we
 * deleted it". Today Ark returns clips with no such metadata, so the flag is currently a no-op, but if
 * a provider starts embedding one this pipeline keeps it without needing to remember the flag later.
 */
export class FfmpegFactoryTourAssembler implements FactoryTourAssemblerPort {
  /**
   * @param cacheDirectory Assembled artifacts keyed by tenant-scoped idempotency key. A repeat of
   * the same key returns the stored bytes instead of re-encoding, so a Worker retry cannot produce
   * a second, differently-encoded "final" cut of the same approved tour.
   */
  constructor(private readonly cacheDirectory: string = join(tmpdir(), 'aivoya-factory-tour-cuts')) {}

  async assemble(input: Readonly<{
    tenantId: string
    clips: readonly FactoryTourAssemblyClip[]
    aspectRatio: '16:9' | '9:16' | '1:1' | '4:3' | '3:4'
    disclosure: Disclosure
    idempotencyKey: string
    signal: AbortSignal
  }>): Promise<FactoryTourArtifactCandidate> {
    input.signal.throwIfAborted()
    const executable = ffmpegPath as unknown as string | null
    if (!executable) throw new Error('FACTORY_TOUR_ASSEMBLER_FFMPEG_MISSING')
    if (input.clips.length === 0) throw new Error('FACTORY_TOUR_ASSEMBLER_NO_CLIPS')

    await mkdir(this.cacheDirectory, { recursive: true })
    const cacheKey = createHash('sha256')
      .update(`${input.tenantId}:${input.idempotencyKey}`)
      .digest('hex')
    const cachedPath = join(this.cacheDirectory, `${cacheKey}.mp4`)
    if (existsSync(cachedPath)) {
      return { kind: 'INLINE_BYTES', bytes: await readFile(cachedPath) }
    }

    const ordered = [...input.clips].sort((left, right) => left.ordinal - right.ordinal)
    if (ordered.some((clip, index) => clip.ordinal !== index)) {
      throw new Error('FACTORY_TOUR_ASSEMBLER_ORDINALS_NOT_CONTIGUOUS')
    }

    const directory = await mkdtemp(join(tmpdir(), 'aivoya-factory-tour-'))
    try {
      const { width, height } = firstClipDimensions(ordered)

      const labelled: string[] = []
      for (const clip of ordered) {
        input.signal.throwIfAborted()
        const source = join(directory, `clip-${clip.ordinal}.mp4`)
        const output = join(directory, `labelled-${clip.ordinal}.mp4`)
        await writeFile(source, clip.media.bytes)
        await runFfmpeg(executable, [
          '-hide_banner', '-loglevel', 'error', '-y',
          '-i', source,
          // Carries any source-level metadata (including a future provider-embedded disclosure)
          // through this per-clip pass instead of letting the re-encode silently drop it.
          '-map_metadata', '0',
          '-filter_complex', `[0:v]scale=${width}:${height},setsar=1[out]`,
          '-map', '[out]', '-an',
          '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-r', '24',
          '-movflags', '+faststart', output,
        ], input.signal)
        labelled.push(output)
      }

      const listPath = join(directory, 'concat.txt')
      await writeFile(listPath, labelled.map((path) => `file '${path.replaceAll("'", "'\\''")}'`).join('\n'))
      const stitched = join(directory, 'factory-tour.mp4')
      await runFfmpeg(executable, [
        '-hide_banner', '-loglevel', 'error', '-y',
        '-f', 'concat', '-safe', '0', '-i', listPath,
        // Same reasoning as the per-clip pass above: the concat step must not be the place a
        // provider-embedded disclosure quietly disappears.
        '-map_metadata', '0',
        '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-r', '24',
        '-movflags', '+faststart', stitched,
      ], input.signal)

      // Publish through a rename so a crash mid-encode cannot leave a truncated file that the next
      // run would then serve from cache as if it were a complete, approved cut.
      const staging = join(directory, 'staged.mp4')
      await writeFile(staging, await readFile(stitched))
      await rename(staging, cachedPath)
      return { kind: 'INLINE_BYTES', bytes: await readFile(cachedPath) }
    } finally {
      await rm(directory, { recursive: true, force: true })
    }
  }
}

function firstClipDimensions(clips: readonly FactoryTourAssemblyClip[]): { width: number; height: number } {
  const first = clips[0]!.media
  // Even dimensions: libx264 with yuv420p rejects odd width or height.
  return { width: first.width - (first.width % 2), height: first.height - (first.height % 2) }
}

function runFfmpeg(executable: string, args: readonly string[], signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn(executable, [...args], { stdio: ['ignore', 'ignore', 'pipe'] })
    let stderr = ''
    const abort = () => child.kill('SIGTERM')
    signal.addEventListener('abort', abort, { once: true })
    child.stderr.on('data', (chunk: Buffer) => { stderr += chunk.toString() })
    child.on('error', reject)
    child.on('close', (code) => {
      signal.removeEventListener('abort', abort)
      if (signal.aborted) reject(signal.reason)
      else if (code === 0) resolve()
      else reject(new Error(`FACTORY_TOUR_ASSEMBLER_FFMPEG_FAILED:${stderr.slice(-500)}`))
    })
  })
}
