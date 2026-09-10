import { describe, expect, it } from 'vitest'
import { countPendingCampaignReviews } from './useNotifications'

describe('countPendingCampaignReviews', () => {
  it('sums real pending Message counts instead of counting draft campaigns', () => {
    expect(countPendingCampaignReviews([
      { pendingReviewCount: 3 },
      { pendingReviewCount: 2 },
      { pendingReviewCount: 0 },
    ])).toBe(5)
  })
})
