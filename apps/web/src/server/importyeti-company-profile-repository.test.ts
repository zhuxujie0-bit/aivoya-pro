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

function row(input: Omit<ImportYetiCompanyProfileSnapshot, "createdAt" | "updatedAt">) {
  return {
    id: "profile-1",
    ...input,
    profileDataJson: input.profileData,
    requestId: input.requestId ?? null,
    requestCost: input.requestCost ?? null,
    executionTime: input.executionTime ?? null,
    lastRefreshIdempotencyKey: input.lastRefreshIdempotencyKey ?? null,
    fetchedAt: new Date(input.fetchedAt),
    createdAt: new Date("2026-09-01T09:40:00.000Z"),
    updatedAt: new Date("2026-09-01T09:40:00.000Z"),
  }
}
