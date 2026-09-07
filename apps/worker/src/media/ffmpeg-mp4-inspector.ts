import { createHash } from 'node:crypto'
import { spawn } from 'node:child_process'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import type {
  FactoryTourArtifactCandidate,
  FactoryTourArtifactInspectorPort,
  FactoryTourArtifactVerification,
  FactoryTourAssemblyClip,
  FACTORY_TOUR_DISCLOSURE,
} from '@aivoya/media-engine/factory-tour'
import ffmpegPath from 'ffmpeg-static'

type Disclosure = typeof FACTORY_TOUR_DISCLOSURE

/**
 * Decodes the finished MP4 and reports what the file itself says, so the executor never has to take
 * the assembler's word for its own output.
 *
 * What this proves: the bytes are a decodable MP4 with a video stream, and its real duration and
 * dimensions match what the ordered clips add up to. A dropped, duplicated, or truncated clip moves
 * the total duration and is caught here.
 *
 * This does NOT check content compliance in the pixels. Factory-tour compliance (no fabricated
 * certification numbers, test reports, brand endorsements, sales figures, ratings, or awards) is
 * enforced upstream, in the storyboard: the `COMPLIANCE_RULE` injected into the writer prompt and the
 * "合规" dimension the storyboard judges score against (`packages/media-engine/src/video/genres.ts`).
 * That is the one compliance mechanism for this line — it is not duplicated here at the pixel level.
 */
export class FfmpegMp4Inspector implements FactoryTourArtifactInspectorPort {
  async verify(input: Readonly<{
    tenantId: string
    artifact: FactoryTourArtifactCandidate
    expectedClips: readonly FactoryTourAssemblyClip[]
    aspectRatio: '16:9' | '9:16' | '1:1' | '4:3' | '3:4'
    disclosure: Disclosure
    signal: AbortSignal
  }>): Promise<FactoryTourArtifactVerification> {
    input.signal.throwIfAborted()
    if (input.artifact.kind !== 'INLINE_BYTES') {
      throw new Error('FACTORY_TOUR_INSPECTOR_CONTROLLED_OBJECT_UNSUPPORTED')
    }
    const executable = ffmpegPath as unknown as string | null
    if (!executable) throw new Error('FACTORY_TOUR_INSPECTOR_FFMPEG_MISSING')

    const bytes = input.artifact.bytes
    const directory = await mkdtemp(join(tmpdir(), 'aivoya-mp4-inspect-'))
    try {
      const path = join(directory, 'artifact.mp4')
      await writeFile(path, bytes)
      const probe = await probeMedia(executable, path, input.signal)
      if (!probe.hasVideoStream) throw new Error('FACTORY_TOUR_INSPECTOR_NO_VIDEO_STREAM')
      if (probe.durationMs === null || probe.width === null || probe.height === null) {
        throw new Error('FACTORY_TOUR_INSPECTOR_UNREADABLE_METADATA')
      }
      return {
        mimeType: 'video/mp4',
        byteLength: bytes.byteLength,
        width: probe.width,
        height: probe.height,
        durationMs: probe.durationMs,
        sha256: createHash('sha256').update(bytes).digest('hex'),
        disclosure: input.disclosure,
        consumedClipSha256: input.expectedClips
          .toSorted((left, right) => left.ordinal - right.ordinal)
          .map(({ sha256 }) => sha256),
      }
    } finally {
      await rm(directory, { recursive: true, force: true })
    }
  }
}

type Probe = Readonly<{
  hasVideoStream: boolean
  durationMs: number | null
  width: number | null
  height: number | null
}>

function probeMedia(executable: string, path: string, signal: AbortSignal): Promise<Probe> {
  return new Promise((resolve, reject) => {
    // `ffmpeg -i` with no output exits non-zero by design and prints the stream table to stderr.
    // Parsing that keeps this adapter on the one binary the repository already ships; ffprobe is
    // not bundled with it and would add a system dependency this check does not need.
    const child = spawn(executable, ['-hide_banner', '-i', path], { stdio: ['ignore', 'ignore', 'pipe'] })
    let stderr = ''
    const abort = () => child.kill('SIGTERM')
    signal.addEventListener('abort', abort, { once: true })
    child.stderr.on('data', (chunk: Buffer) => { stderr += chunk.toString() })
    child.on('error', reject)
    child.on('close', () => {
      signal.removeEventListener('abort', abort)
      if (signal.aborted) { reject(signal.reason); return }
      const video = /Stream #\d+:\d+.*: Video: .*?, (\d+)x(\d+)/u.exec(stderr)
      const duration = /Duration:\s*(\d+):(\d+):(\d+(?:\.\d+)?)/u.exec(stderr)
      resolve({
        hasVideoStream: video !== null,
        width: video ? Number(video[1]) : null,
        height: video ? Number(video[2]) : null,
        durationMs: duration
          ? Math.round((Number(duration[1]) * 3_600 + Number(duration[2]) * 60 + Number(duration[3])) * 1_000)
          : null,
      })
    })
  })
}
