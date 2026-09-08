import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { PrismaClient } from '@prisma/client'
import { PrismaPg } from '@prisma/adapter-pg'
import { createCampaignRepository } from './campaign-prisma-repository'

const databaseUrl = process.env.AIVOYA_CX_TEST_DATABASE_URL
const suite = databaseUrl ? describe : describe.skip

suite('campaign creation persistence (isolated PostgreSQL schema)', () => {
  let client: PrismaClient
  let repository: ReturnType<typeof createCampaignRepository>
  const input = {
    name: 'CX creation fixture',
    leadIds: ['lead-a'],
    steps: [{ position: 0, dayOffset: 0, body: 'Fixture body' }],
  }

  beforeAll(() => {
    const url = new URL(databaseUrl!)
    const schema = url.searchParams.get('schema') ?? ''
    if (!['127.0.0.1', 'localhost', '::1'].includes(url.hostname) || !/^cx_creation_[a-z0-9_]+$/.test(schema)) {
      throw new Error('Campaign integration tests require a dedicated local cx_creation_ schema')
    }
    client = new PrismaClient({ adapter: new PrismaPg({ connectionString: url.toString() }, { schema }) })
    repository = createCampaignRepository(client)
  })

  beforeEach(async () => {
    await client.campaignAudience.deleteMany()
    await client.campaignStep.deleteMany()
    await client.campaign.deleteMany()
    await client.lead.deleteMany()
    await client.lead.createMany({ data: [
      { id: 'lead-a', tenantId: 'tenant-a', dedupKey: 'a', companyId: 'company-a', sourceIds: [], evidenceIds: [], scores: {} },
      { id: 'lead-b', tenantId: 'tenant-b', dedupKey: 'b', companyId: 'company-b', sourceIds: [], evidenceIds: [], scores: {} },
    ] })
  })

  afterAll(async () => { await client?.$disconnect() })

  it.each(['missing-lead', 'lead-b'])('rejects unavailable audience %s before leaving any campaign rows', async (leadId) => {
    await expect(repository.createCampaign('tenant-a', { ...input, leadIds: ['lead-a', leadId] })).rejects.toThrow()
    expect(await client.campaign.count()).toBe(0)
    expect(await client.campaignStep.count()).toBe(0)
    expect(await client.campaignAudience.count()).toBe(0)
  })

  it('rolls back the campaign if step persistence fails', async () => {
    await expect(repository.createCampaign('tenant-a', {
      ...input,
      steps: [{ position: 0, body: 'First' }, { position: 0, body: 'Duplicate position' }],
    })).rejects.toThrow()
    expect(await client.campaign.count()).toBe(0)
    expect(await client.campaignStep.count()).toBe(0)
    expect(await client.campaignAudience.count()).toBe(0)
  })

  it('persists a complete draft with unique audience and never creates send jobs', async () => {
    const campaign = await repository.createCampaign('tenant-a', { ...input, leadIds: ['lead-a', 'lead-a'] })
    const detail = await repository.getCampaign('tenant-a', campaign.id)
    expect(campaign.status).toBe('draft')
    expect(detail?.steps.map(step => step.body)).toEqual(['Fixture body'])
    expect(await client.campaignAudience.count({ where: { campaignId: campaign.id } })).toBe(1)
    expect(await client.sendJob.count()).toBe(0)
    expect(await client.message.count()).toBe(0)
  })
})
