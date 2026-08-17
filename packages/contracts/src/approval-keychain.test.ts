import { describe, expect, it } from 'vitest'
import { execFileSync } from 'node:child_process'
import { generateKeyPairSync, randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'

import {
  approvalKeychainWriteProgram,
  readApprovalConsolePrivateKeyFromKeychain,
  readApprovalConsolePublicKeyFromKeychain,
  storeApprovalConsoleKeyPairInKeychain,
  validateApprovalConsoleKeyPair,
} from './approval-keychain.js'

describe('approval console Keychain storage', () => {
  it('fails closed when the public trust anchor is absent', () => {
    expect(readApprovalConsolePublicKeyFromKeychain(() => { throw new Error('missing') })).toBeNull()
  })

  it('stores both keys without putting secret material in process arguments', () => {
    const calls: { args: string[]; input?: string }[] = []
    const entries = new Map<string, string>()
    const runner = (args: string[], input?: string) => {
      calls.push({ args, input })
      const account = args[args.indexOf('-a') + 1] ?? ''
      if (args[0] === 'find-generic-password') {
        const stored = entries.get(account)
        if (stored === undefined) throw new Error('missing')
        return `${stored}\n`
      }
      entries.set(account, input?.trim().split('\n')[0] ?? '')
      return ''
    }
    const keyPair = generateKeyPairSync('ed25519')
    const privateKeyPem = keyPair.privateKey.export({ type: 'pkcs8', format: 'pem' }).toString()
    const publicKeyPem = keyPair.publicKey.export({ type: 'spki', format: 'pem' }).toString()

    storeApprovalConsoleKeyPairInKeychain({ privateKeyPem, publicKeyPem }, runner)

    const writes = calls.filter(({ args }) => args[0] === 'add-generic-password')
    expect(writes).toHaveLength(2)
    expect(writes.flatMap(({ args }) => args)).not.toContain(privateKeyPem)
    expect(writes.flatMap(({ args }) => args)).not.toContain(publicKeyPem)
    expect(writes[0]?.args.at(-1)).toBe('-w')
    expect(writes[0]?.input?.trim()).toBe(keyPair.privateKey
      .export({ type: 'pkcs8', format: 'der' }).toString('base64'))
  })

  it('keeps every stored value inside the length Keychain can actually carry', () => {
    const inputs: string[] = []
    const entries = new Map<string, string>()
    const runner = (args: string[], input?: string) => {
      const account = args[args.indexOf('-a') + 1] ?? ''
      if (args[0] === 'find-generic-password') {
        const stored = entries.get(account)
        if (stored === undefined) throw new Error('missing')
        return `${stored}\n`
      }
      const value = input?.trim().split('\n')[0] ?? ''
      inputs.push(value)
      entries.set(account, value)
      return ''
    }
    const keyPair = generateKeyPairSync('ed25519')

    storeApprovalConsoleKeyPairInKeychain({
      privateKeyPem: keyPair.privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
      publicKeyPem: keyPair.publicKey.export({ type: 'spki', format: 'pem' }).toString(),
    }, runner)

    // 128 is where macOS `readpassphrase` stops copying and starts discarding, without saying so.
    expect(inputs).toHaveLength(2)
    for (const value of inputs) expect(value.length).toBeLessThanOrEqual(128)
  })

  it('reads the private and public entries independently', () => {
    const keyPair = generateKeyPairSync('ed25519')
    const privateKeyPem = keyPair.privateKey.export({ type: 'pkcs8', format: 'pem' }).toString()
    const publicKeyPem = keyPair.publicKey.export({ type: 'spki', format: 'pem' }).toString()
    const runner = (args: string[]) => {
      const account = args[args.indexOf('-a') + 1]
      return account === 'ed25519-private-key'
        ? `${keyPair.privateKey.export({ type: 'pkcs8', format: 'der' }).toString('base64')}\n`
        : `${keyPair.publicKey.export({ type: 'spki', format: 'der' }).toString('base64')}\n`
    }
    expect(readApprovalConsolePrivateKeyFromKeychain(runner)).toBe(privateKeyPem)
    expect(readApprovalConsolePublicKeyFromKeychain(runner)).toBe(publicKeyPem)
  })

  it('keeps a damaged entry distinguishable from no entry at all', () => {
    const keyPair = generateKeyPairSync('ed25519')
    const full = keyPair.publicKey.export({ type: 'spki', format: 'der' }).toString('base64')
    const truncated = full.slice(0, full.length - 8)

    // Not null: null means "nothing is stored", which means "generate and store a new pair" — and
    // an item that is deliberately never overwritten is already sitting in the way. What comes back
    // has to be something key validation refuses, so the person is told to clear the entry.
    const damaged = readApprovalConsolePublicKeyFromKeychain(() => `${truncated}\n`)
    expect(damaged).not.toBeNull()
    expect(() => validateApprovalConsoleKeyPair({
      privateKeyPem: keyPair.privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
      publicKeyPem: damaged as string,
    })).toThrow(/Ed25519/i)

    // Nothing stored at all still reads as null.
    expect(readApprovalConsolePublicKeyFromKeychain(() => { throw new Error('missing') })).toBeNull()
  })

  it('fails immediately when the public key read back from Keychain is not Ed25519', () => {
    const entries = new Map<string, string>()
    const runner = (args: string[], input?: string) => {
      const command = args[0]
      const account = args[args.indexOf('-a') + 1] ?? ''
      if (command === 'find-generic-password') {
        const stored = entries.get(account)
        if (stored === undefined) throw new Error('missing')
        return `${stored}\n`
      }
      if (command === 'add-generic-password') {
        const encoded = input?.trim().split('\n')[0] ?? ''
        entries.set(account, account === 'ed25519-public-key'
          ? generateKeyPairSync('rsa', { modulusLength: 2048 }).publicKey
            .export({ type: 'spki', format: 'der' }).toString('base64')
          : encoded)
        return ''
      }
      throw new Error(`unexpected command: ${command}`)
    }
    const keyPair = generateKeyPairSync('ed25519')

    expect(() => storeApprovalConsoleKeyPairInKeychain({
      privateKeyPem: keyPair.privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
      publicKeyPem: keyPair.publicKey.export({ type: 'spki', format: 'pem' }).toString(),
    }, runner)).toThrow(/Ed25519/i)
  })

  it('fails immediately when the key pair read back from Keychain does not match', () => {
    const entries = new Map<string, string>()
    const replacement = generateKeyPairSync('ed25519').publicKey
      .export({ type: 'spki', format: 'der' }).toString('base64')
    const runner = (args: string[], input?: string) => {
      const command = args[0]
      const account = args[args.indexOf('-a') + 1] ?? ''
      if (command === 'find-generic-password') {
        const stored = entries.get(account)
        if (stored === undefined) throw new Error('missing')
        return `${stored}\n`
      }
      if (command === 'add-generic-password') {
        const encoded = input?.trim().split('\n')[0] ?? ''
        entries.set(account, account === 'ed25519-public-key' ? replacement : encoded)
        return ''
      }
      throw new Error(`unexpected command: ${command}`)
    }
    const keyPair = generateKeyPairSync('ed25519')

    expect(() => storeApprovalConsoleKeyPairInKeychain({
      privateKeyPem: keyPair.privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
      publicKeyPem: keyPair.publicKey.export({ type: 'spki', format: 'pem' }).toString(),
    }, runner)).toThrow(/match/i)
  })

  it('rejects a service or account name that is not a plain identifier', () => {
    expect(() => approvalKeychainWriteProgram('svc"; exec evil', 'ed25519-public-key'))
      .toThrow(/plain identifiers/)
    expect(() => approvalKeychainWriteProgram('com.aivoya.approval-console', 'a b'))
      .toThrow(/plain identifiers/)
  })
})

/**
 * Every test above hands the module a fake runner, and that is exactly how two broken versions of
 * this write path reached a person's hands. A stub cannot reproduce how `security` collects a
 * password: it reads with `readpassphrase`, which flushes anything sent before the prompt, and it
 * ignores ordinary piped stdin entirely while still exiting 0. Both defects are invisible to a
 * substitute and obvious the moment the real program runs.
 *
 * So this one runs it — the same Expect program the console uses, against a service name that
 * exists only for the length of the test.
 */
const CAN_REACH_KEYCHAIN = process.platform === 'darwin'
  && existsSync('/usr/bin/security')
  && existsSync('/usr/bin/expect')

describe.skipIf(!CAN_REACH_KEYCHAIN)('approval console Keychain storage, against the real Keychain', () => {
  it('round-trips a real Ed25519 key through the actual security prompt', { timeout: 120_000 }, () => {
    const service = `com.aivoya.approval-console.test.${randomUUID()}`
    const account = 'ed25519-public-key'
    const keyPair = generateKeyPairSync('ed25519')
    const encoded = keyPair.publicKey.export({ type: 'spki', format: 'der' }).toString('base64')

    try {
      execFileSync('/usr/bin/expect', ['-c', approvalKeychainWriteProgram(service, account)], {
        encoding: 'utf8',
        input: `${encoded}\n`,
        stdio: ['pipe', 'pipe', 'pipe'],
        timeout: 90_000,
      })

      const readBack = execFileSync(
        '/usr/bin/security',
        ['find-generic-password', '-s', service, '-a', account, '-w'],
        { encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'], timeout: 30_000 },
      ).trim()

      // Not just "something was stored". One earlier version stored an empty string and reported
      // success; another stored the first 128 characters. Length and content both have to be checked.
      expect(readBack).toHaveLength(encoded.length)
      expect(readBack).toBe(encoded)
    } finally {
      try {
        execFileSync('/usr/bin/security', ['delete-generic-password', '-s', service, '-a', account], {
          stdio: ['pipe', 'pipe', 'pipe'],
          timeout: 30_000,
        })
      } catch {
        // The write may never have landed; nothing to remove.
      }
    }
  })

  /**
   * Pins the platform behaviour the storage format exists to work around. If this ever starts
   * passing through the full value, the compact DER encoding becomes a choice rather than a
   * requirement — but until then, anyone tempted to store PEM directly should see this fail first.
   */
  it('confirms Keychain silently truncates a value past 128 characters', { timeout: 120_000 }, () => {
    const service = `com.aivoya.approval-console.test.${randomUUID()}`
    const account = 'ed25519-public-key'
    const oversized = 'A'.repeat(152)

    try {
      execFileSync('/usr/bin/expect', ['-c', approvalKeychainWriteProgram(service, account)], {
        encoding: 'utf8',
        input: `${oversized}\n`,
        stdio: ['pipe', 'pipe', 'pipe'],
        timeout: 90_000,
      })

      const readBack = execFileSync(
        '/usr/bin/security',
        ['find-generic-password', '-s', service, '-a', account, '-w'],
        { encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'], timeout: 30_000 },
      ).trim()

      expect(readBack.length).toBeLessThan(oversized.length)
      expect(readBack).toHaveLength(128)
    } finally {
      try {
        execFileSync('/usr/bin/security', ['delete-generic-password', '-s', service, '-a', account], {
          stdio: ['pipe', 'pipe', 'pipe'],
          timeout: 30_000,
        })
      } catch {
        // Nothing to remove.
      }
    }
  })

  it('refuses to overwrite an entry that already exists', { timeout: 120_000 }, () => {
    const service = `com.aivoya.approval-console.test.${randomUUID()}`
    const account = 'ed25519-public-key'
    const program = approvalKeychainWriteProgram(service, account)
    const first = Buffer.from('first-value', 'utf8').toString('base64')
    const second = Buffer.from('second-value', 'utf8').toString('base64')

    try {
      execFileSync('/usr/bin/expect', ['-c', program], {
        encoding: 'utf8', input: `${first}\n`, stdio: ['pipe', 'pipe', 'pipe'], timeout: 90_000,
      })
      expect(() => execFileSync('/usr/bin/expect', ['-c', program], {
        encoding: 'utf8', input: `${second}\n`, stdio: ['pipe', 'pipe', 'pipe'], timeout: 90_000,
      })).toThrow()

      const readBack = execFileSync(
        '/usr/bin/security',
        ['find-generic-password', '-s', service, '-a', account, '-w'],
        { encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'], timeout: 30_000 },
      ).trim()
      expect(readBack).toBe(first)
    } finally {
      try {
        execFileSync('/usr/bin/security', ['delete-generic-password', '-s', service, '-a', account], {
          stdio: ['pipe', 'pipe', 'pipe'],
          timeout: 30_000,
        })
      } catch {
        // Nothing to remove.
      }
    }
  })
})
