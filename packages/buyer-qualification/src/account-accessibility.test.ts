import { describe, expect, it } from 'vitest'

import {
  AccountAccessibilityError,
  resolveAccountAccessibility,
} from './account-accessibility.js'

const EVAL_AT = '2026-08-07T00:00:00.000Z'

const ev = (id: string, overrides: Partial<{ tenantId: string; structured: boolean; observedAt: string; expiresAt?: string }> = {}) => ({
  id,
  tenantId: 'tenant-a',
  structured: true,
  confidence: 0.95,
  observedAt: '2026-08-01T00:00:00.000Z',
  ...overrides,
})

const baseInput = () => ({
  tenantId: 'tenant-a',
  companyId: 'company-a',
  evaluatedAt: EVAL_AT,
  evidence: [
    ev('identity-a'),
    ev('employment-a'),
    ev('role-a'),
    ev('decision-a'),
    ev('zero-bounce-a'),
    ev('whatsapp-a'),
    ev('linkedin-a'),
    ev('email-a'),
    ev('suppression-a'),
  ],
  contacts: [
    {
      id: 'contact-1',
      signals: {
        identity: [{
          value: true,
          evidenceRefs: ['identity-a'],
          reason: 'Verified contact identity',
          inferred: false,
        }],
        currentEmployment: [{
          value: true,
          evidenceRefs: ['employment-a'],
          reason: 'Current role',
          inferred: false,
        }],
        roleRelevance: [{
          value: true,
          evidenceRefs: ['role-a'],
          reason: 'Procurement role',
          inferred: false,
        }],
        decisionInfluence: [{
          value: true,
          evidenceRefs: ['role-a'],
          reason: 'Decision approval recorded',
          inferred: false,
        }],
        emailReachability: [{
          value: true,
          evidenceRefs: ['email-a'],
          reason: 'Contact email is technically reachable',
          inferred: false,
        }],
        zeroBounceVerification: [{
          value: true,
          evidenceRefs: ['zero-bounce-a'],
          reason: 'Email valid',
          inferred: false,
        }],
      },
    },
  ],
  channelCoverage: [
    {
      channel: 'EMAIL',
      reachability: [{
        value: true,
        evidenceRefs: ['email-a'],
        reason: 'Email is responsive',
      }],
      suppression: [{
        value: false,
        evidenceRefs: ['suppression-a'],
        reason: 'No known suppression',
      }],
    },
  ],
  approvedVendorFriction: {
    signals: {
      unsubscribe: [{
        value: false,
        evidenceRefs: ['suppression-a'],
        reason: 'No explicit unsubscribe',
      }],
      hardBounce: [{
        value: false,
        evidenceRefs: ['suppression-a'],
        reason: 'No bounce history',
      }],
    },
    suppressionHistory: [{
      key: 'channel:EMAIL',
      reason: 'No unsubscribe action found in active list',
    }],
  },
})

describe('account accessibility resolver', () => {
  it('resolves complete deterministic contact and channel signals', () => {
    const result = resolveAccountAccessibility(baseInput())

    expect(result.contacts).toHaveLength(1)
    expect(result.contacts[0]).toMatchObject({
      id: 'contact-1',
      identity: { state: 'OBSERVED', value: 1 },
      currentEmployment: { state: 'OBSERVED', value: 1 },
      roleRelevance: { state: 'OBSERVED', value: 1 },
      decisionInfluence: { state: 'OBSERVED', value: 1 },
      zeroBounceVerification: { state: 'OBSERVED', value: 1 },
    })
    expect(result.channelCoverage).toHaveLength(1)
    expect(result.channelCoverage[0]?.reachability.state).toBe('OBSERVED')
    expect(result.procurementAccessibility.procurementStakeholderDetected.state).toBe('INFERRED')
    expect(result.reachableRelevantContacts).toMatchObject({ state: 'INFERRED', value: 1 })
  })

  it('is deterministic despite input ordering', () => {
    const first = baseInput()
    const second = structuredClone(first)

    second.contacts = [...second.contacts].reverse()
    second.evidence = [...second.evidence].reverse()

    const firstResult = resolveAccountAccessibility(first)
    const secondResult = resolveAccountAccessibility(second)

    expect(secondResult.inputFingerprint).toBe(firstResult.inputFingerprint)
    expect(secondResult.procurementAccessibility.procurementContactCoverage).toEqual(
      firstResult.procurementAccessibility.procurementContactCoverage,
    )
  })

  it('rejects cross-tenant evidence and malformed tenant scopes', () => {
    const first = baseInput()
    first.evidence[0]!.tenantId = 'tenant-x'
    expect(() => resolveAccountAccessibility(first)).toThrow(AccountAccessibilityError)

    const second = baseInput()
    second.evidence = [ev('missing', { tenantId: 'tenant-a' }), ...second.evidence.slice(1)]
    second.contacts[0]!.signals.identity = [{
      value: true,
      evidenceRefs: ['missing'],
      reason: 'uses tenant-a evidence',
    }]
    const result = resolveAccountAccessibility(second)
    expect(result.contacts[0]?.identity.state).toBe('OBSERVED')
    expect(result.contacts[0]?.identity.evidenceIds).toContain('missing')
  })

  it('preserves stale evidence and reports stale warnings', () => {
    const stale = baseInput()
    stale.evidence = stale.evidence.map((item, index) => index === 0
      ? { ...item, expiresAt: '2026-08-06T00:00:00.000Z' }
      : item,
    )

    const result = resolveAccountAccessibility(stale)
    expect(result.contacts[0]?.identity.state).toBe('STALE')
    expect(result.warnings.join(' ')).toMatch(/stale/i)
  })

  it('returns UNKNOWN when no assertion exists rather than inferred false compliance', () => {
    const input = baseInput()
    delete input.approvedVendorFriction

    const result = resolveAccountAccessibility(input)
    expect(result.approvedVendorFriction.unsubscribe.state).toBe('UNKNOWN')
    expect(result.approvedVendorFriction.hardBounce.state).toBe('UNKNOWN')
  })

  it('keeps a contact with unknown reachability out of the known accessibility denominator', () => {
    const input = baseInput()
    delete input.contacts[0]!.signals.emailReachability

    const result = resolveAccountAccessibility(input)

    expect(result.reachableRelevantContacts.state).toBe('UNKNOWN')
    expect(result.reachableRelevantContacts.value).toBeUndefined()
  })

  it('represents accounts with no known contacts as UNKNOWN', () => {
    const input = baseInput()
    input.contacts = []

    const result = resolveAccountAccessibility(input)

    expect(result.contacts).toEqual([])
    expect(result.reachableRelevantContacts.state).toBe('UNKNOWN')
    expect(result.procurementAccessibility.procurementStakeholderDetected.state).toBe('UNKNOWN')
  })

  it('binds evidence metadata into the deterministic input fingerprint', () => {
    const first = baseInput()
    const second = structuredClone(first)
    second.evidence[0]!.confidence = 0.5

    expect(resolveAccountAccessibility(second).inputFingerprint).not.toBe(
      resolveAccountAccessibility(first).inputFingerprint,
    )
  })

  it('requires a known contact identity before counting the contact as reachable', () => {
    const input = baseInput()
    delete input.contacts[0]!.signals.identity

    const result = resolveAccountAccessibility(input)

    expect(result.contacts[0]?.identity.state).toBe('UNKNOWN')
    expect(result.reachableRelevantContacts.state).toBe('UNKNOWN')
  })

  it('rejects duplicate contact identities instead of double-counting accessibility', () => {
    const input = baseInput()
    input.contacts.push(structuredClone(input.contacts[0]!))

    expect(() => resolveAccountAccessibility(input)).toThrow(/duplicate contact/i)
  })

  it('preserves explicit assertion reasons and reports ignored stale evidence', () => {
    const input = baseInput()
    input.evidence.push(ev('identity-stale', { expiresAt: '2026-08-06T00:00:00.000Z' }))
    input.contacts[0]!.signals.identity.push({
      value: true,
      evidenceRefs: ['identity-stale'],
      reason: 'Stale directory identity match',
    })

    const result = resolveAccountAccessibility(input)

    expect(result.contacts[0]?.identity.explanation).toContain('Verified contact identity')
    expect(result.warnings).toContain('contact:identity: ignored_stale_evidence identity-stale')
  })

  it('keeps conflicting active assertions visible', () => {
    const input = baseInput()
    input.evidence.push(ev('identity-conflict'))
    input.contacts[0]!.signals.identity.push({
      value: false,
      evidenceRefs: ['identity-conflict'],
      reason: 'Provider reports a different person',
    })

    const result = resolveAccountAccessibility(input)

    expect(result.contacts[0]?.identity).toMatchObject({
      state: 'CONTRADICTED',
      contradiction: {
        evidenceIds: ['identity-a', 'identity-conflict'],
      },
    })
  })

  it('marks contact criteria not applicable when explicitly declared', () => {
    const input = baseInput()
    input.contacts[0]!.signals = {
      ...input.contacts[0]!.signals,
      freshness: [{
        value: true,
        evidenceRefs: [],
        reason: 'No freshness concept',
        notApplicable: true,
      }],
    }

    const result = resolveAccountAccessibility(input)
    expect(result.contacts[0]?.freshness.state).toBe('NOT_APPLICABLE')
  })

  it('keeps NOT_APPLICABLE and UNKNOWN distinct from CONFIRMED false', () => {
    const input = baseInput()
    input.contacts[0]!.signals.zeroBounceVerification = [
      {
        value: false,
        evidenceRefs: ['zero-bounce-a'],
        reason: 'Email hard bounce present',
      },
    ]

    const result = resolveAccountAccessibility(input)
    const unknownInput = baseInput()
    unknownInput.contacts[0]!.signals.zeroBounceVerification = []
    const unknownResult = resolveAccountAccessibility(unknownInput)

    expect(result.contacts[0]?.zeroBounceVerification.state).toBe('OBSERVED')
    expect(result.contacts[0]?.zeroBounceVerification.value).toBe(0)
    expect(unknownResult.contacts[0]?.zeroBounceVerification.state).toBe('UNKNOWN')
  })
})
