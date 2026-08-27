import {
  createCampaignContentContext,
  handleCampaignContentRequest,
  isCampaignContentApiPath,
  type CampaignContentContext,
  type CampaignContentEnv,
} from "./campaign-content-api"

export type CampaignContentRuntimeEnv = CampaignContentEnv

export interface CampaignContentRuntimeOptions {
  env?: CampaignContentRuntimeEnv
  fetch?: typeof fetch
  now?: () => string
}

export interface CampaignContentRuntime {
  handle(request: Request): Promise<Response>
}

export { isCampaignContentApiPath }

export function createCampaignContentRuntime(
  options: CampaignContentRuntimeOptions = {},
): CampaignContentRuntime {
  const env = options.env ?? {}
  const context: CampaignContentContext = createCampaignContentContext({
    env: {
      ...(env.OPENAI_API_KEY ? { OPENAI_API_KEY: env.OPENAI_API_KEY } : {}),
      ...(env.OPENAI_MODEL ? { OPENAI_MODEL: env.OPENAI_MODEL } : {}),
      ...(env.OPENAI_BASE_URL ? { OPENAI_BASE_URL: env.OPENAI_BASE_URL } : {}),
    },
    ...(options.fetch ? { fetch: options.fetch } : {}),
    ...(options.now ? { now: options.now } : {}),
  })
  return {
    handle(request) {
      return handleCampaignContentRequest(request, context)
    },
  }
}
