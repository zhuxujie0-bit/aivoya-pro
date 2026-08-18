import {
  createProductAnalysisContext,
  handleProductAnalysisRequest,
  isProductAnalysisApiPath,
  type ProductAnalysisContext,
  type ProductAnalysisEnv,
} from "./product-analysis-api"

export type ProductAnalysisRuntimeEnv = ProductAnalysisEnv

export interface ProductAnalysisRuntimeOptions {
  env?: ProductAnalysisRuntimeEnv
  fetch?: typeof fetch
  now?: () => string
}

export interface ProductAnalysisRuntime {
  handle(request: Request): Promise<Response>
}

export { isProductAnalysisApiPath }

export function createProductAnalysisRuntime(
  options: ProductAnalysisRuntimeOptions = {},
): ProductAnalysisRuntime {
  const env = options.env ?? {}
  const context: ProductAnalysisContext = createProductAnalysisContext({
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
      return handleProductAnalysisRequest(request, context)
    },
  }
}
