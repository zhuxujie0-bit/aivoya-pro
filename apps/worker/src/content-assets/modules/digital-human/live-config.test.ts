import { describe, expect, it } from 'vitest'

import {
  DigitalHumanConfigurationError,
  HEYGEN_PRESET_AVATAR_IMAGE_URLS,
  readDigitalHumanLiveConfig,
} from './live-config.js'

const completeEnv = {
  LLM_BASE_URL: 'https://luna.example/v1',
  LLM_API_KEY: 'llm-test-secret',
  LLM_MODEL: 'gpt-5.6-luna',
  DIGITAL_HUMAN_LLM_PROFILE_VERSION: 'digital-human-script/en-grounded/2',
  HEYGEN_API_KEY: 'heygen-test-secret',
  HEYGEN_VOICE_ID: 'voice-test-01',
  HEYGEN_AVATAR_IMAGE_URL: HEYGEN_PRESET_AVATAR_IMAGE_URLS[0],
  HEYGEN_CDN_HOST_ALLOWLIST: 'files.heygen.test,cdn.heygen.test',
} as const

describe('readDigitalHumanLiveConfig', () => {
  it.each([
    'LLM_BASE_URL',
    'LLM_API_KEY',
    'LLM_MODEL',
    'DIGITAL_HUMAN_LLM_PROFILE_VERSION',
    'HEYGEN_API_KEY',
    'HEYGEN_VOICE_ID',
    'HEYGEN_AVATAR_IMAGE_URL',
    'HEYGEN_CDN_HOST_ALLOWLIST',
  ] as const)('fails closed when %s is missing', (key) => {
    const env: Record<string, string | undefined> = { ...completeEnv, [key]: undefined }

    expect(() => readDigitalHumanLiveConfig(env)).toThrowError(
      expect.objectContaining<Partial<DigitalHumanConfigurationError>>({
        name: 'DigitalHumanConfigurationError',
        code: 'DIGITAL_HUMAN_CONFIG_MISSING',
      }),
    )
  })

  it('accepts only the curated public avatar image set', () => {
    expect(() => readDigitalHumanLiveConfig({
      ...completeEnv,
      HEYGEN_AVATAR_IMAGE_URL: 'https://attacker.example/avatar.png',
    })).toThrowError(expect.objectContaining<Partial<DigitalHumanConfigurationError>>({
      code: 'DIGITAL_HUMAN_AVATAR_NOT_ALLOWED',
    }))

    expect(readDigitalHumanLiveConfig(completeEnv)).toEqual({
      llm: {
        baseUrl: 'https://luna.example/v1',
        apiKey: 'llm-test-secret',
        model: 'gpt-5.6-luna',
        profileVersion: 'digital-human-script/en-grounded/2',
      },
      heyGen: {
        baseUrl: 'https://api.heygen.com',
        apiKey: 'heygen-test-secret',
        voiceId: 'voice-test-01',
        avatarImageUrl: HEYGEN_PRESET_AVATAR_IMAGE_URLS[0],
        cdnAllowedHosts: ['files.heygen.test', 'cdn.heygen.test'],
      },
    })
  })

  it('rejects an unreviewed model or mismatched script profile', () => {
    expect(() => readDigitalHumanLiveConfig({
      ...completeEnv, LLM_MODEL: 'gpt-4o',
    })).toThrowError(expect.objectContaining<Partial<DigitalHumanConfigurationError>>({
      code: 'DIGITAL_HUMAN_LUNA_NOT_ALLOWED', field: 'LLM_MODEL',
    }))
    expect(() => readDigitalHumanLiveConfig({
      ...completeEnv, DIGITAL_HUMAN_LLM_PROFILE_VERSION: 'digital-human-script/en-grounded/1',
    })).toThrowError(expect.objectContaining<Partial<DigitalHumanConfigurationError>>({
      code: 'DIGITAL_HUMAN_LUNA_NOT_ALLOWED', field: 'DIGITAL_HUMAN_LLM_PROFILE_VERSION',
    }))
  })

  it('requires an explicit exact CDN host allowlist without wildcards or URLs', () => {
    for (const value of ['*.heygen.ai', 'https://files.heygen.ai', '']) {
      expect(() => readDigitalHumanLiveConfig({
        ...completeEnv, HEYGEN_CDN_HOST_ALLOWLIST: value,
      })).toThrowError(expect.objectContaining<Partial<DigitalHumanConfigurationError>>({
        field: 'HEYGEN_CDN_HOST_ALLOWLIST',
      }))
    }
  })

  it('rejects plaintext remote provider URLs even when the dev override is set', () => {
    expect(() => readDigitalHumanLiveConfig({
      ...completeEnv,
      NODE_ENV: 'development',
      DIGITAL_HUMAN_ALLOW_LOOPBACK_HTTP: 'true',
      LLM_BASE_URL: 'http://luna.example/v1',
    })).toThrowError(expect.objectContaining<Partial<DigitalHumanConfigurationError>>({
      code: 'DIGITAL_HUMAN_CONFIG_INVALID', field: 'LLM_BASE_URL',
    }))
  })

  it('allows plaintext only for loopback in non-production with an explicit flag', () => {
    expect(() => readDigitalHumanLiveConfig({
      ...completeEnv, LLM_BASE_URL: 'http://127.0.0.1:11434/v1',
    })).toThrowError(expect.objectContaining<Partial<DigitalHumanConfigurationError>>({
      code: 'DIGITAL_HUMAN_CONFIG_INVALID', field: 'LLM_BASE_URL',
    }))
    expect(() => readDigitalHumanLiveConfig({
      ...completeEnv,
      DIGITAL_HUMAN_ALLOW_LOOPBACK_HTTP: 'true',
      LLM_BASE_URL: 'http://127.0.0.1:11434/v1',
    })).toThrowError(expect.objectContaining<Partial<DigitalHumanConfigurationError>>({
      code: 'DIGITAL_HUMAN_CONFIG_INVALID', field: 'LLM_BASE_URL',
    }))

    expect(readDigitalHumanLiveConfig({
      ...completeEnv,
      NODE_ENV: 'development',
      DIGITAL_HUMAN_ALLOW_LOOPBACK_HTTP: 'true',
      LLM_BASE_URL: 'http://127.0.0.1:11434/v1',
      HEYGEN_BASE_URL: 'http://[::1]:8100',
    })).toMatchObject({
      llm: { baseUrl: 'http://127.0.0.1:11434/v1' },
      heyGen: { baseUrl: 'http://[::1]:8100' },
    })
  })

  it('never includes configured credentials in validation errors', () => {
    let thrown: unknown
    try {
      readDigitalHumanLiveConfig({
        ...completeEnv,
        HEYGEN_BASE_URL: 'https://username:heygen-test-secret@api.heygen.com',
      })
    } catch (error) {
      thrown = error
    }

    expect(String(thrown)).toBe('DigitalHumanConfigurationError: DIGITAL_HUMAN_CONFIG_INVALID')
    expect(String(thrown)).not.toContain('heygen-test-secret')
  })
})
