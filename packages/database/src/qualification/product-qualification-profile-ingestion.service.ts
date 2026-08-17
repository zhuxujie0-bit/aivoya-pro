import {
  prepareStructuredProductQualificationProfileIngestion,
  type StructuredProductQualificationProfileIngestionInput,
} from '@aivoya/buyer-qualification'
import type { Prisma } from '../generated/prisma/client.js'
import type { TenantTransactionContext } from '../tenant-transaction.js'
import { ProductQualificationProfileStore } from './product-qualification-profile-store.js'

type ProductQualificationProfileAppender = Pick<ProductQualificationProfileStore, 'append'>

export class ProductQualificationProfileIngestionService {
  constructor(private readonly profiles: ProductQualificationProfileAppender = new ProductQualificationProfileStore()) {}

  async ingest(
    tx: Prisma.TransactionClient,
    context: TenantTransactionContext,
    input: StructuredProductQualificationProfileIngestionInput & {
      profileVersionId?: string
      canonicalMetadata?: Prisma.InputJsonValue
    },
  ) {
    const prepared = prepareStructuredProductQualificationProfileIngestion(input)
    const appended = await this.profiles.append(tx, context, {
      draft: prepared.draft,
      effectiveAt: prepared.effectiveAt,
      evidence: prepared.evidence,
      ...(input.profileVersionId ? { profileVersionId: input.profileVersionId } : {}),
      ...(input.canonicalMetadata ? { canonicalMetadata: input.canonicalMetadata } : {}),
    })
    return { ...appended, evidence: prepared.evidence }
  }
}
