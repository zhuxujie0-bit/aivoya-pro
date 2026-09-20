import type { PrismaClient } from "@prisma/client"

import { prisma as defaultPrisma } from "./db"
import { createPrismaEmailClassificationRepository } from "./email/email-classification-prisma-repository"
import type { RequestActor } from "./request-actor"
import { createConversationMethods } from "./inbound-email/draft-and-conversation-methods"
import { createSyncMethods } from "./inbound-email/sync-and-intake-methods"

export * from "./inbound-email/repository-contracts"
export { applyConversationUserStates } from "./inbound-email/conversation-queries"

import type { InboundEmailRepository } from "./inbound-email/repository-contracts"

export function createPrismaInboundEmailRepository(
  client: PrismaClient = defaultPrisma,
  _options: { legacyActor?: RequestActor } = {},
): InboundEmailRepository {
  const classifications = createPrismaEmailClassificationRepository(client)
  const maxCleanupBatchesPerRun = 2
  const deps = { client, classifications, maxCleanupBatchesPerRun, legacyActor: _options.legacyActor }
  return {
    ...createSyncMethods(deps),
    ...createConversationMethods(deps),
  }
}
