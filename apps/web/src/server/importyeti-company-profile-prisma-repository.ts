import { Prisma, type PrismaClient } from "@prisma/client"

import { createPrismaClient, databaseUrlFromEnvironment } from "./db"
import {
  assertSafeImportYetiProfileData,
  cloneProfileData,
  type ImportYetiCompanyProfileRepository,
  type ImportYetiCompanyProfileRepositoryFactory,
  type ImportYetiCompanyProfileSnapshot,
} from "./importyeti-company-profile-repository"
import type { ImportYetiSalesBrief } from "./importyeti-sales-brief"

export type { ImportYetiCompanyProfileRepositoryFactory } from "./importyeti-company-profile-repository"

type ProfileRow = NonNullable<Awaited<ReturnType<PrismaClient["importYetiCompanyProfile"]["findUnique"]>>>

export function createPrismaImportYetiCompanyProfileRepositoryFactory(
  prisma: PrismaClient = createPrismaClient(databaseUrlFromEnvironment()),
): ImportYetiCompanyProfileRepositoryFactory {
  const repositories = new Map<string, ImportYetiCompanyProfileRepository>()

  return {
    forTenant(tenantId) {
      const existing = repositories.get(tenantId)
      if (existing) return existing

      const repository = createTenantRepository(prisma, tenantId)
      repositories.set(tenantId, repository)
      return repository
    },
  }
}

function createTenantRepository(prisma: PrismaClient, tenantId: string): ImportYetiCompanyProfileRepository {
  return {
    async getBySlug(slug) {
      const row = await prisma.importYetiCompanyProfile.findUnique({
        where: { tenantId_slug: { tenantId, slug } },
      })
      return row ? snapshotFromRow(row) : null
    },

    async upsertSuccessfulSnapshot(input) {
      if (input.tenantId !== tenantId) throw new Error("ImportYeti profile tenant mismatch")
      assertSafeImportYetiProfileData(input.profileData)

      const row = await prisma.importYetiCompanyProfile.upsert({
        where: { tenantId_slug: { tenantId, slug: input.slug } },
        create: rowInput(tenantId, input),
        update: rowInput(tenantId, input),
      })
      return snapshotFromRow(row)
    },

    async saveSalesBrief(input) {
      const updated = await prisma.importYetiCompanyProfile.updateMany({
        where: {
          tenantId,
          slug: input.slug,
          fetchedAt: new Date(input.expectedProfileFetchedAt),
        },
        data: {
          salesBriefJson: input.salesBrief as unknown as Prisma.InputJsonValue,
          salesBriefModel: input.salesBrief.model,
          salesBriefGeneratedAt: new Date(input.salesBrief.generatedAt),
        },
      })
      if (updated.count !== 1) throw new Error("ImportYeti profile changed before sales brief persistence")
      const row = await prisma.importYetiCompanyProfile.findUnique({
        where: { tenantId_slug: { tenantId, slug: input.slug } },
      })
      if (!row) throw new Error("ImportYeti profile not found")
      return snapshotFromRow(row)
    },
  }
}

function rowInput(
  tenantId: string,
  input: Omit<ImportYetiCompanyProfileSnapshot, "createdAt" | "updatedAt">,
): Prisma.ImportYetiCompanyProfileCreateInput {
  return {
    tenantId,
    slug: input.slug,
    profileDataJson: cloneProfileData(input.profileData) as Prisma.InputJsonValue,
    schemaVersion: input.schemaVersion,
    requestId: input.requestId ?? null,
    requestCost: input.requestCost ?? null,
    executionTime: input.executionTime ?? null,
    lastRefreshIdempotencyKey: input.lastRefreshIdempotencyKey ?? null,
    salesBriefJson: input.salesBrief ? input.salesBrief as unknown as Prisma.InputJsonValue : Prisma.DbNull,
    salesBriefModel: input.salesBrief?.model ?? null,
    salesBriefGeneratedAt: input.salesBrief ? new Date(input.salesBrief.generatedAt) : null,
    fetchedAt: new Date(input.fetchedAt),
  }
}

function snapshotFromRow(row: ProfileRow): ImportYetiCompanyProfileSnapshot {
  return {
    tenantId: row.tenantId,
    slug: row.slug,
    profileData: cloneProfileData(row.profileDataJson as Record<string, import("./importyeti-company-profile-repository").SafeProviderValue>),
    schemaVersion: row.schemaVersion,
    ...(row.requestId === null ? {} : { requestId: row.requestId }),
    ...(row.requestCost === null ? {} : { requestCost: row.requestCost }),
    ...(row.executionTime === null ? {} : { executionTime: row.executionTime }),
    ...(row.lastRefreshIdempotencyKey === null ? {} : { lastRefreshIdempotencyKey: row.lastRefreshIdempotencyKey }),
    ...(row.salesBriefJson === null ? {} : { salesBrief: row.salesBriefJson as unknown as ImportYetiSalesBrief }),
    fetchedAt: row.fetchedAt.toISOString(),
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  }
}
