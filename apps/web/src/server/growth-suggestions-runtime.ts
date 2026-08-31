import {
  createGrowthSuggestionsContext,
  handleGrowthSuggestionsRequest,
  isGrowthSuggestionsApiPath,
  type GrowthSuggestionsContext,
  type GrowthSuggestionsEnv,
} from "./growth-suggestions-api"
import type { ActorResolver } from "./request-actor"

export type GrowthSuggestionsRuntimeEnv = GrowthSuggestionsEnv

export interface GrowthSuggestionsRuntimeOptions {
  env?: GrowthSuggestionsRuntimeEnv
  actorResolver: ActorResolver
  fetch?: typeof fetch
  now?: () => string
}

export interface GrowthSuggestionsRuntime {
  handle(request: Request): Promise<Response>
}

export { isGrowthSuggestionsApiPath }

export function createGrowthSuggestionsRuntime(
  options: GrowthSuggestionsRuntimeOptions,
): GrowthSuggestionsRuntime {
  const env = options.env ?? {}
  const context: GrowthSuggestionsContext = createGrowthSuggestionsContext({
    env: {
      ...(env.OPENAI_API_KEY ? { OPENAI_API_KEY: env.OPENAI_API_KEY } : {}),
      ...(env.OPENAI_MODEL ? { OPENAI_MODEL: env.OPENAI_MODEL } : {}),
      ...(env.OPENAI_BASE_URL ? { OPENAI_BASE_URL: env.OPENAI_BASE_URL } : {}),
      ...(env.WEB_SELF_BASE_URL ? { WEB_SELF_BASE_URL: env.WEB_SELF_BASE_URL } : {}),
      ...(env.AIVO_API_BASE_URL ? { AIVO_API_BASE_URL: env.AIVO_API_BASE_URL } : {}),
    },
    actorResolver: options.actorResolver,
    ...(options.fetch ? { fetch: options.fetch } : {}),
    ...(options.now ? { now: options.now } : {}),
  })
  return {
    handle(request) {
      return handleGrowthSuggestionsRequest(request, context)
    },
  }
}
