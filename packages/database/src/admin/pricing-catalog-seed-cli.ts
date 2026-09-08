import { seedPricingCatalog } from './pricing-catalog-seed.js'

async function main(): Promise<void> {
  const databaseUrl = process.env.DATABASE_URL
  if (!databaseUrl) {
    console.error('DATABASE_URL is required')
    process.exit(1)
    return
  }
  const result = await seedPricingCatalog(databaseUrl)
  console.log('Pricing catalog seeded:', JSON.stringify(result, null, 2))
}

main().catch((error: unknown) => {
  console.error('Pricing catalog seed failed:', error)
  process.exit(1)
})
