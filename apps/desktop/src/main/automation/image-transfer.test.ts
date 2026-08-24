import { createHash } from 'node:crypto'
import { access, mkdir, mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { SearchPlan } from '@aivoya/contracts'
import { describe, expect, it } from 'vitest'
import { ImageTransfer } from './image-transfer.js'

const bytes = Buffer.concat([
  Buffer.from('RIFF'), Buffer.alloc(4), Buffer.from('WEBP'), Buffer.from('fabricated-webp'),
])
const sha256 = createHash('sha256').update(bytes).digest('hex')
const attachedId = '10000000-0000-4000-8000-000000000001'
const plan: SearchPlan = {
  id: '10000000-0000-4000-8000-000000000002', originalInput: 'part', translatedIntent: 'part',
  companyRoles: ['buyer'], exclusions: [], location: { mode: 'global' }, targetCount: 10,
  images: [{
    localAssetId: attachedId, uploadId: '10000000-0000-4000-8000-000000000003',
    sha256, mimeType: 'image/webp', size: bytes.byteLength,
  }],
  tasks: [{ id: '10000000-0000-4000-8000-000000000004', surface: 'google_lens', englishQuery: 'part', resultLimit: 10, imageAssetIds: [attachedId], enabled: true, status: 'draft' }],
}

describe('ImageTransfer', () => {
  it('materializes only an attached verified image and deletes the one-use file', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'aivoya-transfer-'))
    const sourceDirectory = join(directory, 'assets', plan.id)
    await mkdir(sourceDirectory, { recursive: true })
    await writeFile(join(sourceDirectory, `${attachedId}.webp`), bytes)
    const transfer = new ImageTransfer({ assetRoot: join(directory, 'assets'), getActivePlan: () => plan })

    await expect(transfer.materializeForUpload('10000000-0000-4000-8000-000000000009'))
      .rejects.toThrow('IMAGE_NOT_IN_ACTIVE_PLAN')
    const file = await transfer.materializeForUpload(attachedId)
    expect(file.mimeType).toBe('image/webp')
    expect(file.path).not.toContain(sourceDirectory)
    await file.dispose()
    await expect(access(file.path)).rejects.toThrow()
  })

  it('rejects a tampered app-owned copy', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'aivoya-transfer-'))
    const sourceDirectory = join(directory, 'assets', plan.id)
    await mkdir(sourceDirectory, { recursive: true })
    const tampered = Buffer.from(bytes)
    tampered[tampered.length - 1] = tampered[tampered.length - 1]! ^ 0xff
    await writeFile(join(sourceDirectory, `${attachedId}.webp`), tampered)
    const transfer = new ImageTransfer({ assetRoot: join(directory, 'assets'), getActivePlan: () => plan })

    await expect(transfer.materializeForUpload(attachedId)).rejects.toThrow('IMAGE_HASH_MISMATCH')
  })
})
