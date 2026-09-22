import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readlinkSync,
  realpathSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import test from 'node:test'

const script = fileURLToPath(new URL('./deploy-production.sh', import.meta.url))
const scriptSource = readFileSync(script, 'utf8')
const databaseEnvironmentKeys = ['DATABASE_DIRECT_URL', 'WEB_DATABASE_DIRECT_URL', 'WEB_DATABASE_URL', 'WORKER_DATABASE_URL', 'DATABASE_URL']

function isolatedEnvironment(overrides = {}) {
  const environment = { ...process.env }
  for (const key of databaseEnvironmentKeys) delete environment[key]
  return { ...environment, ...overrides }
}

function executable(path, content) {
  writeFileSync(path, `#!/usr/bin/env bash\nset -euo pipefail\n${content}`)
  chmodSync(path, 0o755)
}

function runDeploy(args, env = {}) {
  return spawnSync('bash', [script, ...args], {
    encoding: 'utf8',
    env: isolatedEnvironment(env),
  })
}

function createFixture({
  canonicalMigration = 'changed',
  webMigration = 'same',
  canonicalRuntimeUrl = 'postgresql://app:secret@canonical-db.example.invalid:5432/aivoya',
  canonicalDirectUrl = 'postgresql://migrator:secret@canonical-db.example.invalid:5432/aivoya',
  webRuntimeUrl = 'postgresql://web-app:runtime-secret@web-db.example.invalid:5432/aivoya_web',
  webDirectUrl = 'postgresql://web-migrator:direct-secret@web-db.example.invalid:5432/aivoya_web',
  webDumpInvalid = false,
  webMigrationExit = 0,
  webPendingMigrationCount = 0,
  webFailedMigrationCount = 0,
  migrationExit = 0,
  healthExit = 0,
  stopExit = 0,
  switchFailAt = 0,
  nodeVersion = 'v26.8.1',
} = {}) {
  const directory = mkdtempSync(join(tmpdir(), 'aivoya-deploy-'))
  const backendRoot = join(directory, 'opt', 'aivoya')
  const websiteRoot = join(directory, 'opt', 'aivoya-website')
  const systemdDir = join(directory, 'systemd')
  const nginxConfig = join(directory, 'nginx', 'aivoya.conf')
  const bin = join(directory, 'bin')
  const source = join(directory, 'source')
  const callLog = join(directory, 'calls.log')
  const sha = 'a'.repeat(40)
  const oldBackend = join(backendRoot, 'releases', 'old-backend')
  const oldWebsite = join(websiteRoot, 'releases', 'old-website')
  const backendCurrent = join(backendRoot, 'current')
  const websiteCurrent = join(websiteRoot, 'current')
  const archive = join(backendRoot, 'incoming', `${sha}.tar.gz`)

  for (const path of [
    join(backendRoot, 'releases'),
    join(backendRoot, 'shared'),
    join(backendRoot, 'incoming'),
    join(websiteRoot, 'releases'),
    systemdDir,
    dirname(nginxConfig),
    bin,
    join(source, 'website'),
    join(source, 'node_modules'),
    join(source, 'apps', 'web', 'prisma', 'migrations'),
    join(source, 'packages', 'database', 'prisma', 'migrations'),
  ]) mkdirSync(path, { recursive: true })

  mkdirSync(oldBackend)
  mkdirSync(oldWebsite)
  writeFileSync(join(oldBackend, 'version'), 'old backend')
  writeFileSync(join(oldWebsite, 'index.html'), 'old website')
  symlinkSync(oldBackend, backendCurrent)
  symlinkSync(oldWebsite, websiteCurrent)
  writeFileSync(join(backendRoot, 'shared', '.env'), [
    ...(canonicalDirectUrl === null ? [] : [`DATABASE_DIRECT_URL=${canonicalDirectUrl}`]),
    `DATABASE_URL=${canonicalRuntimeUrl}`,
    ...(webRuntimeUrl === null ? [] : [`WEB_DATABASE_URL=${webRuntimeUrl}`]),
    ...(webDirectUrl === null ? [] : [`WEB_DATABASE_DIRECT_URL=${webDirectUrl}`]),
  ].join('\n') + '\n')
  writeFileSync(join(backendRoot, 'shared', 'mail.db'), 'sqlite data')
  writeFileSync(nginxConfig, 'server {}\n')
  for (const service of ['aivoya-web-runtime.service', 'aivoya-api.service', 'aivoya-worker.service']) {
    writeFileSync(join(systemdDir, service), `[Unit]\nDescription=${service}\n`)
  }

  for (const [relativeRoot, state, label] of [
    ['packages/database/prisma/migrations', canonicalMigration, 'canonical'],
    ['apps/web/prisma/migrations', webMigration, 'web'],
  ]) {
    const oldRoot = join(oldBackend, relativeRoot)
    const releaseRoot = join(source, relativeRoot)
    mkdirSync(join(oldRoot, '00000000000000_base'), { recursive: true })
    mkdirSync(join(releaseRoot, '00000000000000_base'), { recursive: true })
    writeFileSync(join(oldRoot, '00000000000000_base', 'migration.sql'), `${label}-base\n`)
    writeFileSync(join(releaseRoot, '00000000000000_base', 'migration.sql'), `${label}-base\n`)
    if (state === 'changed' || state === 'both') {
      mkdirSync(join(releaseRoot, `20260904100000_${label}_change`), { recursive: true })
      writeFileSync(join(releaseRoot, `20260904100000_${label}_change`, 'migration.sql'), `${label}-change\n`)
    }
  }
  writeFileSync(join(source, 'package.json'), '{"name":"fixture","private":true}\n')
  writeFileSync(join(source, 'website', 'package.json'), '{"name":"website-fixture","private":true}\n')
  mkdirSync(join(source, 'node_modules', 'pg'), { recursive: true })
  writeFileSync(join(source, 'node_modules', 'pg', 'package.json'), '{"type":"commonjs"}\n')
  writeFileSync(join(source, 'node_modules', 'pg', 'index.js'), `
const fs = require('node:fs')
class Client {
  async connect() {}
  async end() {}
  async query(sql) {
    if (sql.includes('WITH expected_migrations')) {
      fs.appendFileSync(process.env.AIVOYA_CALL_LOG, 'web-migration-table-status\\n')
      return { rows: [{
        pendingMigrationCount: Number(process.env.AIVOYA_WEB_PENDING_MIGRATION_COUNT || 0),
        failedMigrationCount: Number(process.env.AIVOYA_WEB_FAILED_MIGRATION_COUNT || 0),
      }] }
    }
    return { rows: [] }
  }
}
module.exports = { Client }
`)
  execFileSync('tar', ['-czf', archive, '-C', source, '.'])

  executable(join(bin, 'npm'), `
printf 'npm %s\\n' "$*" >>"$AIVOYA_CALL_LOG"
if [[ "$*" == *"db:deploy:canonical"* ]]; then
  printf 'canonical-migrate\\n' >>"$AIVOYA_CALL_LOG"
  exit "$AIVOYA_MIGRATION_EXIT"
fi
if [[ "$*" == *"db:deploy:web"* ]]; then
  printf 'web-migrate\\n' >>"$AIVOYA_CALL_LOG"
  exit "$AIVOYA_WEB_MIGRATION_EXIT"
fi
if [[ "$*" == *"migrate status"* ]]; then printf 'migration-status\\n' >>"$AIVOYA_CALL_LOG"; fi
if [[ "$*" == *"migrate diff"* ]]; then printf 'schema-diff\\n' >>"$AIVOYA_CALL_LOG"; fi
if [[ "$*" == *"--prefix website run build"* ]]; then
  mkdir -p website/dist
  printf '<!doctype html>\\n' >website/dist/index.html
fi
if [[ "$*" == *"run build"* ]]; then
  mkdir -p apps/web/dist apps/web/dist-internal
  printf '<!doctype html>\\n' >apps/web/dist/index.html
  printf '<!doctype html>\\n' >apps/web/dist-internal/internal.html
fi
`)
  executable(join(bin, 'pg_dump'), `
printf 'pg_dump\\n' >>"$AIVOYA_CALL_LOG"
for argument in "$@"; do
  if [[ "$argument" == --file=* ]]; then
    : >"\${argument#--file=}"
  fi
done
`)
  executable(join(bin, 'pg_dumpall'), `
printf 'pg_dumpall\\n' >>"$AIVOYA_CALL_LOG"
printf '%s\\n' '-- role backup'
`)
  executable(join(bin, 'pg_restore'), `
printf 'pg_restore %s\\n' "$*" >>"$AIVOYA_CALL_LOG"
if [[ "$AIVOYA_WEB_DUMP_INVALID" == 1 && "$*" == *"database.dump"* ]]; then exit 1; fi
`)
  executable(join(bin, 'psql'), `
sql="$*"
printf 'psql\\n' >>"$AIVOYA_CALL_LOG"
if [[ "$sql" == *"GRANT USAGE ON SCHEMA public TO %I"* && "$sql" == *"GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO %I"* && "$sql" == *"GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO %I"* ]]; then printf 'existing-object-grants\\n' >>"$AIVOYA_CALL_LOG"; fi
if [[ "$sql" == *"REVOKE ALL ON TABLE public._prisma_migrations"* ]]; then printf 'runtime-migrations-revoked\\n' >>"$AIVOYA_CALL_LOG"; fi
if [[ "$sql" == *"ALTER DEFAULT PRIVILEGES"* && "$sql" == *"GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES"* ]]; then printf 'default-table-privileges-granted\\n' >>"$AIVOYA_CALL_LOG"; fi
if [[ "$sql" == *"ALTER DEFAULT PRIVILEGES"* && "$sql" == *"GRANT USAGE, SELECT ON SEQUENCES"* ]]; then printf 'default-sequence-privileges-granted\\n' >>"$AIVOYA_CALL_LOG"; fi
`)
  executable(join(bin, 'systemctl'), `
printf 'systemctl %s\\n' "$*" >>"$AIVOYA_CALL_LOG"
if [[ "\${1:-}" == stop ]]; then exit "$AIVOYA_STOP_EXIT"; fi
`)
  executable(join(bin, 'nginx'), `printf 'nginx %s\\n' "$*" >>"$AIVOYA_CALL_LOG"\n`)
  executable(join(bin, 'curl'), `
printf 'curl %s\\n' "$*" >>"$AIVOYA_CALL_LOG"
exit "$AIVOYA_HEALTH_EXIT"
`)
executable(join(bin, 'node'), `
if [[ "\${1:-}" == --version ]]; then printf '%s\\n' "$AIVOYA_NODE_VERSION"; exit 0; fi
if [[ "$*" == *"require('node:fs').renameSync"* ]]; then
  counter_file="$AIVOYA_SWITCH_COUNTER"
  counter=0
  if [[ -f "$counter_file" ]]; then counter="$(<"$counter_file")"; fi
  counter=$((counter + 1))
  printf '%s' "$counter" >"$counter_file"
  if [[ "$AIVOYA_SWITCH_FAIL_AT" != 0 && "$counter" == "$AIVOYA_SWITCH_FAIL_AT" ]]; then
    exit 23
  fi
fi
exec "${process.execPath}" "$@"
`)

  const env = {
    AIVOYA_CALL_LOG: callLog,
    AIVOYA_DEPLOY_TEST_MODE: '1',
    AIVOYA_DEPLOY_ROOT: backendRoot,
    AIVOYA_WEBSITE_ROOT: websiteRoot,
    AIVOYA_SYSTEMD_DIR: systemdDir,
    AIVOYA_NGINX_CONFIG: nginxConfig,
    AIVOYA_DEPLOY_TEST_BIN: bin,
    AIVOYA_HEALTH_ATTEMPTS: '1',
    AIVOYA_HEALTH_INTERVAL: '0',
    AIVOYA_MIGRATION_EXIT: String(migrationExit),
    AIVOYA_WEB_MIGRATION_EXIT: String(webMigrationExit),
    AIVOYA_WEB_PENDING_MIGRATION_COUNT: String(webPendingMigrationCount),
    AIVOYA_WEB_FAILED_MIGRATION_COUNT: String(webFailedMigrationCount),
    AIVOYA_WEB_DUMP_INVALID: webDumpInvalid ? '1' : '0',
    AIVOYA_TEST_WEB_RUNTIME_URL: webRuntimeUrl,
    AIVOYA_STOP_EXIT: String(stopExit),
    AIVOYA_HEALTH_EXIT: String(healthExit),
    AIVOYA_SWITCH_COUNTER: join(directory, 'switch-counter'),
    AIVOYA_SWITCH_FAIL_AT: String(switchFailAt),
    AIVOYA_NODE_VERSION: nodeVersion,
  }

  return {
    archive,
    backendCurrent,
    backendRoot,
    calls: () => existsSync(callLog) ? readFileSync(callLog, 'utf8') : '',
    oldBackend,
    oldWebsite,
    run: () => runDeploy([sha, archive], env),
    sha,
    websiteCurrent,
    websiteRoot,
  }
}

test('rejects non-SHA release identifiers before touching production', () => {
  const result = runDeploy(['main', '/tmp/archive.tar.gz'])
  assert.notEqual(result.status, 0)
  assert.match(result.stderr, /invalid commit SHA/u)
})

test('offline build commands receive fixed dummy database URLs without loading production env', () => {
  assert.match(scriptSource, /BUILD_DATABASE_URL=postgresql:\/\/build:build@127\.0\.0\.1:5432\/aivoya_build_offline/u)
  assert.match(scriptSource, /run_build npm run db:validate/u)
  assert.match(scriptSource, /run_build npm run build/u)
  const buildStage = scriptSource.slice(scriptSource.indexOf('STAGE=build'), scriptSource.indexOf('STAGE=backup'))
  assert.doesNotMatch(buildStage, /source "\$ENV_FILE"/u)
})

test('migration failure leaves both current links and services untouched', () => {
  const fixture = createFixture({ migrationExit: 1 })
  const result = fixture.run()

  assert.notEqual(result.status, 0)
  assert.equal(readlinkSync(fixture.backendCurrent), fixture.oldBackend)
  assert.equal(readlinkSync(fixture.websiteCurrent), fixture.oldWebsite)
  const calls = fixture.calls()
  assert.match(calls, /db:deploy/u)
  assert.doesNotMatch(calls, /systemctl stop/u)
})

test('health failure restores both old releases and restarts services', () => {
  const fixture = createFixture({ healthExit: 1 })
  const result = fixture.run()

  assert.notEqual(result.status, 0)
  assert.equal(readlinkSync(fixture.backendCurrent), fixture.oldBackend)
  assert.equal(readlinkSync(fixture.websiteCurrent), fixture.oldWebsite)
  assert.match(fixture.calls(), /curl /u)
  assert.match(
    fixture.calls(),
    /systemctl restart aivoya-web-runtime\.service aivoya-api\.service aivoya-worker\.service/u,
  )
})

test('second link switch failure restores the first link and restarts old services', () => {
  const fixture = createFixture({ switchFailAt: 2 })
  const result = fixture.run()

  assert.notEqual(result.status, 0)
  assert.equal(readlinkSync(fixture.backendCurrent), fixture.oldBackend)
  assert.equal(readlinkSync(fixture.websiteCurrent), fixture.oldWebsite)
  assert.match(
    fixture.calls(),
    /systemctl restart aivoya-web-runtime\.service aivoya-api\.service aivoya-worker\.service/u,
  )
})

test('partial service stop failure restarts the unchanged old release', () => {
  const fixture = createFixture({ stopExit: 19 })
  const result = fixture.run()

  assert.notEqual(result.status, 0)
  assert.equal(readlinkSync(fixture.backendCurrent), fixture.oldBackend)
  assert.equal(readlinkSync(fixture.websiteCurrent), fixture.oldWebsite)
  assert.match(
    fixture.calls(),
    /systemctl restart aivoya-web-runtime\.service aivoya-api\.service aivoya-worker\.service/u,
  )
})

test('successful deployment migrates before stopping and switches both releases', () => {
  const fixture = createFixture()
  const result = fixture.run()

  assert.equal(result.status, 0, result.stderr)
  const calls = fixture.calls()
  const callLines = calls.trim().split('\n')
  assert.ok(
    callLines.indexOf('npm run build --workspace @aivoya/contracts')
      < callLines.indexOf('npm run build --workspace @aivoya/buyer-qualification'),
  )
  assert.ok(
    callLines.indexOf('npm run build') < callLines.indexOf('npm run verify:phase-one:production'),
  )
  assert.ok(calls.indexOf('db:deploy') < calls.indexOf('systemctl stop'))
  assert.match(readlinkSync(fixture.backendCurrent), new RegExp(fixture.sha, 'u'))
  assert.match(readlinkSync(fixture.websiteCurrent), new RegExp(fixture.sha, 'u'))
  assert.doesNotMatch(`${result.stdout}${result.stderr}`, /DATABASE_|PRIVATE KEY|password/iu)
})

test('migration matrix: only canonical changes', () => {
  const fixture = createFixture({ canonicalMigration: 'changed', webMigration: 'same', webDirectUrl: null })
  const result = fixture.run()
  assert.equal(result.status, 0, result.stderr)
  assert.match(result.stdout, /canonicalMigration=1 webMigration=0/u)
  assert.match(fixture.calls(), /db:deploy:canonical/u)
  assert.doesNotMatch(fixture.calls(), /db:deploy:web|migrate diff/u)
})

test('migration matrix: only Web changes', () => {
  const fixture = createFixture({ canonicalMigration: 'same', webMigration: 'changed' })
  const result = fixture.run()
  assert.equal(result.status, 0, result.stderr)
  assert.match(result.stdout, /canonicalMigration=0 webMigration=1/u)
  assert.doesNotMatch(fixture.calls(), /db:deploy:canonical/u)
  assert.match(fixture.calls(), /db:deploy:web/u)
})

test('migration matrix: both databases change', () => {
  const fixture = createFixture({ canonicalMigration: 'changed', webMigration: 'changed' })
  const result = fixture.run()
  assert.equal(result.status, 0, result.stderr)
  assert.match(result.stdout, /canonicalMigration=1 webMigration=1/u)
  assert.match(fixture.calls(), /db:deploy:canonical/u)
  assert.match(fixture.calls(), /db:deploy:web/u)
  // Web 与 canonical 是同一个库，备份一次即可。
  assert.equal((fixture.calls().match(/^pg_dump$/gmu) ?? []).length, 1)
})

test('migration matrix: neither database changes', () => {
  const fixture = createFixture({ canonicalMigration: 'same', webMigration: 'same', canonicalDirectUrl: null, webDirectUrl: null })
  const result = fixture.run()
  assert.equal(result.status, 0, result.stderr)
  assert.match(result.stdout, /canonicalMigration=0 webMigration=0/u)
  assert.doesNotMatch(fixture.calls(), /pg_dump|pg_restore|db:deploy|migrate status|migrate diff/u)
})

test('shared Web migration failure leaves the old release running before switching', () => {
  const fixture = createFixture({
    canonicalMigration: 'changed',
    webMigration: 'changed',
    webMigrationExit: 17,
    canonicalRuntimeUrl: 'postgresql://canonical-app:runtime-secret@shared-db.example.invalid:5432/shared_db',
    canonicalDirectUrl: 'postgresql://canonical-migrator:direct-secret@shared-db.example.invalid:5432/shared_db',
    webRuntimeUrl: 'postgresql://web-app:runtime-secret@shared-db.example.invalid:5432/shared_db',
    webDirectUrl: 'postgresql://web-migrator:direct-secret@shared-db.example.invalid:5432/shared_db',
  })
  const result = fixture.run()
  assert.notEqual(result.status, 0)
  assert.equal(realpathSync(fixture.backendCurrent), realpathSync(fixture.oldBackend))
  assert.doesNotMatch(fixture.calls(), /systemctl stop/u)
})

test('backup must pass pg_restore --list before migration', () => {
  const fixture = createFixture({ canonicalMigration: 'same', webMigration: 'changed', webDumpInvalid: true })
  const result = fixture.run()
  assert.notEqual(result.status, 0)
  assert.doesNotMatch(fixture.calls(), /db:deploy:web/u)
  assert.doesNotMatch(fixture.calls(), /systemctl stop/u)
})

test('Web migration failure leaves the old release running', () => {
  const fixture = createFixture({ canonicalMigration: 'same', webMigration: 'changed', webMigrationExit: 17 })
  const result = fixture.run()
  assert.notEqual(result.status, 0)
  assert.equal(readlinkSync(fixture.backendCurrent), fixture.oldBackend)
  assert.doesNotMatch(fixture.calls(), /systemctl stop/u)
})

test('health failure rolls back application links without database rollback', () => {
  const fixture = createFixture({ canonicalMigration: 'same', webMigration: 'changed', healthExit: 1 })
  const result = fixture.run()
  assert.notEqual(result.status, 0)
  assert.equal(readlinkSync(fixture.backendCurrent), fixture.oldBackend)
  assert.equal(readlinkSync(fixture.websiteCurrent), fixture.oldWebsite)
  assert.doesNotMatch(fixture.calls(), /rollback\.sql|database restore|pg_restore .*--dbname/u)
})

test('both migration paths finish before systemctl stop', () => {
  const fixture = createFixture({ canonicalMigration: 'changed', webMigration: 'changed' })
  const result = fixture.run()
  assert.equal(result.status, 0, result.stderr)
  const calls = fixture.calls()
  const stop = calls.indexOf('systemctl stop')
  assert.ok(calls.indexOf('db:deploy:canonical') < stop)
  assert.ok(calls.indexOf('db:deploy:web') < stop)
  assert.ok(calls.indexOf('psql') < stop)
})

test('database backups never authenticate as the migrator role', () => {
  // 迁移角色只对部分表有 SELECT（生产上 165 张里 117 张），用它 pg_dump 会在
  // 第一张读不到的表上中止。canonical 走库名下的 peer 认证，web 走 bootstrap 凭据。
  const deployer = readFileSync(new URL('./deploy-production.sh', import.meta.url), 'utf8')
  const dumps = deployer.match(/sudo -u postgres -- pg_dump --format=custom[^\n]*/gu) ?? []
  assert.notEqual(dumps.length, 0)
  for (const dump of dumps) {
    assert.doesNotMatch(dump, /DATABASE_DIRECT_URL/u)
    assert.match(dump, /--dbname="\$(?:[A-Z_]*DATABASE_NAME|WEB_BACKUP_URL)"/u)
  }
})

test('source deployment fails before extraction when the standard runtime is not Node 26', () => {
  const fixture = createFixture({ nodeVersion: 'v24.11.1' })
  const result = fixture.run()

  assert.notEqual(result.status, 0)
  assert.match(result.stderr, /Node runtime version is unsupported/u)
  assert.doesNotMatch(fixture.calls(), /npm |systemctl stop/u)
})

test('source deployment exports one production PATH before command discovery and runtime use', () => {
  const productionStart = scriptSource.indexOf('else\n  [[ $EUID == 0 ]]')
  const commandDiscovery = scriptSource.indexOf('for command in tar realpath node npm')
  const productionSetup = scriptSource.slice(productionStart, commandDiscovery)

  assert.ok(productionStart >= 0)
  assert.match(productionSetup, /PATH=\/usr\/local\/sbin:\/usr\/local\/bin:\/usr\/sbin:\/usr\/bin:\/sbin:\/bin/u)
  assert.match(productionSetup, /export PATH/u)
  assert.match(scriptSource, /PATH="\$\{AIVOYA_DEPLOY_TEST_BIN[^\n]+:\$PATH"/u)
  assert.ok(scriptSource.indexOf('export PATH', productionStart) < commandDiscovery)
})

test('runtime grants run even when no migrations are pending', () => {
  const fixture = createFixture({ canonicalMigration: 'same', webMigration: 'same' })
  const result = fixture.run()

  assert.equal(result.status, 0, result.stderr)
  const calls = fixture.calls()
  assert.match(result.stdout, /stage=grant-runtime/u)
  assert.match(calls, /^psql$/mu)
  assert.ok(calls.indexOf('psql') < calls.indexOf('systemctl stop'))
  assert.doesNotMatch(calls, /db:deploy/u)
})

test('missing Web runtime URL does not interrupt runtime grants', () => {
  const fixture = createFixture({ canonicalMigration: 'same', webMigration: 'same', webRuntimeUrl: null })
  const result = fixture.run()

  assert.equal(result.status, 0, result.stderr)
  assert.equal((fixture.calls().match(/^psql$/gmu) ?? []).length, 1)
})

test('runtime grants revoke migration metadata table privileges', () => {
  const fixture = createFixture({ canonicalMigration: 'same', webMigration: 'same' })
  const result = fixture.run()

  assert.equal(result.status, 0, result.stderr)
  assert.match(fixture.calls(), /runtime-migrations-revoked/u)
})

test('runtime grants cover existing public objects', () => {
  const fixture = createFixture({ canonicalMigration: 'same', webMigration: 'same' })
  const result = fixture.run()

  assert.equal(result.status, 0, result.stderr)
  assert.match(fixture.calls(), /existing-object-grants/u)
})

test('runtime grants configure default privileges for future tables', () => {
  const fixture = createFixture({ canonicalMigration: 'same', webMigration: 'same' })
  const result = fixture.run()

  assert.equal(result.status, 0, result.stderr)
  assert.match(fixture.calls(), /default-table-privileges-granted/u)
  assert.match(fixture.calls(), /default-sequence-privileges-granted/u)
})
