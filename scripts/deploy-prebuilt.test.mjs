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
  unlinkSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import test from 'node:test'

const script = fileURLToPath(new URL('./deploy-prebuilt.sh', import.meta.url))
const workerDropInName = 'aivoya-worker.service.d/10-runtime-contract.conf'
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

function createFixture({
  canonicalMigration = 'changed',
  webMigration = 'same',
  previousReleaseHasDiagnostic = true,
  webRuntimeUrl = 'postgresql://web-app:runtime-secret@web-db.example.invalid:5432/aivoya_web',
  webDirectUrl = 'postgresql://web-migrator:direct-secret@web-db.example.invalid:5432/aivoya_web',
  canonicalRuntimeUrl = 'postgresql://app:secret@canonical-db.example.invalid:5432/aivoya',
  canonicalDirectUrl = 'postgresql://migrator:secret@canonical-db.example.invalid:5432/aivoya',
  webDumpInvalid = false,
  webMigrationExit = 0,
  webPendingMigrationCount = 0,
  webFailedMigrationCount = 0,
  healthExit = 0,
  workerRuntimeHealthExit = 0,
  bypass = 'false',
  symlinkDropIn = false,
  symlinkArchivePath = '',
  rollbackRestartExit = 0,
  resetFailedExit = 0,
  inactiveUnit = '',
  curlFailureUrl = '',
  testWorkerHealth = false,
  workerRuntimeHealthPayload,
  workerRuntimeHealthStderr = '',
} = {}) {
  const directory = mkdtempSync(join(tmpdir(), 'aivoya-prebuilt-'))
  const backendRoot = join(directory, 'opt', 'aivoya')
  const websiteRoot = join(directory, 'opt', 'aivoya-website')
  const systemdDir = join(directory, 'systemd')
  const bin = join(directory, 'bin')
  const source = join(directory, 'source')
  const callLog = join(directory, 'calls.log')
  const sha = 'b'.repeat(40)
  const oldBackend = join(backendRoot, 'releases', 'old-backend')
  const oldWebsite = join(websiteRoot, 'releases', 'old-website')
  const backendCurrent = join(backendRoot, 'current')
  const websiteCurrent = join(websiteRoot, 'current')
  const archive = join(backendRoot, 'incoming', `${sha}-prebuilt.tar.gz`)
  const oldDropIn = join(systemdDir, workerDropInName)

  for (const path of [
    join(backendRoot, 'releases'),
    join(backendRoot, 'shared'),
    join(backendRoot, 'incoming'),
    join(websiteRoot, 'releases'),
    systemdDir,
    join(systemdDir, 'aivoya-worker.service.d'),
    bin,
    join(source, 'apps', 'web', 'dist'),
    join(source, 'apps', 'worker', 'dist'),
    join(source, 'website', 'dist'),
    join(source, 'scripts', 'systemd', 'aivoya-worker.service.d'),
  ]) mkdirSync(path, { recursive: true })

  mkdirSync(oldBackend)
  mkdirSync(oldWebsite)
  writeFileSync(join(oldBackend, 'version'), 'old backend')
  writeFileSync(join(oldWebsite, 'index.html'), 'old website')
  symlinkSync(oldBackend, backendCurrent)
  symlinkSync(oldWebsite, websiteCurrent)
  writeFileSync(join(systemdDir, 'aivoya-worker.service'), '[Unit]\nDescription=worker\n')
  const oldDropInTarget = join(systemdDir, 'old-dropin-target.conf')
  writeFileSync(oldDropInTarget, '[Service]\nEnvironment=OLD_DROPIN=1\n')
  if (symlinkDropIn) symlinkSync(oldDropInTarget, oldDropIn)
  else writeFileSync(oldDropIn, '[Service]\nEnvironment=OLD_DROPIN=1\n')
  writeFileSync(join(backendRoot, 'shared', '.env'), [
    ...(canonicalDirectUrl === null ? [] : [`DATABASE_DIRECT_URL=${canonicalDirectUrl}`]),
    `DATABASE_URL=${canonicalRuntimeUrl}`,
    ...(webDirectUrl === null ? [] : [`WEB_DATABASE_DIRECT_URL=${webDirectUrl}`]),
    'REDIS_URL=redis://:secret@localhost:6379/0',
    'BULLMQ_PREFIX=aivoya:production',
    'AIVOYA_WORKER_PASSWORD=worker-secret',
    'OPENAI_API_KEY=openai-secret',
    'LLM_BASE_URL=https://llm.example.invalid/v1',
    'LLM_API_KEY=llm-secret',
    'LLM_MODEL=gpt-5.6-luna',
  ].join('\n') + '\n')

  const migrationRoots = [
    ['packages/database/prisma/migrations', canonicalMigration, 'canonical'],
    ['apps/web/prisma/migrations', webMigration, 'web'],
  ]
  for (const [relativeRoot, state, label] of migrationRoots) {
    const oldRoot = join(oldBackend, relativeRoot)
    const releaseRoot = join(source, relativeRoot)
    mkdirSync(oldRoot, { recursive: true })
    mkdirSync(releaseRoot, { recursive: true })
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

  writeFileSync(join(source, '.release-commit'), `${sha}\n`)
  mkdirSync(join(source, 'node_modules'))
  mkdirSync(join(source, 'node_modules', 'pg'))
  writeFileSync(join(source, 'package.json'), '{"name":"fixture","private":true}\n')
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
  writeFileSync(join(source, 'apps', 'web', 'dist', 'index.html'), '<!doctype html>\n')
  writeFileSync(join(source, 'apps', 'worker', 'dist', 'main.js'), 'process.exit(0)\n')
  const workerHealthPayload = workerRuntimeHealthPayload ?? (workerRuntimeHealthExit === 0
    ? '{"ready":true,"failedChecks":[],"systemd":{"nRestarts":1,"result":"success","execMainStatus":0}}'
    : '{"ready":false,"failedChecks":["integration"],"systemd":{"nRestarts":2,"result":"exit-code","execMainStatus":1}}')
  writeFileSync(join(source, 'scripts', 'worker-runtime-health.mjs'), [
    ...(workerRuntimeHealthStderr ? [`process.stderr.write(${JSON.stringify(workerRuntimeHealthStderr)})`] : []),
    `process.stdout.write(${JSON.stringify(workerHealthPayload)})`,
    ...(workerRuntimeHealthExit === 0 ? [] : ['process.exitCode = 1']),
    '',
  ].join('\n'))
  writeFileSync(join(source, 'website', 'dist', 'index.html'), '<!doctype html>\n')
  writeFileSync(join(source, 'scripts', 'aivoya-worker-launcher.sh'), '#!/usr/bin/env bash\n')
  writeFileSync(join(source, 'scripts', 'systemd', 'aivoya-worker.service.d', '10-runtime-contract.conf'), [
    '[Service]',
    'User=aivoya',
    'Group=aivoya',
    'Restart=on-failure',
    'RestartSec=5s',
    'Environment="PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin"',
    'WorkingDirectory=/opt/aivoya/current',
    'EnvironmentFile=/opt/aivoya/shared/.env',
    'ExecStart=',
    'ExecStart=/opt/aivoya/current/scripts/aivoya-worker-launcher.sh',
    '',
  ].join('\n'))
  if (symlinkArchivePath === 'worker-main') {
    writeFileSync(join(source, 'apps', 'worker', 'dist', 'main-real.js'), 'process.exit(0)\n')
    unlinkSync(join(source, 'apps', 'worker', 'dist', 'main.js'))
    symlinkSync('main-real.js', join(source, 'apps', 'worker', 'dist', 'main.js'))
  }
  if (symlinkArchivePath === 'launcher') {
    writeFileSync(join(source, 'scripts', 'launcher-real.sh'), '#!/usr/bin/env bash\n')
    unlinkSync(join(source, 'scripts', 'aivoya-worker-launcher.sh'))
    symlinkSync('launcher-real.sh', join(source, 'scripts', 'aivoya-worker-launcher.sh'))
  }
  if (symlinkArchivePath === 'drop-in') {
    writeFileSync(join(source, 'scripts', 'systemd', 'aivoya-worker.service.d', 'runtime-real.conf'), '[Service]\n')
    unlinkSync(join(source, 'scripts', 'systemd', 'aivoya-worker.service.d', '10-runtime-contract.conf'))
    symlinkSync('runtime-real.conf', join(source, 'scripts', 'systemd', 'aivoya-worker.service.d', '10-runtime-contract.conf'))
  }
  execFileSync('tar', ['-czf', archive, '-C', source, '.'])

  executable(join(bin, 'node'), `
printf 'node %s\\n' "$*" >>"$AIVOYA_CALL_LOG"
exec "${process.execPath}" "$@"
`)
  executable(join(bin, 'systemctl'), [
    "printf 'systemctl %s\\\\n' \"$*\" >>\"$AIVOYA_CALL_LOG\"",
    `if [[ "\${1:-}" == is-active && (${healthExit} == 1 || "\${3:-}" == "${inactiveUnit}") ]]; then printf 'raw-unit-secret\\n' >&2; exit 1; fi`,
    `if [[ "\${1:-}" == show ]]; then printf 'ActiveState=inactive\\nSubState=failed\\nNRestarts=2\\n'; exit 0; fi`,
    `if [[ "\${1:-}" == reset-failed && ${resetFailedExit} == 1 ]]; then exit 1; fi`,
    `if [[ "\${1:-}" == restart && ${rollbackRestartExit} == 1 ]]; then exit 1; fi`,
  ].join('\n'))
  executable(join(bin, 'nginx'), `printf 'nginx %s\\\\n' "$*" >>"$AIVOYA_CALL_LOG"
${healthExit === 1 ? 'exit 1' : ''}
`)
  executable(join(bin, 'curl'), `printf 'curl %s\\\\n' "$*" >>"$AIVOYA_CALL_LOG"
url="\${!#}"
if [[ "\${AIVOYA_HEALTH_EXIT:-0}" == 1 || "$url" == "\${AIVOYA_CURL_FAILURE_URL:-}" ]]; then printf 'raw-secret-error\\n' >&2; printf '503'; exit 22; fi
printf '200'
`)
  executable(join(bin, 'npm'), `
printf 'npm %s\\n' "$*" >>"$AIVOYA_CALL_LOG"
if [[ "$*" == *"db:deploy:canonical"* ]]; then
  printf 'canonical-migrate\\n' >>"$AIVOYA_CALL_LOG"
  exit "${'${AIVOYA_CANONICAL_MIGRATION_EXIT:-0}'}"
fi
if [[ "$*" == *"db:deploy:web"* ]]; then
  printf 'web-migrate\\n' >>"$AIVOYA_CALL_LOG"
  exit "${'${AIVOYA_WEB_MIGRATION_EXIT:-0}'}"
fi
if [[ "$*" == *"migrate status"* ]]; then printf 'migration-status\\n' >>"$AIVOYA_CALL_LOG"; fi
if [[ "$*" == *"migrate diff"* ]]; then printf 'schema-diff\\n' >>"$AIVOYA_CALL_LOG"; fi
`)
  executable(join(bin, 'sudo'), `printf 'sudo\\n' >>"$AIVOYA_CALL_LOG"\n`)
  executable(join(bin, 'pg_dump'), `
printf 'pg_dump\\n' >>"$AIVOYA_CALL_LOG"
for argument in "$@"; do
  if [[ "$argument" == --file=* ]]; then : >"${'${argument#--file=}'}"; fi
done
`)
  executable(join(bin, 'pg_restore'), `
printf 'pg_restore %s\\n' "$*" >>"$AIVOYA_CALL_LOG"
if [[ "${'${AIVOYA_WEB_DUMP_INVALID:-0}'}" == 1 && "$*" == *"web-database.dump"* ]]; then exit 1; fi
`)

  const env = {
    AIVOYA_CALL_LOG: callLog,
    AIVOYA_DEPLOY_TEST_MODE: '1',
    AIVOYA_DEPLOY_ROOT: backendRoot,
    AIVOYA_WEBSITE_ROOT: websiteRoot,
    AIVOYA_SYSTEMD_DIR: systemdDir,
    AIVOYA_DEPLOY_TEST_BIN: bin,
    AIVOYA_HEALTH_ATTEMPTS: '1',
    AIVOYA_HEALTH_INTERVAL: '0',
    AIVOYA_CANONICAL_MIGRATION_EXIT: '0',
    AIVOYA_WEB_MIGRATION_EXIT: String(webMigrationExit),
    AIVOYA_WEB_PENDING_MIGRATION_COUNT: String(webPendingMigrationCount),
    AIVOYA_WEB_FAILED_MIGRATION_COUNT: String(webFailedMigrationCount),
    AIVOYA_WEB_DUMP_INVALID: webDumpInvalid ? '1' : '0',
    AIVOYA_TEST_WEB_RUNTIME_URL: webRuntimeUrl,
    AIVOYA_HEALTH_EXIT: String(healthExit),
    AIVOYA_ROLLBACK_RESTART_EXIT: String(rollbackRestartExit),
    AIVOYA_RESET_FAILED_EXIT: String(resetFailedExit),
    AIVOYA_INTEGRATION_WORKER_HEALTH_BYPASS: bypass,
    AIVOYA_CURL_FAILURE_URL: curlFailureUrl,
    AIVOYA_DEPLOY_TEST_WORKER_HEALTH: testWorkerHealth ? '1' : '0',
  }

  const oldDropInContents = readFileSync(oldDropInTarget, 'utf8')
  return {
    archive,
    backendCurrent,
    oldBackend,
    oldDropIn,
    oldDropInContents,
    oldDropInTarget,
    run: () => spawnSync('bash', [script, sha, archive], {
      encoding: 'utf8',
      env: isolatedEnvironment(env),
    }),
    systemdDropIn: join(systemdDir, workerDropInName),
    calls: () => existsSync(callLog) ? readFileSync(callLog, 'utf8') : '',
    websiteCurrent,
    oldWebsite,
  }
}

test('superseded releases and extracted archives are pruned after a healthy deployment', () => {
  const fixture = createFixture()
  const result = fixture.run()

  assert.equal(result.status, 0, result.stderr)

  // 保留策略默认 keep=1：被取代的 release 与已解压的归档都不再占用磁盘。
  assert.equal(existsSync(fixture.oldBackend), false, 'superseded release must be pruned')
  assert.equal(existsSync(fixture.archive), false, 'extracted archive must be removed')
  assert.equal(existsSync(realpathSync(fixture.backendCurrent)), true, 'current release must survive')
})

test('successful deployment installs the versioned worker systemd drop-in', () => {
  const fixture = createFixture()
  const result = fixture.run()

  assert.equal(result.status, 0, result.stderr)
  assert.equal(readlinkSync(fixture.backendCurrent).includes('b'.repeat(40)), true)
  assert.equal(readlinkSync(fixture.websiteCurrent).includes('b'.repeat(40)), true)
  assert.equal(existsSync(fixture.systemdDropIn), true)
  assert.match(readFileSync(fixture.systemdDropIn, 'utf8'), /EnvironmentFile=\/opt\/aivoya\/shared\/\.env/u)
  assert.match(readFileSync(fixture.systemdDropIn, 'utf8'), /ExecStart=\/opt\/aivoya\/current\/scripts\/aivoya-worker-launcher\.sh/u)
})

test('integration worker health bypass skips only worker runtime health and logs a fixed marker', () => {
  const fixture = createFixture({ workerRuntimeHealthExit: 1, bypass: 'true' })
  const result = fixture.run()

  assert.equal(result.status, 0, result.stderr)
  assert.match(result.stdout, /^integration worker health bypass active$/mu)
  assert.doesNotMatch(result.stdout, /worker healthy/u)
  const calls = fixture.calls()
  assert.match(calls, /nginx -t/u)
  assert.match(calls, /systemctl is-active --quiet aivoya-web-runtime\.service/u)
  assert.match(calls, /systemctl is-active --quiet aivoya-api\.service/u)
  assert.match(calls, /systemctl is-active --quiet aivoya-worker\.service/u)
  assert.match(calls, /curl .*http:\/\/127\.0\.0\.1:3355\/health\/live/u)
  assert.match(calls, /curl .*http:\/\/127\.0\.0\.1:3355\/health\/ready/u)
  assert.match(calls, /curl .*https:\/\/aivoya\.szyqai\.com\/system\//u)
  assert.match(calls, /curl .*https:\/\/aivoya\.szyqai\.com\//u)
  assert.doesNotMatch(calls, /worker-runtime-health\.mjs/u)
})

test('integration worker health bypass does not skip external health failure or rollback', () => {
  const fixture = createFixture({ healthExit: 1, workerRuntimeHealthExit: 1, bypass: 'true' })
  const result = fixture.run()

  assert.notEqual(result.status, 0)
  assert.equal(realpathSync(fixture.backendCurrent), realpathSync(fixture.oldBackend))
  assert.equal(realpathSync(fixture.websiteCurrent), realpathSync(fixture.oldWebsite))
  assert.match(fixture.calls(), /nginx -t/u)
  assert.match(fixture.calls(), /systemctl restart aivoya-web-runtime\.service aivoya-api\.service aivoya-worker\.service/u)
})

test('inactive unit failure reports fixed systemd state fields', () => {
  const fixture = createFixture({ inactiveUnit: 'aivoya-worker.service' })
  const result = fixture.run()

  assert.notEqual(result.status, 0)
  assert.match(result.stderr, /health check failed unit=aivoya-worker\.service ActiveState=inactive SubState=failed NRestarts=2/u)
  assert.doesNotMatch(result.stderr, /raw-unit-secret/u)
})

test('HTTP health failure reports only curl exit code and status without a URL or response body', () => {
  const url = 'http://127.0.0.1:3355/health/ready'
  const fixture = createFixture({ curlFailureUrl: url })
  const result = fixture.run()

  assert.notEqual(result.status, 0)
  assert.match(result.stderr, /health check failed curlExit=22 httpStatus=503/u)
  assert.doesNotMatch(result.stderr, /127\.0\.0\.1:3355|https:\/\/aivoya\.szyqai\.com/u)
  assert.doesNotMatch(result.stderr, /response-body-secret|raw-secret-error/u)
})

test('worker runtime health failure reports only the sanitized JSON contract', () => {
  const fixture = createFixture({
    workerRuntimeHealthExit: 1,
    testWorkerHealth: true,
    workerRuntimeHealthStderr: 'raw-worker-secret\n',
    workerRuntimeHealthPayload: '{"ready":false,"failedChecks":["integration","invalid secret"],"systemd":{"nRestarts":2,"result":"exit-code","execMainStatus":1},"token":"opaque-secret"}',
  })
  const result = fixture.run()

  assert.notEqual(result.status, 0)
  assert.match(result.stderr, /worker health check failed result=\{"ready":false,"failedChecks":\["integration","workerHealthOutputInvalid"\],"systemd":\{"nRestarts":2,"result":"exit-code","execMainStatus":1\}\}/u)
  assert.doesNotMatch(result.stderr, /opaque-secret|invalid secret|raw-worker-secret/u)
  assert.equal((result.stderr.match(/deployment rollback stage=health/gu) ?? []).length, 1)
})

test('worker runtime health fails closed when ready output omits systemd evidence', () => {
  const fixture = createFixture({
    testWorkerHealth: true,
    workerRuntimeHealthPayload: '{"ready":true,"failedChecks":[]}',
  })
  const result = fixture.run()

  assert.notEqual(result.status, 0)
  assert.match(result.stderr, /worker health check failed result=\{"ready":true,"failedChecks":\[\],"systemd":\{"nRestarts":null,"result":"UNKNOWN","execMainStatus":null\}\}/u)
})

test('worker runtime health fails closed when an exit-zero result has malformed failed checks', () => {
  const fixture = createFixture({
    testWorkerHealth: true,
    workerRuntimeHealthPayload: '{"ready":true,"failedChecks":["invalid secret"],"systemd":{"nRestarts":2,"result":"success","execMainStatus":0}}',
  })
  const result = fixture.run()

  assert.notEqual(result.status, 0)
  assert.match(result.stderr, /"failedChecks":\["workerHealthOutputInvalid"\]/u)
  assert.doesNotMatch(result.stderr, /invalid secret/u)
})

test('worker runtime health converts null output to fixed diagnostics without a raw stack', () => {
  const fixture = createFixture({
    testWorkerHealth: true,
    workerRuntimeHealthPayload: 'null',
  })
  const result = fixture.run()

  assert.notEqual(result.status, 0)
  assert.match(result.stderr, /"failedChecks":\["workerHealthOutputInvalid"\]/u)
  assert.doesNotMatch(result.stderr, /TypeError|SyntaxError|at process\./u)
})

test('false worker health bypass preserves the normal test-mode health path without a bypass marker', () => {
  const fixture = createFixture({ workerRuntimeHealthExit: 1, bypass: 'false' })
  const result = fixture.run()

  assert.equal(result.status, 0, result.stderr)
  assert.doesNotMatch(result.stdout, /integration worker health bypass active/u)
})

test('worker health bypass rejects values other than true or false before switching', () => {
  const fixture = createFixture({ bypass: 'yes' })
  const result = fixture.run()

  assert.notEqual(result.status, 0)
  assert.match(result.stderr, /invalid integration worker health bypass flag/u)
  assert.doesNotMatch(fixture.calls(), /systemctl stop/u)
})

test('health failure restores the old worker systemd drop-in with both release links', () => {
  const fixture = createFixture({ healthExit: 1 })
  const result = fixture.run()

  assert.notEqual(result.status, 0, `${result.stdout}${result.stderr} calls=${fixture.calls()}`)
  assert.equal(realpathSync(fixture.backendCurrent), realpathSync(fixture.oldBackend))
  assert.equal(realpathSync(fixture.websiteCurrent), realpathSync(fixture.oldWebsite))
  assert.equal(readFileSync(fixture.systemdDropIn, 'utf8'), fixture.oldDropInContents)
  assert.match(fixture.calls(), /systemctl restart aivoya-web-runtime\.service aivoya-api\.service aivoya-worker\.service/u)
})

test('deployment resets worker failed state after reload and before starting it', () => {
  const fixture = createFixture()
  const result = fixture.run()
  assert.equal(result.status, 0, result.stderr)
  const calls = fixture.calls()
  assert.ok(calls.indexOf('systemctl daemon-reload') < calls.indexOf('systemctl reset-failed aivoya-worker.service'))
  assert.ok(calls.indexOf('systemctl reset-failed aivoya-worker.service') < calls.indexOf('systemctl start aivoya-worker.service'))
})

test('an existing worker drop-in symlink fails closed before release switching', () => {
  const fixture = createFixture({ symlinkDropIn: true })
  const result = fixture.run()

  assert.notEqual(result.status, 0)
  assert.equal(readlinkSync(fixture.systemdDropIn), fixture.oldDropInTarget)
  assert.doesNotMatch(fixture.calls(), /systemctl stop/u)
})

test('release worker entrypoints reject archive symlinks before release switching', () => {
  for (const symlinkArchivePath of ['worker-main', 'launcher', 'drop-in']) {
    const fixture = createFixture({ symlinkArchivePath })
    const result = fixture.run()
    assert.notEqual(result.status, 0, symlinkArchivePath)
    assert.doesNotMatch(fixture.calls(), /systemctl stop/u, symlinkArchivePath)
  }
})

test('rollback failure emits only a stable operator-action marker', () => {
  const fixture = createFixture({ healthExit: 1, rollbackRestartExit: 1 })
  const result = fixture.run()
  assert.notEqual(result.status, 0)
  assert.match(result.stderr, /rollback failed; operator action required/u)
  assert.doesNotMatch(result.stderr, /DATABASE_|password|secret|\/opt\/aivoya\/releases/u)
})

test('rollback resets worker failed state after reload and before restarting old services', () => {
  const fixture = createFixture({ healthExit: 1 })
  const result = fixture.run()
  assert.notEqual(result.status, 0)
  const calls = fixture.calls()
  const reload = calls.lastIndexOf('systemctl daemon-reload')
  const reset = calls.lastIndexOf('systemctl reset-failed aivoya-worker.service')
  const restart = calls.lastIndexOf('systemctl restart aivoya-web-runtime.service aivoya-api.service aivoya-worker.service')
  assert.ok(reload < reset)
  assert.ok(reset < restart)
})

test('rollback reset-failed failure emits the stable operator-action marker', () => {
  const fixture = createFixture({ healthExit: 1, resetFailedExit: 1 })
  const result = fixture.run()
  assert.notEqual(result.status, 0)
  assert.match(result.stderr, /rollback failed; operator action required/u)
  assert.doesNotMatch(result.stderr, /DATABASE_|password|secret|\/opt\/aivoya\/releases/u)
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
  assert.equal(realpathSync(fixture.backendCurrent), realpathSync(fixture.oldBackend))
  assert.doesNotMatch(fixture.calls(), /systemctl stop/u)
})

test('health failure rolls back application links without database rollback', () => {
  const fixture = createFixture({ canonicalMigration: 'same', webMigration: 'changed', healthExit: 1 })
  const result = fixture.run()
  assert.notEqual(result.status, 0)
  assert.equal(realpathSync(fixture.backendCurrent), realpathSync(fixture.oldBackend))
  assert.equal(realpathSync(fixture.websiteCurrent), realpathSync(fixture.oldWebsite))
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
  const deployer = readFileSync(new URL('./deploy-prebuilt.sh', import.meta.url), 'utf8')
  assert.doesNotMatch(deployer, /await import\(process\.argv\[1\]\)/u)
})

test('the deployer backs up databases by name rather than by connection string', () => {
  // 传完整连接串会让 pg_dump 以串里的迁移角色连接，而该角色没有表级 SELECT，
  // 备份会在第一张无权限的表上失败。只传库名则走 peer 认证的 postgres 超级用户。
  const deployer = readFileSync(new URL('./deploy-prebuilt.sh', import.meta.url), 'utf8')
  // pg_dumpall --roles-only 不接受库名，只看单库转储。
  const productionDumps = deployer.match(/sudo -u postgres -- pg_dump --format=custom[^\n]*/gu) ?? []
  assert.notEqual(productionDumps.length, 0)
  for (const dump of productionDumps) {
    assert.match(dump, /--dbname="\$[A-Z_]*DATABASE_NAME"/u)
  }
})
