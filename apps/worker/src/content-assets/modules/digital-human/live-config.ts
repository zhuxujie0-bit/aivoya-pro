import { DIGITAL_HUMAN_SCRIPT_PROFILE_VERSION } from './grounded-script.js'

export const HEYGEN_PRESET_AVATAR_IMAGE_URLS = [
  'https://engintel-assets.oss-cn-beijing.aliyuncs.com/avatars/preset-01.png',
  'https://engintel-assets.oss-cn-beijing.aliyuncs.com/avatars/preset-02.png',
  'https://engintel-assets.oss-cn-beijing.aliyuncs.com/avatars/preset-03.png',
  'https://engintel-assets.oss-cn-beijing.aliyuncs.com/avatars/preset-04.png',
  'https://engintel-assets.oss-cn-beijing.aliyuncs.com/avatars/preset-05.png',
  'https://engintel-assets.oss-cn-beijing.aliyuncs.com/avatars/preset-06.png',
  'https://engintel-assets.oss-cn-beijing.aliyuncs.com/avatars/preset-07.png',
  'https://engintel-assets.oss-cn-beijing.aliyuncs.com/avatars/preset-08.png',
  // preset-0x.png are brand mascots (no face) — HeyGen rejects them with "No face detected".
  // avatar-x.jpg are the AI-generated frontal presenter portraits that actually drive a video.
  'https://engintel-assets.oss-cn-beijing.aliyuncs.com/avatars/avatar-1.jpg',
  'https://engintel-assets.oss-cn-beijing.aliyuncs.com/avatars/avatar-2.jpg',
  'https://engintel-assets.oss-cn-beijing.aliyuncs.com/avatars/avatar-3.jpg',
  'https://engintel-assets.oss-cn-beijing.aliyuncs.com/avatars/avatar-4.jpg',
  'https://engintel-assets.oss-cn-beijing.aliyuncs.com/avatars/avatar-5.jpg',
  'https://engintel-assets.oss-cn-beijing.aliyuncs.com/avatars/avatar-6.jpg',
] as const

export type DigitalHumanConfigurationErrorCode =
  | 'DIGITAL_HUMAN_CONFIG_MISSING'
  | 'DIGITAL_HUMAN_CONFIG_INVALID'
  | 'DIGITAL_HUMAN_LLM_NOT_CONFIGURED'
  | 'DIGITAL_HUMAN_LLM_PROFILE_NOT_CONFIGURED'
  | 'DIGITAL_HUMAN_HEYGEN_NOT_CONFIGURED'
  | 'DIGITAL_HUMAN_VOICE_NOT_CONFIGURED'
  | 'DIGITAL_HUMAN_AVATAR_NOT_CONFIGURED'
  | 'DIGITAL_HUMAN_CDN_HOST_ALLOWLIST_NOT_CONFIGURED'
  | 'DIGITAL_HUMAN_AVATAR_NOT_ALLOWED'
  | 'DIGITAL_HUMAN_LUNA_NOT_ALLOWED'

export class DigitalHumanConfigurationError extends Error {
  constructor(
    readonly code: DigitalHumanConfigurationErrorCode,
    readonly field: string,
  ) {
    super(code)
    this.name = 'DigitalHumanConfigurationError'
  }
}

export type DigitalHumanLiveConfig = Readonly<{
  llm: Readonly<{
    baseUrl: string
    apiKey: string
    model: string
    profileVersion: typeof DIGITAL_HUMAN_SCRIPT_PROFILE_VERSION
  }>
  heyGen: Readonly<{
    baseUrl: string
    apiKey: string
    voiceId: string
    avatarImageUrl: string
    cdnAllowedHosts: readonly string[]
  }>
}>

const DEFAULT_HEYGEN_BASE_URL = 'https://api.heygen.com'
export const DIGITAL_HUMAN_LUNA_MODEL_ALLOWLIST = ['gpt-5.6-luna'] as const

export function readDigitalHumanLiveConfig(
  env: Readonly<Record<string, string | undefined>>,
): DigitalHumanLiveConfig {
  const llmBaseUrl = moduleLlmSetting(env, 'DIGITAL_HUMAN_LLM_BASE_URL', 'LLM_BASE_URL')
  const llmApiKey = moduleLlmSetting(env, 'DIGITAL_HUMAN_LLM_API_KEY', 'LLM_API_KEY')
  const llmModel = moduleLlmSetting(env, 'DIGITAL_HUMAN_LLM_MODEL', 'LLM_MODEL')
  const llmProfileVersion = required(
    env,
    'DIGITAL_HUMAN_LLM_PROFILE_VERSION',
    'DIGITAL_HUMAN_LLM_PROFILE_NOT_CONFIGURED',
  )
  const heyGenApiKey = required(env, 'HEYGEN_API_KEY', 'DIGITAL_HUMAN_HEYGEN_NOT_CONFIGURED')
  const voiceId = required(env, 'HEYGEN_VOICE_ID', 'DIGITAL_HUMAN_VOICE_NOT_CONFIGURED')
  const avatarImageUrl = required(
    env,
    'HEYGEN_AVATAR_IMAGE_URL',
    'DIGITAL_HUMAN_AVATAR_NOT_CONFIGURED',
  )
  const cdnAllowedHosts = parseReviewedHosts(required(
    env,
    'HEYGEN_CDN_HOST_ALLOWLIST',
    'DIGITAL_HUMAN_CDN_HOST_ALLOWLIST_NOT_CONFIGURED',
  ))
  const heyGenBaseUrl = env.HEYGEN_BASE_URL?.trim() || DEFAULT_HEYGEN_BASE_URL
  const allowLoopbackHttp = (env.NODE_ENV === 'development' || env.NODE_ENV === 'test')
    && env.DIGITAL_HUMAN_ALLOW_LOOPBACK_HTTP === 'true'

  validateBaseUrl(llmBaseUrl, 'DIGITAL_HUMAN_LLM_BASE_URL', allowLoopbackHttp)
  validateBaseUrl(heyGenBaseUrl, 'HEYGEN_BASE_URL', allowLoopbackHttp)
  if (!DIGITAL_HUMAN_LUNA_MODEL_ALLOWLIST.some((allowed) => allowed === llmModel)) {
    throw new DigitalHumanConfigurationError(
      'DIGITAL_HUMAN_LUNA_NOT_ALLOWED',
      'DIGITAL_HUMAN_LLM_MODEL',
    )
  }
  if (llmProfileVersion !== DIGITAL_HUMAN_SCRIPT_PROFILE_VERSION) {
    throw new DigitalHumanConfigurationError(
      'DIGITAL_HUMAN_LUNA_NOT_ALLOWED',
      'DIGITAL_HUMAN_LLM_PROFILE_VERSION',
    )
  }
  if (!HEYGEN_PRESET_AVATAR_IMAGE_URLS.some((allowed) => allowed === avatarImageUrl)) {
    throw new DigitalHumanConfigurationError(
      'DIGITAL_HUMAN_AVATAR_NOT_ALLOWED',
      'HEYGEN_AVATAR_IMAGE_URL',
    )
  }
  if (!isBoundedIdentifier(llmModel) || !isBoundedIdentifier(voiceId)) {
    throw new DigitalHumanConfigurationError('DIGITAL_HUMAN_CONFIG_INVALID',
      !isBoundedIdentifier(llmModel) ? 'DIGITAL_HUMAN_LLM_MODEL' : 'HEYGEN_VOICE_ID')
  }

  return {
    llm: {
      baseUrl: llmBaseUrl,
      apiKey: llmApiKey,
      model: llmModel,
      profileVersion: DIGITAL_HUMAN_SCRIPT_PROFILE_VERSION,
    },
    heyGen: {
      baseUrl: heyGenBaseUrl.replace(/\/+$/u, ''),
      apiKey: heyGenApiKey,
      voiceId,
      avatarImageUrl,
      cdnAllowedHosts,
    },
  }
}

function parseReviewedHosts(value: string): readonly string[] {
  const hosts = [...new Set(value.split(',').map((host) => host.trim().toLowerCase()).filter(Boolean))]
  if (hosts.length === 0 || hosts.length > 32 || hosts.some((host) => {
    try {
      const url = new URL(`https://${host}`)
      return url.hostname.toLowerCase() !== host
        || url.port !== '' || url.pathname !== '/' || url.search !== '' || url.hash !== ''
        || host.includes('*')
    } catch {
      return true
    }
  })) {
    throw new DigitalHumanConfigurationError('DIGITAL_HUMAN_CONFIG_INVALID', 'HEYGEN_CDN_HOST_ALLOWLIST')
  }
  return hosts
}

function moduleLlmSetting(
  env: Readonly<Record<string, string | undefined>>,
  moduleField: string,
  fallbackField: string,
): string {
  const value = env[moduleField]?.trim() || env[fallbackField]?.trim()
  if (!value) {
    throw new DigitalHumanConfigurationError(
      'DIGITAL_HUMAN_LLM_NOT_CONFIGURED',
      moduleField,
    )
  }
  return value
}

function required(
  env: Readonly<Record<string, string | undefined>>,
  field: string,
  code: DigitalHumanConfigurationErrorCode = 'DIGITAL_HUMAN_CONFIG_MISSING',
): string {
  const value = env[field]?.trim()
  if (!value) throw new DigitalHumanConfigurationError(code, field)
  return value
}

function validateBaseUrl(value: string, field: string, allowLoopbackHttp: boolean): void {
  try {
    const url = new URL(value)
    const allowedProtocol = url.protocol === 'https:'
      || (url.protocol === 'http:' && allowLoopbackHttp && isLoopbackHostname(url.hostname))
    if (!allowedProtocol || url.username || url.password || url.search || url.hash) {
      throw new Error('invalid')
    }
  } catch {
    throw new DigitalHumanConfigurationError('DIGITAL_HUMAN_CONFIG_INVALID', field)
  }
}

function isLoopbackHostname(hostname: string): boolean {
  const normalized = hostname.toLowerCase()
  if (normalized === 'localhost' || normalized === '[::1]' || normalized === '::1') return true
  const match = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/u.exec(normalized)
  return match !== null
    && match.slice(1).every((part) => Number(part) <= 255)
    && Number(match[1]) === 127
}

function isBoundedIdentifier(value: string): boolean {
  return value.length <= 256
    && ![...value].some((character) => {
      const codePoint = character.codePointAt(0) ?? 0
      return codePoint <= 0x1f || codePoint === 0x7f
    })
}
