import { publicPricingCatalogSchema } from '@aivoya/contracts/pricing/public-catalog'
import type { z } from 'zod'

import type { ApiClient, RequestControlOptions } from './client.js'

type PublicPricingCatalog = z.output<typeof publicPricingCatalogSchema>

export interface PricingClient {
  /** GET /pricing/catalog — customer-safe plans, credits, and top-up packs. */
  catalog(options?: RequestControlOptions): Promise<PublicPricingCatalog>
}

export function createPricingClient(client: ApiClient): PricingClient {
  return {
    catalog: (options) => client.get('/pricing/catalog', publicPricingCatalogSchema, options),
  }
}
