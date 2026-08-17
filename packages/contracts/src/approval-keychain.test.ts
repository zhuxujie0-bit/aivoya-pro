import { describe, expect, it } from 'vitest'

import {
  readApprovalConsolePrivateKeyFromKeychain,
  readApprovalConsolePublicKeyFromKeychain,
  storeApprovalConsoleKeyPairInKeychain,
} from './approval-keychain.js'

describe('approval console Keychain storage', () => {
  it('fails closed when the public trust anchor is absent', () => {
    expect(readApprovalConsolePublicKeyFromKeychain(() => { throw new Error('missing') })).toBeNull()
  })

  it('stores both keys without putting secret material in process arguments', () => {
    const calls: { args: string[]; input?: string }[] = []
    const runner = (args: string[], input?: string) => {
      calls.push({ args, input })
      return ''
    }

    storeApprovalConsoleKeyPairInKeychain({ privateKeyPem: 'PRIVATE', publicKeyPem: 'PUBLIC' }, runner)

    expect(calls).toHaveLength(2)
    expect(calls.flatMap(({ args }) => args)).not.toContain('PRIVATE')
    expect(calls.flatMap(({ args }) => args)).not.toContain('PUBLIC')
    expect(calls[0]?.args.at(-1)).toBe('-w')
    expect(calls[0]?.input?.trim().split('\n')).toEqual([
      Buffer.from('PRIVATE').toString('base64'),
      Buffer.from('PRIVATE').toString('base64'),
    ])
  })

  it('reads the private and public entries independently', () => {
    const runner = (args: string[]) => {
      const account = args[args.indexOf('-a') + 1]
      const value = account === 'ed25519-private-key' ? 'PRIVATE' : 'PUBLIC'
      return `${Buffer.from(value).toString('base64')}\n`
    }
    expect(readApprovalConsolePrivateKeyFromKeychain(runner)).toBe('PRIVATE')
    expect(readApprovalConsolePublicKeyFromKeychain(runner)).toBe('PUBLIC')
  })
})
