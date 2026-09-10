import { createServer, type Server } from 'node:http'
import type { MeResponse } from '@aivoya/contracts'

const sessionToken = 'w'.repeat(64)

// 两个真实账号，用来验证本地库按登录账号隔离。默认账号保持原来的 id 和邮箱，
// 已有用例不受影响。
export const fakeAccounts = {
  admin: {
    email: 'admin@aivoya.local',
    userId: '10000000-0000-4000-8000-000000000001',
    displayName: 'Aivoya Admin',
    token: sessionToken,
  },
  sales: {
    email: 'sales@aivoya.local',
    userId: '10000000-0000-4000-8000-000000000011',
    displayName: 'Aivoya Sales',
    token: 's'.repeat(64),
  },
} as const

type FakeAccount = (typeof fakeAccounts)[keyof typeof fakeAccounts]

function principalFor(account: FakeAccount): MeResponse {
  return {
    user: {
      id: account.userId,
      email: account.email,
      displayName: account.displayName,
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
}

const byToken = new Map<string, FakeAccount>(
  Object.values(fakeAccounts).map((account) => [account.token, account]),
)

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
      // 按提交的邮箱发不同的 session token，好让 /me 回不同的账号主体。
      const chunks: Buffer[] = []
      request.on('data', (chunk: Buffer) => chunks.push(chunk))
      request.on('end', () => {
        let email: string = fakeAccounts.admin.email
        try {
          const parsed = JSON.parse(Buffer.concat(chunks).toString('utf8')) as { email?: unknown }
          if (typeof parsed.email === 'string') email = parsed.email
        } catch { /* 空 body 时按默认账号处理 */ }
        const account = Object.values(fakeAccounts).find((item) => item.email === email) ?? fakeAccounts.admin
        response.statusCode = 204
        response.setHeader(
          'set-cookie',
          `__Host-aivoya_session=${account.token}; Path=/; HttpOnly; Secure; SameSite=Lax`,
        )
        response.end()
      })
      return
    }
    if (request.method === 'POST' && request.url === '/api/v1/auth/logout') {
      response.statusCode = 204
      response.end()
      return
    }
    if (request.method === 'GET' && request.url === '/api/v1/me') {
      const cookie = request.headers.cookie ?? ''
      const account = [...byToken.entries()]
        .find(([token]) => cookie === `__Host-aivoya_session=${token}`)?.[1]
      receivedMeCookie = account !== undefined
      if (!account) {
        response.statusCode = 401
        response.end(JSON.stringify({ code: 'AUTH_REQUIRED' }))
        return
      }
      response.end(JSON.stringify(principalFor(account)))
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
