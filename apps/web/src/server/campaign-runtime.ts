import type { PrismaClient } from "@prisma/client"

import { createPrismaClient, databaseUrlFromEnvironment } from "./db"
import { createCampaignRepository, type CampaignRepository } from "./campaign-prisma-repository"
import { handleCampaignApiRequest, type CampaignEmailSender } from "./campaign-api"
import {
  createDevelopmentActorResolver,
  type ActorResolver,
  type DevelopmentActorEnv,
} from "./request-actor"

export { isCampaignApiPath } from "./campaign-api"

export interface CampaignRuntimeOptions {
  env?: DevelopmentActorEnv & { DATABASE_URL?: string }
  actorResolver?: ActorResolver
  repository?: CampaignRepository
  prisma?: PrismaClient
  /**
   * Sends an approved review's email through the shared SMTP path. Injected
   * from the composition root so the campaign runtime never re-implements SMTP.
   * When omitted, approving a review only marks it approved (no send).
   */
  emailSender?: CampaignEmailSender
}

export interface CampaignRuntime {
  handle(request: Request): Promise<Response>
}

export function createCampaignRuntime(options: CampaignRuntimeOptions = {}): CampaignRuntime {
  const actorResolver = options.actorResolver ?? createDevelopmentActorResolver({
    NODE_ENV: "development",
    DEVELOPMENT_TENANT_ID: "default",
    DEVELOPMENT_USER_ID: "development-user",
    DEVELOPMENT_USER_ROLE: "sales",
    ...options.env,
  })

  let repository = options.repository
  const resolveRepository = (): CampaignRepository => {
    if (repository) return repository
    const client = options.prisma
      ?? createPrismaClient(options.env?.DATABASE_URL?.trim() || databaseUrlFromEnvironment())
    repository = createCampaignRepository(client)
    return repository
  }

  return {
    async handle(request) {
      try {
        const actor = await actorResolver.resolve(request)
        return handleCampaignApiRequest(request, {
          actor,
          repository: resolveRepository(),
          ...(options.emailSender ? { emailSender: options.emailSender } : {}),
        })
      } catch {
        return new Response(JSON.stringify({
          ok: false,
          error: {
            category: "unavailable",
            message: "营销活动服务暂时不可用，请稍后重试。",
            retryable: true,
          },
        }), {
          status: 500,
          headers: { "Content-Type": "application/json; charset=utf-8" },
        })
      }
    },
  }
}
