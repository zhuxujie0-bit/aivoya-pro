import { createHash, randomBytes } from 'node:crypto'
export function createOpaqueSessionToken(): string {
  return randomBytes(32).toString('base64url')
}
export function digestSessionToken(token: string): Buffer {
  return createHash('sha256').update(token, 'utf8').digest()
}
