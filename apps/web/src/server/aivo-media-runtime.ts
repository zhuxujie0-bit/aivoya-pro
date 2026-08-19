import {
  createInMemoryMediaRepository,
  createMediaServerContext,
  handleMediaApiRequest,
  isMediaApiPath,
  type MediaRepository,
} from "./aivo-media-api"
import { createAivoMediaProvider, type AivoMediaProviderEnv } from "./aivo-media-provider"

export interface MediaRuntimeEnv extends AivoMediaProviderEnv {
  OPENAI_API_KEY?: string
  OPENAI_MODEL?: string
  OPENAI_BASE_URL?: string
  OPENAI_IMAGE_API_KEY?: string
  OPENAI_IMAGE_BASE_URL?: string
  OPENAI_IMAGE_MODEL?: string
  OPENAI_IMAGE_QUALITY?: string
}

export interface MediaRuntimeOptions {
  env?: MediaRuntimeEnv
  fetch?: typeof fetch
  repository?: MediaRepository
  storageDir?: string
  now?: () => string
  productName?: (productId: string) => string
  tenantId?: string
}

export interface MediaRuntime {
  handle(request: Request): Promise<Response>
}

export { isMediaApiPath }

export function createMediaRuntime(options: MediaRuntimeOptions = {}): MediaRuntime {
  const env = options.env ?? {}
  const provider = createAivoMediaProvider({
    env,
    ...(options.fetch ? { fetch: options.fetch } : {}),
    ...(options.now ? { now: options.now } : {}),
  })
  const context = createMediaServerContext({
    env: {
      ...(env.OPENAI_API_KEY ? { OPENAI_API_KEY: env.OPENAI_API_KEY } : {}),
      ...(env.OPENAI_MODEL ? { OPENAI_MODEL: env.OPENAI_MODEL } : {}),
      ...(env.OPENAI_BASE_URL ? { OPENAI_BASE_URL: env.OPENAI_BASE_URL } : {}),
      ...(env.OPENAI_IMAGE_API_KEY ? { OPENAI_IMAGE_API_KEY: env.OPENAI_IMAGE_API_KEY } : {}),
      ...(env.OPENAI_IMAGE_BASE_URL ? { OPENAI_IMAGE_BASE_URL: env.OPENAI_IMAGE_BASE_URL } : {}),
      ...(env.OPENAI_IMAGE_MODEL ? { OPENAI_IMAGE_MODEL: env.OPENAI_IMAGE_MODEL } : {}),
      ...(env.OPENAI_IMAGE_QUALITY ? { OPENAI_IMAGE_QUALITY: env.OPENAI_IMAGE_QUALITY } : {}),
    },
    provider,
    repository: options.repository ?? createInMemoryMediaRepository(),
    ...(options.fetch ? { fetch: options.fetch } : {}),
    ...(options.now ? { now: options.now } : {}),
    ...(options.storageDir ? { storageDir: options.storageDir } : {}),
    ...(options.productName ? { productName: options.productName } : {}),
    ...(options.tenantId ? { tenantId: options.tenantId } : {}),
  })
  return {
    handle(request) {
      return handleMediaApiRequest(request, context)
    },
  }
}
