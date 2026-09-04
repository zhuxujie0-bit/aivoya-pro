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
const databaseEnvironmentKeys = ['DATABASE_DIRECT_URL', 'WEB_DATABASE_DIRECT_URL', 'DATABASE_URL']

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
  previousReleaseHasDiagnostic = true,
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
  if (canonicalMigration !== 'same' || webMigration !== 'same') {
    const diagnosticScript = `
import { createHash } from 'node:crypto'
export function parseWebTargetUrl(value) {
  const url = new URL(value)
  const databaseName = decodeURIComponent(url.pathname.replace(/^\\//u, ''))
  const port = url.port || '5432'
  const hostHash = createHash('sha256').update(url.hostname.toLowerCase(), 'utf8').digest('hex')
  return { databaseName, port, hostHash, targetFingerprint: \`host-sha256:\${hostHash};port=\${port};database=\${databaseName}\` }
}
export async function readWebMigrationStatusWithClient(client) {
  const result = await client.query('WITH expected_migrations')
  return result.rows[0]
}
`
    mkdirSync(join(source, 'scripts'), { recursive: true })
    writeFileSync(join(source, 'scripts', 'diagnose-web-runtime.mjs'), diagnosticScript)
    if (previousReleaseHasDiagnostic) {
      mkdirSync(join(oldBackend, 'scripts'), { recursive: true })
      writeFileSync(join(oldBackend, 'scripts', 'diagnose-web-runtime.mjs'), diagnosticScript)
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
  mkdir -p apps/web/dist
  printf '<!doctype html>\\n' >apps/web/dist/index.html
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
if [[ "$AIVOYA_WEB_DUMP_INVALID" == 1 && "$*" == *"web-database.dump"* ]]; then exit 1; fi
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
counter_file="$AIVOYA_SWITCH_COUNTER"
counter=0
if [[ -f "$counter_file" ]]; then counter="$(<"$counter_file")"; fi
counter=$((counter + 1))
printf '%s' "$counter" >"$counter_file"
if [[ "$AIVOYA_SWITCH_FAIL_AT" != 0 && "$counter" == "$AIVOYA_SWITCH_FAIL_AT" ]]; then
  exit 23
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
    callLines.indexOf('npm run build --workspace @aivoya/agent-portable-runtime')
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
  const fixture = createFixture({ canonicalMigration: 'same', webMigration: 'changed', canonicalDirectUrl: null })
  const result = fixture.run()
  assert.equal(result.status, 0, result.stderr)
  assert.match(result.stdout, /canonicalMigration=0 webMigration=1/u)
  assert.match(result.stdout, /webDirectUrlSource=explicit/u)
  assert.doesNotMatch(fixture.calls(), /db:deploy:canonical/u)
  assert.match(fixture.calls(), /db:deploy:web|migrate diff/u)
})

test('web migration works when the previous release predates the diagnostic script', () => {
  const fixture = createFixture({ canonicalMigration: 'same', webMigration: 'changed', previousReleaseHasDiagnostic: false })
  assert.equal(existsSync(join(fixture.oldBackend, 'scripts', 'diagnose-web-runtime.mjs')), false)
  const result = fixture.run()
  assert.equal(result.status, 0, result.stderr)
  assert.match(result.stdout, /canonicalMigration=0 webMigration=1/u)
  assert.match(fixture.calls(), /db:deploy:web/u)
})

test('migration matrix: both databases change', () => {
  const fixture = createFixture({ canonicalMigration: 'changed', webMigration: 'changed' })
  const result = fixture.run()
  assert.equal(result.status, 0, result.stderr)
  assert.match(result.stdout, /canonicalMigration=1 webMigration=1/u)
  assert.match(fixture.calls(), /db:deploy:canonical/u)
  assert.match(fixture.calls(), /db:deploy:web/u)
  assert.equal((fixture.calls().match(/^pg_dump$/gmu) ?? []).length, 2)
  assert.match(fixture.calls(), /schema-diff/u)
})

test('migration matrix: neither database changes', () => {
  const fixture = createFixture({ canonicalMigration: 'same', webMigration: 'same', canonicalDirectUrl: null, webDirectUrl: null })
  const result = fixture.run()
  assert.equal(result.status, 0, result.stderr)
  assert.match(result.stdout, /canonicalMigration=0 webMigration=0/u)
  assert.doesNotMatch(fixture.calls(), /pg_dump|pg_restore|db:deploy|migrate status|migrate diff/u)
})

test('Web migration derives the canonical direct URL when its target matches the running Web target', () => {
  const fixture = createFixture({
    canonicalMigration: 'same',
    webMigration: 'changed',
    webDirectUrl: null,
    canonicalDirectUrl: 'postgresql://canonical-migrator:direct-secret@web-db.example.invalid:5432/aivoya_web',
  })
  const result = fixture.run()
  assert.equal(result.status, 0, result.stderr)
  assert.match(result.stdout, /webDirectUrlSource=derived-from-canonical/u)
  assert.doesNotMatch(`${result.stdout}${result.stderr}`, /postgresql|direct-secret|web-db\.example\.invalid/u)
})

test('derived Web direct URL must match the running Web target fingerprint', () => {
  const fixture = createFixture({
    canonicalMigration: 'same',
    webMigration: 'changed',
    webDirectUrl: null,
    canonicalDirectUrl: 'postgresql://canonical-migrator:direct-secret@other-db.example.invalid:5432/aivoya_web',
  })
  const result = fixture.run()
  assert.notEqual(result.status, 0)
  assert.match(result.stdout, /webDirectUrlSource=derived-from-canonical/u)
  assert.match(result.stderr, /Web database target mismatch; set WEB_DATABASE_DIRECT_URL explicitly/u)
  assert.doesNotMatch(fixture.calls(), /systemctl stop/u)
})

test('Web migration fails closed when canonical direct URL is also missing', () => {
  const fixture = createFixture({
    canonicalMigration: 'same',
    webMigration: 'changed',
    canonicalDirectUrl: null,
    webDirectUrl: null,
  })
  const result = fixture.run()
  assert.notEqual(result.status, 0)
  assert.match(result.stdout, /webDirectUrlSource=derived-from-canonical/u)
  assert.match(result.stderr, /DATABASE_DIRECT_URL is required to derive Web database direct URL; set WEB_DATABASE_DIRECT_URL explicitly/u)
  assert.doesNotMatch(fixture.calls(), /systemctl stop/u)
})

test('Web direct URL must match the running Web target fingerprint', () => {
  const fixture = createFixture({
    canonicalMigration: 'same',
    webMigration: 'changed',
    webDirectUrl: 'postgresql://web-migrator:direct-secret@other-db.example.invalid:5432/aivoya_web',
  })
  const result = fixture.run()
  assert.notEqual(result.status, 0)
  assert.match(result.stdout, /webDirectUrlSource=explicit/u)
  assert.match(result.stderr, /Web database target mismatch/u)
  assert.doesNotMatch(result.stderr, /set WEB_DATABASE_DIRECT_URL explicitly/u)
  assert.doesNotMatch(fixture.calls(), /systemctl stop/u)
})

test('shared Web and canonical database deploys with table-level verification', () => {
  const fixture = createFixture({
    canonicalMigration: 'changed',
    webMigration: 'changed',
    canonicalRuntimeUrl: 'postgresql://canonical-app:runtime-secret@shared-db.example.invalid:5432/shared_db',
    canonicalDirectUrl: 'postgresql://canonical-migrator:direct-secret@shared-db.example.invalid:5432/shared_db',
    webRuntimeUrl: 'postgresql://web-app:runtime-secret@shared-db.example.invalid:5432/shared_db',
    webDirectUrl: 'postgresql://web-migrator:direct-secret@shared-db.example.invalid:5432/shared_db',
  })
  const result = fixture.run()
  assert.equal(result.status, 0, result.stderr)
  assert.match(result.stdout, /webSharesCanonicalDatabase=1/u)
  assert.match(result.stdout, /databaseBackup=shared canonicalAndWeb=1/u)
  assert.match(result.stdout, /webMigrationVerification=table pending=0 failed=0/u)
  assert.match(fixture.calls(), /web-migration-table-status/u)
  assert.doesNotMatch(fixture.calls(), /schema-diff/u)
  assert.equal((fixture.calls().match(/^pg_dump$/gmu) ?? []).length, 1)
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

test('shared Web migration status fails closed when the table reports a failed migration', () => {
  const fixture = createFixture({
    canonicalMigration: 'changed',
    webMigration: 'changed',
    webFailedMigrationCount: 1,
    canonicalRuntimeUrl: 'postgresql://canonical-app:runtime-secret@shared-db.example.invalid:5432/shared_db',
    canonicalDirectUrl: 'postgresql://canonical-migrator:direct-secret@shared-db.example.invalid:5432/shared_db',
    webRuntimeUrl: 'postgresql://web-app:runtime-secret@shared-db.example.invalid:5432/shared_db',
    webDirectUrl: 'postgresql://web-migrator:direct-secret@shared-db.example.invalid:5432/shared_db',
  })
  const result = fixture.run()
  assert.notEqual(result.status, 0)
  assert.equal(realpathSync(fixture.backendCurrent), realpathSync(fixture.oldBackend))
  assert.match(result.stderr, /Web migration table state verification failed/u)
  assert.doesNotMatch(fixture.calls(), /systemctl stop/u)
})

test('Web backup must pass pg_restore --list before migration', () => {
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
  assert.ok(calls.indexOf('migrate status') < stop)
  assert.ok(calls.indexOf('db:deploy:web') < stop)
  assert.ok(calls.indexOf('migrate diff') < stop)
})

test('the deployer never passes the web diagnostic module as a positional argument', () => {
  // diagnose-web-runtime.mjs 在 process.argv[1] 解析到自身时会执行 main()，
  // 把整份 JSON 报告打进 stdout。指纹比较捕获的正是 stdout，被污染后
  // 与运行时指纹永不相等，生产部署因此必然停在 stage=backup。
  const deployer = readFileSync(new URL('./deploy-production.sh', import.meta.url), 'utf8')
  assert.doesNotMatch(deployer, /await import\(process\.argv\[1\]\)/u)
})

test('the deployer backs up databases by name rather than by connection string', () => {
  // 传完整连接串会让 pg_dump 以串里的迁移角色连接，而该角色没有表级 SELECT，
  // 备份会在第一张无权限的表上失败。只传库名则走 peer 认证的 postgres 超级用户。
  const deployer = readFileSync(new URL('./deploy-production.sh', import.meta.url), 'utf8')
  // pg_dumpall --roles-only 不接受库名，只看单库转储。
  const productionDumps = deployer.match(/sudo -u postgres -- pg_dump --format=custom[^\n]*/gu) ?? []
  assert.notEqual(productionDumps.length, 0)
  for (const dump of productionDumps) {
    assert.match(dump, /--dbname="\$[A-Z_]*DATABASE_NAME"/u)
  }
})
