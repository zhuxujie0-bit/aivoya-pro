import { spawn } from 'node:child_process'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import ffmpegPath from 'ffmpeg-static'

import { AivoStoryboardVideoProviderError } from './aivo-video-provider.js'

export type AivoFactoryTourMedia = Readonly<{
  durationMs: number
  width: number
  height: number
  codec: string
}>

export type AivoFactoryTourMp4Inspector = (input: Readonly<{
  bytes: Uint8Array
  signal: AbortSignal
}>) => Promise<AivoFactoryTourMedia>

export const inspectAivoFactoryTourMp4: AivoFactoryTourMp4Inspector = async ({ bytes, signal }) => {
  if (signal.aborted) throw new AivoStoryboardVideoProviderError('AIVO_FACTORY_TOUR_ABORTED', true)
  const executable = ffmpegPath as unknown as string | null
  if (!executable) {
    throw new AivoStoryboardVideoProviderError('AIVO_FACTORY_TOUR_MEDIA_INSPECTION_UNAVAILABLE', false)
  }
  const directory = await mkdtemp(join(tmpdir(), 'aivoya-aivo-mp4-inspect-'))
  try {
    const path = join(directory, 'factory-tour.mp4')
    await writeFile(path, bytes)
    const probe = await decodeAndProbe(executable, path, signal)
    if (!probe || !Number.isFinite(probe.durationMs) || probe.durationMs <= 0
      || !Number.isInteger(probe.width) || probe.width <= 0
      || !Number.isInteger(probe.height) || probe.height <= 0
      || !probe.codec) {
      throw new AivoStoryboardVideoProviderError('AIVO_FACTORY_TOUR_OUTPUT_INVALID', false)
    }
    const ratio = probe.width / probe.height
    if (Math.abs(probe.durationMs - 8_000) > 1_000 || Math.abs(ratio - (16 / 9)) > 0.02) {
      throw new AivoStoryboardVideoProviderError('AIVO_FACTORY_TOUR_MEDIA_SPEC_MISMATCH', false)
    }
    return probe
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
}

function decodeAndProbe(executable: string, path: string, signal: AbortSignal): Promise<AivoFactoryTourMedia | null> {
  return new Promise((resolve, reject) => {
    const child = spawn(executable, [
      '-hide_banner',
      '-i', path,
      '-map', '0:v:0',
      '-frames:v', '1',
      '-f', 'null',
      '-',
    ], { stdio: ['ignore', 'ignore', 'pipe'] })
    let stderr = ''
    const abort = () => child.kill('SIGTERM')
    signal.addEventListener('abort', abort, { once: true })
    child.stderr.on('data', (chunk: Buffer) => {
      if (stderr.length < 131_072) stderr += chunk.toString().slice(0, 131_072 - stderr.length)
    })
    child.on('error', (error) => {
      signal.removeEventListener('abort', abort)
      reject(error)
    })
    child.on('close', (code) => {
      signal.removeEventListener('abort', abort)
      if (signal.aborted) {
        reject(new AivoStoryboardVideoProviderError('AIVO_FACTORY_TOUR_ABORTED', true))
        return
      }
      if (code !== 0) {
        reject(new AivoStoryboardVideoProviderError('AIVO_FACTORY_TOUR_OUTPUT_INVALID', false))
        return
      }
      const inputDescription = stderr.split('Stream mapping:', 1)[0]!
      const video = /Stream #\d+:\d+[^\r\n]*?: Video:\s*([^,\s]+)[^\r\n]*?\b(\d{2,5})x(\d{2,5})\b/u.exec(inputDescription)
      const duration = /Duration:\s*(\d+):(\d+):(\d+(?:\.\d+)?)/u.exec(inputDescription)
      if (!video || !duration) {
        resolve(null)
        return
      }
      resolve({
        codec: video[1]!.toLowerCase(),
        width: Number(video[2]),
        height: Number(video[3]),
        durationMs: Math.round((Number(duration[1]) * 3_600
          + Number(duration[2]) * 60
          + Number(duration[3])) * 1_000),
      })
    })
  })
}
