import { describe, expect, it } from 'vitest'
import {
  SearchPlanSchema,
  TaskDraftSchema,
  executableDraftIssues,
} from './lead-search.js'

const UUID = {
  plan: '10000000-0000-4000-8000-000000000001',
  google: '10000000-0000-4000-8000-000000000002',
  maps: '10000000-0000-4000-8000-000000000003',
  lens: '10000000-0000-4000-8000-000000000004',
  localAsset: '10000000-0000-4000-8000-000000000005',
  upload: '10000000-0000-4000-8000-000000000006',
} as const

describe('guided lead-search contracts', () => {
  it('keeps recommendations unconfirmed for a one-term Chinese draft', () => {
    const draft = TaskDraftSchema.parse({
      originalInput: '汽车冲压件',
      companyRoles: [],
      exclusions: [],
      location: { mode: 'global' },
      targetCount: 50,
      channels: [],
      images: [],
      confirmedFields: [],
    })

    expect(executableDraftIssues(draft)).toEqual([
      'company_roles',
      'market',
      'target_count',
      'channels',
    ])
  })

  it('requires a city or coordinates before enabling map work', () => {
    const draft = TaskDraftSchema.parse({
      originalInput: '汽车冲压件',
      companyRoles: ['buyer'],
      exclusions: [],
      location: { mode: 'global' },
      targetCount: 50,
      channels: ['google_search', 'google_maps'],
      images: [],
      confirmedFields: ['company_roles', 'market', 'target_count', 'channels'],
    })

    expect(executableDraftIssues(draft)).toEqual(['map_location'])
  })

  it('rejects visual tasks that do not reference an attached plan image', () => {
    const parsed = SearchPlanSchema.safeParse({
      id: UUID.plan,
      originalInput: '汽车冲压件',
      translatedIntent: 'Find automotive stamping-part buyers',
      companyRoles: ['buyer'],
      exclusions: [],
      location: { mode: 'radius', country: 'Germany', city: 'Stuttgart', radiusKm: 50 },
      targetCount: 50,
      images: [{
        localAssetId: UUID.localAsset,
        uploadId: UUID.upload,
        sha256: 'a'.repeat(64),
        mimeType: 'image/webp',
        size: 1024,
      }],
      tasks: [{
        id: UUID.lens,
        surface: 'google_lens',
        englishQuery: 'automotive stamped component',
        resultLimit: 25,
        imageAssetIds: ['20000000-0000-4000-8000-000000000001'],
        enabled: true,
        status: 'draft',
      }],
    })

    expect(parsed.success).toBe(false)
    expect(parsed.error?.issues.some((issue) => issue.path.includes('imageAssetIds'))).toBe(true)
  })

  it('accepts a user-edited plan with one enabled query and disabled alternatives', () => {
    const plan = SearchPlanSchema.parse({
      id: UUID.plan,
      originalInput: '汽车冲压件',
      translatedIntent: 'Find automotive stamping-part buyers near Stuttgart',
      companyRoles: ['buyer'],
      exclusions: ['retailer'],
      location: {
        mode: 'radius',
        country: 'Germany',
        city: 'Stuttgart',
        center: { latitude: 48.7758, longitude: 9.1829 },
        radiusKm: 50,
      },
      targetCount: 50,
      images: [],
      tasks: [
        {
          id: UUID.google,
          surface: 'google_search',
          englishQuery: 'automotive stamping parts buyer',
          resultLimit: 50,
          imageAssetIds: [],
          enabled: true,
          status: 'draft',
        },
        {
          id: UUID.maps,
          surface: 'google_maps',
          englishQuery: 'automotive sheet metal company',
          resultLimit: 25,
          imageAssetIds: [],
          enabled: false,
          status: 'draft',
        },
      ],
    })

    expect(plan.tasks.filter((task) => task.enabled)).toHaveLength(1)
    expect(plan.location).toMatchObject({ mode: 'radius', radiusKm: 50 })
  })
})
