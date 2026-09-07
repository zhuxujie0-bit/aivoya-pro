import type { PrismaClient } from "@prisma/client"
import { describe, expect, it } from "vitest"

import {
  createInMemoryImportYetiCompanyProfileRepositoryFactory,
  type ImportYetiCompanyProfileSnapshot,
} from "./importyeti-company-profile-repository"
import { createPrismaImportYetiCompanyProfileRepositoryFactory } from "./importyeti-company-profile-prisma-repository"

const slug = "yokohama-off-highway-tires-america"

describe("ImportYeti company profile repository", () => {
  it("preserves nested profile fields, array order, zero, and false", async () => {
    const factory = createInMemoryImportYetiCompanyProfileRepositoryFactory()
    const repository = factory.forTenant("tenant-a")
    await repository.upsertSuccessfulSnapshot({
      tenantId: "tenant-a",
      slug,
      profileData: {
        total_shipments: 0,
        suppliers_table: [{ supplier_name: "A", is_new_supplier: false }, { supplier_name: "B" }],
      },
      schemaVersion: "importyeti-company-profile-v1",
      requestCost: 1,
      fetchedAt: "2026-09-01T09:40:00.000Z",
    })

    expect(await repository.getBySlug(slug)).toMatchObject({
      tenantId: "tenant-a",
      profileData: {
        total_shipments: 0,
        suppliers_table: [{ supplier_name: "A", is_new_supplier: false }, { supplier_name: "B" }],
      },
    })
  })

  it("does not expose another tenant's snapshot", async () => {
    const factory = createInMemoryImportYetiCompanyProfileRepositoryFactory()
    await factory.forTenant("tenant-a").upsertSuccessfulSnapshot(snapshot("tenant-a"))

    expect(await factory.forTenant("tenant-b").getBySlug(slug)).toBeNull()
  })

  it("stores one sales brief for the current profile snapshot and clears it on profile refresh", async () => {
    const repository = createInMemoryImportYetiCompanyProfileRepositoryFactory().forTenant("tenant-a")
    await repository.upsertSuccessfulSnapshot(snapshot("tenant-a"))

    await repository.saveSalesBrief({
      slug,
      expectedProfileFetchedAt: "2026-09-01T09:40:00.000Z",
      salesBrief: salesBrief(),
    })

    expect((await repository.getBySlug(slug))?.salesBrief).toMatchObject({
      source: "openai",
      buyerSummary: "持续进口的轮胎采购方。",
    })

    await repository.upsertSuccessfulSnapshot({
      ...snapshot("tenant-a"),
      profileData: { company_name: "Yokohama", total_shipments: 70_000 },
      fetchedAt: "2026-09-02T09:40:00.000Z",
    })
    expect((await repository.getBySlug(slug))?.salesBrief).toBeUndefined()
  })

  it("clones profile data at the in-memory repository boundary", async () => {
    const factory = createInMemoryImportYetiCompanyProfileRepositoryFactory()
    const repository = factory.forTenant("tenant-a")
    const profileData = { suppliers_table: [{ supplier_name: "A" }] }

    await repository.upsertSuccessfulSnapshot({ ...snapshot("tenant-a"), profileData })
    profileData.suppliers_table[0].supplier_name = "changed-after-write"

    const stored = await repository.getBySlug(slug)
    expect(stored?.profileData).toEqual({ suppliers_table: [{ supplier_name: "A" }] })
    ;(stored?.profileData.suppliers_table as Array<{ supplier_name: string }>)[0].supplier_name = "changed-after-read"
    expect((await repository.getBySlug(slug))?.profileData).toEqual({ suppliers_table: [{ supplier_name: "A" }] })
  })

  it.each([
    ["API key variants", { nested: { x_api_key: "secret" } }],
    ["authorization", { authorization: "Bearer secret" }],
    ["cookie variants", { response: { "set-cookie": "session=secret" } }],
    ["token variants", { credentials: { accessToken: "secret", refresh_token: "secret" } }],
    ["secret and password", { authentication: { client_secret: "secret", password: "secret" } }],
    ["request headers", { request_headers: { accept: "application/json" } }],
    ["credit and account balance metadata", { metadata: { creditsRemaining: 12, account_balance: 5 } }],
    ["provider error bodies", { provider_error: { error_body: { message: "raw upstream failure" } } }],
    ["available balance aliases", { financials: { available_balance: 12 } }],
    ["currency balance aliases", { financials: { balance_usd: 12 } }],
    ["credit balance aliases", { financials: { creditBalance: 12 } }],
    ["available credits aliases", { financials: { availableCredits: 12 } }],
    ["response errors", { response: { response_error: { message: "raw upstream failure" } } }],
    ["upstream errors", { response: { upstreamError: { message: "raw upstream failure" } } }],
    ["array-nested error aliases", { shipments: [{ observations: [{ response_error: { message: "raw upstream failure" } }] }] }],
  ])("rejects recursively nested %s before either repository persists it", async (_label, profileData) => {
    const memoryRepository = createInMemoryImportYetiCompanyProfileRepositoryFactory().forTenant("tenant-a")
    const prismaCalls: unknown[] = []
    const prisma = {
      importYetiCompanyProfile: {
        findUnique: async () => null,
        upsert: async (args: unknown) => {
          prismaCalls.push(args)
          return row(snapshot("tenant-a"))
        },
      },
    } as unknown as PrismaClient
    const prismaRepository = createPrismaImportYetiCompanyProfileRepositoryFactory(prisma).forTenant("tenant-a")
    const input = snapshotWithProfile(profileData)

    await expect(memoryRepository.upsertSuccessfulSnapshot(input)).rejects.toThrow("Unsafe ImportYeti profile field")
    expect(await memoryRepository.getBySlug(slug)).toBeNull()
    await expect(prismaRepository.upsertSuccessfulSnapshot(input)).rejects.toThrow("Unsafe ImportYeti profile field")
    expect(prismaCalls).toEqual([])
  })

  it("keeps ordinary contact fields and unknown provider fields intact", async () => {
    const repository = createInMemoryImportYetiCompanyProfileRepositoryFactory().forTenant("tenant-a")
    await repository.upsertSuccessfulSnapshot(snapshotWithProfile({
      phone_number: "+1 555 0100",
      contact_info: { email: "buyer@example.test", website: "https://buyer.example.test" },
      provider_extension: { unrecognized_flag: false, supplier_rank: 0 },
    }))

    expect((await repository.getBySlug(slug))?.profileData).toEqual({
      phone_number: "+1 555 0100",
      contact_info: { email: "buyer@example.test", website: "https://buyer.example.test" },
      provider_extension: { unrecognized_flag: false, supplier_rank: 0 },
    })
  })

  it("uses the compound tenant and slug selector and binds writes to its tenant", async () => {
    const calls: { findUnique: unknown[]; upsert: Array<{ where: unknown; create: Record<string, unknown>; update: Record<string, unknown> }> } = {
      findUnique: [],
      upsert: [],
    }
    const prisma = {
      importYetiCompanyProfile: {
        findUnique: async (args: unknown) => {
          calls.findUnique.push(args)
          return row(snapshot("tenant-a"))
        },
        upsert: async (args: { where: unknown; create: Record<string, unknown>; update: Record<string, unknown> }) => {
          calls.upsert.push(args)
          return row(snapshot("tenant-a"))
        },
      },
    } as unknown as PrismaClient
    const repository = createPrismaImportYetiCompanyProfileRepositoryFactory(prisma).forTenant("tenant-a")

    await repository.getBySlug(slug)
    await repository.upsertSuccessfulSnapshot(snapshot("tenant-a"))

    expect(calls.findUnique).toEqual([{ where: { tenantId_slug: { tenantId: "tenant-a", slug } } }])
    expect(calls.upsert).toHaveLength(1)
    expect(calls.upsert[0]).toMatchObject({
      where: { tenantId_slug: { tenantId: "tenant-a", slug } },
      create: { tenantId: "tenant-a", slug },
      update: { tenantId: "tenant-a", slug },
    })
    await expect(repository.upsertSuccessfulSnapshot(snapshot("tenant-b"))).rejects.toThrow("ImportYeti profile tenant mismatch")
    expect(calls.upsert).toHaveLength(1)
  })

  it("persists a sales brief only when the Prisma snapshot timestamp still matches", async () => {
    const calls: Array<{ where: unknown; data: Record<string, unknown> }> = []
    const stored = { ...snapshot("tenant-a"), salesBrief: salesBrief() }
    const prisma = {
      importYetiCompanyProfile: {
        updateMany: async (args: { where: unknown; data: Record<string, unknown> }) => {
          calls.push(args)
          return { count: 1 }
        },
        findUnique: async () => row(stored),
      },
    } as unknown as PrismaClient
    const repository = createPrismaImportYetiCompanyProfileRepositoryFactory(prisma).forTenant("tenant-a")

    const result = await repository.saveSalesBrief({
      slug,
      expectedProfileFetchedAt: stored.fetchedAt,
      salesBrief: salesBrief(),
    })

    expect(calls).toHaveLength(1)
    expect(calls[0]).toMatchObject({
      where: { tenantId: "tenant-a", slug, fetchedAt: new Date(stored.fetchedAt) },
      data: { salesBriefModel: "gpt-test", salesBriefGeneratedAt: new Date("2026-09-01T09:41:00.000Z") },
    })
    expect(result.salesBrief).toEqual(salesBrief())
  })
})

function snapshot(tenantId: string): Omit<ImportYetiCompanyProfileSnapshot, "createdAt" | "updatedAt"> {
  return {
    tenantId,
    slug,
    profileData: { company_name: "Yokohama Off-Highway Tires America" },
    schemaVersion: "importyeti-company-profile-v1",
    requestId: "request-1",
    requestCost: 1,
    executionTime: "0.01s",
    lastRefreshIdempotencyKey: "refresh-1",
    fetchedAt: "2026-09-01T09:40:00.000Z",
  }
}

function snapshotWithProfile(
  profileData: ImportYetiCompanyProfileSnapshot["profileData"],
): Omit<ImportYetiCompanyProfileSnapshot, "createdAt" | "updatedAt"> {
  return { ...snapshot("tenant-a"), profileData }
}

function row(input: Omit<ImportYetiCompanyProfileSnapshot, "createdAt" | "updatedAt">) {
  return {
    id: "profile-1",
    ...input,
    profileDataJson: input.profileData,
    requestId: input.requestId ?? null,
    requestCost: input.requestCost ?? null,
    executionTime: input.executionTime ?? null,
    lastRefreshIdempotencyKey: input.lastRefreshIdempotencyKey ?? null,
    salesBriefJson: input.salesBrief ?? null,
    salesBriefModel: input.salesBrief?.model ?? null,
    salesBriefGeneratedAt: input.salesBrief ? new Date(input.salesBrief.generatedAt) : null,
    fetchedAt: new Date(input.fetchedAt),
    createdAt: new Date("2026-09-01T09:40:00.000Z"),
    updatedAt: new Date("2026-09-01T09:40:00.000Z"),
  }
}

function salesBrief(): NonNullable<ImportYetiCompanyProfileSnapshot["salesBrief"]> {
  return {
    buyerSummary: "持续进口的轮胎采购方。",
    purchaseSignals: ["累计 69,664 票"],
    productFocus: ["HS 4011"],
    supplierInsights: ["存在新增供应商"],
    targetRoles: ["Procurement Director"],
    outreachAngle: "以稳定供货切入。",
    nextSteps: ["联系采购负责人"],
    cautions: ["先验证切换意愿"],
    source: "openai",
    model: "gpt-test",
    generatedAt: "2026-09-01T09:41:00.000Z",
    schemaVersion: "importyeti-sales-brief-v1",
  }
}
