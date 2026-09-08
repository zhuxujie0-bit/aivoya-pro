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
    steps: [
      { position: 0, dayOffset: 0, channel: 'email' as const, body: 'Fixture body' },
      { position: 1, dayOffset: 3, channel: 'linkedin' as const, body: 'Connect note' },
    ],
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
    await client.message.deleteMany()
    await client.conversation.deleteMany()
    await client.sendJob.deleteMany()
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
    expect(detail?.steps.map(step => ({ channel: step.channel, body: step.body }))).toEqual([
      { channel: 'email', body: 'Fixture body' },
      { channel: 'linkedin', body: 'Connect note' },
    ])
    expect(await client.campaignAudience.count({ where: { campaignId: campaign.id } })).toBe(1)
    expect(await client.sendJob.count()).toBe(0)
    expect(await client.message.count()).toBe(0)
  })

  it('materializes the first review with the first step channel instead of Campaign.channel', async () => {
    const campaign = await repository.createCampaign('tenant-a', {
      ...input,
      channel: 'email',
      steps: [
        { position: 0, dayOffset: 0, channel: 'linkedin', body: 'Connect note' },
        { position: 1, dayOffset: 3, channel: 'email', subject: 'Follow up', body: 'Email follow-up' },
      ],
    })

    await expect(repository.materializeReviews('tenant-a', campaign.id)).resolves.toMatchObject({ created: 1 })
    const conversation = await client.conversation.findFirst({ where: { campaignId: campaign.id } })
    expect(conversation).toMatchObject({ channel: 'linkedin' })
    const message = await client.message.findFirst({ where: { conversationId: conversation!.id } })
    expect(message).toMatchObject({ channel: 'linkedin' })

    const detail = await repository.getCampaign('tenant-a', campaign.id)
    await repository.updateCampaignSteps('tenant-a', campaign.id, [{
      id: detail!.steps[0]!.id,
      dayOffset: 0,
      channel: 'whatsapp',
      subject: '',
      body: 'WhatsApp note',
    }])
    await expect(repository.getReviewSendContext('tenant-a', message!.id)).resolves.toMatchObject({ channel: 'whatsapp' })
  })

  it('hydrates a due job with its persisted step channel', async () => {
    const campaign = await repository.createCampaign('tenant-a', input)
    const detail = await repository.getCampaign('tenant-a', campaign.id)
    const followup = detail!.steps[1]!
    await client.sendJob.create({
      data: {
        id: 'job-linkedin', tenantId: 'tenant-a', campaignId: campaign.id,
        leadId: 'lead-a', stepId: followup.id, scheduledAt: new Date('2026-09-08T00:00:00.000Z'),
      },
    })

    await expect(repository.listDueSendJobs('tenant-a', new Date('2026-09-09T00:00:00.000Z'), 10))
      .resolves.toMatchObject([{ id: 'job-linkedin', channel: 'linkedin' }])
  })
})
