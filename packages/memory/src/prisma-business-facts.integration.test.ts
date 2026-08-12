import { createHash, randomUUID } from 'node:crypto'

import { getPostgres16Fixture } from '@aivoya/database/testing'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import type { MemoryAccessContext } from './contracts.js'
import { PrismaBusinessFactSource } from './prisma-business-facts.js'

describe('PrismaBusinessFactSource', () => {
  const admin = getPostgres16Fixture().createAdminClient()
  const source = new PrismaBusinessFactSource()
  let actorId: string
  let tenantId: string
  let otherTenantId: string
  let productId: string
  let evidenceId: string

  beforeAll(async () => {
    const actor = await admin.user.create({
      data: { emailNormalized: `memory-facts-${randomUUID()}@aivoya.local`, displayName: 'Memory Facts' },
    })
    actorId = actor.id
    tenantId = (await admin.tenant.create({
      data: { slug: `memory-facts-${randomUUID()}`, name: 'Memory Facts', createdById: actor.id },
    })).id
    otherTenantId = (await admin.tenant.create({
      data: { slug: `memory-facts-other-${randomUUID()}`, name: 'Other Facts', createdById: actor.id },
    })).id

    const product = await admin.product.create({ data: {
      tenantId, name: 'Precision Gear', description: 'Fineblanked recliner gear',
      createdById: actorId, updatedById: actorId,
    } })
    productId = product.id
    const upload = await admin.fileUpload.create({ data: {
      tenantId, providerKey: 's3', providerUploadId: randomUUID(),
      objectKey: `tenants/${tenantId}/memory-facts/manual.pdf`, originalName: 'manual.pdf',
      declaredMimeType: 'application/pdf', declaredSize: 10n, detectedMimeType: 'application/pdf',
      verifiedSize: 10n, sha256: 'a'.repeat(64), status: 'COMPLETED', partSize: 5_242_880n,
      partCount: 1, expiresAt: new Date(Date.now() + 60_000), completedAt: new Date(), createdById: actorId,
    } })
    const file = await admin.productFile.create({ data: {
      tenantId, productId, uploadId: upload.id, objectKey: upload.objectKey,
      originalName: upload.originalName, mimeType: 'application/pdf', size: 10n,
      sha256: 'a'.repeat(64), kind: 'DOCUMENT', status: 'PARSED', createdById: actorId,
    } })
    const entry = await admin.knowledgeEntry.create({ data: {
      tenantId, productId, dimension: 'FACTS', currentVersionNumber: 1,
      createdById: actorId, updatedById: actorId,
    } })
    const version = await admin.knowledgeVersion.create({ data: {
      tenantId, entryId: entry.id, versionNumber: 1, title: 'Verified tolerance',
      body: 'The controlled gear tolerance is ±0.02 mm.', confidence: 96,
      origin: 'HUMAN_REVISED', createdById: actorId,
    } })
    evidenceId = (await admin.knowledgeEvidence.create({ data: {
      tenantId, knowledgeVersionId: version.id, productFileId: file.id,
      locatorType: 'PAGE', pageNumber: 7, excerpt: 'Tolerance ±0.02 mm',
      excerptSha256: createHash('sha256').update('Tolerance ±0.02 mm').digest('hex'), confidence: 99,
    } })).id
  })

  afterAll(async () => admin.$disconnect())

  it('loads current product facts and evidence references from the business source of truth', async () => {
    const facts = await source.load(context(tenantId), {
      goal: 'Prepare a verified quotation.',
      entity: { type: 'product', id: productId },
      maxItems: 10,
    })

    expect(facts).toEqual([
      expect.objectContaining({ id: productId, kind: 'PRODUCT', text: expect.stringContaining('Precision Gear') }),
      expect.objectContaining({
        kind: 'KNOWLEDGE_FACT',
        text: 'Verified tolerance: The controlled gear tolerance is ±0.02 mm.',
        evidenceRefs: [`knowledge-evidence:${evidenceId}`],
        priority: 96,
      }),
    ])
  })

  it('returns no foreign-tenant entity facts through RLS', async () => {
    await expect(source.load(context(otherTenantId), {
      goal: 'Try to cross tenant boundary.',
      entity: { type: 'product', id: productId },
      maxItems: 10,
    })).resolves.toEqual([])
  })

  function context(currentTenantId: string): MemoryAccessContext {
    return {
      tenantId: currentTenantId,
      agentId: 'sales-agent',
      actorKind: 'LONG_LIVED',
      actorId,
      requestId: randomUUID(),
    }
  }
})
