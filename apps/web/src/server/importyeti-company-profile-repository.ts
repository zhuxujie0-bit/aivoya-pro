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
  fetchedAt: string
  createdAt: string
  updatedAt: string
}

export interface ImportYetiCompanyProfileRepository {
  getBySlug(slug: string): Promise<ImportYetiCompanyProfileSnapshot | null>
  upsertSuccessfulSnapshot(input: Omit<ImportYetiCompanyProfileSnapshot, "createdAt" | "updatedAt">): Promise<ImportYetiCompanyProfileSnapshot>
}

export interface ImportYetiCompanyProfileRepositoryFactory {
  forTenant(tenantId: string): ImportYetiCompanyProfileRepository
}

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
  }
}

function snapshotKey(tenantId: string, slug: string): string {
  return JSON.stringify([tenantId, slug])
}

function cloneInput(input: Omit<ImportYetiCompanyProfileSnapshot, "createdAt" | "updatedAt">): Omit<ImportYetiCompanyProfileSnapshot, "createdAt" | "updatedAt"> {
  return { ...input, profileData: cloneProfileData(input.profileData) }
}

export function cloneProfileData(profileData: Record<string, SafeProviderValue>): Record<string, SafeProviderValue> {
  return JSON.parse(JSON.stringify(profileData)) as Record<string, SafeProviderValue>
}

export function cloneSnapshot(snapshot: ImportYetiCompanyProfileSnapshot): ImportYetiCompanyProfileSnapshot {
  return { ...snapshot, profileData: cloneProfileData(snapshot.profileData) }
}
