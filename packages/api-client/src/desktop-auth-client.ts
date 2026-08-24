import {
  DesktopSessionResponseSchema,
  type DesktopLoginRequest,
  type DesktopSessionResponse,
} from '@aivoya/contracts/desktop-auth'
import { z } from 'zod'
import type { ApiClient, RequestControlOptions } from './client.js'
import { requestWithBody } from './client.js'

export interface DesktopAuthClient {
  login(input: DesktopLoginRequest, options?: RequestControlOptions): Promise<DesktopSessionResponse>
  refresh(refreshToken: string, options?: RequestControlOptions): Promise<DesktopSessionResponse>
  logout(refreshToken: string, options?: RequestControlOptions): Promise<void>
}

export function createDesktopAuthClient(client: ApiClient): DesktopAuthClient {
  return {
    login: (input: DesktopLoginRequest, options: RequestControlOptions = {}) =>
      client.post('/auth/desktop/login', DesktopSessionResponseSchema, requestWithBody(input, options)),
    refresh: (refreshToken: string, options: RequestControlOptions = {}) =>
      client.post('/auth/desktop/refresh', DesktopSessionResponseSchema, requestWithBody({ refreshToken }, options)),
    logout: (refreshToken: string, options: RequestControlOptions = {}) =>
      client.post('/auth/desktop/logout', z.undefined(), requestWithBody({ refreshToken }, options)),
  }
}
