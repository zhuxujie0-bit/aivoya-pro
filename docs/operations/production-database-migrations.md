# Production database migrations

This runbook covers the two independent PostgreSQL databases used by the
production release: the canonical business/runtime database and the Web
database used by `apps/web`'s legacy in-app service layer. A release is not
ready to cut over until both migration paths and their checks succeed.

## Environment contract

The four URL variables have separate responsibilities:

| Database | Runtime URL | Direct/migrator URL | Role boundary |
| --- | --- | --- | --- |
| Canonical | `DATABASE_URL` | `DATABASE_DIRECT_URL` | Runtime uses the least-privilege application role; direct access is deployment-only and has migration DDL permission. |
| Web | `WEB_DATABASE_URL` | `WEB_DATABASE_DIRECT_URL` | Runtime uses the least-privilege Web application role; direct access is deployment-only and has Web migration DDL permission. |

The Web application and its Prisma config currently read `DATABASE_URL`.
When starting the Web runtime, inject the value of `WEB_DATABASE_URL` into
that process as `DATABASE_URL`. When deploying Web migrations, map the direct
URL only for the child process:

```bash
DATABASE_URL="$DATABASE_DIRECT_URL" npm run db:deploy:canonical
DATABASE_URL="$WEB_DATABASE_DIRECT_URL" npm run db:deploy:web
```

These assignments are process-scoped. Do not export the Web direct URL as the
global `DATABASE_URL`, and do not give a runtime service a migrator URL.

`apps/web/prisma.config.ts` is the only Web Prisma configuration source. Do
not add a second config file or make the Web migration command infer a target.

## Target identity and preflight

Before any production migration, obtain the Web target from the running Web
service using T1's read-only diagnostic:

```bash
scripts/use-node24 node scripts/diagnose-web-runtime.mjs
```

Record the returned `targetFingerprint`, `databaseName`, `runtimeRole`, and
release identity in the release receipt. The diagnostic reads the running
Web process environment, resolves its release, and checks the Web baseline and
migration state. Its output is redacted and must not contain a DSN.

Compare the target fingerprint with the database reached by the configured
Web runtime/direct pair before proceeding. The canonical and Web fingerprints
must be different. Never derive a production target by replacing the database
name in the canonical URL: databases can differ in host, port, credentials,
network route, or server topology even when a guessed name looks plausible.
If identity, role, PostgreSQL protocol, or fingerprint matching cannot be
proved, stop and request an operator decision.

The runtime role is for application queries and permitted business writes only;
it must not be used to apply schema migrations. The migrator role is for the
explicit deployment step and migration history checks only; it must not be
configured in the long-running API, Worker, or Web runtime.

## Backup naming and verification

Create a protected backup directory before migration, with a release-specific
timestamp and candidate SHA, for example:

```text
<backup-root>/<UTC-timestamp>-<candidate-sha>/
  canonical-<UTC-timestamp>-<candidate-sha>.dump
  web-<UTC-timestamp>-<candidate-sha>.dump
  roles-<UTC-timestamp>-<candidate-sha>.sql
  manifest.json
```

The angle-bracket values are placeholders, not literal production values.
Keep canonical and Web dumps as separate files and label their target
fingerprints in the manifest without recording credentials. A dump is usable
only after an independent `pg_restore --list` check succeeds. Preserve the
backup and its verification receipt until the release has passed its recovery
checkpoint.

## Migration order and cutover

Run the release in this order:

1. Verify candidate SHA, both database identities, both direct URLs, and both
   backup checks.
2. Apply canonical migrations with `db:deploy:canonical` using only
   `DATABASE_DIRECT_URL`, then verify canonical migration status.
3. Apply Web migrations with `db:deploy:web` using only
   `WEB_DATABASE_DIRECT_URL`, then verify Web migration status and its baseline
   schema.
4. Confirm both databases report no pending or failed migrations, and record
   the results.
5. Only after both paths succeed, stop/switch/restart the release and run
   health checks. A failed migration leaves the current version in place.

The existing root `db:deploy` is only the canonical compatibility alias. It
does not migrate the Web database and must not be used as evidence that both
databases are current.

## Failure, rollback, and manual recovery

These migrations are additive release changes. Do not automatically execute a
down migration or a `rollback.sql`: reversing schema changes can destroy data,
break the previous application, or make the two database histories diverge.
An application rollback after a health failure may restore the previous
release links and service configuration, but it must not silently reverse
database migrations.

Database restoration is a separate, manually authorized operation. The
operator must first pause the release, confirm the affected database and
backup fingerprint, verify the dump again, assess writes made after the
backup, and approve the restore target and downtime. Only then may an operator
restore the selected database using the corresponding dump and migrator/admin
procedure, followed by migration status, service health, and tenant-isolation
checks. If either database's identity or recovery point is ambiguous, stop;
do not substitute the other database or infer a target from its URL.
