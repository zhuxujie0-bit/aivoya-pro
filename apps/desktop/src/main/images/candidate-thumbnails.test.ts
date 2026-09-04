import { mkdtemp, readFile, writeFile, mkdir } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { createCandidateThumbnailStore, thumbnailRequestFile, thumbnailUrlFor } from './candidate-thumbnails.js'

const CANDIDATE = '70000000-0000-4000-8000-000000000001'
const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10])

function respond(bytes: Buffer, ok = true) {
  return vi.fn(async () => ({
    ok,
    arrayBuffer: async () => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength),
  })) as unknown as typeof fetch
}

async function store(fetchImpl: typeof fetch, toJpeg = (bytes: Buffer) => bytes) {
  const root = join(await mkdtemp(join(tmpdir(), 'aivoya-thumbs-')), 'candidate-thumbnails')
  return { root, instance: createCandidateThumbnailStore({ root, toJpeg, fetchImpl }) }
}

describe('candidate thumbnail store', () => {
  it('downloads the discovered product image and serves it back', async () => {
    const { root, instance } = await store(respond(JPEG))
    expect(await instance.save(CANDIDATE, 'https://encrypted-tbn0.gstatic.com/images?q=tbn:abc'))
      .toBe(`${CANDIDATE}.jpg`)
    expect(await readFile(join(root, `${CANDIDATE}.jpg`))).toEqual(JPEG)
    expect(await instance.read(`${CANDIDATE}.jpg`)).toEqual(JPEG)
  })

  it('does not re-download a thumbnail it already has', async () => {
    const fetchImpl = respond(JPEG)
    const { instance } = await store(fetchImpl)
    await instance.save(CANDIDATE, 'https://cdn.example/a.jpg')
    await instance.save(CANDIDATE, 'https://cdn.example/a.jpg')
    expect(fetchImpl).toHaveBeenCalledTimes(1)
  })

  it('refuses non-https sources', async () => {
    const fetchImpl = respond(JPEG)
    const { instance } = await store(fetchImpl)
    // 候选 payload 里的 imageUrl 来自页面，绝不能让它把主进程指向本地文件。
    for (const url of ['file:///etc/passwd', 'http://cdn.example/a.jpg', 'not-a-url']) {
      expect(await instance.save(CANDIDATE, url)).toBeUndefined()
    }
    expect(fetchImpl).not.toHaveBeenCalled()
  })

  it('drops responses that do not decode as an image', async () => {
    // 拿到 HTML 错误页时必须当作没抓到，而不是写个 .jpg 让界面渲染出裂图。
    const { instance } = await store(respond(Buffer.from('<html>nope</html>')), () => Buffer.alloc(0))
    expect(await instance.save(CANDIDATE, 'https://cdn.example/a.jpg')).toBeUndefined()
    expect(await instance.read(`${CANDIDATE}.jpg`)).toBeUndefined()
  })

  it('never throws when the network fails', async () => {
    const failing = vi.fn(async () => { throw new Error('ETIMEDOUT') }) as unknown as typeof fetch
    const { instance } = await store(failing)
    // 配图抓不到只是没有图，绝不能让采集这一条候选失败。
    await expect(instance.save(CANDIDATE, 'https://cdn.example/a.jpg')).resolves.toBeUndefined()
  })

  it('removes a thumbnail when its candidate is deleted', async () => {
    const { instance } = await store(respond(JPEG))
    await instance.save(CANDIDATE, 'https://cdn.example/a.jpg')
    await instance.remove(CANDIDATE)
    expect(await instance.read(`${CANDIDATE}.jpg`)).toBeUndefined()
  })

  it('reads nothing for names that are not a bare candidate id', async () => {
    const { root, instance } = await store(respond(JPEG))
    await mkdir(root, { recursive: true })
    await writeFile(join(root, 'secret.txt'), 'private')
    for (const name of ['../secret.txt', 'secret.txt', `${CANDIDATE}.jpg/../secret.txt`, `${CANDIDATE}.png`]) {
      expect(await instance.read(name)).toBeUndefined()
    }
  })
})

describe('thumbnail protocol guard', () => {
  it('accepts only media://thumbnail/<uuid>.jpg', () => {
    expect(thumbnailRequestFile(thumbnailUrlFor(CANDIDATE))).toBe(`${CANDIDATE}.jpg`)
  })

  it('rejects traversal, other schemes, and decorated urls', () => {
    // 这条链路直接落到 readFile，拼得出 .. 就是一次任意文件读取。
    for (const url of [
      'media://thumbnail/../../../etc/passwd',
      'media://thumbnail/%2e%2e%2fsecret.txt',
      `media://thumbnail/${CANDIDATE}.jpg?x=1`,
      `media://thumbnail/${CANDIDATE}.jpg#x`,
      `media://other/${CANDIDATE}.jpg`,
      `app://aivoya/${CANDIDATE}.jpg`,
      `file:///${CANDIDATE}.jpg`,
      'media://thumbnail/',
    ]) {
      expect(thumbnailRequestFile(url)).toBeNull()
    }
  })
})
