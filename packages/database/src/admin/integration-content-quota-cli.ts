import { fileURLToPath } from 'node:url'
import {
  IntegrationContentQuotaError,
  provisionIntegrationContentQuota,
  type IntegrationContentQuotaResult,
} from './integration-content-quota-provisioning.js'

const MAX_STDIN_BYTES = 16 * 1024

type CliOptions = Readonly<{
  databaseUrl: string | undefined
  stdin: AsyncIterable<Uint8Array | string>
  writeStdout: (value: string) => void
  writeStderr: (value: string) => void
  provision?: (databaseUrl: string, input: unknown) => Promise<IntegrationContentQuotaResult>
}>

export async function runIntegrationContentQuotaCli(options: CliOptions): Promise<number> {
  if (!options.databaseUrl) {
    writeError(options, 'DATABASE_DIRECT_URL_REQUIRED')
    return 1
  }

  let input: unknown
  try {
    const chunks: Buffer[] = []
    let size = 0
    for await (const chunk of options.stdin) {
      const buffer = Buffer.from(chunk)
      size += buffer.byteLength
      if (size > MAX_STDIN_BYTES) throw new IntegrationContentQuotaError('INPUT_INVALID')
      chunks.push(buffer)
    }
    input = JSON.parse(Buffer.concat(chunks).toString('utf8'))
  } catch {
    writeError(options, 'INPUT_INVALID')
    return 1
  }

  try {
    const result = await (options.provision ?? provisionIntegrationContentQuota)(options.databaseUrl, input)
    options.writeStdout(`${JSON.stringify(result)}\n`)
    return 0
  } catch (error: unknown) {
    const code = error instanceof IntegrationContentQuotaError
      ? error.code
      : isDatabaseError(error) ? 'DATABASE_CONFLICT' : 'OPERATION_FAILED'
    writeError(options, code)
    return 1
  }
}

function writeError(options: Pick<CliOptions, 'writeStderr'>, code: string): void {
  options.writeStderr(`${JSON.stringify({ code })}\n`)
}

function isDatabaseError(error: unknown): boolean {
  return typeof error === 'object' && error !== null && 'code' in error && typeof error.code === 'string'
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  process.exitCode = await runIntegrationContentQuotaCli({
    databaseUrl: process.env.DATABASE_DIRECT_URL,
    stdin: process.stdin,
    writeStdout: (value) => process.stdout.write(value),
    writeStderr: (value) => process.stderr.write(value),
  })
}
