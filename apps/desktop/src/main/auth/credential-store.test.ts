import { mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { CredentialStore, type SafeStorageAdapter } from './credential-store.js'

const future = '2026-09-01T00:00:00.000Z'

function fakeSafeStorage(): SafeStorageAdapter {
  return {
    isEncryptionAvailable: () => true,
    encryptString: (value) => Buffer.from(`encrypted:${value}`, 'utf8'),
    decryptString: (value) => value.toString('utf8').replace(/^encrypted:/u, ''),
  }
}

describe('CredentialStore', () => {
  it('encrypts and restores a mode-tagged desktop refresh credential', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'aivoya-credentials-'))
    const path = join(directory, 'credentials', 'desktop-session.json')
    const store = new CredentialStore(path, fakeSafeStorage())

    await store.save({
      mode: 'desktop_token',
      refreshToken: 'r'.repeat(64),
      expiresAt: future,
    })

    const persisted = await readFile(path, 'utf8')
    expect(persisted).not.toContain('rrrr')
    expect(JSON.parse(persisted)).toMatchObject({
      version: 2,
      mode: 'desktop_token',
      expiresAt: future,
    })
    await expect(store.load()).resolves.toEqual({
      mode: 'desktop_token',
      refreshToken: 'r'.repeat(64),
      expiresAt: future,
    })
    await store.clear()
    await expect(store.load()).resolves.toBeNull()
  })

  it('encrypts and restores a mode-tagged web session credential', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'aivoya-credentials-'))
    const path = join(directory, 'credentials', 'desktop-session.json')
    const store = new CredentialStore(path, fakeSafeStorage())

    await store.save({
      mode: 'web_session',
      sessionToken: 'w'.repeat(64),
      expiresAt: future,
    })

    const persisted = await readFile(path, 'utf8')
    expect(persisted).not.toContain('wwww')
    expect(JSON.parse(persisted)).toMatchObject({
      version: 2,
      mode: 'web_session',
      expiresAt: future,
    })
    await expect(store.load()).resolves.toEqual({
      mode: 'web_session',
      sessionToken: 'w'.repeat(64),
      expiresAt: future,
    })
  })

  it('loads a version-one refresh envelope as a desktop token credential', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'aivoya-credentials-'))
    const path = join(directory, 'desktop-session.json')
    const secret = 'l'.repeat(64)
    await writeFile(path, JSON.stringify({
      version: 1,
      ciphertext: Buffer.from(`encrypted:${secret}`, 'utf8').toString('base64'),
      refreshExpiresAt: future,
    }))

    await expect(new CredentialStore(path, fakeSafeStorage()).load()).resolves.toEqual({
      mode: 'desktop_token',
      refreshToken: secret,
      expiresAt: future,
    })
  })

  it('keeps a non-persistent web session only in memory and removes an existing file', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'aivoya-credentials-'))
    const path = join(directory, 'desktop-session.json')
    const store = new CredentialStore(path, fakeSafeStorage())
    await store.save({ mode: 'desktop_token', refreshToken: 'r'.repeat(64), expiresAt: future })

    await store.save({
      mode: 'web_session',
      sessionToken: 's'.repeat(64),
      expiresAt: future,
    }, false)

    await expect(store.load()).resolves.toEqual({
      mode: 'web_session',
      sessionToken: 's'.repeat(64),
      expiresAt: future,
    })
    await expect(readFile(path, 'utf8')).rejects.toThrow()
  })

  it('deletes a malformed mode-tagged envelope instead of exposing it', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'aivoya-credentials-'))
    const path = join(directory, 'desktop-session.json')
    await writeFile(path, JSON.stringify({
      version: 2,
      mode: 'unknown',
      ciphertext: 'not-a-valid-envelope',
      expiresAt: future,
    }))

    await expect(new CredentialStore(path, fakeSafeStorage()).load()).resolves.toBeNull()
    await expect(readFile(path, 'utf8')).rejects.toThrow()
  })

  it('keeps the credential in memory without writing plaintext when encryption is unavailable', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'aivoya-credentials-'))
    const path = join(directory, 'credentials', 'desktop-session.json')
    const store = new CredentialStore(path, {
      ...fakeSafeStorage(),
      isEncryptionAvailable: () => false,
    })

    await store.save({
      mode: 'desktop_token',
      refreshToken: 's'.repeat(64),
      expiresAt: future,
    })

    expect(store.secureStorageUnavailable).toBe(true)
    await expect(store.load()).resolves.toEqual({
      mode: 'desktop_token',
      refreshToken: 's'.repeat(64),
      expiresAt: future,
    })
    await expect(readFile(path, 'utf8')).rejects.toThrow()
  })
})
