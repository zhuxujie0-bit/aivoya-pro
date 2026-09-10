import { describe, expect, it, vi } from 'vitest'

import { createCampaign, startCampaign, updateCampaignSteps, type CampaignStepDto } from './client'

function okFetch() {
  return vi.fn<typeof fetch>(async () => new Response(JSON.stringify({ ok: true }), {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
  }))
}

describe('campaign client step channel contract', () => {
  it('sends each authored channel when creating a campaign', async () => {
    const fetch = okFetch()
    await createCampaign({
      name: '多渠道活动',
      channel: 'email',
      leadIds: ['lead-1'],
      steps: [
        { position: 0, dayOffset: 0, channel: 'email', subject: 'Hello', body: 'Email body' },
        { position: 1, dayOffset: 3, channel: 'linkedin', subject: '', body: 'Connect note' },
      ],
    }, { apiBaseUrl: 'https://aivoya.test', fetch })

    const init = fetch.mock.calls[0]![1]!
    expect(JSON.parse(String(init.body))).toMatchObject({
      steps: [{ channel: 'email' }, { channel: 'linkedin' }],
    })
  })

  it('keeps channel in the rhythm update payload', async () => {
    const fetch = okFetch()
    const steps: CampaignStepDto[] = [
      { id: 'step-1', position: 0, dayOffset: 0, channel: 'whatsapp', subject: '', body: 'Hello' },
    ]
    await updateCampaignSteps('campaign-1', steps, { apiBaseUrl: 'https://aivoya.test', fetch })

    const init = fetch.mock.calls[0]![1]!
    expect(JSON.parse(String(init.body))).toEqual({
      steps: [{ id: 'step-1', dayOffset: 0, channel: 'whatsapp', subject: '', body: 'Hello' }],
    })
  })

  it('uses the dedicated explicit start route', async () => {
    const fetch = okFetch()
    await startCampaign('campaign-1', { apiBaseUrl: 'https://aivoya.test', fetch })
    expect(fetch).toHaveBeenCalledWith('https://aivoya.test/api/v1/campaigns/campaign-1/start', expect.objectContaining({ method: 'POST' }))
  })
})
