import { createAssetsClient, createGenerationClient, type AssetsClient, type GenerationClient } from './assets.js'
import type { ApiClient } from './client.js'
import { createJobsClient, type JobsClient } from './jobs.js'
import { createKnowledgeClient, type KnowledgeClient } from './knowledge.js'
import { createProductsClient, type ProductsClient } from './products.js'
import { createUploadsClient, type UploadsClient } from './uploads.js'

export interface PhaseOneClient {
  readonly uploads: UploadsClient
  readonly products: ProductsClient
  readonly knowledge: KnowledgeClient
  readonly assets: AssetsClient
  readonly generation: GenerationClient
  readonly jobs: JobsClient
}

export function createPhaseOneClient(client: ApiClient): PhaseOneClient {
  return {
    uploads: createUploadsClient(client),
    products: createProductsClient(client),
    knowledge: createKnowledgeClient(client),
    assets: createAssetsClient(client),
    generation: createGenerationClient(client),
    jobs: createJobsClient(client),
  }
}
