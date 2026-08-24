import {
  ApiError,
  createApiClient,
  createDesktopAuthClient,
  createLeadApi,
  createUploadsClient,
  type LeadApi,
  type UploadsClient,
} from '@aivoya/api-client'
import type { SafeStorageAdapter } from './credential-store.js'
import { CredentialStore } from './credential-store.js'
import { DesktopSession } from './desktop-session.js'
import { createWebSessionAuthClient } from './web-session-auth.js'

export interface DesktopApiRuntime {
  readonly session: DesktopSession
  readonly leads: LeadApi
  readonly uploads: UploadsClient
  authenticated<T>(operation: () => Promise<T>): Promise<T>
}

export function createDesktopApiRuntime(input: {
  readonly baseUrl: string
  readonly credentialPath: string
  readonly safeStorage: SafeStorageAdapter
  readonly fetchImpl?: typeof fetch
}): DesktopApiRuntime {
  const sessionHolder: { session?: DesktopSession } = {}
  const client = createApiClient({
    baseUrl: input.baseUrl,
    ...(input.fetchImpl ? { fetchImpl: input.fetchImpl } : {}),
    getAccessToken: () => sessionHolder.session?.currentAccessToken(),
    getCookieHeader: () => sessionHolder.session?.currentCookieHeader(),
  })
  const session = new DesktopSession(
    createDesktopAuthClient(client),
    createWebSessionAuthClient({
      baseUrl: input.baseUrl,
      ...(input.fetchImpl ? { fetchImpl: input.fetchImpl } : {}),
    }),
    new CredentialStore(input.credentialPath, input.safeStorage),
  )
  sessionHolder.session = session
  const leads = createLeadApi(client)
  const uploads = createUploadsClient(client)

  return {
    session,
    leads,
    uploads,
    authenticated: async <T>(operation: () => Promise<T>): Promise<T> => {
      await session.ensureAuthenticated()
      try {
        return await operation()
      } catch (error) {
        if (!(error instanceof ApiError) || error.status !== 401) throw error
        if (!await session.handleUnauthorized()) throw error
      }

      try {
        return await operation()
      } catch (error) {
        if (error instanceof ApiError && error.status === 401) await session.clearLocalSession()
        throw error
      }
    },
  }
}
