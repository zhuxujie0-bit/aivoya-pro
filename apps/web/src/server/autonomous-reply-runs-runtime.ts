import type { PrismaClient } from "@prisma/client"

import {
  handleAutonomousReplyRunsRequest,
  isAutonomousReplyRunsApiPath,
} from "./autonomous-reply-runs-api"
import type { ActorResolver } from "./request-actor"

export function createAutonomousReplyRunsRuntime(options: {
  prisma: PrismaClient
  actorResolver: ActorResolver
}) {
  return {
    handle(request: Request) {
      return handleAutonomousReplyRunsRequest(request, options)
    },
  }
}

export { isAutonomousReplyRunsApiPath }
