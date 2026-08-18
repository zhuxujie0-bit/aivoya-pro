import { describe, expect, it } from 'vitest'

import {
  crosscheckCitationsAgainstAttachments,
  crosscheckRecipientsAgainstApprovedScope,
  crosscheckScheduleAgainstQuietHours,
} from '../shouheng-crosscheck.js'

describe('Shouheng send crosschecks', () => {
  describe('schedule × quiet hours', () => {
    it('blocks a send planned inside the recipient-local quiet window', () => {
      const result = crosscheckScheduleAgainstQuietHours({
        sendAt: '2026-08-18T14:30:00.000Z',
        recipientTimeZone: 'Asia/Shanghai',
        quietHours: { start: '21:00', end: '07:00' },
      })
      expect(result.decision).toBe('BLOCK')
      expect(result.reason).toContain('22:30')
      expect(result.reason).toContain('Asia/Shanghai')
      expect(result.reason).toContain('21:00')
      expect(result.reason).toContain('07:00')
    })

    it('does not block a send outside the recipient-local quiet window', () => {
      const result = crosscheckScheduleAgainstQuietHours({
        sendAt: '2026-08-18T02:00:00.000Z',
        recipientTimeZone: 'Asia/Shanghai',
        quietHours: { start: '21:00', end: '07:00' },
      })
      expect(result.decision).toBe('ALLOW')
    })

    it('judges by the recipient time zone, not the sender time zone', () => {
      const result = crosscheckScheduleAgainstQuietHours({
        sendAt: '2026-08-18T14:30:00.000Z',
        recipientTimeZone: 'America/New_York',
        quietHours: { start: '21:00', end: '07:00' },
      })
      expect(result.decision).toBe('ALLOW')
    })

    it('blocks an empty or ambiguous quiet-hours window', () => {
      const result = crosscheckScheduleAgainstQuietHours({
        sendAt: '2026-08-18T02:00:00.000Z',
        recipientTimeZone: 'Asia/Shanghai',
        quietHours: { start: '07:00', end: '07:00' },
      })
      expect(result.decision).toBe('BLOCK')
    })
  })

  describe('recipients × approved audience scope', () => {
    it('blocks recipients outside the approved audience scope', () => {
      const result = crosscheckRecipientsAgainstApprovedScope({
        approved: { buyerIds: ['buyer-a'], contactIds: ['contact-a'] },
        recipients: { buyerIds: ['buyer-a', 'buyer-b'], contactIds: ['contact-a'] },
      })
      expect(result.decision).toBe('BLOCK')
      expect(result.reason).toContain('buyer-b')
    })

    it('does not block a recipient list that only shrinks the approved scope', () => {
      const result = crosscheckRecipientsAgainstApprovedScope({
        approved: { buyerIds: ['buyer-a', 'buyer-b'], contactIds: ['contact-a'] },
        recipients: { buyerIds: ['buyer-a'], contactIds: [] },
      })
      expect(result.decision).toBe('ALLOW')
    })

    it('blocks an empty actual recipient set', () => {
      const result = crosscheckRecipientsAgainstApprovedScope({
        approved: { buyerIds: ['buyer-a'], contactIds: ['contact-a'] },
        recipients: { buyerIds: [], contactIds: [] },
      })
      expect(result.decision).toBe('BLOCK')
    })
  })

  describe('citations × attachment conclusions', () => {
    it('blocks when the cited conclusion disagrees with the attached material', () => {
      const result = crosscheckCitationsAgainstAttachments({
        citations: [{ materialId: 'material-a', conclusion: 'delivery in 7 days' }],
        attachments: [{ materialId: 'material-a', conclusion: 'delivery in 30 days' }],
      })
      expect(result.decision).toBe('BLOCK')
      expect(result.reason).toContain('delivery in 7 days')
      expect(result.reason).toContain('delivery in 30 days')
    })

    it('blocks when the cited material is missing instead of passing by default', () => {
      const result = crosscheckCitationsAgainstAttachments({
        citations: [{ materialId: 'material-b', conclusion: 'delivery in 7 days' }],
        attachments: [{ materialId: 'material-a', conclusion: 'delivery in 7 days' }],
      })
      expect(result.decision).toBe('BLOCK')
      expect(result.reason).toContain('material-b')
    })

    it('does not block citations that exactly match the attached material conclusions', () => {
      const result = crosscheckCitationsAgainstAttachments({
        citations: [{ materialId: 'material-a', conclusion: 'delivery in 7 days' }],
        attachments: [{ materialId: 'material-a', conclusion: 'delivery in 7 days' }],
      })
      expect(result.decision).toBe('ALLOW')
    })

    it('blocks duplicate attachment material ids instead of letting the last one win', () => {
      const result = crosscheckCitationsAgainstAttachments({
        citations: [{ materialId: 'material-a', conclusion: 'delivery in 7 days' }],
        attachments: [
          { materialId: 'material-a', conclusion: 'delivery in 7 days' },
          { materialId: 'material-a', conclusion: 'delivery in 30 days' },
        ],
      })
      expect(result.decision).toBe('BLOCK')
      expect(result.reason).toContain('more than once')
    })
  })
})
