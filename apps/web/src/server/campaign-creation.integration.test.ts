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
    await client.contact.deleteMany()
    await client.company.deleteMany()
    await client.channelAccount.deleteMany()
    await client.company.createMany({ data: [
      { id: 'company-a', tenantId: 'tenant-a', dedupKey: 'company-a', name: 'Company A', normalizedName: 'company a', sourceIds: [] },
      { id: 'company-c', tenantId: 'tenant-a', dedupKey: 'company-c', name: 'Company C', normalizedName: 'company c', sourceIds: [] },
      { id: 'company-b', tenantId: 'tenant-b', dedupKey: 'company-b', name: 'Company B', normalizedName: 'company b', sourceIds: [] },
    ] })
    await client.contact.createMany({ data: [
      { id: 'contact-a', tenantId: 'tenant-a', dedupKey: 'contact-a', companyId: 'company-a', fullName: 'Ada Buyer', email: 'ada@example.com', sourceIds: [] },
      { id: 'contact-c', tenantId: 'tenant-a', dedupKey: 'contact-c', companyId: 'company-c', fullName: 'Cora Buyer', email: 'cora@example.com', sourceIds: [] },
    ] })
    await client.lead.createMany({ data: [
      { id: 'lead-a', tenantId: 'tenant-a', dedupKey: 'a', companyId: 'company-a', contactId: 'contact-a', sourceIds: [], evidenceIds: [], scores: {} },
      { id: 'lead-c', tenantId: 'tenant-a', dedupKey: 'c', companyId: 'company-c', contactId: 'contact-c', sourceIds: [], evidenceIds: [], scores: {} },
      { id: 'lead-b', tenantId: 'tenant-b', dedupKey: 'b', companyId: 'company-b', sourceIds: [], evidenceIds: [], scores: {} },
    ] })
    await client.channelAccount.create({ data: {
      id: 'sender-a', tenantId: 'tenant-a', provider: 'custom-smtp', email: 'sender@example.com', status: 'connected',
    } })
  })

  afterAll(async () => { await client?.$disconnect() })

  it.each(['missing-lead', 'lead-b'])('rejects unavailable audience %s before leaving any campaign rows', async (leadId) => {
    await expect(repository.createCampaign('tenant-a', { ...input, leadIds: ['lead-a', leadId] })).rejects.toThrow()
    expect(await client.campaign.count()).toBe(0)
    expect(await client.campaignStep.count()).toBe(0)
    expect(await client.campaignAudience.count()).toBe(0)
  })

  it.each([
    ['missing email', null, 'unknown'],
    ['malformed email', 'buyer.example.com', 'unknown'],
    ['explicitly undeliverable email', 'buyer@example.com', 'undeliverable'],
  ])('rejects an Email campaign recipient with %s before any write', async (_label, email, verificationStatus) => {
    await client.contact.update({ where: { id: 'contact-a' }, data: { email, verificationStatus } })
    await expect(repository.createCampaign('tenant-a', {
      ...input,
      steps: [{ position: 0, dayOffset: 0, channel: 'email', body: 'First' }],
    })).rejects.toThrow('没有有效邮箱')
    expect(await client.campaign.count()).toBe(0)
    expect(await client.campaignAudience.count()).toBe(0)
    expect(await client.campaignStep.count()).toBe(0)
  })

  it('allows a valid unverified Email recipient and a non-Email draft without an email', async () => {
    await client.contact.update({ where: { id: 'contact-a' }, data: { email: 'buyer@example.com', verificationStatus: 'unknown' } })
    await expect(repository.createCampaign('tenant-a', {
      ...input,
      steps: [{ position: 0, dayOffset: 0, channel: 'email', body: 'First' }],
    })).resolves.toMatchObject({ status: 'draft' })
    await client.contact.update({ where: { id: 'contact-c' }, data: { email: null, verificationStatus: 'unknown' } })
    await expect(repository.createCampaign('tenant-a', {
      ...input,
      name: 'LinkedIn only',
      leadIds: ['lead-c'],
      steps: [{ position: 0, dayOffset: 0, channel: 'linkedin', body: 'Connect' }],
    })).resolves.toMatchObject({ status: 'draft' })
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

  it('starts only after approval, anchors jobs at startedAt, and is idempotent', async () => {
    const campaign = await repository.createCampaign('tenant-a', {
      ...input,
      steps: [
        { position: 0, dayOffset: 0, channel: 'email', subject: 'Hello', body: 'First' },
        { position: 1, dayOffset: 3, channel: 'email', subject: 'Follow up', body: 'Second' },
      ],
    })
    await repository.materializeReviews('tenant-a', campaign.id)
    await repository.recordReviewMaterialization('tenant-a', campaign.id, { status: 'ready', errorCode: null })
    await expect(repository.startCampaign('tenant-a', campaign.id, new Date('2026-09-08T10:00:00.000Z')))
      .resolves.toMatchObject({ kind: 'blocked', blockers: expect.arrayContaining([expect.objectContaining({ code: 'pending_reviews' })]) })
    const review = await client.message.findFirstOrThrow({ where: { tenantId: 'tenant-a' } })
    await repository.approveReview('tenant-a', review.id)
    const startedAt = new Date('2026-09-08T10:00:00.000Z')
    await expect(repository.startCampaign('tenant-a', campaign.id, startedAt)).resolves.toMatchObject({ kind: 'started', scheduled: 2 })
    const jobs = await client.sendJob.findMany({ where: { campaignId: campaign.id }, orderBy: { scheduledAt: 'asc' } })
    expect(jobs.map((job) => job.scheduledAt.toISOString())).toEqual([
      '2026-09-08T10:00:00.000Z',
      '2026-09-11T10:00:00.000Z',
    ])
    await expect(repository.startCampaign('tenant-a', campaign.id, new Date('2026-09-09T00:00:00.000Z')))
      .resolves.toMatchObject({ kind: 'started', scheduled: 0, alreadyDone: 2 })
    expect(await client.sendJob.count({ where: { campaignId: campaign.id } })).toBe(2)
    await expect(repository.listCampaignReviews('tenant-a', campaign.id)).resolves.toMatchObject([{ status: 'pending' }])
    await repository.markSendJobSent('tenant-a', jobs[0]!.id, new Date('2026-09-08T10:01:00.000Z'))
    await expect(repository.listCampaignReviews('tenant-a', campaign.id)).resolves.toMatchObject([{ status: 'sent' }])
  })

  it('returns complete readiness blockers without mutating a legacy empty draft', async () => {
    await client.campaign.create({ data: { id: 'legacy-empty', tenantId: 'tenant-a', name: 'Legacy empty', status: 'draft' } })
    await expect(repository.startCampaign('tenant-a', 'legacy-empty', new Date('2026-09-08T10:00:00.000Z')))
      .resolves.toMatchObject({
        kind: 'blocked',
        blockers: expect.arrayContaining([
          expect.objectContaining({ code: 'empty_audience' }),
          expect.objectContaining({ code: 'empty_steps' }),
        ]),
      })
    expect(await client.campaign.findUniqueOrThrow({ where: { id: 'legacy-empty' } })).toMatchObject({ status: 'draft', startedAt: null })
    expect(await client.sendJob.count({ where: { campaignId: 'legacy-empty' } })).toBe(0)
  })

  it('does not let one approved recipient release another recipient', async () => {
    const campaign = await repository.createCampaign('tenant-a', {
      ...input,
      leadIds: ['lead-a', 'lead-c'],
      steps: [{ position: 0, dayOffset: 0, channel: 'email', body: 'First' }],
    })
    await repository.materializeReviews('tenant-a', campaign.id)
    await repository.recordReviewMaterialization('tenant-a', campaign.id, { status: 'ready', errorCode: null })
    const leadAConversation = await client.conversation.findFirstOrThrow({ where: { tenantId: 'tenant-a', campaignId: campaign.id, leadId: 'lead-a' } })
    const leadAReview = await client.message.findFirstOrThrow({ where: { tenantId: 'tenant-a', conversationId: leadAConversation.id } })
    await repository.approveReview('tenant-a', leadAReview.id)

    await expect(repository.startCampaign('tenant-a', campaign.id, new Date('2026-09-08T10:00:00.000Z')))
      .resolves.toMatchObject({
        kind: 'blocked',
        blockers: expect.arrayContaining([
          expect.objectContaining({ code: 'pending_reviews' }),
          expect.objectContaining({ code: 'unapproved_audience', leadIds: expect.arrayContaining(['lead-c']) }),
        ]),
      })
    expect(await client.sendJob.count({ where: { campaignId: campaign.id } })).toBe(0)
  })

  it('blocks unsupported channels, invalid recipients, and missing sender after approval', async () => {
    const campaign = await repository.createCampaign('tenant-a', {
      ...input,
      steps: [{ position: 0, dayOffset: 0, channel: 'linkedin', body: 'Connect' }],
    })
    await repository.materializeReviews('tenant-a', campaign.id)
    await repository.recordReviewMaterialization('tenant-a', campaign.id, { status: 'ready', errorCode: null })
    const review = await client.message.findFirstOrThrow({ where: { tenantId: 'tenant-a' } })
    await repository.approveReview('tenant-a', review.id)
    await client.contact.update({ where: { id: 'contact-a' }, data: { email: null } })
    await client.channelAccount.deleteMany({ where: { tenantId: 'tenant-a' } })

    await expect(repository.startCampaign('tenant-a', campaign.id, new Date('2026-09-08T10:00:00.000Z')))
      .resolves.toMatchObject({
        kind: 'blocked',
        blockers: expect.arrayContaining([
          expect.objectContaining({ code: 'unsupported_step_channel' }),
          expect.objectContaining({ code: 'invalid_recipient' }),
          expect.objectContaining({ code: 'sender_not_connected' }),
        ]),
      })
    expect(await client.sendJob.count({ where: { campaignId: campaign.id } })).toBe(0)
  })

  it('does not drain pending jobs after the campaign is paused', async () => {
    const campaign = await repository.createCampaign('tenant-a', {
      ...input,
      steps: [{ position: 0, dayOffset: 0, channel: 'email', body: 'First' }],
    })
    await repository.materializeReviews('tenant-a', campaign.id)
    await repository.recordReviewMaterialization('tenant-a', campaign.id, { status: 'ready', errorCode: null })
    const review = await client.message.findFirstOrThrow({ where: { tenantId: 'tenant-a' } })
    await repository.approveReview('tenant-a', review.id)
    await repository.startCampaign('tenant-a', campaign.id, new Date('2026-09-08T10:00:00.000Z'))
    await repository.updateStatus('tenant-a', campaign.id, 'paused')
    await expect(repository.listDueSendJobs('tenant-a', new Date('2026-09-09T00:00:00.000Z'), 10)).resolves.toEqual([])
  })

  it('persists an incomplete materialization and retry fills only the missing review', async () => {
    const campaign = await repository.createCampaign('tenant-a', {
      ...input,
      leadIds: ['lead-a', 'lead-c'],
      steps: [{ position: 0, dayOffset: 0, channel: 'email', body: 'First' }],
    })
    await client.lead.delete({ where: { id: 'lead-c' } })

    const first = await repository.materializeReviews('tenant-a', campaign.id)
    expect(first).toEqual({ created: 1, alreadyDone: 0, skipped: 1 })
    await repository.recordReviewMaterialization('tenant-a', campaign.id, { status: 'failed', errorCode: 'materialization_incomplete' })
    expect(await client.campaign.findUniqueOrThrow({ where: { id: campaign.id } })).toMatchObject({
      reviewMaterializationStatus: 'failed', reviewMaterializationError: 'materialization_incomplete', reviewMaterializationAttempts: 1,
    })

    await client.lead.create({ data: { id: 'lead-c', tenantId: 'tenant-a', dedupKey: 'c-retry', companyId: 'company-c', contactId: 'contact-c', sourceIds: [], evidenceIds: [], scores: {} } })
    const retry = await repository.materializeReviews('tenant-a', campaign.id)
    expect(retry).toEqual({ created: 1, alreadyDone: 1, skipped: 0 })
    await repository.recordReviewMaterialization('tenant-a', campaign.id, { status: 'ready', errorCode: null })

    expect(await client.message.count({ where: { tenantId: 'tenant-a' } })).toBe(2)
    expect(await client.sendJob.count({ where: { campaignId: campaign.id } })).toBe(0)
    expect(await client.campaign.findUniqueOrThrow({ where: { id: campaign.id } })).toMatchObject({
      reviewMaterializationStatus: 'ready', reviewMaterializationError: null, reviewMaterializationAttempts: 2,
    })
    await Promise.all([
      repository.materializeReviews('tenant-a', campaign.id),
      repository.materializeReviews('tenant-a', campaign.id),
    ])
    expect(await client.message.count({ where: { tenantId: 'tenant-a' } })).toBe(2)
    expect(await client.sendJob.count({ where: { campaignId: campaign.id } })).toBe(0)
  })
})
