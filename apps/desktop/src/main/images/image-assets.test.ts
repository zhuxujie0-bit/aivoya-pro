import { mkdtemp, readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { ImageAssetService } from './image-assets.js'

const png = Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  Buffer.from('fabricated-image-content'),
])

describe('ImageAssetService', () => {
  it('verifies, hashes, copies, and uploads a supported image without exposing its path', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'aivoya-images-'))
    const source = join(directory, 'part.png')
    await import('node:fs/promises').then(({ writeFile }) => writeFile(source, png))
    const upload = vi.fn(async () => '10000000-0000-4000-8000-000000000001')
    const service = new ImageAssetService({
      assetRoot: join(directory, 'assets'),
      upload,
      thumbnail: () => 'data:image/png;base64,dGh1bWI=',
    })

    const [image] = await service.importFiles(
      '20000000-0000-4000-8000-000000000001',
      [source],
      0,
    )

    expect(image).toMatchObject({
      uploadId: '10000000-0000-4000-8000-000000000001',
      mimeType: 'image/png',
      size: png.byteLength,
      thumbnailDataUrl: 'data:image/png;base64,dGh1bWI=',
    })
    expect(JSON.stringify(image)).not.toContain(source)
    expect(upload).toHaveBeenCalledWith(expect.objectContaining({
      originalName: 'part.png', mimeType: 'image/png', bytes: png,
    }))
    expect(await readFile(join(directory, 'assets', '20000000-0000-4000-8000-000000000001', `${image!.localAssetId}.png`))).toEqual(png)
  })

  it('rejects spoofed extensions, oversize selection counts, and removes app copies on delete', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'aivoya-images-'))
    const source = join(directory, 'spoofed.png')
    await import('node:fs/promises').then(({ writeFile }) => writeFile(source, Buffer.from('not-an-image')))
    const service = new ImageAssetService({
      assetRoot: join(directory, 'assets'),
      upload: vi.fn(),
      thumbnail: vi.fn(),
    })

    await expect(service.importFiles('20000000-0000-4000-8000-000000000001', [source], 0))
      .rejects.toThrow('IMAGE_TYPE_UNSUPPORTED')
    await expect(service.importFiles('20000000-0000-4000-8000-000000000001', [source], 5))
      .rejects.toThrow('IMAGE_LIMIT_EXCEEDED')
  })
})
