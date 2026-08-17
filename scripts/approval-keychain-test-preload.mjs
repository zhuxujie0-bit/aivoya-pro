import childProcess from 'node:child_process'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { syncBuiltinESMExports } from 'node:module'

const storePath = process.env.AIVOYA_TEST_KEYCHAIN_STORE
if (!storePath) throw new Error('AIVOYA_TEST_KEYCHAIN_STORE is required')

childProcess.execFileSync = (file, args = [], options = {}) => {
  if (file !== '/usr/bin/security') throw new Error(`unexpected executable: ${file}`)
  const command = args[0]
  const account = args[args.indexOf('-a') + 1]
  const entries = existsSync(storePath) ? JSON.parse(readFileSync(storePath, 'utf8')) : {}

  if (command === 'find-generic-password') {
    if (!entries[account]) throw new Error('keychain item not found')
    return options.encoding ? `${entries[account]}\n` : Buffer.from(`${entries[account]}\n`)
  }
  if (command === 'add-generic-password') {
    entries[account] = String(options.input ?? '').trim().split('\n')[0]
    writeFileSync(storePath, JSON.stringify(entries), { mode: 0o600 })
    return options.encoding ? '' : Buffer.alloc(0)
  }
  throw new Error(`unexpected security command: ${command}`)
}
syncBuiltinESMExports()

