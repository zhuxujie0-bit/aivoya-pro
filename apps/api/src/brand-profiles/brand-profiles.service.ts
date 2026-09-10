import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  InternalServerErrorException,
} from '@nestjs/common'
import {
  brandProfileResponseSchema,
  type BrandProfileResponse,
  type BrandProfileUpdateRequest,
} from '@aivoya/contracts'
import {
  BrandProfileStore,
  BrandProfileStoreError,
  type Prisma,
  withTenantTransaction,
} from '@aivoya/database'

import type { AuthContext } from '../auth/auth-context.js'

@Injectable()
export class BrandProfilesService {
  constructor(@Inject(BrandProfileStore) private readonly brands: BrandProfileStore) {}

  async get(auth: AuthContext, requestId: string): Promise<BrandProfileResponse | null> {
    const profile = await withTenantTransaction(this.context(auth, requestId), (tx) => this.brands.getCurrent(tx))
    return profile ? toResponse(profile) : null
  }

  async update(auth: AuthContext, requestId: string, input: BrandProfileUpdateRequest): Promise<BrandProfileResponse> {
    try {
      const result = await withTenantTransaction(this.context(auth, requestId), async (tx) => {
        const current = await this.brands.getCurrent(tx)
        return this.brands.revise(tx, {
          tenantId: auth.tenantId,
          actorId: auth.actorId,
          version: input.version,
          name: input.companyName,
          voice: input.signature,
          logoUrl: input.logoUrl,
          forbiddenClaims: current?.currentVersion.forbiddenClaims as Prisma.InputJsonValue ?? [],
          requiredDisclaimers: current?.currentVersion.requiredDisclaimers as Prisma.InputJsonValue ?? [],
          companyFacts: {
            nameEn: input.nameEn,
            site: input.site,
            business: input.business,
            address: input.address,
          },
        })
      })
      return toResponse(result)
    } catch (error) {
      if (error instanceof BrandProfileStoreError) {
        if (error.code === 'BRAND_PROFILE_INVALID') throw new BadRequestException({ code: error.code })
        throw new ConflictException({ code: error.code })
      }
      if (error instanceof Error) throw error
      throw new InternalServerErrorException()
    }
  }

  private context(auth: AuthContext, requestId: string) {
    return { tenantId: auth.tenantId, actorId: auth.actorId, requestId }
  }
}

type BrandProfileRow = Awaited<ReturnType<BrandProfileStore['getCurrent']>>

function toResponse(profile: Exclude<BrandProfileRow, null>): BrandProfileResponse {
  const facts = isRecord(profile.currentVersion.companyFacts) ? profile.currentVersion.companyFacts : {}
  return brandProfileResponseSchema.parse({
    id: profile.id,
    version: profile.version,
    companyName: profile.name,
    nameEn: stringFact(facts.nameEn),
    site: stringFact(facts.site),
    business: stringFact(facts.business),
    address: stringFact(facts.address),
    signature: profile.currentVersion.voice,
    logoUrl: profile.currentVersion.logoUrl ?? '',
  })
}

function isRecord(value: Prisma.JsonValue): value is Prisma.JsonObject {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function stringFact(value: Prisma.JsonValue | undefined): string {
  return typeof value === 'string' ? value : ''
}
