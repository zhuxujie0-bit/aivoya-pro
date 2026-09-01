import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { runIntegrationContentQuotaCli } from './integration-content-quota-cli.js'

const cli = fileURLToPath(new URL('./integration-content-quota-cli.ts', import.meta.url))
const invalidDatabaseUrl = 'postgresql://operator:credential@127.0.0.1:1/aivoya'
const validInput = JSON.stringify({
  tenantId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
  tenantSlug: 'integration-tenant',
  requestId: '11111111-1111-4111-8111-111111111111',
  productParseLimit: 1000,
  contentAssetLimit: 1000,
  now: '2026-09-02T00:45:00Z',
})

describe('integration content quota CLI', () => {
  it('emits one compact JSON result for a valid command', async () => {
    const stdout: string[] = []
    const stderr: string[] = []
    const exitCode = await runIntegrationContentQuotaCli({
      databaseUrl: 'postgresql://not-observed.invalid/aivoya',
      stdin: chunks(validInput),
      writeStdout: (value) => stdout.push(value),
      writeStderr: (value) => stderr.push(value),
      provision: async () => ({
        status: 'PROVISIONED',
        planKey: 'phase0-dev',
        planVersion: 7,
        productParsePeriod: '2026-09',
        productParseLimit: '1000',
        contentAssetPeriod: 'development',
        contentAssetLimit: '1000',
      }),
    })

    expect(exitCode).toBe(0)
    expect(stdout).toEqual([`${JSON.stringify({
      status: 'PROVISIONED', planKey: 'phase0-dev', planVersion: 7,
      productParsePeriod: '2026-09', productParseLimit: '1000',
      contentAssetPeriod: 'development', contentAssetLimit: '1000',
    })}\n`])
    expect(stderr).toEqual([])
  })

  it('reports missing URL without reading or echoing stdin', async () => {
    const secret = 'secret-input-must-not-be-read'
    const result = await runCli(secret)
    expect(result.code).toBe(1)
    expect(result.stdout).toBe('')
    expect(result.stderr.trim()).toBe(JSON.stringify({ code: 'DATABASE_DIRECT_URL_REQUIRED' }))
    expect(result.stderr).not.toContain(secret)
  })

  it('reports malformed and greater-than-16-KiB stdin as INPUT_INVALID without echoing it', async () => {
    for (const input of ['{"secret":"not-closed"', 'x'.repeat(16 * 1024 + 1)]) {
      const result = await runCli(input, invalidDatabaseUrl)
      expect(result.code).toBe(1)
      expect(result.stdout).toBe('')
      expect(result.stderr.trim()).toBe(JSON.stringify({ code: 'INPUT_INVALID' }))
      expect(result.stderr).not.toContain(input.slice(0, 100))
    }
  })

  it('reports strict input failure without printing input, SQL, URL, or environment', async () => {
    const secret = 'never-echo-this-value'
    const input = JSON.stringify({ ...JSON.parse(validInput), extra: secret })
    const result = await runCli(input, invalidDatabaseUrl)
    expect(result.code).toBe(1)
    expect(result.stdout).toBe('')
    expect(result.stderr.trim()).toBe(JSON.stringify({ code: 'INPUT_INVALID' }))
    expect(result.stderr).not.toContain(secret)
    expect(result.stderr).not.toContain('postgresql://')
    expect(result.stderr).not.toContain('SELECT')
  })

  it('maps a connection failure to DATABASE_CONFLICT without printing the URL', async () => {
    const result = await runCli(validInput, invalidDatabaseUrl)
    expect(result.code).toBe(1)
    expect(result.stdout).toBe('')
    expect(result.stderr.trim()).toBe(JSON.stringify({ code: 'DATABASE_CONFLICT' }))
    expect(result.stderr).not.toContain('credential')
    expect(result.stderr).not.toContain(invalidDatabaseUrl)
  })
})

async function* chunks(value: string): AsyncIterable<Buffer> {
  const midpoint = Math.floor(value.length / 2)
  yield Buffer.from(value.slice(0, midpoint))
  yield Buffer.from(value.slice(midpoint))
}

function runCli(input: string, databaseUrl?: string): Promise<{ code: number | null; stdout: string; stderr: string }> {
  return new Promise((resolve, reject) => {
    const child = spawn('tsx', [cli], {
      env: { ...process.env, DATABASE_DIRECT_URL: databaseUrl ?? '' },
    })
    const stdout: Buffer[] = []
    const stderr: Buffer[] = []
    child.stdout.on('data', (chunk: Buffer) => stdout.push(chunk))
    child.stderr.on('data', (chunk: Buffer) => stderr.push(chunk))
    child.on('error', reject)
    child.on('close', (code) => resolve({
      code,
      stdout: Buffer.concat(stdout).toString(),
      stderr: Buffer.concat(stderr).toString(),
    }))
    child.stdin.end(input)
  })
}
