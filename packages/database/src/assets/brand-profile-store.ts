import type { Prisma } from '../generated/prisma/client.js'

export type BrandProfileStoreErrorCode =
  | 'BRAND_PROFILE_VERSION_CONFLICT'
  | 'BRAND_PROFILE_INVALID'

export class BrandProfileStoreError extends Error {
  constructor(readonly code: BrandProfileStoreErrorCode) {
    super(code)
    this.name = 'BrandProfileStoreError'
  }
}

export interface ReviseBrandProfileInput {
  readonly tenantId: string
  readonly actorId: string
  /** Zero creates the tenant's initial profile; later writes require the current resource version. */
  readonly version: number
  readonly name?: string
  readonly voice: string
  readonly logoUrl?: string | null
  readonly forbiddenClaims: Prisma.InputJsonValue
  readonly requiredDisclaimers: Prisma.InputJsonValue
  readonly companyFacts: Prisma.InputJsonValue
}

export class BrandProfileStore {
  async getCurrent(tx: Prisma.TransactionClient) {
    const profile = await tx.brandProfile.findFirst()
    if (!profile || profile.currentVersionNumber < 1) return null
    const currentVersion = await tx.brandProfileVersion.findUnique({
      where: { tenantId_profileId_versionNumber: {
        tenantId: profile.tenantId,
        profileId: profile.id,
        versionNumber: profile.currentVersionNumber,
      } },
    })
    if (!currentVersion) throw new BrandProfileStoreError('BRAND_PROFILE_INVALID')
    return { ...profile, currentVersion }
  }

  async revise(tx: Prisma.TransactionClient, input: ReviseBrandProfileInput) {
    validateBrandProfile(input)
    const [existing] = await tx.$queryRaw<Array<{
      id: string
      tenantId: string
      version: number
      currentVersionNumber: number
      name: string
    }>>`
      SELECT id, tenant_id AS "tenantId", version, current_version_number AS "currentVersionNumber", name
      FROM brand_profiles
      LIMIT 1
      FOR UPDATE
    `

    if (!existing) {
      if (input.version !== 0) throw new BrandProfileStoreError('BRAND_PROFILE_VERSION_CONFLICT')
      try {
        await tx.brandProfile.create({ data: {
          tenantId: input.tenantId,
          name: cleanRequired(input.name ?? 'Default'),
          currentVersionNumber: 1,
          createdById: input.actorId,
          updatedById: input.actorId,
          versions: { create: {
            versionNumber: 1,
            voice: input.voice.trim(),
            logoUrl: input.logoUrl?.trim() || null,
            forbiddenClaims: input.forbiddenClaims,
            requiredDisclaimers: input.requiredDisclaimers,
            companyFacts: input.companyFacts,
            createdById: input.actorId,
          } },
        } })
        return this.getCurrent(tx).then((result) => result ?? invalidProfile())
      } catch (error) {
        if (isUniqueViolation(error)) throw new BrandProfileStoreError('BRAND_PROFILE_VERSION_CONFLICT')
        throw error
      }
    }

    if (input.version !== existing.version) {
      throw new BrandProfileStoreError('BRAND_PROFILE_VERSION_CONFLICT')
    }
    const nextVersionNumber = existing.currentVersionNumber + 1
    await tx.brandProfileVersion.create({ data: {
      tenantId: existing.tenantId,
      profileId: existing.id,
      versionNumber: nextVersionNumber,
      voice: input.voice.trim(),
      logoUrl: input.logoUrl?.trim() || null,
      forbiddenClaims: input.forbiddenClaims,
      requiredDisclaimers: input.requiredDisclaimers,
      companyFacts: input.companyFacts,
      createdById: input.actorId,
    } })
    const update = await tx.brandProfile.updateMany({
      where: { id: existing.id, version: input.version },
      data: {
        ...(input.name === undefined ? {} : { name: cleanRequired(input.name) }),
        currentVersionNumber: nextVersionNumber,
        updatedById: input.actorId,
        version: { increment: 1 },
      },
    })
    if (update.count !== 1) throw new BrandProfileStoreError('BRAND_PROFILE_VERSION_CONFLICT')
    return this.getCurrent(tx).then((result) => result ?? invalidProfile())
  }
}

function validateBrandProfile(input: ReviseBrandProfileInput): void {
  if (!Number.isInteger(input.version) || input.version < 0 || !input.voice.trim()) {
    throw new BrandProfileStoreError('BRAND_PROFILE_INVALID')
  }
  if (input.name !== undefined) cleanRequired(input.name)
}

function cleanRequired(value: string): string {
  const cleaned = value.trim().replace(/\s+/gu, ' ')
  if (!cleaned) throw new BrandProfileStoreError('BRAND_PROFILE_INVALID')
  return cleaned
}

function invalidProfile(): never {
  throw new BrandProfileStoreError('BRAND_PROFILE_INVALID')
}

function isUniqueViolation(error: unknown): boolean {
  return typeof error === 'object' && error !== null && 'code' in error && error.code === 'P2002'
}
