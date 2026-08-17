import childProcess from 'node:child_process'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { syncBuiltinESMExports } from 'node:module'

const storePath = process.env.AIVOYA_TEST_KEYCHAIN_STORE
if (!storePath) throw new Error('AIVOYA_TEST_KEYCHAIN_STORE is required')

childProcess.execFileSync = (file, args = [], options = {}) => {
  let securityArgs = args
  if (file === '/usr/bin/expect') {
    const program = args[args.indexOf('-c') + 1] ?? ''
    const account = program.match(/ -a ([^ ]+) -w/)?.[1]
    if (!program.includes('spawn -noecho /usr/bin/security add-generic-password') || !account) {
      throw new Error('expect did not receive the Keychain write program')
    }
    const suppliedSecret = String(options.input ?? '').trim()
    if (suppliedSecret && args.some((argument) => argument.includes(suppliedSecret))) {
      throw new Error('Keychain secret appeared in process arguments')
    }
    if (program.includes(' -U ')) throw new Error('Keychain writes must not overwrite existing entries')
    securityArgs = ['add-generic-password', '-a', account, '-w']
  }
  if (file !== '/usr/bin/security' && file !== '/usr/bin/expect') {
    throw new Error(`unexpected executable: ${file}`)
  }
  const command = securityArgs[0]
  const account = securityArgs[securityArgs.indexOf('-a') + 1]
  const entries = existsSync(storePath) ? JSON.parse(readFileSync(storePath, 'utf8')) : {}

  if (command === 'find-generic-password') {
    if (!entries[account]) throw new Error('keychain item not found')
    return options.encoding ? `${entries[account]}\n` : Buffer.from(`${entries[account]}\n`)
  }
  if (command === 'add-generic-password') {
    // Real `security` without `-U` refuses an account that already exists. A substitute that
    // overwrites instead would let "existing entries are never overwritten" pass while being false.
    if (entries[account] !== undefined) throw new Error('The specified item already exists in the keychain.')
    const value = String(options.input ?? '').trim().split('\n')[0]
    // And it stores at most 128 characters, silently. A substitute that stores the whole string
    // would hide exactly the defect that shipped twice.
    entries[account] = value.slice(0, 128)
    writeFileSync(storePath, JSON.stringify(entries), { mode: 0o600 })
    return options.encoding ? '' : Buffer.alloc(0)
  }
  throw new Error(`unexpected security command: ${command}`)
}
syncBuiltinESMExports()
