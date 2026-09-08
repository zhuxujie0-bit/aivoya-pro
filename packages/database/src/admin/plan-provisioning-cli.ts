import { assignPlanToTenant } from './plan-provisioning.js'

async function main(): Promise<void> {
  const databaseUrl = process.env.DATABASE_URL
  const tenantId = process.env.TENANT_ID
  const planKey = process.env.PLAN_KEY
  const now = process.env.NOW ?? new Date().toISOString()
  if (!databaseUrl || !tenantId || !planKey) {
    console.error('Required env: DATABASE_URL, TENANT_ID, PLAN_KEY (optional NOW)')
    process.exit(1)
    return
  }
  const result = await assignPlanToTenant(databaseUrl, { tenantId, planKey, now })
  console.log('Plan assigned:', JSON.stringify(result, null, 2))
}

main().catch((error: unknown) => {
  console.error('assignPlan failed:', error)
  process.exit(1)
})
