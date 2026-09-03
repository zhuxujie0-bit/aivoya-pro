import { createHash } from 'node:crypto'

import { withTenantTransaction } from '@aivoya/database'

import { ContentAssetModuleOutputError } from '../types.js'
import type { DigitalHumanKnowledgePoint } from './grounded-script.js'

const SYSTEM_ACTOR_ID = '00000000-0000-4000-8000-000000000000'

export async function loadFrozenDigitalHumanKnowledge(input: Readonly<{
  tenantId: string
  productId: string
  requestId: string
  knowledgeVersionIds: readonly string[]
  evidenceIds: readonly string[]
  runTransaction?: typeof withTenantTransaction
}>): Promise<readonly DigitalHumanKnowledgePoint[]> {
  if (input.knowledgeVersionIds.length === 0
    || input.knowledgeVersionIds.length > 128
    || new Set(input.knowledgeVersionIds).size !== input.knowledgeVersionIds.length
    || input.evidenceIds.length === 0
    || input.evidenceIds.length > 1_024
    || new Set(input.evidenceIds).size !== input.evidenceIds.length) {
    throw new ContentAssetModuleOutputError('CONTENT_ASSET_OUTPUT_INCOMPLETE')
  }
  const runTransaction = input.runTransaction ?? withTenantTransaction
  const result = await runTransaction(
    { tenantId: input.tenantId, actorId: SYSTEM_ACTOR_ID, requestId: input.requestId },
    async (tx) => {
      const versions = await tx.knowledgeVersion.findMany({
        where: {
          tenantId: input.tenantId,
          id: { in: [...input.knowledgeVersionIds] },
          entry: { productId: input.productId },
        },
        select: {
          id: true,
          entryId: true,
          versionNumber: true,
          title: true,
          body: true,
          confidence: true,
          origin: true,
          evidence: {
            where: { id: { in: [...input.evidenceIds] } },
            select: { id: true },
            orderBy: { id: 'asc' },
          },
          entry: { select: { productId: true } },
        },
      })

      if (versions.length !== input.knowledgeVersionIds.length) {
        throw new ContentAssetModuleOutputError('CONTENT_ASSET_OUTPUT_INVALID')
      }
      const byId = new Map(versions.map((version) => [version.id, version]))
      const accountedEvidence = new Set(versions.flatMap((version) =>
        version.evidence.map(({ id }) => id)))
      if (input.evidenceIds.some((id) => !accountedEvidence.has(id))) {
        throw new ContentAssetModuleOutputError('CONTENT_ASSET_OUTPUT_INVALID')
      }

      return input.knowledgeVersionIds.map((versionId): DigitalHumanKnowledgePoint => {
        const version = byId.get(versionId)
        if (!version) throw new ContentAssetModuleOutputError('CONTENT_ASSET_OUTPUT_INVALID')
        const title = version.title.trim()
        const body = version.body.trim()
        if (version.entry.productId !== input.productId
          || !title || !body || version.evidence.length === 0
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
  return result
}
