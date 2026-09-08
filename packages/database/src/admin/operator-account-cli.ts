import { createOperatorAccount } from './operator-account-provisioning.js'

/**
 * CLI to create/rotate an internal Aivoya operator account (operator console, system.admin).
 * Idempotent — safe to re-run (rotates the password, re-grants the role).
 *
 * Usage (email may be passed as the first arg or OPERATOR_EMAIL):
 *   DATABASE_URL=<canonical> OPERATOR_PASSWORD=<strong> \
 *     npm run db:create-operator --workspace @aivoya/database -- admin@szyqai.com
 *
 * Env:
 *   DATABASE_URL / DATABASE_DIRECT_URL  canonical DB (a connection that can SET LOCAL ROLE aivoya_owner)
 *   OPERATOR_EMAIL                       operator email (or pass as argv[2])
 *   OPERATOR_PASSWORD                    plaintext password, >= 12 chars (hashed before storage)
 *   OPERATOR_DISPLAY_NAME                display name (default 'SZYQAI 运营主账号')
 *   OPERATOR_TENANT_ID                   existing tenant UUID to place the operator in (reuses that
 *                                        tenant's membership — use this to promote an existing
 *                                        account without creating a second membership)
 *   OPERATOR_TENANT_SLUG / _NAME         internal tenant for the fresh path (defaults aivoya-internal)
 */
async function main(): Promise<void> {
  const databaseUrl = process.env.DATABASE_URL ?? process.env.DATABASE_DIRECT_URL
  const email = process.argv[2] ?? process.env.OPERATOR_EMAIL
  const password = process.env.OPERATOR_PASSWORD
  const displayName = process.env.OPERATOR_DISPLAY_NAME ?? 'SZYQAI 运营主账号'
  const tenantId = process.env.OPERATOR_TENANT_ID
  const tenantSlug = process.env.OPERATOR_TENANT_SLUG
  const tenantName = process.env.OPERATOR_TENANT_NAME

  if (!databaseUrl || !email || !password) {
    console.error(
      'Required: DATABASE_URL (or DATABASE_DIRECT_URL), OPERATOR_PASSWORD (>=12 chars), and an email (argv or OPERATOR_EMAIL).',
    )
    process.exit(1)
    return
  }

  const result = await createOperatorAccount(databaseUrl, {
    email,
    displayName,
    password,
    now: new Date().toISOString(),
    ...(tenantId ? { tenantId } : {}),
    ...(tenantSlug ? { tenantSlug } : {}),
    ...(tenantName ? { tenantName } : {}),
  })
  // Never print the password. Confirm identity + placement only.
  console.log('Operator account ready:', JSON.stringify({ email: result.email, userId: result.userId, tenantId: result.tenantId }, null, 2))
}

main().catch((error: unknown) => {
  const code = error instanceof Error ? error.message : String(error)
  console.error('createOperator failed:', code)
  process.exit(1)
})
