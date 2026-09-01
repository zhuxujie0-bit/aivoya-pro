import { spawn } from 'node:child_process'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import ffmpegPath from 'ffmpeg-static'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { inspectAivoFactoryTourMp4 } from './aivo-mp4-inspector.js'

let directory: string
let valid: Uint8Array
let wrongDuration: Uint8Array
let wrongRatio: Uint8Array

beforeAll(async () => {
  directory = await mkdtemp(join(tmpdir(), 'aivoya-aivo-mp4-test-'))
  valid = await renderMp4('valid.mp4', 160, 90, 8)
  wrongDuration = await renderMp4('short.mp4', 160, 90, 4)
  wrongRatio = await renderMp4('square.mp4', 96, 96, 8)
}, 30_000)

afterAll(async () => rm(directory, { recursive: true, force: true }))

describe('Aivo FACTORY_TOUR MP4 inspector', () => {
  it('decodes a real 8 second 16:9 MP4 and reports measured media metadata', async () => {
    const inspected = await inspectAivoFactoryTourMp4({
      bytes: valid,
      signal: new AbortController().signal,
    })

    expect(inspected.codec).toBe('h264')
    expect(inspected.durationMs).toBeGreaterThanOrEqual(7_900)
    expect(inspected.durationMs).toBeLessThanOrEqual(8_100)
    expect(inspected).toMatchObject({ width: 160, height: 90 })
  })

  it('rejects a real decodable MP4 whose measured duration or ratio violates the fixed profile', async () => {
    await expect(inspectAivoFactoryTourMp4({
      bytes: wrongDuration,
      signal: new AbortController().signal,
    })).rejects.toMatchObject({ code: 'AIVO_FACTORY_TOUR_MEDIA_SPEC_MISMATCH', retryable: false })
    await expect(inspectAivoFactoryTourMp4({
      bytes: wrongRatio,
      signal: new AbortController().signal,
    })).rejects.toMatchObject({ code: 'AIVO_FACTORY_TOUR_MEDIA_SPEC_MISMATCH', retryable: false })
  })

  it('rejects bytes that are not a decodable video track', async () => {
    await expect(inspectAivoFactoryTourMp4({
      bytes: new Uint8Array([0, 0, 0, 24, 102, 116, 121, 112]),
      signal: new AbortController().signal,
    })).rejects.toMatchObject({ code: 'AIVO_FACTORY_TOUR_OUTPUT_INVALID', retryable: false })
  })
})

async function renderMp4(filename: string, width: number, height: number, duration: number): Promise<Uint8Array> {
  const executable = ffmpegPath as unknown as string | null
  if (!executable) throw new Error('ffmpeg-static unavailable in test')
  const path = join(directory, filename)
  await new Promise<void>((resolve, reject) => {
    const child = spawn(executable, [
      '-y',
      '-loglevel', 'error',
      '-f', 'lavfi',
      '-i', `color=c=black:s=${width}x${height}:r=5`,
      '-t', String(duration),
      '-an',
      '-c:v', 'libx264',
      '-pix_fmt', 'yuv420p',
      '-movflags', '+faststart',
      path,
    ], { stdio: ['ignore', 'ignore', 'pipe'] })
    let stderr = ''
    child.stderr.on('data', (chunk: Buffer) => { stderr += chunk.toString() })
    child.on('error', reject)
    child.on('close', (code) => code === 0 ? resolve() : reject(new Error(stderr)))
  })
  return new Uint8Array(await readFile(path))
}
