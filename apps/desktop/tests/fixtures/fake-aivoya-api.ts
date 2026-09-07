import { createServer, type Server } from 'node:http'
import type { MeResponse } from '@aivoya/contracts'

const sessionToken = 'w'.repeat(64)
const principal: MeResponse = {
  user: {
    id: '10000000-0000-4000-8000-000000000001',
    email: 'admin@aivoya.local',
    displayName: 'Aivoya Admin',
    locale: 'zh-CN',
  },
  tenant: {
    id: '10000000-0000-4000-8000-000000000002',
    slug: 'aivoya',
    name: 'Aivoya',
    timezone: 'Asia/Shanghai',
    locale: 'zh-CN',
    accountManagerName: null,
    accountManagerEmail: null,
  },
  membership: {
    id: '10000000-0000-4000-8000-000000000003',
    roles: ['owner'],
  },
  permissions: [],
  subscription: null,
  entitlements: [],
  sessionExpiresAt: '2099-09-01T00:00:00.000Z',
}

export interface FakeAivoyaApi {
  readonly origin: string
  observedMeCookie(): boolean
  close(): Promise<void>
}

export async function startFakeAivoyaApi(): Promise<FakeAivoyaApi> {
  let receivedMeCookie = false
  const server: Server = createServer((request, response) => {
    response.setHeader('content-type', 'application/json; charset=utf-8')
    if (request.method === 'POST' && request.url === '/api/v1/auth/desktop/login') {
      response.statusCode = 404
      response.end(JSON.stringify({
        message: 'Cannot POST /api/v1/auth/desktop/login',
        error: 'Not Found',
        statusCode: 404,
      }))
      return
    }
    if (request.method === 'POST' && request.url === '/api/v1/dev/login') {
      response.statusCode = 204
      response.setHeader(
        'set-cookie',
        `__Host-aivoya_session=${sessionToken}; Path=/; HttpOnly; Secure; SameSite=Lax`,
      )
      response.end()
      return
    }
    if (request.method === 'GET' && request.url === '/api/v1/me') {
      receivedMeCookie = request.headers.cookie === `__Host-aivoya_session=${sessionToken}`
      if (!receivedMeCookie) {
        response.statusCode = 401
        response.end(JSON.stringify({ code: 'AUTH_REQUIRED' }))
        return
      }
      response.end(JSON.stringify(principal))
      return
    }
    response.statusCode = 404
    response.end(JSON.stringify({ code: 'NOT_FOUND' }))
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const address = server.address()
  if (!address || typeof address === 'string') throw new Error('FAKE_AIVOYA_API_BIND_FAILED')
  return {
    origin: `http://127.0.0.1:${address.port}`,
    observedMeCookie: () => receivedMeCookie,
    close: () => new Promise<void>((resolve, reject) => {
      server.close((error) => error ? reject(error) : resolve())
    }),
  }
}
