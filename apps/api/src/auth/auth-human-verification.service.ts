import { createHmac, randomBytes } from 'node:crypto'
import { BadRequestException, HttpException, HttpStatus, Inject, Injectable } from '@nestjs/common'
import type { NodeConfig } from '@aivoya/config'
import type { Redis } from 'ioredis'
import { AuthLoginAbuseHttpException } from './auth-login-abuse.exception.js'
import { AUTH_LOGIN_ABUSE_CONFIG, AUTH_LOGIN_ABUSE_REDIS } from './auth-login-abuse.service.js'

const CHALLENGE_TTL_SECONDS = 5 * 60
const PROOF_TTL_SECONDS = 2 * 60
const TRUSTED_DEVICE_TTL_SECONDS = 30 * 24 * 60 * 60

const SET_VALUE_SCRIPT = `
return redis.call('SET', KEYS[1], ARGV[1], 'EX', ARGV[2])
`
const CONSUME_MATCHING_VALUE_SCRIPT = `
local value = redis.call('GET', KEYS[1])
if not value or value ~= ARGV[1] then return 0 end
redis.call('DEL', KEYS[1])
return 1
`
const READ_MATCHING_VALUE_SCRIPT = `
local value = redis.call('GET', KEYS[1])
if value and value == ARGV[1] then return 1 end
return 0
`

type RedisEval = {
  eval(script: string, keyCount: number, ...args: string[]): Promise<unknown>
  status?: string
  connect?(): Promise<void>
}

export interface HumanVerificationSubject {
  readonly normalizedEmail: string
  readonly ipAddress: string | undefined
}

@Injectable()
export class AuthHumanVerificationService {
  private readonly redis: RedisEval

  constructor(
    @Inject(AUTH_LOGIN_ABUSE_CONFIG) private readonly config: NodeConfig,
    @Inject(AUTH_LOGIN_ABUSE_REDIS) redis: Redis,
  ) {
    this.redis = redis as unknown as RedisEval
  }

  async issueChallenge(subject: HumanVerificationSubject): Promise<string> {
    const challengeId = opaqueValue()
    await this.store('challenge', challengeId, this.subjectBinding(subject), CHALLENGE_TTL_SECONDS)
    return challengeId
  }

  async completeChallenge(
    input: HumanVerificationSubject & { readonly challengeId: string },
  ): Promise<{ proof: string }> {
    const consumed = await this.consume('challenge', input.challengeId, this.subjectBinding(input))
    if (!consumed) throw new BadRequestException({ code: 'AUTH_HUMAN_VERIFICATION_INVALID' })
    const proof = opaqueValue()
    await this.store('proof', proof, this.subjectBinding(input), PROOF_TTL_SECONDS)
    return { proof }
  }

  async consumeProof(
    input: HumanVerificationSubject & { readonly proof: string | undefined },
  ): Promise<void> {
    const consumed = input.proof
      ? await this.consume('proof', input.proof, this.subjectBinding(input))
      : false
    if (!consumed) {
      throw new HttpException(
        { code: 'AUTH_HUMAN_VERIFICATION_REQUIRED' },
        HttpStatus.PRECONDITION_REQUIRED,
      )
    }
  }

  async issueTrustedDevice(normalizedEmail: string): Promise<string> {
    const trustedDeviceToken = opaqueValue()
    await this.store(
      'trusted',
      trustedDeviceToken,
      this.subjectDigest('email', normalizedEmail),
      TRUSTED_DEVICE_TTL_SECONDS,
    )
    return trustedDeviceToken
  }

  async isTrustedDevice(
    trustedDeviceToken: string | undefined,
    normalizedEmail: string,
  ): Promise<boolean> {
    if (!trustedDeviceToken) return false
    const result = await this.runRedis(
      READ_MATCHING_VALUE_SCRIPT,
      [this.stateKey('trusted', trustedDeviceToken)],
      [this.subjectDigest('email', normalizedEmail)],
    )
    return Number(result) === 1
  }

  private subjectBinding(subject: HumanVerificationSubject): string {
    return [
      this.subjectDigest('email', subject.normalizedEmail),
      this.subjectDigest('ip', subject.ipAddress ?? 'missing'),
    ].join('.')
  }

  private subjectDigest(kind: 'email' | 'ip', value: string): string {
    return createHmac('sha256', this.config.authLoginAbuse.hmacSecret ?? 'aivoya-development-hmac')
      .update(`${kind}\0${value}`)
      .digest('hex')
  }

  private stateKey(kind: 'challenge' | 'proof' | 'trusted', value: string): string {
    const digest = createHmac('sha256', this.config.authLoginAbuse.hmacSecret ?? 'aivoya-development-hmac')
      .update(`${kind}\0${value}`)
      .digest('hex')
    return `${this.config.authLoginAbuse.keyPrefix}:human:${kind}:${digest}`
  }

  private async store(
    kind: 'challenge' | 'proof' | 'trusted',
    token: string,
    value: string,
    ttlSeconds: number,
  ): Promise<void> {
    const result = await this.runRedis(
      SET_VALUE_SCRIPT,
      [this.stateKey(kind, token)],
      [value, String(ttlSeconds)],
    )
    if (result !== 'OK') throw AuthLoginAbuseHttpException.temporarilyUnavailable(1)
  }

  private async consume(
    kind: 'challenge' | 'proof',
    token: string,
    expected: string,
  ): Promise<boolean> {
    const result = await this.runRedis(
      CONSUME_MATCHING_VALUE_SCRIPT,
      [this.stateKey(kind, token)],
      [expected],
    )
    return Number(result) === 1
  }

  private async runRedis(script: string, keys: string[], args: string[]): Promise<unknown | undefined> {
    try {
      if (this.redis.status === 'wait' && this.redis.connect) await this.redis.connect()
      return await this.redis.eval(script, keys.length, ...keys, ...args)
    } catch {
      if (this.config.appEnv === 'production') {
        throw AuthLoginAbuseHttpException.temporarilyUnavailable(1)
      }
      return undefined
    }
  }
}

function opaqueValue(): string {
  return randomBytes(32).toString('base64url')
}
