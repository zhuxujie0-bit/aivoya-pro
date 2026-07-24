export type ResultListNextActionKind = 'open_details' | 'create_campaign_draft' | 'campaign_draft_created'

export interface ResultListNextActionState {
  kind: ResultListNextActionKind
  label: string
  ariaLabel: string
  disabled: boolean
}

export function resolveResultListNextAction(input: {
  companyName: string
  isSavedToLeadPool: boolean
  hasCampaignDraft: boolean
  canCreateCampaignDraft: boolean
}): ResultListNextActionState {
  if (input.hasCampaignDraft) {
    return {
      kind: 'campaign_draft_created',
      label: '活动已创建',
      ariaLabel: `${input.companyName} 活动草稿已创建`,
      disabled: true,
    }
  }

  if (input.isSavedToLeadPool) {
    return {
      kind: 'create_campaign_draft',
      label: '下一步：生成活动',
      ariaLabel: `为 ${input.companyName} 生成活动草稿`,
      disabled: !input.canCreateCampaignDraft,
    }
  }

  return {
    kind: 'open_details',
    label: '详情',
    ariaLabel: `查看 ${input.companyName} 买家详情`,
    disabled: false,
  }
}
