import { ApiError, type DesktopAuthClient } from '@aivoya/api-client'
import type { DesktopLoginRequest, DesktopSessionResponse, MeResponse } from '@aivoya/contracts'
import type { DesktopAuthState } from '../../shared/ipc.js'
import type { StoredAuthCredential } from './credential-store.js'
import type { WebSessionAuthClient } from './web-session-auth.js'

const REFRESH_MARGIN_MS = 60_000

export interface AuthCredentialRepository {
  readonly secureStorageUnavailable: boolean
  save(credential: StoredAuthCredential, persist?: boolean): Promise<void>
  load(): Promise<StoredAuthCredential | null>
  clear(): Promise<void>
}

export class DesktopSession {
  #mode: StoredAuthCredential['mode'] | undefined
  #accessToken: string | undefined
  #accessExpiresAt: string | undefined
  #webSessionToken: string | undefined
  #principal: MeResponse | undefined
  #authenticationPromise: Promise<void> | undefined
  #persistCredential = false

  constructor(
    private readonly desktopAuth: DesktopAuthClient,
    private readonly webAuth: WebSessionAuthClient,
    private readonly credentials: AuthCredentialRepository,
    private readonly now: () => Date = () => new Date(),
  ) {}

  state(): DesktopAuthState {
    const common = { secureStorageUnavailable: this.credentials.secureStorageUnavailable }
    if (!this.#principal || !this.#accessExpiresAt) return { ...common, signedIn: false }
    return {
      ...common,
      signedIn: true,
      principal: this.#principal,
      accessExpiresAt: this.#accessExpiresAt,
    }
  }

  currentAccessToken(): string | undefined {
    return this.#mode === 'desktop_token' ? this.#accessToken : undefined
  }

  currentCookieHeader(): string | undefined {
    return this.#mode === 'web_session' && this.#webSessionToken
      ? `__Host-aivoya_session=${this.#webSessionToken}`
      : undefined
  }

  async restore(): Promise<DesktopAuthState> {
    this.#persistCredential = true
    try {
      await this.authenticateFromStoredCredential()
    } catch {
      await this.clearLocalSession()
    }
    return this.state()
  }

  async login(input: DesktopLoginRequest): Promise<DesktopAuthState> {
    try {
      const response = await this.desktopAuth.login(input)
      this.#persistCredential = input.remember
      await this.acceptDesktop(response, input.remember)
    } catch (error) {
      if (!isMissingDesktopLoginRoute(error)) throw error
      const response = await this.webAuth.login(input)
      this.#persistCredential = input.remember
      await this.acceptWeb(response.sessionToken, response.principal, input.remember)
    }
    return this.state()
  }

  async ensureAuthenticated(): Promise<void> {
    if (this.#mode === 'desktop_token' && this.isAccessFresh()) return
    if (this.#mode === 'web_session' && this.isWebSessionFresh()) return
    if (!this.#authenticationPromise) {
      this.#authenticationPromise = this.authenticateFromStoredCredential().finally(() => {
        this.#authenticationPromise = undefined
      })
    }
    return this.#authenticationPromise
  }

  async handleUnauthorized(): Promise<boolean> {
    if (this.#mode !== 'desktop_token') {
      await this.clearLocalSession()
      return false
    }
    await this.refreshDesktopFromStoredCredential()
    return true
  }

  async logout(): Promise<void> {
    const credential = await this.credentials.load()
    try {
      if (credential?.mode === 'desktop_token') await this.desktopAuth.logout(credential.refreshToken)
      if (credential?.mode === 'web_session') await this.webAuth.logout(credential.sessionToken)
    } finally {
      await this.clearLocalSession()
    }
  }

  async clearLocalSession(): Promise<void> {
    this.#mode = undefined
    this.#accessToken = undefined
    this.#accessExpiresAt = undefined
    this.#webSessionToken = undefined
    this.#principal = undefined
    this.#persistCredential = false
    await this.credentials.clear()
  }

  private async authenticateFromStoredCredential(): Promise<void> {
    const credential = await this.credentials.load()
    if (!credential || Date.parse(credential.expiresAt) <= this.now().getTime()) {
      await this.clearLocalSession()
      throw new Error('AUTH_REQUIRED')
    }
    if (credential.mode === 'desktop_token') {
      await this.refreshDesktop(credential)
      return
    }
    const principal = await this.webAuth.restore(credential.sessionToken)
    this.#mode = 'web_session'
    this.#webSessionToken = credential.sessionToken
    this.#principal = principal
    this.#accessExpiresAt = principal.sessionExpiresAt
  }

  private async refreshDesktopFromStoredCredential(): Promise<void> {
    const credential = await this.credentials.load()
    if (!credential || credential.mode !== 'desktop_token') {
      await this.clearLocalSession()
      throw new Error('AUTH_REQUIRED')
    }
    await this.refreshDesktop(credential)
  }

  private async refreshDesktop(credential: Extract<StoredAuthCredential, { mode: 'desktop_token' }>): Promise<void> {
    try {
      await this.acceptDesktop(
        await this.desktopAuth.refresh(credential.refreshToken),
        this.#persistCredential,
      )
    } catch (error) {
      await this.clearLocalSession()
      throw error
    }
  }

  private async acceptDesktop(response: DesktopSessionResponse, persist: boolean): Promise<void> {
    await this.credentials.save({
      mode: 'desktop_token',
      refreshToken: response.refreshToken,
      expiresAt: response.refreshExpiresAt,
    }, persist)
    this.#mode = 'desktop_token'
    this.#accessToken = response.accessToken
    this.#accessExpiresAt = response.accessExpiresAt
    this.#webSessionToken = undefined
    this.#principal = response.principal
  }

  private async acceptWeb(sessionToken: string, principal: MeResponse, persist: boolean): Promise<void> {
    await this.credentials.save({
      mode: 'web_session',
      sessionToken,
      expiresAt: principal.sessionExpiresAt,
    }, persist)
    this.#mode = 'web_session'
    this.#accessToken = undefined
    this.#accessExpiresAt = principal.sessionExpiresAt
    this.#webSessionToken = sessionToken
    this.#principal = principal
  }

  private isAccessFresh(): boolean {
    return this.#accessToken !== undefined
      && this.#accessExpiresAt !== undefined
      && Date.parse(this.#accessExpiresAt) - this.now().getTime() >= REFRESH_MARGIN_MS
  }

  private isWebSessionFresh(): boolean {
    return this.#webSessionToken !== undefined
      && this.#principal !== undefined
      && Date.parse(this.#principal.sessionExpiresAt) > this.now().getTime()
  }
}

function isMissingDesktopLoginRoute(error: unknown): boolean {
  return error instanceof ApiError
    && error.status === 404
    && error.code === 'HTTP_ERROR'
    && /Cannot POST \/api\/v1\/auth\/desktop\/login/u.test(error.message)
}
