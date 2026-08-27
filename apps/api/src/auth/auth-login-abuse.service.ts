import { createHmac, randomUUID } from 'node:crypto'
import { Inject, Injectable, type OnModuleDestroy } from '@nestjs/common'
import type { Redis } from 'ioredis'
import type { NodeConfig } from '@aivoya/config'
import { AuthLoginAbuseHttpException } from './auth-login-abuse.exception.js'
import type { AuthLoginAbuseGate, AuthLoginAttempt } from './auth-login-abuse.types.js'

export const AUTH_LOGIN_ABUSE_REDIS = Symbol('AUTH_LOGIN_ABUSE_REDIS')
export const AUTH_LOGIN_ABUSE_CONFIG = Symbol('AUTH_LOGIN_ABUSE_CONFIG')

const PREFLIGHT_SCRIPT = `
local offset = 1
for index = 1, #KEYS - 1 do
  local maximum = tonumber(ARGV[offset])
  local window = tonumber(ARGV[offset + 1])
  offset = offset + 2
  local current = tonumber(redis.call('GET', KEYS[index]) or '0')
  if current >= maximum then return 1 end
  local next = redis.call('INCR', KEYS[index])
  if next == 1 then redis.call('EXPIRE', KEYS[index], window) end
end
local identity = tonumber(redis.call('GET', KEYS[#KEYS]) or '0')
if identity >= tonumber(ARGV[offset]) then return 1 end
return 0
`

const INCREMENT_COUNTER_SCRIPT = `
local current = tonumber(redis.call('GET', KEYS[1]) or '0')
local maximum = tonumber(ARGV[1])
if current >= maximum then return 1 end
local next = redis.call('INCR', KEYS[1])
if next == 1 then redis.call('EXPIRE', KEYS[1], tonumber(ARGV[2])) end
return 0
`

const RELEASE_COUNTER_SCRIPT = `
return redis.call('DEL', KEYS[1])
`

const READ_RISK_COUNTERS_SCRIPT = `
local email = tonumber(redis.call('GET', KEYS[1]) or '0')
local ip_short = tonumber(redis.call('GET', KEYS[2]) or '0')
local ip_long = tonumber(redis.call('GET', KEYS[3]) or '0')
return { email, ip_short, ip_long }
`

const ACQUIRE_LEASE_SCRIPT = `
local now = tonumber(ARGV[1])
local staleBefore = now - tonumber(ARGV[2])
redis.call('ZREMRANGEBYSCORE', KEYS[1], '-inf', staleBefore)
if redis.call('ZCARD', KEYS[1]) >= tonumber(ARGV[3]) then return 1 end
redis.call('ZADD', KEYS[1], now, ARGV[4])
redis.call('EXPIRE', KEYS[1], tonumber(ARGV[5]))
return 0
`

const RELEASE_LEASE_SCRIPT = `
local removed = redis.call('ZREM', KEYS[1], ARGV[1])
if redis.call('ZCARD', KEYS[1]) == 0 then redis.call('DEL', KEYS[1]) end
return removed
`

type RedisEval = {
  eval(script: string, keyCount: number, ...args: string[]): Promise<unknown>
  disconnect(): void
}

type LocalWaiter = {
  resolve: () => void
  reject: (error: unknown) => void
  timer: ReturnType<typeof setTimeout>
}

@Injectable()
export class AuthLoginAbuseService implements AuthLoginAbuseGate, OnModuleDestroy {
  private readonly redis: RedisEval
  private readonly localWaiters: LocalWaiter[] = []
  private localActive = 0

  constructor(
    @Inject(AUTH_LOGIN_ABUSE_CONFIG) private readonly config: NodeConfig,
    @Inject(AUTH_LOGIN_ABUSE_REDIS) redis: Redis,
  ) {
    this.redis = redis as unknown as RedisEval
  }

  async preflight(input: AuthLoginAttempt): Promise<void> {
    if (this.config.appEnv === 'production' && !input.ipAddress) {
      throw AuthLoginAbuseHttpException.temporarilyUnavailable(1)
    }
    const keys = [
      `${this.config.authLoginAbuse.keyPrefix}:global`,
      ...(input.ipAddress ? [
        this.subjectKey('ip', input.ipAddress, 'short'),
        this.subjectKey('ip', input.ipAddress, 'long'),
      ] : []),
      this.subjectKey('email', input.normalizedEmail),
    ]
    const argumentsForKeys = [
      this.config.authLoginAbuse.globalMaxAttempts,
      this.config.authLoginAbuse.globalWindowSeconds,
      ...(input.ipAddress ? [
        this.config.authLoginAbuse.ipShortMaxAttempts,
        this.config.authLoginAbuse.ipShortWindowSeconds,
        this.config.authLoginAbuse.ipLongMaxAttempts,
        this.config.authLoginAbuse.ipLongWindowSeconds,
      ] : []),
      this.config.authLoginAbuse.identityMaxFailures,
      this.config.authLoginAbuse.identityWindowSeconds,
    ]
    const result = await this.runRedis(PREFLIGHT_SCRIPT, keys, argumentsForKeys)
    if (result !== undefined && Number(result) === 1) {
      throw AuthLoginAbuseHttpException.retryLater(1)
    }
  }

  async recordInvalidCredential(input: AuthLoginAttempt): Promise<void> {
    await this.runRedis(
      INCREMENT_COUNTER_SCRIPT,
      [this.subjectKey('email', input.normalizedEmail)],
      [this.config.authLoginAbuse.identityMaxFailures, this.config.authLoginAbuse.identityWindowSeconds],
    )
    // 按 IP 单独记失败。风险判定读这个计数器，而不是 preflight 里那两个尝试计数器——
    // 后者对每一次登录（包括全部成功的）都递增，会让同一出口 IP 下的正常用户互相拖累。
    if (!input.ipAddress) return
    await this.runRedis(
      INCREMENT_COUNTER_SCRIPT,
      [this.subjectKey('ip', input.ipAddress, 'failures')],
      [
        // 上限取判定阈值的若干倍：计数器只需支撑「是否越线」的判断，不必无限增长。
        this.config.authLoginAbuse.ipChallengeFailures * 100,
        this.config.authLoginAbuse.ipFailureWindowSeconds,
      ],
    )
  }

  async requiresHumanVerification(input: AuthLoginAttempt): Promise<boolean> {
    const noIpKey = `${this.config.authLoginAbuse.keyPrefix}:ip:missing`
    const result = await this.runRedis(
      READ_RISK_COUNTERS_SCRIPT,
      [
        this.subjectKey('email', input.normalizedEmail),
        input.ipAddress ? this.subjectKey('ip', input.ipAddress, 'failures') : noIpKey,
        noIpKey,
      ],
      [],
    )
    if (!Array.isArray(result)) return false
    const identityFailures = Number(result[0] ?? 0)
    const ipFailures = Number(result[1] ?? 0)
    return identityFailures >= this.config.authLoginAbuse.identityChallengeFailures
      || ipFailures >= this.config.authLoginAbuse.ipChallengeFailures
  }

  async clearIdentityFailures(normalizedEmail: string): Promise<void> {
    await this.runRedis(RELEASE_COUNTER_SCRIPT, [this.subjectKey('email', normalizedEmail)], [])
  }

  async acquireArgon2(): Promise<() => Promise<void>> {
    await this.acquireLocalSlot()
    let nonce: string | undefined
    try {
      nonce = randomUUID()
      const result = await this.runRedis(
        ACQUIRE_LEASE_SCRIPT,
        [`${this.config.authLoginAbuse.keyPrefix}:argon2`],
        [
          String(Date.now()),
          String(this.config.authLoginAbuse.globalArgon2LeaseSeconds * 1_000),
          String(this.config.authLoginAbuse.globalArgon2MaxActive),
          nonce,
          String(this.config.authLoginAbuse.globalArgon2LeaseSeconds),
        ],
      )
      if (result !== undefined && Number(result) === 1) {
        throw AuthLoginAbuseHttpException.retryLater(1)
      }
    } catch (error) {
      this.releaseLocalSlot()
      throw error
    }

    let released = false
    return async () => {
      if (released) return
      released = true
      try {
        if (nonce) {
          await this.runRedis(
            RELEASE_LEASE_SCRIPT,
            [`${this.config.authLoginAbuse.keyPrefix}:argon2`],
            [nonce],
          )
        }
      } catch {
        // Release is idempotent and the lease has a bounded stale TTL; local capacity
        // must still be returned if Redis is unavailable during a request finally block.
      } finally {
        this.releaseLocalSlot()
      }
    }
  }

  onModuleDestroy(): void {
    for (const waiter of this.localWaiters.splice(0)) {
      clearTimeout(waiter.timer)
      waiter.reject(AuthLoginAbuseHttpException.retryLater(1))
    }
    this.redis.disconnect()
  }

  private subjectKey(kind: 'ip' | 'email', value: string, bucket?: 'short' | 'long' | 'failures'): string {
    const digest = createHmac('sha256', this.config.authLoginAbuse.hmacSecret ?? 'aivoya-development-hmac')
      .update(`${kind}\0${value}`)
      .digest('hex')
    return `${this.config.authLoginAbuse.keyPrefix}:${kind}${bucket ? `:${bucket}` : ''}:${digest}`
  }

  private async runRedis(script: string, keys: string[], args: (number | string)[]): Promise<unknown | undefined> {
    try {
      if ((this.redis as unknown as { status?: string }).status === 'wait') {
        await (this.redis as unknown as { connect(): Promise<void> }).connect()
      }
      return await this.redis.eval(script, keys.length, ...keys, ...args.map(String))
    } catch {
      if (this.config.appEnv === 'production') {
        throw AuthLoginAbuseHttpException.temporarilyUnavailable(1)
      }
      return undefined
    }
  }

  private acquireLocalSlot(): Promise<void> {
    if (this.localActive < this.config.authLoginAbuse.localArgon2MaxActive) {
      this.localActive += 1
      return Promise.resolve()
    }
    if (this.localWaiters.length >= this.config.authLoginAbuse.localArgon2MaxWaiting) {
      return Promise.reject(AuthLoginAbuseHttpException.retryLater(1))
    }
    return new Promise<void>((resolve, reject) => {
      const waiter: LocalWaiter = {
        resolve,
        reject,
        timer: setTimeout(() => {
          const index = this.localWaiters.indexOf(waiter)
          if (index >= 0) this.localWaiters.splice(index, 1)
          reject(AuthLoginAbuseHttpException.retryLater(1))
        }, this.config.authLoginAbuse.localArgon2MaxWaitMs),
      }
      this.localWaiters.push(waiter)
    })
  }

  private releaseLocalSlot(): void {
    if (this.localActive > 0) this.localActive -= 1
    const waiter = this.localWaiters.shift()
    if (!waiter) return
    clearTimeout(waiter.timer)
    this.localActive += 1
    waiter.resolve()
  }
}
