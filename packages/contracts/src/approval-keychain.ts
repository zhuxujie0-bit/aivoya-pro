import { execFileSync } from 'node:child_process'

const SECURITY = '/usr/bin/security'
const SERVICE = 'com.aivoya.approval-console'
const PRIVATE_KEY_ACCOUNT = 'ed25519-private-key'
const PUBLIC_KEY_ACCOUNT = 'ed25519-public-key'

type SecurityRunner = (args: string[], input?: string) => string

function runSecurity(args: string[], input?: string): string {
  return execFileSync(SECURITY, args, {
    encoding: 'utf8',
    input,
    stdio: ['pipe', 'pipe', 'pipe'],
  })
}

function readSecret(account: string, runner: SecurityRunner): string | null {
  try {
    const encoded = runner(['find-generic-password', '-s', SERVICE, '-a', account, '-w']).trim()
    return Buffer.from(encoded, 'base64').toString('utf8')
  } catch {
    return null
  }
}

function writeSecret(account: string, value: string, runner: SecurityRunner): void {
  const encoded = Buffer.from(value, 'utf8').toString('base64')
  // Omitting the value after `-w` makes security read it from stdin, so private-key material never
  // appears in the process argument list.
  // New Keychain items ask for the secret twice; updates consume only the first line.
  runner(['add-generic-password', '-U', '-s', SERVICE, '-a', account, '-w'], `${encoded}\n${encoded}\n`)
}

export function readApprovalConsolePublicKeyFromKeychain(
  runner: SecurityRunner = runSecurity,
): string | null {
  return readSecret(PUBLIC_KEY_ACCOUNT, runner)
}

export function readApprovalConsolePrivateKeyFromKeychain(
  runner: SecurityRunner = runSecurity,
): string | null {
  return readSecret(PRIVATE_KEY_ACCOUNT, runner)
}

export function storeApprovalConsoleKeyPairInKeychain(
  keyPair: { privateKeyPem: string; publicKeyPem: string },
  runner: SecurityRunner = runSecurity,
): void {
  writeSecret(PRIVATE_KEY_ACCOUNT, keyPair.privateKeyPem, runner)
  writeSecret(PUBLIC_KEY_ACCOUNT, keyPair.publicKeyPem, runner)
}
