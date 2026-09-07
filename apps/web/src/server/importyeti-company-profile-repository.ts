import type { ImportYetiSalesBrief } from "./importyeti-sales-brief"

export type SafeProviderValue = null | string | number | boolean | SafeProviderValue[] | { [key: string]: SafeProviderValue }

export interface ImportYetiCompanyProfileSnapshot {
  tenantId: string
  slug: string
  profileData: Record<string, SafeProviderValue>
  schemaVersion: string
  requestId?: string
  requestCost?: number
  executionTime?: string
  lastRefreshIdempotencyKey?: string
  salesBrief?: ImportYetiSalesBrief
  fetchedAt: string
  createdAt: string
  updatedAt: string
}

export interface ImportYetiCompanyProfileRepository {
  getBySlug(slug: string): Promise<ImportYetiCompanyProfileSnapshot | null>
  upsertSuccessfulSnapshot(input: Omit<ImportYetiCompanyProfileSnapshot, "createdAt" | "updatedAt">): Promise<ImportYetiCompanyProfileSnapshot>
  saveSalesBrief(input: {
    slug: string
    expectedProfileFetchedAt: string
    salesBrief: ImportYetiSalesBrief
  }): Promise<ImportYetiCompanyProfileSnapshot>
}

export interface ImportYetiCompanyProfileRepositoryFactory {
  forTenant(tenantId: string): ImportYetiCompanyProfileRepository
}

const FORBIDDEN_PROVIDER_KEY_PATTERNS = [
  /apikey/u,
  /authorization/u,
  /cookie/u,
  /token/u,
  /secret/u,
  /password/u,
  /header/u,
  /balance/u,
  /^(creditsremaining|remainingcredits|availablecredits|creditbalance)$/u,
  /error/u,
]

export function createInMemoryImportYetiCompanyProfileRepositoryFactory(): ImportYetiCompanyProfileRepositoryFactory {
  const snapshots = new Map<string, ImportYetiCompanyProfileSnapshot>()
  const repositories = new Map<string, ImportYetiCompanyProfileRepository>()

  return {
    forTenant(tenantId) {
      const existing = repositories.get(tenantId)
      if (existing) return existing

      const repository = createTenantRepository(snapshots, tenantId)
      repositories.set(tenantId, repository)
      return repository
    },
  }
}

function createTenantRepository(
  snapshots: Map<string, ImportYetiCompanyProfileSnapshot>,
  tenantId: string,
): ImportYetiCompanyProfileRepository {
  return {
    async getBySlug(slug) {
      const snapshot = snapshots.get(snapshotKey(tenantId, slug))
      return snapshot ? cloneSnapshot(snapshot) : null
    },

    async upsertSuccessfulSnapshot(input) {
      if (input.tenantId !== tenantId) throw new Error("ImportYeti profile tenant mismatch")
      assertSafeImportYetiProfileData(input.profileData)

      const key = snapshotKey(tenantId, input.slug)
      const existing = snapshots.get(key)
      const now = new Date().toISOString()
      const snapshot: ImportYetiCompanyProfileSnapshot = {
        ...cloneInput(input),
        createdAt: existing?.createdAt ?? now,
        updatedAt: now,
      }
      snapshots.set(key, snapshot)
      return cloneSnapshot(snapshot)
    },

    async saveSalesBrief(input) {
      const key = snapshotKey(tenantId, input.slug)
      const existing = snapshots.get(key)
      if (!existing) throw new Error("ImportYeti profile not found")
      if (existing.fetchedAt !== input.expectedProfileFetchedAt) throw new Error("ImportYeti profile changed before sales brief persistence")
      const snapshot: ImportYetiCompanyProfileSnapshot = {
        ...existing,
        salesBrief: cloneSalesBrief(input.salesBrief),
        updatedAt: new Date().toISOString(),
      }
      snapshots.set(key, snapshot)
      return cloneSnapshot(snapshot)
    },
  }
}

function snapshotKey(tenantId: string, slug: string): string {
  return JSON.stringify([tenantId, slug])
}

function cloneInput(input: Omit<ImportYetiCompanyProfileSnapshot, "createdAt" | "updatedAt">): Omit<ImportYetiCompanyProfileSnapshot, "createdAt" | "updatedAt"> {
  return {
    ...input,
    profileData: cloneProfileData(input.profileData),
    ...(input.salesBrief ? { salesBrief: cloneSalesBrief(input.salesBrief) } : {}),
  }
}

export function assertSafeImportYetiProfileData(profileData: Record<string, SafeProviderValue>): void {
  assertSafeProviderValue(profileData)
}

function assertSafeProviderValue(value: SafeProviderValue): void {
  if (Array.isArray(value)) {
    for (const item of value) assertSafeProviderValue(item)
    return
  }
  if (value === null || typeof value !== "object") return

  for (const [key, nestedValue] of Object.entries(value)) {
    if (isForbiddenProviderKey(key)) throw new Error("Unsafe ImportYeti profile field")
    assertSafeProviderValue(nestedValue)
  }
}

function isForbiddenProviderKey(key: string): boolean {
  const normalized = key.toLowerCase().replace(/[^a-z0-9]/gu, "")
  return FORBIDDEN_PROVIDER_KEY_PATTERNS.some((pattern) => pattern.test(normalized))
}

export function cloneProfileData(profileData: Record<string, SafeProviderValue>): Record<string, SafeProviderValue> {
  return JSON.parse(JSON.stringify(profileData)) as Record<string, SafeProviderValue>
}

export function cloneSnapshot(snapshot: ImportYetiCompanyProfileSnapshot): ImportYetiCompanyProfileSnapshot {
  return {
    ...snapshot,
    profileData: cloneProfileData(snapshot.profileData),
    ...(snapshot.salesBrief ? { salesBrief: cloneSalesBrief(snapshot.salesBrief) } : {}),
  }
}

function cloneSalesBrief(salesBrief: ImportYetiSalesBrief): ImportYetiSalesBrief {
  return JSON.parse(JSON.stringify(salesBrief)) as ImportYetiSalesBrief
}
