import { Controller, Get } from '@nestjs/common'
import { toPublicPricingCatalog } from '@aivoya/contracts/pricing/public-catalog'

/**
 * Public pricing catalog endpoint.
 *
 * `GET /pricing/catalog` (reached by clients as `/api/v1/pricing/catalog`) returns
 * the customer-safe pricing catalog — plans, credits, and top-up packs. No auth:
 * pricing is public marketing information and the desktop app renders it pre-login.
 * The internal `costRmb` field is never included (stripped by `toPublicPricingCatalog`).
 */
@Controller('pricing')
export class PricingController {
  @Get('catalog')
  catalog() {
    return toPublicPricingCatalog()
  }
}
