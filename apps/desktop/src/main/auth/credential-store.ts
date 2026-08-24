import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'
import { z } from 'zod'

export interface SafeStorageAdapter {
  isEncryptionAvailable(): boolean
  encryptString(value: string): Buffer
  decryptString(value: Buffer): string
}

export type StoredAuthCredential =
  | Readonly<{
      mode: 'desktop_token'
      refreshToken: string
      expiresAt: string
    }>
  | Readonly<{
      mode: 'web_session'
      sessionToken: string
      expiresAt: string
    }>

const credentialEnvelopeSchema = z.discriminatedUnion('version', [
  z.object({
    version: z.literal(1),
    ciphertext: z.string().min(1),
    refreshExpiresAt: z.string().datetime({ offset: true }),
  }).strict(),
  z.object({
    version: z.literal(2),
    mode: z.enum(['desktop_token', 'web_session']),
    ciphertext: z.string().min(1),
    expiresAt: z.string().datetime({ offset: true }),
  }).strict(),
])

export class CredentialStore {
  #memoryCredential: StoredAuthCredential | null = null

  constructor(
    private readonly path: string,
    private readonly safeStorage: SafeStorageAdapter,
  ) {}

  get secureStorageUnavailable(): boolean {
    return !this.safeStorage.isEncryptionAvailable()
  }

  async save(credential: StoredAuthCredential, persist = true): Promise<void> {
    this.#memoryCredential = credential
    if (!persist || this.secureStorageUnavailable) {
      await this.removePersistedFile()
      return
    }

    const directory = dirname(this.path)
    const temporaryPath = `${this.path}.${process.pid}.${crypto.randomUUID()}.tmp`
    const envelope = {
      version: 2 as const,
      mode: credential.mode,
      ciphertext: this.safeStorage.encryptString(
        credential.mode === 'desktop_token' ? credential.refreshToken : credential.sessionToken,
      ).toString('base64'),
      expiresAt: credential.expiresAt,
    }
    await mkdir(directory, { recursive: true, mode: 0o700 })
    try {
      await writeFile(temporaryPath, JSON.stringify(envelope), { encoding: 'utf8', mode: 0o600 })
      await rename(temporaryPath, this.path)
    } catch (error) {
      await rm(temporaryPath, { force: true })
      throw error
    }
  }

  async load(): Promise<StoredAuthCredential | null> {
    if (this.#memoryCredential) return this.#memoryCredential
    if (this.secureStorageUnavailable) return null

    try {
      const envelope = credentialEnvelopeSchema.parse(JSON.parse(await readFile(this.path, 'utf8')))
      const secret = this.safeStorage.decryptString(Buffer.from(envelope.ciphertext, 'base64'))
      const credential: StoredAuthCredential = envelope.version === 1
        ? {
            mode: 'desktop_token',
            refreshToken: secret,
            expiresAt: envelope.refreshExpiresAt,
          }
        : envelope.mode === 'desktop_token'
          ? { mode: 'desktop_token', refreshToken: secret, expiresAt: envelope.expiresAt }
          : { mode: 'web_session', sessionToken: secret, expiresAt: envelope.expiresAt }
      this.#memoryCredential = credential
      return credential
    } catch (error) {
      if (isMissingFile(error)) return null
      await this.removePersistedFile()
      return null
    }
  }

  async clear(): Promise<void> {
    this.#memoryCredential = null
    await this.removePersistedFile()
  }

  private async removePersistedFile(): Promise<void> {
    await rm(this.path, { force: true })
  }
}

function isMissingFile(error: unknown): boolean {
  return error instanceof Error && 'code' in error && error.code === 'ENOENT'
}
