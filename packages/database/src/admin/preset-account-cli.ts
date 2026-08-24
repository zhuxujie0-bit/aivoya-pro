import { runPresetAccountCommand, PresetAccountError } from './preset-account-provisioning.js'

const databaseUrl = process.env.DATABASE_DIRECT_URL
const MAX_STDIN_BYTES = 128 * 1024
if (!databaseUrl) {
  writeStderr({ code: 'DATABASE_DIRECT_URL_REQUIRED' })
  process.exitCode = 1
} else {
  let raw: string
  let readFailed = false
  try {
    const chunks: Buffer[] = []
    let size = 0
    for await (const chunk of process.stdin) {
      const buffer = Buffer.from(chunk)
      size += buffer.byteLength
      if (size > MAX_STDIN_BYTES) throw new PresetAccountError('INPUT_INVALID')
      chunks.push(buffer)
    }
    raw = Buffer.concat(chunks).toString('utf8')
  } catch (error: unknown) {
    const code = error instanceof PresetAccountError ? error.code : 'INPUT_INVALID'
    writeStderr({ code })
    process.exitCode = 1
    readFailed = true
    raw = ''
  }
  if (!readFailed) {
    let input: unknown
    try {
      input = JSON.parse(raw)
    } catch {
      writeStderr({ code: 'INPUT_INVALID' })
      process.exitCode = 1
      input = undefined
    }
    if (input !== undefined) {
      try {
        const result = await runPresetAccountCommand(databaseUrl, input)
        writeStdout(result)
      } catch (error: unknown) {
        const code = error instanceof PresetAccountError
          ? error.code
          : isDatabaseError(error) ? 'DATABASE_CONFLICT' : 'OPERATION_FAILED'
        writeStderr({ code })
        process.exitCode = 1
      }
    }
  }
}

function writeStdout(value: unknown): void {
  process.stdout.write(`${JSON.stringify(value)}\n`)
}

function writeStderr(value: unknown): void {
  process.stderr.write(`${JSON.stringify(value)}\n`)
}

function isDatabaseError(error: unknown): boolean {
  return typeof error === 'object' && error !== null && 'code' in error && typeof error.code === 'string'
}
