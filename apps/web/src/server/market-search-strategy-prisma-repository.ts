import { Prisma, type PrismaClient } from "@prisma/client"

export type MarketBriefArtifactInput = {
  id: string
  tenantId: string
  productId: string
  productProfileVersion: string
  productProfileFingerprint: string
  version: string
  fingerprint: string
  canonicalJson: unknown
  evidenceRefs: string[]
  createdAt?: Date
}

export type BuyerSearchStrategyArtifactInput = MarketBriefArtifactInput & {
  marketBriefVersion: string
  marketBriefFingerprint: string
}

export type DiscoveryStrategyBindingInput = {
  id: string
  tenantId: string
  discoveryRunId: string
  productId: string
  productProfileVersion: string
  productProfileFingerprint: string
  marketBriefVersion: string
  marketBriefFingerprint: string
  strategyVersion: string
  strategyFingerprint: string
  createdAt?: Date
}

export type MarketBriefArtifact = Omit<MarketBriefArtifactInput, "createdAt"> & { createdAt: Date }
export type BuyerSearchStrategyArtifact = Omit<BuyerSearchStrategyArtifactInput, "createdAt"> & { createdAt: Date }
export type DiscoveryStrategyBinding = Omit<DiscoveryStrategyBindingInput, "createdAt"> & { createdAt: Date }

export type MarketSearchStrategyRepository = {
  appendMarketBrief(input: MarketBriefArtifactInput): Promise<MarketBriefArtifact>
  getMarketBrief(ref: Pick<MarketBriefArtifactInput, "tenantId" | "productId" | "version" | "fingerprint">): Promise<MarketBriefArtifact | null>
  listMarketBriefVersions(tenantId: string, productId: string): Promise<MarketBriefArtifact[]>
  appendBuyerSearchStrategy(input: BuyerSearchStrategyArtifactInput): Promise<BuyerSearchStrategyArtifact>
  getBuyerSearchStrategy(ref: Pick<BuyerSearchStrategyArtifactInput, "tenantId" | "productId" | "version" | "fingerprint">): Promise<BuyerSearchStrategyArtifact | null>
  listBuyerSearchStrategyVersions(tenantId: string, productId: string): Promise<BuyerSearchStrategyArtifact[]>
  bindDiscovery(input: DiscoveryStrategyBindingInput): Promise<DiscoveryStrategyBinding>
  getDiscoveryBinding(tenantId: string, discoveryRunId: string): Promise<DiscoveryStrategyBinding | null>
}

export function createMarketSearchStrategyRepository(client: PrismaClient): MarketSearchStrategyRepository {
  return {
    async appendMarketBrief(input) {
      validateIdentity(input)
      const existingVersion = await client.marketBriefArtifact.findFirst({ where: { tenantId: input.tenantId, productId: input.productId, version: input.version } })
      if (existingVersion) {
        assertExisting(existingVersion, input, "market brief")
        return toBrief(existingVersion)
      }
      try {
        const row = await client.marketBriefArtifact.create({ data: briefData(input) })
        return toBrief(row)
      } catch (error) {
        if (!isUniqueConflict(error)) throw error
        const collided = await client.marketBriefArtifact.findFirstOrThrow({ where: { tenantId: input.tenantId, productId: input.productId, version: input.version } })
        assertExisting(collided, input, "market brief")
        return toBrief(collided)
      }
    },

    async getMarketBrief(ref) {
      const row = await client.marketBriefArtifact.findFirst({ where: { tenantId: ref.tenantId, productId: ref.productId, version: ref.version, fingerprint: ref.fingerprint } })
      return row ? toBrief(row) : null
    },

    async listMarketBriefVersions(tenantId, productId) {
      const rows = await client.marketBriefArtifact.findMany({ where: { tenantId, productId }, orderBy: [{ createdAt: "asc" }, { version: "asc" }] })
      return rows.map(toBrief)
    },

    async appendBuyerSearchStrategy(input) {
      validateIdentity(input)
      const brief = await client.marketBriefArtifact.findFirst({ where: { tenantId: input.tenantId, productId: input.productId, version: input.marketBriefVersion, fingerprint: input.marketBriefFingerprint } })
      if (!brief) throw new Error("Buyer search strategy requires an exact tenant-scoped market brief")
      if (brief.productProfileVersion !== input.productProfileVersion || brief.productProfileFingerprint !== input.productProfileFingerprint) {
        throw new Error("Buyer search strategy product profile binding does not match the market brief")
      }
      const existingVersion = await client.buyerSearchStrategyArtifact.findFirst({ where: { tenantId: input.tenantId, productId: input.productId, version: input.version } })
      if (existingVersion) {
        assertExisting(existingVersion, input, "buyer search strategy")
        return toStrategy(existingVersion)
      }
      try {
        const row = await client.buyerSearchStrategyArtifact.create({ data: strategyData(input) })
        return toStrategy(row)
      } catch (error) {
        if (!isUniqueConflict(error)) throw error
        const collided = await client.buyerSearchStrategyArtifact.findFirstOrThrow({ where: { tenantId: input.tenantId, productId: input.productId, version: input.version } })
        assertExisting(collided, input, "buyer search strategy")
        return toStrategy(collided)
      }
    },

    async getBuyerSearchStrategy(ref) {
      const row = await client.buyerSearchStrategyArtifact.findFirst({ where: { tenantId: ref.tenantId, productId: ref.productId, version: ref.version, fingerprint: ref.fingerprint } })
      return row ? toStrategy(row) : null
    },

    async listBuyerSearchStrategyVersions(tenantId, productId) {
      const rows = await client.buyerSearchStrategyArtifact.findMany({ where: { tenantId, productId }, orderBy: [{ createdAt: "asc" }, { version: "asc" }] })
      return rows.map(toStrategy)
    },

    async bindDiscovery(input) {
      const strategy = await client.buyerSearchStrategyArtifact.findFirst({ where: { tenantId: input.tenantId, productId: input.productId, version: input.strategyVersion, fingerprint: input.strategyFingerprint } })
      if (!strategy) throw new Error("Discovery binding requires an exact tenant-scoped buyer search strategy")
      if (strategy.productProfileVersion !== input.productProfileVersion || strategy.productProfileFingerprint !== input.productProfileFingerprint || strategy.marketBriefVersion !== input.marketBriefVersion || strategy.marketBriefFingerprint !== input.marketBriefFingerprint) {
        throw new Error("Discovery binding artifact lineage does not match the stored strategy")
      }
      const existing = await client.discoveryStrategyBinding.findFirst({ where: { tenantId: input.tenantId, discoveryRunId: input.discoveryRunId } })
      if (existing) {
        if (!sameBinding(existing, input)) throw new Error("Discovery run is already bound to a different strategy")
        return toBinding(existing)
      }
      try {
        const row = await client.discoveryStrategyBinding.create({ data: bindingData(input) })
        return toBinding(row)
      } catch (error) {
        if (!isUniqueConflict(error)) throw error
        const collided = await client.discoveryStrategyBinding.findFirstOrThrow({ where: { tenantId: input.tenantId, discoveryRunId: input.discoveryRunId } })
        if (!sameBinding(collided, input)) throw new Error("Discovery run is already bound to a different strategy")
        return toBinding(collided)
      }
    },

    async getDiscoveryBinding(tenantId, discoveryRunId) {
      const row = await client.discoveryStrategyBinding.findFirst({ where: { tenantId, discoveryRunId } })
      return row ? toBinding(row) : null
    },
  }
}

function validateIdentity(input: MarketBriefArtifactInput): void {
  if (!input.tenantId || !input.productId || !input.version || !input.fingerprint || !input.productProfileVersion || !input.productProfileFingerprint) throw new Error("Market search artifacts require complete tenant, product, version, and fingerprint identity")
}

function assertExisting<T extends { tenantId: string; productId: string; productProfileVersion: string; productProfileFingerprint: string; version: string; fingerprint: string; canonicalJson: unknown; evidenceRefs: unknown; marketBriefVersion?: string; marketBriefFingerprint?: string }>(row: T, input: MarketBriefArtifactInput | BuyerSearchStrategyArtifactInput, label: string): void {
  const strategyLineageMatches = !(("marketBriefVersion" in row) || ("marketBriefFingerprint" in row)) || (!("marketBriefVersion" in input) || row.marketBriefVersion === input.marketBriefVersion && row.marketBriefFingerprint === input.marketBriefFingerprint)
  if (row.tenantId !== input.tenantId || row.productId !== input.productId || row.productProfileVersion !== input.productProfileVersion || row.productProfileFingerprint !== input.productProfileFingerprint || row.version !== input.version || row.fingerprint !== input.fingerprint || !strategyLineageMatches || JSON.stringify(row.canonicalJson) !== JSON.stringify(input.canonicalJson) || JSON.stringify(row.evidenceRefs) !== JSON.stringify(input.evidenceRefs)) throw new Error(`Conflicting immutable ${label} version`)
}

function isUniqueConflict(error: unknown): boolean { return Boolean(error && typeof error === "object" && "code" in error && error.code === "P2002") }

function briefData(input: MarketBriefArtifactInput): Prisma.MarketBriefArtifactCreateInput {
  return { id: input.id, tenantId: input.tenantId, productId: input.productId, productProfileVersion: input.productProfileVersion, productProfileFingerprint: input.productProfileFingerprint, version: input.version, fingerprint: input.fingerprint, canonicalJson: jsonValue(input.canonicalJson), evidenceRefs: jsonValue(input.evidenceRefs), ...(input.createdAt ? { createdAt: input.createdAt } : {}) }
}

function strategyData(input: BuyerSearchStrategyArtifactInput): Prisma.BuyerSearchStrategyArtifactCreateInput {
  return { id: input.id, tenantId: input.tenantId, productId: input.productId, productProfileVersion: input.productProfileVersion, productProfileFingerprint: input.productProfileFingerprint, marketBriefVersion: input.marketBriefVersion, marketBriefFingerprint: input.marketBriefFingerprint, version: input.version, fingerprint: input.fingerprint, canonicalJson: jsonValue(input.canonicalJson), evidenceRefs: jsonValue(input.evidenceRefs), ...(input.createdAt ? { createdAt: input.createdAt } : {}) }
}

function bindingData(input: DiscoveryStrategyBindingInput): Prisma.DiscoveryStrategyBindingCreateInput {
  return { id: input.id, tenantId: input.tenantId, discoveryRunId: input.discoveryRunId, productId: input.productId, productProfileVersion: input.productProfileVersion, productProfileFingerprint: input.productProfileFingerprint, marketBriefVersion: input.marketBriefVersion, marketBriefFingerprint: input.marketBriefFingerprint, strategyVersion: input.strategyVersion, strategyFingerprint: input.strategyFingerprint, ...(input.createdAt ? { createdAt: input.createdAt } : {}) }
}

function jsonValue(value: unknown): Prisma.InputJsonValue { return value as Prisma.InputJsonValue }
function toBrief(row: { id: string; tenantId: string; productId: string; productProfileVersion: string; productProfileFingerprint: string; version: string; fingerprint: string; canonicalJson: Prisma.JsonValue; evidenceRefs: Prisma.JsonValue; createdAt: Date }): MarketBriefArtifact { return { ...row, canonicalJson: row.canonicalJson, evidenceRefs: row.evidenceRefs as string[] } }
function toStrategy(row: { id: string; tenantId: string; productId: string; productProfileVersion: string; productProfileFingerprint: string; marketBriefVersion: string; marketBriefFingerprint: string; version: string; fingerprint: string; canonicalJson: Prisma.JsonValue; evidenceRefs: Prisma.JsonValue; createdAt: Date }): BuyerSearchStrategyArtifact { return { ...row, canonicalJson: row.canonicalJson, evidenceRefs: row.evidenceRefs as string[] } }
function toBinding(row: DiscoveryStrategyBinding): DiscoveryStrategyBinding { return row }
function sameBinding(row: DiscoveryStrategyBinding, input: DiscoveryStrategyBindingInput): boolean { return row.productId === input.productId && row.productProfileVersion === input.productProfileVersion && row.productProfileFingerprint === input.productProfileFingerprint && row.marketBriefVersion === input.marketBriefVersion && row.marketBriefFingerprint === input.marketBriefFingerprint && row.strategyVersion === input.strategyVersion && row.strategyFingerprint === input.strategyFingerprint }
