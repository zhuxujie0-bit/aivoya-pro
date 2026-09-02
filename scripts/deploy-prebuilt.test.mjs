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

function executable(path, content) {
  writeFileSync(path, `#!/usr/bin/env bash\nset -euo pipefail\n${content}`)
  chmodSync(path, 0o755)
}

function createFixture({ healthExit = 0, workerRuntimeHealthExit = 0, bypass = 'false', symlinkDropIn = false, symlinkArchivePath = '', rollbackRestartExit = 0, resetFailedExit = 0 } = {}) {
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
    'DATABASE_DIRECT_URL=postgresql://migrator:secret@localhost/aivoya',
    'DATABASE_URL=postgresql://app:secret@localhost/aivoya',
    'REDIS_URL=redis://:secret@localhost:6379/0',
    'BULLMQ_PREFIX=aivoya:production',
    'AIVOYA_WORKER_PASSWORD=worker-secret',
    'OPENAI_API_KEY=openai-secret',
    'LLM_BASE_URL=https://llm.example.invalid/v1',
    'LLM_API_KEY=llm-secret',
    'LLM_MODEL=gpt-5.6-luna',
  ].join('\n') + '\n')

  writeFileSync(join(source, '.release-commit'), `${sha}\n`)
  mkdirSync(join(source, 'node_modules'))
  writeFileSync(join(source, 'apps', 'web', 'dist', 'index.html'), '<!doctype html>\n')
  writeFileSync(join(source, 'apps', 'worker', 'dist', 'main.js'), 'process.exit(0)\n')
  writeFileSync(join(source, 'scripts', 'worker-runtime-health.mjs'), workerRuntimeHealthExit === 0
    ? "process.stdout.write('{\"ready\":true,\"failedChecks\":[]}')\n"
    : "process.stdout.write('{\"ready\":false,\"failedChecks\":[\"integration\"]}')\n")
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
    `if [[ "\${1:-}" == is-active ]]; then exit ${healthExit === 1 ? '1' : '0'}; fi`,
    `if [[ "\${1:-}" == reset-failed && ${resetFailedExit} == 1 ]]; then exit 1; fi`,
    `if [[ "\${1:-}" == restart && ${rollbackRestartExit} == 1 ]]; then exit 1; fi`,
  ].join('\n'))
  executable(join(bin, 'nginx'), `printf 'nginx %s\\\\n' "$*" >>"$AIVOYA_CALL_LOG"
${healthExit === 1 ? 'exit 1' : ''}
`)
  executable(join(bin, 'curl'), `printf 'curl %s\\\\n' "$*" >>"$AIVOYA_CALL_LOG"
if [[ "\${AIVOYA_HEALTH_EXIT:-0}" == 1 ]]; then exit 1; fi
`)
  for (const command of ['npm', 'diff', 'sudo', 'pg_dump', 'pg_restore']) {
    executable(join(bin, command), `printf '%s %s\\n' '${command}' "$*" >>"$AIVOYA_CALL_LOG"\n`)
  }

  const env = {
    AIVOYA_CALL_LOG: callLog,
    AIVOYA_DEPLOY_TEST_MODE: '1',
    AIVOYA_DEPLOY_ROOT: backendRoot,
    AIVOYA_WEBSITE_ROOT: websiteRoot,
    AIVOYA_SYSTEMD_DIR: systemdDir,
    AIVOYA_DEPLOY_TEST_BIN: bin,
    AIVOYA_HEALTH_ATTEMPTS: '1',
    AIVOYA_HEALTH_INTERVAL: '0',
    AIVOYA_HEALTH_EXIT: String(healthExit),
    AIVOYA_ROLLBACK_RESTART_EXIT: String(rollbackRestartExit),
    AIVOYA_RESET_FAILED_EXIT: String(resetFailedExit),
    AIVOYA_INTEGRATION_WORKER_HEALTH_BYPASS: bypass,
  }

  const oldDropInContents = readFileSync(oldDropInTarget, 'utf8')
  return {
    backendCurrent,
    oldBackend,
    oldDropIn,
    oldDropInContents,
    oldDropInTarget,
    run: () => spawnSync('bash', [script, sha, archive], {
      encoding: 'utf8',
      env: { ...process.env, ...env },
    }),
    systemdDropIn: join(systemdDir, workerDropInName),
    calls: () => existsSync(callLog) ? readFileSync(callLog, 'utf8') : '',
    websiteCurrent,
    oldWebsite,
  }
}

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
  assert.match(calls, /systemctl is-active --quiet aivoya-web-runtime\.service aivoya-api\.service aivoya-worker\.service/u)
  assert.match(calls, /curl --fail --silent --show-error http:\/\/127\.0\.0\.1:3355\/health\/live/u)
  assert.match(calls, /curl --fail --silent --show-error http:\/\/127\.0\.0\.1:3355\/health\/ready/u)
  assert.match(calls, /curl --fail --silent --show-error https:\/\/aivoya\.szyqai\.com\/system\//u)
  assert.match(calls, /curl --fail --silent --show-error https:\/\/aivoya\.szyqai\.com\//u)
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
