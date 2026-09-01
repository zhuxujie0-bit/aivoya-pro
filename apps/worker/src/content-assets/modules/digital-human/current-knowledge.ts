import { createHash } from 'node:crypto'

import { withTenantTransaction } from '@aivoya/database'

import { ContentAssetModuleOutputError } from '../types.js'
import type { DigitalHumanKnowledgePoint } from './grounded-script.js'

const SYSTEM_ACTOR_ID = '00000000-0000-4000-8000-000000000000'
const MAX_KNOWLEDGE_POINTS = 12

export async function loadCurrentDigitalHumanKnowledge(input: Readonly<{
  tenantId: string
  productId: string
  requestId: string
  runTransaction?: typeof withTenantTransaction
}>): Promise<readonly DigitalHumanKnowledgePoint[]> {
  const runTransaction = input.runTransaction ?? withTenantTransaction
  const result = await runTransaction(
    { tenantId: input.tenantId, actorId: SYSTEM_ACTOR_ID, requestId: input.requestId },
    async (tx) => {
      const entries = await tx.knowledgeEntry.findMany({
        where: {
          tenantId: input.tenantId,
          productId: input.productId,
          status: 'ACTIVE',
          deletedAt: null,
        },
        select: { id: true, currentVersionNumber: true },
        orderBy: { id: 'asc' },
      })
      if (entries.length === 0) return []

      const currentByEntry = new Map(entries.map(({ id, currentVersionNumber }) => [
        id,
        currentVersionNumber,
      ]))
      const versions = await tx.knowledgeVersion.findMany({
        where: {
          tenantId: input.tenantId,
          OR: entries.map(({ id, currentVersionNumber }) => ({
            entryId: id,
            versionNumber: currentVersionNumber,
          })),
        },
        select: {
          id: true,
          entryId: true,
          versionNumber: true,
          title: true,
          body: true,
          confidence: true,
          origin: true,
          evidence: { select: { id: true }, orderBy: { id: 'asc' } },
        },
        orderBy: [{ confidence: 'desc' }, { id: 'asc' }],
        take: MAX_KNOWLEDGE_POINTS,
      })

      return versions.map((version): DigitalHumanKnowledgePoint => {
        const title = version.title.trim()
        const body = version.body.trim()
        if (currentByEntry.get(version.entryId) !== version.versionNumber
          || !title || !body
          || !Number.isInteger(version.versionNumber) || version.versionNumber <= 0) {
          throw new ContentAssetModuleOutputError('CONTENT_ASSET_OUTPUT_INVALID')
        }
        return {
          entryId: version.entryId,
          versionId: version.id,
          versionNumber: version.versionNumber,
          title,
          body,
          confidence: version.confidence,
          origin: version.origin,
          evidenceIds: version.evidence.map(({ id }) => id),
          contentSha256: createHash('sha256').update(`${title}\n${body}`).digest('hex'),
        }
      })
    },
  )
  if (result.length === 0) {
    throw new ContentAssetModuleOutputError('CONTENT_ASSET_OUTPUT_INCOMPLETE')
  }
  return result
}
