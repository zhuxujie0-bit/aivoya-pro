import { readFileSync } from "node:fs"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { DatabaseSync } from "node:sqlite"
import { PrismaLibSql } from "@prisma/adapter-libsql"
import { PrismaClient } from "@prisma/client"
import { afterEach, describe, expect, it } from "vitest"

import { createMarketSearchStrategyRepository, type MarketBriefArtifactInput, type BuyerSearchStrategyArtifactInput } from "./market-search-strategy-prisma-repository"

const migration = fileURLToPath(new URL("../../prisma/migrations/20260810120000_market_search_strategy/migration.sql", import.meta.url))
const fingerprints = { profile: "a".repeat(64), brief: "b".repeat(64), strategy: "c".repeat(64) }
const temporaryDirectories: string[] = []
const clients: PrismaClient[] = []

afterEach(async () => {
  await Promise.all(clients.splice(0).map((client) => client.$disconnect()))
  await Promise.all(temporaryDirectories.splice(0).map((directory) => rm(directory, { recursive: true, force: true })))
})

describe("market search strategy Prisma repository", () => {
  it("keeps tenant-scoped market brief history append-only and idempotent", async () => {
    const { repository } = await createRepository()
    const brief = makeBrief("tenant-a", "market-brief/1.0.0", fingerprints.brief)
    expect(await repository.appendMarketBrief(brief)).toMatchObject({ tenantId: "tenant-a", version: "market-brief/1.0.0" })
    expect(await repository.appendMarketBrief(brief)).toMatchObject({ id: brief.id })
    await expect(repository.appendMarketBrief({ ...brief, id: "different", canonicalJson: { changed: true } })).rejects.toThrow("Conflicting immutable")
    await expect(repository.appendMarketBrief({ ...brief, id: "different-lineage", productProfileVersion: "product-profile/2.0.0" })).rejects.toThrow("Conflicting immutable")
    await repository.appendMarketBrief({ ...brief, id: "brief-v2", version: "market-brief/2.0.0", fingerprint: "d".repeat(64) })
    expect((await repository.listMarketBriefVersions("tenant-a", "product-a")).map((item) => item.version)).toEqual(["market-brief/1.0.0", "market-brief/2.0.0"])
    expect(await repository.getMarketBrief({ tenantId: "tenant-b", productId: "product-a", version: brief.version, fingerprint: brief.fingerprint })).toBeNull()
  })

  it("requires exact brief lineage before storing a strategy and before binding discovery", async () => {
    const { repository } = await createRepository()
    const brief = makeBrief("tenant-a", "market-brief/1.0.0", fingerprints.brief)
    await repository.appendMarketBrief(brief)
    const strategy = makeStrategy("tenant-a", fingerprints.strategy)
    await expect(repository.appendBuyerSearchStrategy({ ...strategy, marketBriefFingerprint: "e".repeat(64) })).rejects.toThrow("exact tenant-scoped market brief")
    await repository.appendBuyerSearchStrategy(strategy)
    expect(await repository.appendBuyerSearchStrategy(strategy)).toMatchObject({ id: strategy.id })
    await expect(repository.bindDiscovery({ ...binding("tenant-a"), strategyFingerprint: "e".repeat(64) })).rejects.toThrow("exact tenant-scoped buyer search strategy")
    const bound = await repository.bindDiscovery(binding("tenant-a"))
    expect(await repository.getDiscoveryBinding("tenant-a", bound.discoveryRunId)).toMatchObject({ strategyFingerprint: fingerprints.strategy })
    await expect(repository.bindDiscovery({ ...binding("tenant-a"), strategyFingerprint: "d".repeat(64) })).rejects.toThrow("exact tenant-scoped buyer search strategy")
  })
})

async function createRepository() {
  const directory = await mkdtemp(join(tmpdir(), "aivoya-market-search-"))
  temporaryDirectories.push(directory)
  const databasePath = join(directory, "test.db")
  const database = new DatabaseSync(databasePath)
  database.exec(readFileSync(migration, "utf8"))
  database.close()
  const client = new PrismaClient({ adapter: new PrismaLibSql({ url: `file:${databasePath}` }) })
  clients.push(client)
  return { repository: createMarketSearchStrategyRepository(client), client }
}

function makeBrief(tenantId: string, version: string, fingerprint: string): MarketBriefArtifactInput {
  return { id: `brief-${tenantId}-${version}`, tenantId, productId: "product-a", productProfileVersion: "product-profile/1.0.0", productProfileFingerprint: fingerprints.profile, version, fingerprint, canonicalJson: { version }, evidenceRefs: ["ev-1"], createdAt: new Date("2026-08-10T00:00:00Z") }
}

function makeStrategy(tenantId: string, fingerprint: string): BuyerSearchStrategyArtifactInput {
  return { id: `strategy-${tenantId}`, tenantId, productId: "product-a", productProfileVersion: "product-profile/1.0.0", productProfileFingerprint: fingerprints.profile, marketBriefVersion: "market-brief/1.0.0", marketBriefFingerprint: fingerprints.brief, version: "buyer-search-strategy/1.0.0", fingerprint, canonicalJson: { executionMode: "DRAFT" }, evidenceRefs: ["ev-1"], createdAt: new Date("2026-08-10T00:01:00Z") }
}

function binding(tenantId: string) {
  return { id: `binding-${tenantId}`, tenantId, discoveryRunId: "discovery-1", productId: "product-a", productProfileVersion: "product-profile/1.0.0", productProfileFingerprint: fingerprints.profile, marketBriefVersion: "market-brief/1.0.0", marketBriefFingerprint: fingerprints.brief, strategyVersion: "buyer-search-strategy/1.0.0", strategyFingerprint: fingerprints.strategy, createdAt: new Date("2026-08-10T00:02:00Z") }
}

function fileURLToPath(url: URL): string {
  return decodeURIComponent(url.pathname)
}
