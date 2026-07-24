import { describe, expect, it } from 'vitest'
import { resolveResultListNextAction } from './result-list-actions'

describe('resolveResultListNextAction', () => {
  it('opens details before a buyer is saved to the lead pool', () => {
    expect(resolveResultListNextAction({
      companyName: 'Pacific Chassis Supply',
      isSavedToLeadPool: false,
      hasCampaignDraft: false,
      canCreateCampaignDraft: true,
    })).toMatchObject({
      kind: 'open_details',
      label: '详情',
      disabled: false,
    })
  })

  it('turns saved buyers into a direct campaign draft action', () => {
    expect(resolveResultListNextAction({
      companyName: 'Pacific Chassis Supply',
      isSavedToLeadPool: true,
      hasCampaignDraft: false,
      canCreateCampaignDraft: true,
    })).toMatchObject({
      kind: 'create_campaign_draft',
      label: '下一步：生成活动',
      disabled: false,
    })
  })

  it('stops repeat campaign creation after a draft exists', () => {
    expect(resolveResultListNextAction({
      companyName: 'Pacific Chassis Supply',
      isSavedToLeadPool: true,
      hasCampaignDraft: true,
      canCreateCampaignDraft: true,
    })).toMatchObject({
      kind: 'campaign_draft_created',
      label: '活动已创建',
      disabled: true,
    })
  })
})
