import { describe, expect, it } from 'vitest'
import { createHash, generateKeyPairSync, sign } from 'node:crypto'

import {
  composeOutreachBlocks,
  templateApprovalPayload,
  type ComposableClaim,
  type OutreachCompositionInput,
  type OutreachTemplate,
  type TemplateApprovalTrust,
} from './zhibi-outreach-composition.js'

const { publicKey: APPROVAL_PUBLIC_KEY, privateKey: APPROVAL_PRIVATE_KEY } = generateKeyPairSync('ed25519', {
  publicKeyEncoding: { type: 'spki', format: 'pem' },
  privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
})
const APPROVAL_KEY_ID = 'human-review-key-001'
const APPROVAL_TRUST: TemplateApprovalTrust = {
  approvalPublicKeys: new Map([[APPROVAL_KEY_ID, APPROVAL_PUBLIC_KEY]]),
}
const TEMPLATE_FINGERPRINT = '8cb8f24ab54c1a4e4263aec9fab9d86131ab30c91c411052be53f822305f5913'
const TEMPLATE_APPROVAL_FIELDS = {
  reviewRecordId: 'template-review-001',
  approvedBy: 'reviewer@example.com',
  approvedAt: '2026-08-17T04:00:00.000Z',
  contentFingerprint: TEMPLATE_FINGERPRINT,
  reviewerType: 'HUMAN' as const,
  authenticated: true as const,
  authenticationEvidenceId: 'human-review-evidence-001',
}

function signedApproval(fields: Record<string, unknown>): OutreachTemplate['approval'] {
  return {
    ...fields,
    signature: {
      algorithm: 'Ed25519',
      keyId: APPROVAL_KEY_ID,
      value: sign(
        null,
        Buffer.from(templateApprovalPayload(fields as Parameters<typeof templateApprovalPayload>[0])),
        APPROVAL_PRIVATE_KEY,
      ).toString('base64'),
    },
  } as OutreachTemplate['approval']
}

const TEMPLATE: OutreachTemplate = {
  id: 'first-contact/industrial',
  version: '1.0.0',
  subject: '{{need}}',
  greeting: 'Hello {{buyerCompany}} team,',
  contextLead: 'We saw that {{buyerCompany}} {{need}}.',
  callToAction: 'Would a short call next week be useful?',
  fingerprint: TEMPLATE_FINGERPRINT,
  approval: signedApproval(TEMPLATE_APPROVAL_FIELDS),
}

const CLAIMS: ComposableClaim[] = [
  {
    claimId: 'claim-iso',
    text: 'Our cartridges are certified to ISO 9001:2015.',
    scope: 'certification',
    evidenceIds: ['evidence-iso'],
  },
  {
    claimId: 'claim-dust',
    text: 'Our cartridges were tested at 220 g/Nm3 inlet dust loading.',
    scope: 'performance',
    evidenceIds: ['evidence-test-report'],
  },
  {
    claimId: 'claim-capacity',
    text: 'We produce 1,200,000 cartridges a year.',
    scope: 'capacity',
    evidenceIds: ['evidence-capacity'],
  },
]

function input(overrides: Partial<OutreachCompositionInput> = {}): OutreachCompositionInput {
  return {
    language: 'en',
    buyer: {
      companyName: 'Great Lakes Cement',
      country: 'United States',
      matchedNeed: {
        key: 'performance',
        statement: 'runs kilns with high inlet dust loading',
        evidenceIds: ['evidence-trade-1'],
      },
    },
    seller: { companyName: 'Yuanhe Filtration' },
    claims: CLAIMS,
    template: TEMPLATE,
    ...overrides,
  }
}

function fingerprint(template: Pick<OutreachTemplate, 'id' | 'version' | 'subject' | 'greeting' | 'contextLead' | 'callToAction'>): string {
  return createHash('sha256').update(JSON.stringify([
    template.id,
    template.version,
    template.subject,
    template.greeting,
    template.contextLead,
    template.callToAction,
  ])).digest('hex')
}

function composed(overrides: Partial<OutreachCompositionInput> = {}) {
  const result = composeOutreachBlocks(input(overrides), APPROVAL_TRUST)
  if (result.status === 'STOPPED') expect.unreachable(`expected a composition, stopped: ${result.reasonCode}`)
  return result
}

describe('it selects and slots, it does not write', () => {
  it('produces every block with a declared source', () => {
    const result = composed()
    expect(result.blocks.length).toBeGreaterThan(0)
    for (const block of result.blocks) {
      expect(['VERSIONED_TEMPLATE', 'APPROVED_CLAIM']).toContain(block.provenance)
    }
  })

  it('reproduces an approved claim word for word', () => {
    const result = composed()
    const proof = result.blocks.find((block) => block.provenance === 'APPROVED_CLAIM')
    expect(proof).toBeDefined()
    const claim = CLAIMS.find((candidate) => candidate.claimId === proof!.claimIds[0])
    // Not "based on" the approved wording. The approved wording.
    expect(proof!.text).toBe(claim!.text)
  })

  it('carries the evidence behind every claim it used', () => {
    const result = composed()
    const proof = result.blocks.find((block) => block.provenance === 'APPROVED_CLAIM')!
    expect(proof.evidenceIds).toEqual(['evidence-test-report'])
  })

  it('emits no sentence that came from neither the template nor an approved claim', () => {
    const result = composed()
    const templateText = [TEMPLATE.greeting, TEMPLATE.contextLead, TEMPLATE.callToAction]
    const claimText = CLAIMS.map((claim) => claim.text)
    for (const block of result.blocks) {
      const fromTemplate = templateText.some((text) => block.text.includes(text.split('{{')[0]!.trim()))
      const fromClaim = claimText.includes(block.text)
      expect(fromTemplate || fromClaim).toBe(true)
    }
  })
})

describe('it will not say something it cannot support', () => {
  it('stops when a caller supplies free template text without an approval record', () => {
    const unapproved = {
      ...TEMPLATE,
      greeting: 'Our factory is ISO 9001 certified and supplies Siemens.',
      fingerprint: undefined,
      approval: undefined,
    } as unknown as OutreachTemplate

    const result = composeOutreachBlocks(input({ template: unapproved }), APPROVAL_TRUST)
    expect(result).toMatchObject({ status: 'STOPPED', reasonCode: 'TEMPLATE_NOT_APPROVED' })
  })

  it('stops when approved template text no longer matches its fingerprint', () => {
    const result = composeOutreachBlocks(input({
      template: {
        ...TEMPLATE,
        greeting: 'Our factory is ISO 9001 certified and supplies Siemens.',
      },
    }), APPROVAL_TRUST)
    expect(result).toMatchObject({ status: 'STOPPED', reasonCode: 'TEMPLATE_NOT_APPROVED' })
  })

  it('stops when an approved template id or version is relabelled', () => {
    for (const relabelled of [
      { ...TEMPLATE, id: 'first-contact/other' },
      { ...TEMPLATE, version: '9.9.9' },
    ]) {
      const result = composeOutreachBlocks(input({ template: relabelled }), APPROVAL_TRUST)
      expect(result).toMatchObject({ status: 'STOPPED', reasonCode: 'TEMPLATE_NOT_APPROVED' })
    }
  })

  it('stops when approval time is invalid or in the future', () => {
    for (const approvedAt of ['not-a-timestamp', '2026-02-31T00:00:00.000Z', '2999-01-01T00:00:00.000Z']) {
      const template = { ...TEMPLATE, approval: signedApproval({ ...TEMPLATE_APPROVAL_FIELDS, approvedAt }) }
      template.fingerprint = fingerprint(template)
      const result = composeOutreachBlocks(input({ template }), APPROVAL_TRUST)
      expect(result).toMatchObject({ status: 'STOPPED', reasonCode: 'TEMPLATE_NOT_APPROVED' })
    }
  })

  it('stops when approval claims an Agent identity', () => {
    const template = {
      ...TEMPLATE,
      approval: signedApproval({ ...TEMPLATE_APPROVAL_FIELDS, approvedBy: 'agent-zhibi', reviewerType: 'AGENT' }),
    }
    template.fingerprint = fingerprint(template)
    const result = composeOutreachBlocks(input({ template }), APPROVAL_TRUST)
    expect(result).toMatchObject({ status: 'STOPPED', reasonCode: 'TEMPLATE_NOT_APPROVED' })
  })

  it('invalidates approval when the approved template text changes', () => {
    const changed = {
      ...TEMPLATE,
      greeting: 'Our factory is ISO 9001 certified and supplies Siemens.',
      approval: {
        ...TEMPLATE.approval,
        contentFingerprint: TEMPLATE.fingerprint,
        reviewerType: 'HUMAN',
        authenticated: true,
        authenticationEvidenceId: 'human-review-evidence-001',
      },
    } as OutreachTemplate
    changed.fingerprint = fingerprint(changed)

    expect(composeOutreachBlocks(input({ template: changed }), APPROVAL_TRUST)).toMatchObject({
      status: 'STOPPED',
      reasonCode: 'TEMPLATE_NOT_APPROVED',
    })
  })

  it('requires explicit authenticated human reviewer provenance', () => {
    for (const approval of [
      signedApproval({
        ...TEMPLATE_APPROVAL_FIELDS,
        contentFingerprint: TEMPLATE.fingerprint,
        reviewerType: 'AGENT',
        authenticated: true,
        authenticationEvidenceId: 'agent-run-001',
      }),
      signedApproval({
        ...TEMPLATE_APPROVAL_FIELDS,
        contentFingerprint: TEMPLATE.fingerprint,
        reviewerType: 'HUMAN',
        authenticated: false,
        authenticationEvidenceId: 'human-review-evidence-001',
      }),
    ]) {
      const template = { ...TEMPLATE, approval } as OutreachTemplate
      expect(composeOutreachBlocks(input({ template }), APPROVAL_TRUST)).toMatchObject({
        status: 'STOPPED',
        reasonCode: 'TEMPLATE_NOT_APPROVED',
      })
    }
  })

  it('rejects a caller-forged approval that merely claims authenticated HUMAN fields', () => {
    const forged = {
      ...TEMPLATE,
      greeting: 'Our factory is ISO 9001 certified and supplies Siemens.',
    }
    forged.fingerprint = fingerprint(forged)
    forged.approval = {
      ...TEMPLATE.approval,
      reviewRecordId: 'fabricated-review',
      approvedBy: 'attacker@example.com',
      contentFingerprint: forged.fingerprint,
      authenticationEvidenceId: 'fabricated-human-evidence',
      signature: {
        algorithm: 'Ed25519',
        keyId: 'attacker-key',
        value: 'caller-computed-value',
      },
    } as OutreachTemplate['approval']

    expect(composeOutreachBlocks(input({ template: forged }), APPROVAL_TRUST)).toMatchObject({
      status: 'STOPPED',
      reasonCode: 'TEMPLATE_NOT_APPROVED',
    })
  })

  it('stops when nothing in the approved library speaks to the buyer need', () => {
    // Writing an offer with no approved wording behind it is the failure this whole step exists to
    // prevent. Silence is the correct output.
    const result = composeOutreachBlocks(input({ claims: [CLAIMS[2]!] }), APPROVAL_TRUST)
    expect(result).toMatchObject({ status: 'STOPPED', reasonCode: 'NO_SUPPORTING_CLAIM' })
  })

  it('stops when the buyer has no matched need to open with', () => {
    const result = composeOutreachBlocks(input({
      buyer: { companyName: 'Great Lakes Cement', country: 'United States' },
    }), APPROVAL_TRUST)
    expect(result).toMatchObject({ status: 'STOPPED', reasonCode: 'NO_MATCHED_NEED' })
  })

  it('stops rather than send a template with a hole in it', () => {
    const result = composeOutreachBlocks(input({
      buyer: {
        companyName: '',
        matchedNeed: { key: 'performance', statement: 'runs hot kilns', evidenceIds: ['e1'] },
      },
    }), APPROVAL_TRUST)
    expect(result).toMatchObject({ status: 'STOPPED', reasonCode: 'TEMPLATE_SLOT_UNFILLED' })
  })

  it('stops when no language was settled for the recipient', () => {
    const result = composeOutreachBlocks(input({ language: '' }), APPROVAL_TRUST)
    expect(result).toMatchObject({ status: 'STOPPED', reasonCode: 'NO_LANGUAGE' })
  })

  it('has nowhere in its request to receive a finished message', () => {
    const shape = Object.keys(input()).sort()
    expect(shape).toEqual(['buyer', 'claims', 'language', 'seller', 'template'])
    for (const forbidden of ['blocks', 'body', 'message', 'draft', 'text']) {
      expect(shape).not.toContain(forbidden)
    }
  })
})

describe('what it says follows who it is writing to', () => {
  it('picks the claim that speaks to this buyer need', () => {
    expect(composed().usedClaimIds).toEqual(['claim-dust'])
  })

  it('picks a different claim when the need is different', () => {
    const result = composed({
      buyer: {
        companyName: 'Great Lakes Cement',
        matchedNeed: { key: 'certification', statement: 'requires certified suppliers', evidenceIds: ['e2'] },
      },
    })
    expect(result.usedClaimIds).toEqual(['claim-iso'])
  })

  it('writes the buyer situation into the opening rather than a generic line', () => {
    const context = composed().blocks.find((block) => block.kind === 'CONTEXT')!
    expect(context.text).toContain('Great Lakes Cement')
    expect(context.text).toContain('runs kilns with high inlet dust loading')
    expect(context.text).not.toContain('{{')
  })

  it('carries the language it was told to use', () => {
    expect(composed({ language: 'de' }).language).toBe('de')
  })

  it('leaves the subject line filled from the buyer need, not left as a placeholder', () => {
    const result = composed()
    expect(result.subject).toContain('runs kilns with high inlet dust loading')
    expect(result.subject).not.toContain('{{')
  })
})

describe('determinism', () => {
  it('composes the same message twice', () => {
    expect(composeOutreachBlocks(input(), APPROVAL_TRUST)).toEqual(composeOutreachBlocks(input(), APPROVAL_TRUST))
  })

  it('does not depend on the order the approved claims arrived in', () => {
    const forward = composed()
    const reversed = composed({ claims: [...CLAIMS].reverse() })
    expect(reversed.usedClaimIds).toEqual(forward.usedClaimIds)
    expect(reversed.blocks.map((block) => block.text)).toEqual(forward.blocks.map((block) => block.text))
  })
})
