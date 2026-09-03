import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readlinkSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import test from 'node:test'

const script = fileURLToPath(new URL('./deploy-production.sh', import.meta.url))
const scriptSource = readFileSync(script, 'utf8')

function executable(path, content) {
  writeFileSync(path, `#!/usr/bin/env bash\nset -euo pipefail\n${content}`)
  chmodSync(path, 0o755)
}

function runDeploy(args, env = {}) {
  return spawnSync('bash', [script, ...args], {
    encoding: 'utf8',
    env: { ...process.env, ...env },
  })
}

function createFixture({ migrationExit = 0, healthExit = 0, stopExit = 0, switchFailAt = 0 } = {}) {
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
  ]) mkdirSync(path, { recursive: true })

  mkdirSync(oldBackend)
  mkdirSync(oldWebsite)
  writeFileSync(join(oldBackend, 'version'), 'old backend')
  writeFileSync(join(oldWebsite, 'index.html'), 'old website')
  symlinkSync(oldBackend, backendCurrent)
  symlinkSync(oldWebsite, websiteCurrent)
  writeFileSync(join(backendRoot, 'shared', '.env'), 'DATABASE_DIRECT_URL=postgresql://migrator:secret@localhost/aivoya\n')
  writeFileSync(join(backendRoot, 'shared', 'mail.db'), 'sqlite data')
  writeFileSync(nginxConfig, 'server {}\n')
  for (const service of ['aivoya-web-runtime.service', 'aivoya-api.service', 'aivoya-worker.service']) {
    writeFileSync(join(systemdDir, service), `[Unit]\nDescription=${service}\n`)
  }

  writeFileSync(join(source, 'package.json'), '{"name":"fixture","private":true}\n')
  writeFileSync(join(source, 'website', 'package.json'), '{"name":"website-fixture","private":true}\n')
  execFileSync('tar', ['-czf', archive, '-C', source, '.'])

  executable(join(bin, 'npm'), `
printf 'npm %s\\n' "$*" >>"$AIVOYA_CALL_LOG"
if [[ "$*" == *"db:deploy"* ]]; then
  printf 'db:deploy\\n' >>"$AIVOYA_CALL_LOG"
  exit "$AIVOYA_MIGRATION_EXIT"
fi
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
  executable(join(bin, 'pg_restore'), `printf 'pg_restore\\n' >>"$AIVOYA_CALL_LOG"\n`)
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
