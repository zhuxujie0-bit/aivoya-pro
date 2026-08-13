import { describe, expect, it } from "vitest"

import {
  resolveAcceptedEmailIdentity,
  type CompanyDomainIdentityMatch,
  type ContactIdentityMatch,
  type CreatedIdentity,
  type EmailIdentityResolutionRepository,
  type LinkedLeadIdentityMatch,
} from "./email-identity-resolution"

describe("accepted email identity resolution", () => {
  it("normalizes an exact Contact email before using linkage or domain evidence", async () => {
    const repository = fakeRepository({
      exactContacts: [{
        contactId: "contact-exact",
        companyId: "company-exact",
        leadIds: ["lead-exact"],
      }],
      linkedLeads: [{
        leadId: "lead-exact",
        contactId: "contact-exact",
        companyId: "company-exact",
        normalizedContactEmail: "buyer@example.com",
        verifiedDomains: ["example.com"],
      }],
    })

    await expect(resolveAcceptedEmailIdentity({
      tenantId: "tenant-a",
      conversationId: "conversation-a",
      senderEmail: " Buyer@Example.COM ",
      senderName: "Buyer",
    }, repository)).resolves.toMatchObject({
      status: "linked",
      basis: "exact_email",
      leadId: "lead-exact",
      contactId: "contact-exact",
      companyId: "company-exact",
    })

    expect(repository.calls.exactEmails).toEqual(["buyer@example.com"])
    expect(repository.calls.domainLookups).toEqual([])
    expect(repository.calls.creations).toEqual([])
    expect(repository.calls.links).toEqual([{
      tenantId: "tenant-a",
      conversationId: "conversation-a",
      leadId: "lead-exact",
    }])
  })

  it("reports duplicate exact-email Contacts as ambiguous without picking a winner", async () => {
    const repository = fakeRepository({
      exactContacts: [
        { contactId: "contact-a", companyId: "company-a", leadIds: ["lead-a"] },
        { contactId: "contact-b", companyId: "company-b", leadIds: ["lead-b"] },
      ],
    })

    const result = await resolveAcceptedEmailIdentity(identityInput(), repository)

    expect(result).toEqual({
      status: "ambiguous",
      reason: "duplicate_exact_email",
      normalizedEmail: "buyer@example.com",
      possibleMatches: [
        { basis: "exact_email", companyId: "company-a", contactId: "contact-a", leadId: "lead-a" },
        { basis: "exact_email", companyId: "company-b", contactId: "contact-b", leadId: "lead-b" },
      ],
    })
    expect(repository.calls.links).toEqual([])
    expect(repository.calls.creations).toEqual([])
    expect(repository.calls.ambiguous).toEqual([{
      tenantId: "tenant-a",
      conversationId: "conversation-a",
    }])
  })

  it("does not overwrite a different existing conversation or campaign identity", async () => {
    const repository = fakeRepository({
      exactContacts: [{
        contactId: "contact-email",
        companyId: "company-email",
        leadIds: ["lead-email"],
      }],
      linkConflict: "lead-thread",
    })

    const result = await resolveAcceptedEmailIdentity(identityInput(), repository)

    expect(result).toMatchObject({
      status: "ambiguous",
      reason: "conflicting_identity",
      possibleMatches: [
        { basis: "exact_email", leadId: "lead-email" },
        { basis: "existing_linkage", leadId: "lead-thread" },
      ],
    })
    expect(repository.calls.links).toEqual([{
      tenantId: "tenant-a",
      conversationId: "conversation-a",
      leadId: "lead-email",
    }])
    expect(repository.calls.creations).toEqual([])
  })

  it("reports internally conflicting Contact and Lead ownership instead of linking it", async () => {
    const repository = fakeRepository({
      exactContacts: [{
        contactId: "contact-conflict",
        companyId: "company-contact",
        leadIds: ["lead-conflict"],
        identityConflict: true,
      }],
    })

    await expect(resolveAcceptedEmailIdentity(identityInput(), repository)).resolves.toMatchObject({
      status: "ambiguous",
      reason: "conflicting_identity",
      possibleMatches: [{
        basis: "exact_email",
        contactId: "contact-conflict",
        leadId: "lead-conflict",
      }],
    })
    expect(repository.calls.links).toEqual([])
  })

  it("keeps exact-email precedence over unrelated recipients in a multi-recipient campaign", async () => {
    const repository = fakeRepository({
      exactContacts: [{
        contactId: "contact-exact",
        companyId: "company-exact",
        leadIds: ["lead-exact"],
      }],
      linkedLeads: [
        { leadId: "lead-other-a", contactId: "contact-other-a", companyId: "company-other-a", normalizedContactEmail: null, verifiedDomains: [], source: "campaign" },
        { leadId: "lead-other-b", contactId: "contact-other-b", companyId: "company-other-b", normalizedContactEmail: null, verifiedDomains: [], source: "campaign" },
      ],
    })

    await expect(resolveAcceptedEmailIdentity(identityInput(), repository)).resolves.toMatchObject({
      status: "linked",
      basis: "exact_email",
      leadId: "lead-exact",
    })
  })

  it("uses one compatible existing conversation or campaign Lead before a domain match", async () => {
    const repository = fakeRepository({
      linkedLeads: [{
        leadId: "lead-campaign",
        contactId: "contact-campaign",
        companyId: "company-campaign",
        normalizedContactEmail: "buyer@example.com",
        verifiedDomains: ["example.com"],
      }],
      domainMatches: [{
        companyId: "company-domain",
        verificationStatus: "verified",
      }],
    })

    const result = await resolveAcceptedEmailIdentity(identityInput(), repository)

    expect(result).toMatchObject({
      status: "linked",
      basis: "existing_linkage",
      leadId: "lead-campaign",
    })
    expect(repository.calls.domainLookups).toEqual([])
    expect(repository.calls.creations).toEqual([])
  })

  it("reports multiple linked Leads instead of selecting the first campaign recipient", async () => {
    const repository = fakeRepository({
      linkedLeads: [
        { leadId: "lead-a", contactId: "contact-a", companyId: "company-a", normalizedContactEmail: null, verifiedDomains: [] },
        { leadId: "lead-b", contactId: "contact-b", companyId: "company-b", normalizedContactEmail: null, verifiedDomains: [] },
      ],
    })

    await expect(resolveAcceptedEmailIdentity(identityInput(), repository)).resolves.toMatchObject({
      status: "ambiguous",
      reason: "multiple_linked_leads",
      possibleMatches: [
        { basis: "existing_linkage", leadId: "lead-a" },
        { basis: "existing_linkage", leadId: "lead-b" },
      ],
    })
    expect(repository.calls.links).toEqual([])
  })

  it("creates an unverified Contact and Lead inside one uniquely verified company domain", async () => {
    const repository = fakeRepository({
      domainMatches: [{
        companyId: "company-domain",
        verificationStatus: "verified",
      }],
      createdIdentity: {
        companyId: "company-domain",
        contactId: "contact-new",
        leadId: "lead-new",
      },
    })

    const result = await resolveAcceptedEmailIdentity({
      ...identityInput(),
      senderName: "Alice Buyer",
      companyHint: "Example Trading",
    }, repository)

    expect(result).toMatchObject({
      status: "linked",
      basis: "verified_domain",
      companyId: "company-domain",
      contactId: "contact-new",
      leadId: "lead-new",
    })
    expect(repository.calls.creations).toEqual([{
      kind: "company_contact",
      input: {
        tenantId: "tenant-a",
        companyId: "company-domain",
        normalizedEmail: "buyer@example.com",
        senderName: "Alice Buyer",
      },
    }])
  })

  it("reports multiple verified-domain companies and conflicting signature domains as ambiguity", async () => {
    const multiple = fakeRepository({
      domainMatches: [
        { companyId: "company-a", verificationStatus: "verified" },
        { companyId: "company-b", verificationStatus: "verified" },
      ],
    })
    const conflict = fakeRepository({
      domainMatches: [{ companyId: "company-a", verificationStatus: "verified" }],
    })

    await expect(resolveAcceptedEmailIdentity(identityInput(), multiple)).resolves.toMatchObject({
      status: "ambiguous",
      reason: "multiple_verified_domains",
      possibleMatches: [
        { basis: "verified_domain", companyId: "company-a" },
        { basis: "verified_domain", companyId: "company-b" },
      ],
    })
    await expect(resolveAcceptedEmailIdentity({
      ...identityInput(),
      signatureDomainHint: "different.example.net",
    }, conflict)).resolves.toEqual({
      status: "ambiguous",
      reason: "conflicting_identity",
      normalizedEmail: "buyer@example.com",
      possibleMatches: [],
    })
    expect(multiple.calls.creations).toEqual([])
    expect(conflict.calls.domainLookups).toEqual([])
    expect(conflict.calls.creations).toEqual([])
  })

  it("never uses a public mailbox domain as a company match key", async () => {
    const repository = fakeRepository({
      domainMatches: [{ companyId: "company-gmail", verificationStatus: "verified" }],
      createdIdentity: {
        companyId: "company-private-mailbox",
        contactId: "contact-gmail",
        leadId: "lead-gmail",
      },
    })

    const result = await resolveAcceptedEmailIdentity({
      ...identityInput(),
      senderEmail: "buyer@gmail.com",
    }, repository)

    expect(result).toMatchObject({
      status: "linked",
      basis: "created_unverified",
      leadId: "lead-gmail",
    })
    expect(repository.calls.domainLookups).toEqual([])
    expect(repository.calls.creations).toEqual([{
      kind: "unverified",
      input: {
        tenantId: "tenant-a",
        normalizedEmail: "buyer@gmail.com",
        normalizedDomain: "gmail.com",
        senderName: "Buyer",
        companyHint: undefined,
        publicMailboxDomain: true,
      },
    }])
  })

  it.each([
    "gmx.com",
    "mail.ru",
    "fastmail.com",
    "sina.com",
    "yeah.net",
  ])("keeps maintained public mailbox domain %s out of company matching", async (domain) => {
    const repository = fakeRepository({
      domainMatches: [{ companyId: `company-${domain}`, verificationStatus: "verified" }],
    })

    await expect(resolveAcceptedEmailIdentity({
      ...identityInput(),
      senderEmail: `buyer@${domain}`,
    }, repository)).resolves.toMatchObject({
      status: "linked",
      basis: "created_unverified",
    })
    expect(repository.calls.domainLookups).toEqual([])
    expect(repository.calls.creations).toContainEqual({
      kind: "unverified",
      input: expect.objectContaining({ publicMailboxDomain: true }),
    })
  })

  it("creates a deterministic unverified identity and treats signature hints only as enrichment", async () => {
    const repository = fakeRepository({
      createdIdentity: {
        companyId: "company-new",
        contactId: "contact-new",
        leadId: "lead-new",
      },
    })

    const result = await resolveAcceptedEmailIdentity({
      ...identityInput(),
      companyHint: "Example Signature Co.",
    }, repository)

    expect(result).toMatchObject({
      status: "linked",
      basis: "created_unverified",
      leadId: "lead-new",
    })
    expect(repository.calls.creations).toEqual([{
      kind: "unverified",
      input: {
        tenantId: "tenant-a",
        normalizedEmail: "buyer@example.com",
        normalizedDomain: "example.com",
        senderName: "Buyer",
        companyHint: "Example Signature Co.",
        publicMailboxDomain: false,
      },
    }])
  })
})

function identityInput() {
  return {
    tenantId: "tenant-a",
    conversationId: "conversation-a",
    senderEmail: "buyer@example.com",
    senderName: "Buyer",
  }
}

function fakeRepository(input: {
  exactContacts?: ContactIdentityMatch[]
  linkedLeads?: LinkedLeadIdentityMatch[]
  domainMatches?: CompanyDomainIdentityMatch[]
  createdIdentity?: CreatedIdentity
  linkConflict?: string
} = {}): EmailIdentityResolutionRepository & {
  calls: {
    exactEmails: string[]
    domainLookups: string[]
    creations: Array<{ kind: string; input: unknown }>
    links: unknown[]
    ambiguous: unknown[]
  }
} {
  const calls = {
    exactEmails: [] as string[],
    domainLookups: [] as string[],
    creations: [] as Array<{ kind: string; input: unknown }>,
    links: [] as unknown[],
    ambiguous: [] as unknown[],
  }
  const created = input.createdIdentity ?? {
    companyId: "company-created",
    contactId: "contact-created",
    leadId: "lead-created",
  }
  return {
    calls,
    async findExactEmailContacts({ normalizedEmail }) {
      calls.exactEmails.push(normalizedEmail)
      return input.exactContacts ?? []
    },
    async findLinkedLeads() {
      return input.linkedLeads ?? []
    },
    async findCompanyDomainMatches({ normalizedDomain }) {
      calls.domainLookups.push(normalizedDomain)
      return input.domainMatches ?? []
    },
    async ensureLeadForContact(value) {
      calls.creations.push({ kind: "contact_lead", input: value })
      return created
    },
    async createContactLeadForCompany(value) {
      calls.creations.push({ kind: "company_contact", input: value })
      return created
    },
    async createUnverifiedIdentity(value) {
      calls.creations.push({ kind: "unverified", input: value })
      return created
    },
    async linkConversation(value) {
      calls.links.push(value)
      return input.linkConflict
        ? { status: "conflict", existingLeadId: input.linkConflict }
        : { status: "linked" }
    },
    async markConversationAmbiguous(value) {
      calls.ambiguous.push(value)
    },
  }
}
