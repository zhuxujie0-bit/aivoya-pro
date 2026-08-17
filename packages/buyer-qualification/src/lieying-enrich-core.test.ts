import { describe, expect, it } from 'vitest'

import {
  enrichBuyerContacts,
  type LieyingContactProviderResponse,
  type LieyingEnrichBuyerContactsInput,
} from './lieying-enrich-core.js'

const TENANT = '11111111-1111-4111-8111-111111111111'
const AS_OF = '2026-08-17T00:00:00.000Z'

function response(payload: unknown, providerId = 'census-contacts'): LieyingContactProviderResponse {
  return {
    providerId,
    payload,
    retrievedAt: '2026-08-16T00:00:00.000Z',
    sourceConfidence: 0.6,
  }
}

function inputFor(responses: readonly LieyingContactProviderResponse[], company: Partial<LieyingEnrichBuyerContactsInput['company']> = {}): LieyingEnrichBuyerContactsInput {
  return {
    tenantId: TENANT,
    enrichedAt: AS_OF,
    company: {
      candidateId: 'candidate-company:1',
      candidateFingerprint: 'c'.repeat(64),
      discoveryRunId: 'discovery-run:1',
      resolvedCompanyId: 'company-1',
      companyName: 'Acme HVAC Supply',
      domain: 'acme-hvac.example',
      ...company,
    },
    responses,
  }
}

describe('enrichBuyerContacts fake-tier core', () => {
  it('asserts a person only on a personal email at the company domain', () => {
    const decision = enrichBuyerContacts(inputFor([response({
      contacts: [
        { person_id: 'p-1', full_name: 'Dana Buyer', title: 'Purchasing Manager', email: 'dana.buyer@acme-hvac.example', phone: '+1-555-0100' },
        { person_id: 'p-2', full_name: 'Lee Sourcing', title: 'Supply Chain Analyst', company_domain: 'acme-hvac.example' },
      ],
    })]))
    expect(decision.status).toBe('COMPLETED')
    if (decision.status !== 'COMPLETED') return
    expect(decision.contacts).toHaveLength(1)
    expect(decision.contacts[0]).toMatchObject({
      identityState: 'ASSERTED',
      identityBasis: ['company_domain_email'],
      fullName: 'Dana Buyer',
      roleRelevance: 'HIGH',
    })
    expect(decision.contacts[0]!.channels).toEqual([
      { kind: 'email', value: 'dana.buyer@acme-hvac.example', verification: 'STRUCTURAL_DOMAIN_MATCH' },
      { kind: 'phone', value: '+1-555-0100', verification: 'PROVIDER_CLAIM' },
    ])
    expect(decision.possibleContacts).toHaveLength(1)
    expect(decision.possibleContacts[0]).toMatchObject({
      identityState: 'POSSIBLE',
      identityBasis: ['provider_claim_only'],
      fullName: 'Lee Sourcing',
      channels: [],
    })
    expect(decision.evidence).toHaveLength(2)
  })

  it('never merges two people who share a name but belong to different companies', () => {
    const decision = enrichBuyerContacts(inputFor([response({
      contacts: [
        { person_id: 'p-1', full_name: 'Dana Buyer', title: 'Purchasing Manager', email: 'dana.buyer@acme-hvac.example' },
        { person_id: 'p-2', full_name: 'Dana Buyer', title: 'Sales Director', email: 'dana.buyer@other-corp.example', company_domain: 'other-corp.example' },
      ],
    })]))
    expect(decision.status).toBe('COMPLETED')
    if (decision.status !== 'COMPLETED') return
    expect(decision.contacts).toHaveLength(1)
    expect(decision.contacts[0]!.fullName).toBe('Dana Buyer')
    expect(decision.contacts[0]!.channels[0]).toMatchObject({ value: 'dana.buyer@acme-hvac.example' })
    // The other Dana Buyer is not merged into the asserted contact and not kept as possible either:
    // a row bound to another company is not evidence about this one.
    expect(decision.possibleContacts).toHaveLength(0)
    expect(decision.excluded).toHaveLength(1)
    expect(decision.excluded[0]).toMatchObject({ reasonCode: 'OTHER_COMPANY_DOMAIN', fullName: 'Dana Buyer' })
  })

  it('does not turn a shared mailbox into a person, and stops when nothing is assertable', () => {
    const decision = enrichBuyerContacts(inputFor([response({
      contacts: [
        { person_id: 'p-1', full_name: 'Pat Sourcing', title: 'Sourcing Lead', email: 'info@acme-hvac.example', company_domain: 'acme-hvac.example' },
        { person_id: 'p-2', full_name: 'Sam Buyer', title: 'Buyer', profile_url: 'https://www.linkedin.com/in/sam-buyer-example', company_domain: 'acme-hvac.example' },
      ],
    })]))
    expect(decision.status).toBe('STOPPED')
    if (decision.status !== 'STOPPED') return
    expect(decision.reasonCode).toBe('INSUFFICIENT_OR_STALE_EVIDENCE')
    expect(decision.detail).toMatch(/shared mailbox/)
  })

  it('still reports every row verdict when the run stops, so a stop never stands in for a judgment', () => {
    const decision = enrichBuyerContacts(inputFor([response({
      contacts: [
        { person_id: 'p-1', full_name: 'Pat Sourcing', title: 'Sourcing Lead', email: 'info@acme-hvac.example' },
        { person_id: 'p-2', full_name: 'Sam Buyer', title: 'Buyer', profile_url: 'https://www.linkedin.com/in/sam-buyer-example' },
        { person_id: 'p-3', full_name: 'Rio Vendor', title: 'Sales', email: 'rio.vendor@other-corp.example' },
      ],
    })]))
    expect(decision.status).toBe('STOPPED')
    if (decision.status !== 'STOPPED') return
    // "this row is a possible contact" and "this row was dropped" have to stay distinguishable when
    // nothing was assertable; otherwise a hard-enough input set makes every verdict look identical.
    const byName = new Map(decision.possibleContacts.map((contact) => [contact.fullName, contact]))
    expect([...byName.keys()].sort()).toEqual(['Pat Sourcing', 'Sam Buyer'])
    expect(byName.get('Pat Sourcing')!.identityBasis).toEqual(['shared_mailbox_only'])
    expect(byName.get('Sam Buyer')!.identityBasis).toEqual(['provider_claim_only', 'profile_page_not_identity'])
    expect(decision.possibleContacts.every((contact) => contact.channels.length === 0)).toBe(true)
    expect(decision.excluded).toHaveLength(1)
    expect(decision.excluded[0]).toMatchObject({ fullName: 'Rio Vendor', reasonCode: 'OTHER_COMPANY_DOMAIN' })
  })

  it('judges a domain by what it proves, not by the field it arrives in', () => {
    const impersonating = 'acme-hvac.example.contractors.example'
    const asEmail = enrichBuyerContacts(inputFor([response({
      contacts: [{ person_id: 'p-1', full_name: 'Dana Buyer', email: `dana.buyer@${impersonating}` }],
    })]))
    const asEmployerField = enrichBuyerContacts(inputFor([response({
      contacts: [{ person_id: 'p-1', full_name: 'Dana Buyer', company_domain: impersonating }],
    })]))
    for (const decision of [asEmail, asEmployerField]) {
      expect(decision.status).toBe('STOPPED')
      if (decision.status !== 'STOPPED') return
      expect(decision.possibleContacts).toHaveLength(0)
      expect(decision.excluded).toHaveLength(1)
    }
  })

  it('does not let independent weak signals add up to a proof', () => {
    const decision = enrichBuyerContacts(inputFor([
      response({ contacts: [{ person_id: 'p-1', full_name: 'Dana Buyer', title: 'Purchasing Manager', company_name: 'Acme HVAC Supply', company_domain: 'acme-hvac.example' }] }),
      response({ contacts: [{ person_id: 'p-1', full_name: 'Dana Buyer', title: 'Purchasing Manager', profile_url: 'https://www.linkedin.com/in/dana-buyer-example' }] }, 'other-contacts'),
    ]))
    // Two providers, a matching employer name, a matching employer domain and a profile page still
    // describe the same kind of evidence. Independence raises confidence; it does not change what
    // any of these strings can prove.
    expect(decision.status).toBe('STOPPED')
    if (decision.status !== 'STOPPED') return
    expect(decision.possibleContacts).toHaveLength(2)
    expect(decision.possibleContacts.every((contact) => contact.identityState === 'POSSIBLE')).toBe(true)
  })

  it('grades the company anchor by the same rule as a row, and keeps the rows observable', () => {
    const decision = enrichBuyerContacts(inputFor([response({
      contacts: [{ person_id: 'p-1', full_name: 'Dana Buyer', title: 'Purchasing Manager', email: 'dana.buyer@gmail.com' }],
    })], { domain: 'gmail.com' }))
    // Matching a consumer mail host matches a stranger, so no proof standard exists to apply here.
    expect(decision.status).toBe('STOPPED')
    if (decision.status !== 'STOPPED') return
    expect(decision.detail).toMatch(/consumer mail host/)
    expect(decision.excluded).toHaveLength(1)
    expect(decision.excluded[0]!.reasonCode).toBe('NO_COMPANY_BINDING')
  })

  it('asserts on a mailbox that spells the person and refuses one that does not, role words aside', () => {
    const decision = enrichBuyerContacts(inputFor([response({
      contacts: [
        { person_id: 'p-1', full_name: 'Dana Buyer', title: 'Purchasing Manager', email: 'dbuyer@acme-hvac.example' },
        { person_id: 'p-2', full_name: 'Kim Procure', title: 'Category Manager', email: 'x7f2@acme-hvac.example' },
      ],
    })]))
    expect(decision.status).toBe('COMPLETED')
    if (decision.status !== 'COMPLETED') return
    expect(decision.contacts.map((contact) => contact.fullName)).toEqual(['Dana Buyer'])
    expect(decision.possibleContacts[0]).toMatchObject({ fullName: 'Kim Procure', identityBasis: ['shared_mailbox_only'] })
  })

  it('stops when the company identity is unresolved', () => {
    const decision = enrichBuyerContacts(inputFor([response({ contacts: [] })], { resolvedCompanyId: undefined }))
    expect(decision).toMatchObject({ status: 'STOPPED', reasonCode: 'UNRESOLVED_COMPANY_IDENTITY' })
  })

  it('stops when the company carries no domain to bind contacts to', () => {
    const decision = enrichBuyerContacts(inputFor([response({ contacts: [] })], { domain: undefined }))
    expect(decision).toMatchObject({ status: 'STOPPED', reasonCode: 'INSUFFICIENT_OR_STALE_EVIDENCE' })
  })

  it('treats plus-addressed shared mailboxes as shared', () => {
    const decision = enrichBuyerContacts(inputFor([response({
      contacts: [{ person_id: 'p-1', full_name: 'Pat Sourcing', email: 'sales+emea@acme-hvac.example' }],
    })]))
    expect(decision.status).toBe('STOPPED')
  })

  it('merges duplicate rows for the same mailbox and keeps conflicting titles as a warning', () => {
    const decision = enrichBuyerContacts(inputFor([
      response({ contacts: [{ person_id: 'p-1', full_name: 'Dana Buyer', title: 'Purchasing Manager', email: 'dana.buyer@acme-hvac.example' }] }),
      response({ contacts: [{ person_id: 'p-9', full_name: 'Dana Buyer', title: 'Procurement Lead', email: 'Dana.Buyer@acme-hvac.example' }] }, 'other-contacts'),
    ]))
    expect(decision.status).toBe('COMPLETED')
    if (decision.status !== 'COMPLETED') return
    expect(decision.contacts).toHaveLength(1)
    expect(decision.warnings).toHaveLength(1)
    expect(decision.warnings[0]).toMatch(/conflicting title/)
  })

  it('excludes rows that carry no person name at all', () => {
    const decision = enrichBuyerContacts(inputFor([response({
      contacts: [
        { person_id: 'p-1', full_name: 'Dana Buyer', email: 'dana.buyer@acme-hvac.example' },
        { person_id: 'p-2', email: 'someone@acme-hvac.example' },
      ],
    })]))
    expect(decision.status).toBe('COMPLETED')
    if (decision.status !== 'COMPLETED') return
    expect(decision.contacts).toHaveLength(1)
    expect(decision.excluded).toHaveLength(1)
    expect(decision.excluded[0]!.reasonCode).toBe('UNIDENTIFIABLE_PERSON')
  })

  it('ranks asserted contacts by role relevance, then id', () => {
    const decision = enrichBuyerContacts(inputFor([response({
      contacts: [
        { person_id: 'p-1', full_name: 'Reception Desk', title: 'Receptionist', email: 'r.desk@acme-hvac.example' },
        { person_id: 'p-2', full_name: 'Dana Buyer', title: 'Purchasing Manager', email: 'dana.buyer@acme-hvac.example' },
        { person_id: 'p-3', full_name: 'Eng Lead', title: 'Engineering Manager', email: 'eng.lead@acme-hvac.example' },
      ],
    })]))
    expect(decision.status).toBe('COMPLETED')
    if (decision.status !== 'COMPLETED') return
    expect(decision.contacts.map((contact) => contact.fullName)).toEqual(['Dana Buyer', 'Eng Lead', 'Reception Desk'])
  })

  it('is deterministic for the same input', () => {
    const input = inputFor([response({
      contacts: [
        { person_id: 'p-1', full_name: 'Dana Buyer', title: 'Purchasing Manager', email: 'dana.buyer@acme-hvac.example' },
        { person_id: 'p-2', full_name: 'Lee Sourcing', company_domain: 'acme-hvac.example' },
      ],
    })])
    expect(enrichBuyerContacts(input)).toEqual(enrichBuyerContacts(input))
  })
})
