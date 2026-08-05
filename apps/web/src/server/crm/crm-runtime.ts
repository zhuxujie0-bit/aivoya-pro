import { prisma as defaultPrisma } from "../db"
import {
  handleCrmApiRequest,
  isCrmApiPath,
  type CrmActionRepository,
} from "./crm-api"
import { createPrismaCrmActionRepository } from "./crm-prisma-repository"

export interface CrmRuntimeOptions {
  repository?: CrmActionRepository
  tenantId?: string
  actorMemberId?: string | null
}

export function isCrmRuntimePath(pathname: string): boolean {
  return isCrmApiPath(pathname)
}

export function createCrmRuntime(options: CrmRuntimeOptions = {}) {
  const tenantId = options.tenantId ?? "default"
  const actorMemberId = options.actorMemberId ?? null
  const repository = options.repository ?? createPrismaCrmActionRepository(defaultPrisma)
  return {
    handle(request: Request) {
      return handleCrmApiRequest(request, { tenantId, actorMemberId, repository })
    },
  }
}
