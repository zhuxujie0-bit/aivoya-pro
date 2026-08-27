export interface AuthLoginAttempt {
  readonly normalizedEmail: string
  readonly ipAddress: string | undefined
}

export interface AuthLoginAbuseGate {
  preflight(input: AuthLoginAttempt): Promise<void>
  requiresHumanVerification(input: AuthLoginAttempt): Promise<boolean>
  acquireArgon2(): Promise<() => Promise<void>>
  recordInvalidCredential(input: AuthLoginAttempt): Promise<void>
  clearIdentityFailures(normalizedEmail: string): Promise<void>
}
