import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { chmodSync, existsSync, mkdtempSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import test from 'node:test'

const script = fileURLToPath(new URL('./update-provider-env.sh', import.meta.url))

function fixture(input) {
  const root = mkdtempSync(join(tmpdir(), 'aivoya-provider-env-'))
  const target = join(root, '.env')
  const source = join(root, 'provider.env')
  writeFileSync(target, [
    'DATABASE_URL=postgresql://example',
    'EMAIL_VERIFY_MCP_URL=https://old.example/mcp',
    'EMAIL_VERIFY_MCP_TOKEN=old-email-token-that-is-long',
    'PHONE_VERIFY_MCP_URL=https://old-phone.example/mcp',
    'PHONE_VERIFY_MCP_TOKEN=old-phone-token-that-is-long',
    '',
  ].join('\n'))
  chmodSync(target, 0o640)
  writeFileSync(source, input)
  chmodSync(source, 0o600)
  const run = () => spawnSync('bash', [script, source, target], {
    encoding: 'utf8',
    env: { ...process.env, AIVOYA_PROVIDER_ENV_TEST_MODE: '1' },
  })
  return { run, source, target }
}

const goodInput = [
  'EMAIL_VERIFY_MCP_URL=https://everify.example/mcp',
  'EMAIL_VERIFY_MCP_TOKEN=email-token-that-is-long-enough',
  'PHONE_VERIFY_MCP_URL=https://pverify.example/mcp',
  'PHONE_VERIFY_MCP_TOKEN=phone-token-that-is-long-enough',
  '',
].join('\n')

test('atomically replaces only the four managed provider settings', () => {
  const value = fixture(goodInput)
  const result = value.run()

  assert.equal(result.status, 0, result.stderr)
  const output = readFileSync(value.target, 'utf8')
  assert.match(output, /^DATABASE_URL=postgresql:\/\/example$/mu)
  assert.match(output, /^EMAIL_VERIFY_MCP_URL=https:\/\/everify\.example\/mcp$/mu)
  assert.match(output, /^PHONE_VERIFY_MCP_URL=https:\/\/pverify\.example\/mcp$/mu)
  assert.equal((output.match(/^EMAIL_VERIFY_MCP_URL=/gmu) ?? []).length, 1)
  assert.equal((output.match(/^PHONE_VERIFY_MCP_TOKEN=/gmu) ?? []).length, 1)
  assert.equal(statSync(value.target).mode & 0o777, 0o640)
  assert.equal(existsSync(value.source), false, 'staged secret file must be deleted')
  assert.equal(result.stdout, 'verification provider environment updated\n')
  assert.doesNotMatch(`${result.stdout}${result.stderr}`, /token-that-is|everify\.example|pverify\.example/u)
})

test('partial configuration fails closed and leaves the target unchanged', () => {
  const value = fixture('EMAIL_VERIFY_MCP_URL=https://everify.example/mcp\n')
  const before = readFileSync(value.target, 'utf8')
  const result = value.run()

  assert.notEqual(result.status, 0)
  assert.equal(readFileSync(value.target, 'utf8'), before)
  assert.equal(existsSync(value.source), false, 'invalid staged secret file must be deleted')
  assert.doesNotMatch(result.stderr, /https:\/\/everify/u)
})

test('rejects an unexpected key instead of turning the input into arbitrary dotenv access', () => {
  const value = fixture(`${goodInput}DATABASE_URL=stolen\n`)
  const before = readFileSync(value.target, 'utf8')
  const result = value.run()

  assert.notEqual(result.status, 0)
  assert.equal(readFileSync(value.target, 'utf8'), before)
  assert.match(result.stderr, /unexpected key/u)
})
