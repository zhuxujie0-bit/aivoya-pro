import { resetMonthlyQuotas } from './monthly-quota-reset.js'

async function main(): Promise<void> {
  const databaseUrl = process.env.DATABASE_URL ?? process.env.DATABASE_DIRECT_URL
  const now = process.env.NOW ?? new Date().toISOString()
  if (!databaseUrl) {
    console.error('Required env: DATABASE_URL (or DATABASE_DIRECT_URL) (optional NOW)')
    process.exit(1)
    return
  }
  const result = await resetMonthlyQuotas(databaseUrl, { now })
  console.log('Monthly quotas reset:', JSON.stringify(result, null, 2))
}

main().catch((error: unknown) => {
  console.error('resetMonthlyQuotas failed:', error)
  process.exit(1)
})
