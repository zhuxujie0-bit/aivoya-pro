import { describe, expect, it } from 'vitest'

import { accountAccessibilityResultSchema } from '../index.js'

const sampleSignal = {
  state: 'UNKNOWN' as const,
  value: undefined,
  evidenceIds: [],
  explanation: 'No direct structured signal available.',
  impact: 'MEDIUM' as const,
}

describe('account accessibility contracts', () => {
  it('defines a complete and parseable output schema', () => {
    const parsed = accountAccessibilityResultSchema.parse({
      modelVersion: 'account-accessibility/explicit-v1',
      modelFingerprint: 'a'.repeat(64),
      inputFingerprint: 'b'.repeat(64),
      tenantId: 'tenant-a',
      companyId: 'company-a',
      evaluatedAt: '2026-08-07T00:00:00.000Z',
      contacts: [{
        id: 'contact-a',
        identity: sampleSignal,
        currentEmployment: sampleSignal,
        roleRelevance: sampleSignal,
        seniority: sampleSignal,
        decisionInfluence: sampleSignal,
        emailReachability: sampleSignal,
        linkedinReachability: sampleSignal,
        whatsappReachability: sampleSignal,
        zeroBounceVerification: sampleSignal,
        freshness: sampleSignal,
      }],
      reachableRelevantContacts: sampleSignal,
      channelCoverage: [],
      procurementAccessibility: {
        procurementStakeholderDetected: sampleSignal,
        procurementContactCoverage: sampleSignal,
        channelBreadth: sampleSignal,
      },
      approvedVendorFriction: {
        unsubscribe: sampleSignal,
        hardBounce: sampleSignal,
        complaint: sampleSignal,
        manualSuppression: sampleSignal,
        channelBlock: sampleSignal,
        suppressionHistory: [],
      },
      incumbentLockIn: {
        incumbentDetected: sampleSignal,
        incumbentEvidenceFreshness: sampleSignal,
        incumbentSwitchingFriction: sampleSignal,
      },
      warnings: [],
    })

    expect(parsed.modelVersion).toBe('account-accessibility/explicit-v1')
    expect(parsed.contacts[0]?.contacta).toBeUndefined()
  })

  it('distinguishes UNKNOWN from confirmed false for explicit booleans', () => {
    expect(accountAccessibilityResultSchema.parse({
      modelVersion: 'account-accessibility/explicit-v1',
      modelFingerprint: 'a'.repeat(64),
      inputFingerprint: 'b'.repeat(64),
      tenantId: 'tenant-a',
      companyId: 'company-a',
      evaluatedAt: '2026-08-07T00:00:00.000Z',
      contacts: [{
        id: 'contact-a',
        identity: { state: 'UNKNOWN', explanation: 'No evidence', impact: 'MEDIUM', evidenceIds: [] },
        currentEmployment: { state: 'OBSERVED', value: 0, explanation: 'No record', impact: 'HIGH', evidenceIds: ['ev-no-current'] },
        roleRelevance: { state: 'UNKNOWN', explanation: 'No role data', impact: 'HIGH', evidenceIds: [] },
        seniority: { state: 'UNKNOWN', explanation: 'No seniority evidence', impact: 'MEDIUM', evidenceIds: [] },
        decisionInfluence: { state: 'UNKNOWN', explanation: 'No decision influence', impact: 'HIGH', evidenceIds: [] },
        emailReachability: { state: 'UNKNOWN', explanation: 'No channel signal', impact: 'MEDIUM', evidenceIds: [] },
        linkedinReachability: { state: 'UNKNOWN', explanation: 'No channel signal', impact: 'MEDIUM', evidenceIds: [] },
        whatsappReachability: { state: 'UNKNOWN', explanation: 'No channel signal', impact: 'MEDIUM', evidenceIds: [] },
        zeroBounceVerification: { state: 'UNKNOWN', explanation: 'No verification signal', impact: 'HIGH', evidenceIds: [] },
        freshness: { state: 'UNKNOWN', explanation: 'No freshness', impact: 'MEDIUM', evidenceIds: [] },
      }],
      reachableRelevantContacts: { state: 'UNKNOWN', explanation: 'No derived evidence', impact: 'HIGH', evidenceIds: [] },
      channelCoverage: [],
      procurementAccessibility: {
        procurementStakeholderDetected: { state: 'UNKNOWN', explanation: 'No stakeholders', impact: 'HIGH', evidenceIds: [] },
        procurementContactCoverage: { state: 'UNKNOWN', explanation: 'No contacts', impact: 'HIGH', evidenceIds: [] },
        channelBreadth: { state: 'UNKNOWN', explanation: 'No channels', impact: 'MEDIUM', evidenceIds: [] },
      },
      approvedVendorFriction: {
        unsubscribe: { state: 'UNKNOWN', explanation: 'No suppressions', impact: 'HIGH', evidenceIds: [] },
        hardBounce: { state: 'UNKNOWN', explanation: 'No suppressions', impact: 'HIGH', evidenceIds: [] },
        complaint: { state: 'UNKNOWN', explanation: 'No suppressions', impact: 'HIGH', evidenceIds: [] },
        manualSuppression: { state: 'UNKNOWN', explanation: 'No suppressions', impact: 'MEDIUM', evidenceIds: [] },
        channelBlock: { state: 'UNKNOWN', explanation: 'No suppressions', impact: 'MEDIUM', evidenceIds: [] },
        suppressionHistory: [],
      },
      incumbentLockIn: {
        incumbentDetected: { state: 'UNKNOWN', explanation: 'No incumbent evidence', impact: 'MEDIUM', evidenceIds: [] },
        incumbentEvidenceFreshness: { state: 'UNKNOWN', explanation: 'No incumbent evidence', impact: 'MEDIUM', evidenceIds: [] },
        incumbentSwitchingFriction: { state: 'UNKNOWN', explanation: 'No incumbent evidence', impact: 'HIGH', evidenceIds: [] },
      },
      warnings: [],
    })).toMatchObject({
      modelVersion: 'account-accessibility/explicit-v1',
      contacts: [{ id: 'contact-a' }],
    })
  })

  it('represents an account with no known contacts instead of rejecting sparse evidence', () => {
    const parsed = accountAccessibilityResultSchema.parse({
      modelVersion: 'account-accessibility/explicit-v1',
      modelFingerprint: 'a'.repeat(64),
      inputFingerprint: 'b'.repeat(64),
      tenantId: 'tenant-a',
      companyId: 'company-a',
      evaluatedAt: '2026-08-07T00:00:00.000Z',
      contacts: [],
      reachableRelevantContacts: sampleSignal,
      channelCoverage: [],
      procurementAccessibility: {
        procurementStakeholderDetected: sampleSignal,
        procurementContactCoverage: sampleSignal,
        channelBreadth: sampleSignal,
      },
      approvedVendorFriction: {
        unsubscribe: sampleSignal,
        hardBounce: sampleSignal,
        complaint: sampleSignal,
        manualSuppression: sampleSignal,
        channelBlock: sampleSignal,
        suppressionHistory: [],
      },
      incumbentLockIn: {
        incumbentDetected: sampleSignal,
        incumbentEvidenceFreshness: sampleSignal,
        incumbentSwitchingFriction: sampleSignal,
      },
      warnings: [],
    })

    expect(parsed.contacts).toEqual([])
    expect(parsed.reachableRelevantContacts.state).toBe('UNKNOWN')
  })

  it('requires a valid state/value pairing for observed or inferred facts', () => {
    const raw = {
      state: 'OBSERVED',
      explanation: 'No numeric value',
      impact: 'HIGH',
      evidenceIds: ['ev-a'],
    }
    expect(accountAccessibilityResultSchema.safeParse({
      modelVersion: 'account-accessibility/explicit-v1',
      modelFingerprint: 'a'.repeat(64),
      inputFingerprint: 'b'.repeat(64),
      tenantId: 'tenant-a',
      companyId: 'company-a',
      evaluatedAt: '2026-08-07T00:00:00.000Z',
      contacts: [{
        id: 'contact-a',
        identity: raw,
        currentEmployment: raw,
        roleRelevance: raw,
        seniority: raw,
        decisionInfluence: raw,
        emailReachability: raw,
        linkedinReachability: raw,
        whatsappReachability: raw,
        zeroBounceVerification: raw,
        freshness: raw,
      }],
      reachableRelevantContacts: raw,
      channelCoverage: [],
      procurementAccessibility: {
        procurementStakeholderDetected: raw,
        procurementContactCoverage: raw,
        channelBreadth: raw,
      },
      approvedVendorFriction: {
        unsubscribe: raw,
        hardBounce: raw,
        complaint: raw,
        manualSuppression: raw,
        channelBlock: raw,
        suppressionHistory: [],
      },
      incumbentLockIn: {
        incumbentDetected: raw,
        incumbentEvidenceFreshness: raw,
        incumbentSwitchingFriction: raw,
      },
      warnings: [],
    }).success).toBe(false)
  })
})
