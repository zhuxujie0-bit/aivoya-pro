import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

const cli = fileURLToPath(new URL('./preset-account-cli.ts', import.meta.url))
const tsx = fileURLToPath(new URL('../../../../node_modules/tsx/dist/cli.mjs', import.meta.url))

function runCli(input: string, databaseUrl?: string): Promise<{ code: number | null; stdout: string; stderr: string }> {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [tsx, cli], { env: { ...process.env, ...(databaseUrl === undefined ? { DATABASE_DIRECT_URL: '' } : { DATABASE_DIRECT_URL: databaseUrl }) } })
    const stdout: Buffer[] = []
    const stderr: Buffer[] = []
    child.stdout.on('data', (chunk: Buffer) => stdout.push(chunk))
    child.stderr.on('data', (chunk: Buffer) => stderr.push(chunk))
    child.on('error', reject)
    child.on('close', (code) => resolve({ code, stdout: Buffer.concat(stdout).toString(), stderr: Buffer.concat(stderr).toString() }))
    child.stdin.end(input)
  })
}

describe('preset account CLI process boundary', () => {
  it('reports missing URL as one allowlisted JSON error', async () => {
    const result = await runCli('{}')
    expect(result.code).toBe(1)
    expect(result.stdout).toBe('')
    expect(result.stderr.trim()).toBe(JSON.stringify({ code: 'DATABASE_DIRECT_URL_REQUIRED' }))
  })

  it('reports malformed and oversized stdin as INPUT_INVALID without echoing input', async () => {
    const malformed = await runCli('{"password":"secret-not-to-echo', 'postgresql://aivoya_migrator:invalid@127.0.0.1:1/aivoya')
    expect(malformed.code).toBe(1)
    expect(malformed.stdout).toBe('')
    expect(malformed.stderr.trim()).toBe(JSON.stringify({ code: 'INPUT_INVALID' }))
    const oversized = await runCli('x'.repeat(128 * 1024 + 1), 'postgresql://aivoya_migrator:invalid@127.0.0.1:1/aivoya')
    expect(oversized.code).toBe(1)
    expect(oversized.stdout).toBe('')
    expect(oversized.stderr.trim()).toBe(JSON.stringify({ code: 'INPUT_INVALID' }))
    expect(oversized.stderr).not.toContain('x'.repeat(100))
  })

  it('maps a connection failure to DATABASE_CONFLICT rather than INPUT_INVALID', async () => {
    const result = await runCli('{"operation":"decommission","input":{"tenantId":"00000000-0000-4000-8000-000000000001","tenantSlug":"synthetic","actorUserId":"00000000-0000-4000-8000-000000000000","requestId":"00000000-0000-4000-8000-000000000002"}}', 'postgresql://aivoya_migrator:invalid@127.0.0.1:1/aivoya')
    expect(result.code).toBe(1)
    expect(result.stdout).toBe('')
    expect(result.stderr.trim()).toBe(JSON.stringify({ code: 'DATABASE_CONFLICT' }))
  })
})
