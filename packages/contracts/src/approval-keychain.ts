import { execFileSync } from 'node:child_process'
import {
  createPrivateKey,
  createPublicKey,
  sign,
  verify,
} from 'node:crypto'

const SECURITY = '/usr/bin/security'
const EXPECT = '/usr/bin/expect'
const SERVICE = 'com.aivoya.approval-console'
const PRIVATE_KEY_ACCOUNT = 'ed25519-private-key'
const PUBLIC_KEY_ACCOUNT = 'ed25519-public-key'

type SecurityRunner = (args: string[], input?: string) => string

/**
 * The Expect program that hands `security` a secret without putting it in argv.
 *
 * Exported so a test can run this exact mechanism for real against a throwaway service. Every other
 * test in this file injects a fake runner, which is why the two previous versions of this write path
 * both shipped broken: a stub cannot reproduce how `security` actually collects a password. The
 * account allowlist stays in `runSecurity`, so exporting the builder widens nothing a caller can
 * write to.
 */
export function approvalKeychainWriteProgram(service: string, account: string): string {
  // These are interpolated into a Tcl program. Nothing but the fixed constants below should ever
  // reach here, but a name is a name until it is checked.
  const NAME = /^[A-Za-z0-9._-]+$/
  if (!NAME.test(service) || !NAME.test(account)) {
    throw new Error('Keychain service and account must be plain identifiers')
  }
  // Wait for each prompt before answering it. Sending both lines the moment the child is spawned
  // reads like it should work and does not: `security` collects the password with `readpassphrase`,
  // which switches the terminal to no-echo using TCSAFLUSH — and that discards whatever arrived
  // before the call. The answer was being thrown away, `security` then waited for a password that
  // would never come, and the blind `expect eof` gave up at its timeout only to block forever in
  // `wait` on a child that was still running. Measured here: blind send is still running when killed
  // at 45s and stores 0 bytes; waiting for the prompt exits 0 and round-trips all 48 bytes.
  return [
    'log_user 0',
    'set timeout 20',
    'set secret [gets stdin]',
    'if {$secret eq ""} { exit 2 }',
    `spawn -noecho ${SECURITY} add-generic-password -s ${service} -a ${account} -w`,
    'set child [exp_pid]',
    // Every failure path kills the child. A prompt that never arrives should cost one timeout, not
    // a `security` process that sits holding a terminal for the rest of the session.
    'proc bail {child code} { catch {exec /bin/kill -9 $child} ; exit $code }',
    'expect {',
    '  "password data for new item" { send -- "$secret\\r" }',
    '  timeout { bail $child 3 }',
    '  eof { bail $child 4 }',
    '}',
    'expect {',
    '  "retype password for new item" { send -- "$secret\\r" }',
    '  timeout { bail $child 5 }',
    '  eof {}',
    '}',
    'expect {',
    '  eof {}',
    '  timeout { bail $child 6 }',
    '}',
    'set result [wait]',
    'exit [lindex $result 3]',
  ].join('\n')
}

function runSecurity(args: string[], input?: string): string {
  const writing = args[0] === 'add-generic-password'
  let executable = SECURITY
  let executableArgs = args
  if (writing) {
    const account = args[args.indexOf('-a') + 1]
    if (account !== PRIVATE_KEY_ACCOUNT && account !== PUBLIC_KEY_ACCOUNT) {
      throw new Error('Refusing to write an unknown Keychain account')
    }
    executable = EXPECT
    executableArgs = ['-c', approvalKeychainWriteProgram(SERVICE, account)]
  }
  return execFileSync(executable, executableArgs, {
    encoding: 'utf8',
    input,
    stdio: ['pipe', 'pipe', 'pipe'],
    // The Expect program bounds itself, but a wedged child must never be able to hold the approval
    // console open indefinitely. This is the outer stop.
    timeout: 90_000,
  })
}

/**
 * How much a Keychain password can actually carry.
 *
 * `security` collects the value with `readpassphrase`, whose buffer on macOS is `_PASSWORD_LEN`
 * bytes. Anything longer is cut off with no error and no warning — the write reports success and the
 * damage only shows up when something tries to use the key. Measured: a 152-character payload came
 * back 128 characters long.
 *
 * The keys are therefore stored as base64 DER, not base64 PEM: 64 characters for an Ed25519 private
 * key and 60 for a public one, against 152 or more for the PEM form. PEM is what callers see; it is
 * rebuilt on the way out.
 */
const MAX_KEYCHAIN_SECRET_LENGTH = 128

function derFromPem(pem: string, kind: 'private' | 'public'): string {
  const key = kind === 'private' ? createPrivateKey(pem) : createPublicKey(pem)
  return kind === 'private'
    ? (key.export({ type: 'pkcs8', format: 'der' }) as Buffer).toString('base64')
    : (key.export({ type: 'spki', format: 'der' }) as Buffer).toString('base64')
}

function pemFromDer(encoded: string, kind: 'private' | 'public'): string {
  const der = Buffer.from(encoded, 'base64')
  const key = kind === 'private'
    ? createPrivateKey({ key: der, format: 'der', type: 'pkcs8' })
    : createPublicKey({ key: der, format: 'der', type: 'spki' })
  return kind === 'private'
    ? key.export({ type: 'pkcs8', format: 'pem' }).toString()
    : key.export({ type: 'spki', format: 'pem' }).toString()
}

function readSecret(account: string, runner: SecurityRunner): string | null {
  let encoded: string
  try {
    encoded = runner(['find-generic-password', '-s', SERVICE, '-a', account, '-w']).trim()
  } catch {
    // No such entry. Absent fails closed everywhere upstream.
    return null
  }
  try {
    return pemFromDer(encoded, account === PRIVATE_KEY_ACCOUNT ? 'private' : 'public')
  } catch {
    // An entry exists but is not a key we can use — truncated, or written by an older format, or
    // tampered with. Returning null here would be worse than useless: absent means "make a new
    // one", and there is already an item in the way that is deliberately never overwritten. The
    // caller has to see that something is there and be told to clear it, so hand back what is
    // stored and let key validation reject it.
    return encoded
  }
}

function writeSecret(account: string, value: string, runner: SecurityRunner): void {
  const encoded = derFromPem(value, account === PRIVATE_KEY_ACCOUNT ? 'private' : 'public')
  if (encoded.length > MAX_KEYCHAIN_SECRET_LENGTH) {
    // Refuse rather than hand over something that will come back shorter than it went in. The
    // channel truncates in silence, so the check has to live on this side of it.
    throw new Error(`Refusing to store a ${encoded.length}-character secret in Keychain;`
      + ` values over ${MAX_KEYCHAIN_SECRET_LENGTH} characters are silently truncated`)
  }
  // A trailing `-w` makes `security` prompt on its controlling terminal, not reliably on ordinary
  // stdin. macOS `expect` reads this private pipe and gives `security` a dedicated pseudo-terminal.
  // The approval console's stdin is never inherited, and the key is never in argv. The Expect
  // program supplies the value to both new-item prompts without logging the pseudo-terminal.
  // Deliberately omit `-U`: an existing item is never silently overwritten.
  try {
    runner(['add-generic-password', '-s', SERVICE, '-a', account, '-w'], `${encoded}\n`)
  } catch (error) {
    // Do not attach child-process output: a pseudo-terminal transcript could contain sensitive
    // input on an unexpected platform failure. The exit status is safe and is the difference
    // between "an entry already exists" and "the prompt never arrived", which otherwise look the
    // same from here.
    const status = (error as { status?: number } | null)?.status
    throw new Error(`Keychain refused to create the ${account} entry`
      + `${status === undefined ? '' : ` (writer exit ${status})`}`
      + '; existing entries are not overwritten')
  }
}

export function validateApprovalConsoleKeyPair(keyPair: {
  privateKeyPem: string
  publicKeyPem: string
}): void {
  let privateKey
  let publicKey
  try {
    privateKey = createPrivateKey(keyPair.privateKeyPem)
  } catch {
    throw new Error('Keychain private key is not a valid Ed25519 private key')
  }
  try {
    publicKey = createPublicKey(keyPair.publicKeyPem)
  } catch {
    throw new Error('Keychain public key is not a valid Ed25519 public key')
  }
  if (privateKey.asymmetricKeyType !== 'ed25519') {
    throw new Error('Keychain private key is not a valid Ed25519 private key')
  }
  if (publicKey.asymmetricKeyType !== 'ed25519') {
    throw new Error('Keychain public key is not a valid Ed25519 public key')
  }

  const probe = Buffer.from('aivoya:approval-keychain:self-test:v1', 'utf8')
  const signature = sign(null, probe, privateKey)
  if (!verify(null, probe, publicKey, signature)) {
    throw new Error('Keychain Ed25519 private and public keys do not match')
  }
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
  validateApprovalConsoleKeyPair(keyPair)
  writeSecret(PRIVATE_KEY_ACCOUNT, keyPair.privateKeyPem, runner)
  writeSecret(PUBLIC_KEY_ACCOUNT, keyPair.publicKeyPem, runner)

  const privateKeyPem = readApprovalConsolePrivateKeyFromKeychain(runner)
  const publicKeyPem = readApprovalConsolePublicKeyFromKeychain(runner)
  if (privateKeyPem === null || publicKeyPem === null) {
    throw new Error('Keychain write verification could not read back both Ed25519 keys')
  }
  validateApprovalConsoleKeyPair({ privateKeyPem, publicKeyPem })

  const probe = Buffer.from('aivoya:approval-keychain:write-verification:v1', 'utf8')
  const expectedPrivateKey = createPrivateKey(keyPair.privateKeyPem)
  const storedPublicKey = createPublicKey(publicKeyPem)
  if (!verify(null, probe, storedPublicKey, sign(null, probe, expectedPrivateKey))) {
    throw new Error('Keychain public key does not match the newly generated Ed25519 private key')
  }
}
