import { isPublicEmailDomain } from "./public-email-domains"

export interface ContactIdentityMatch {
  contactId: string
  companyId: string
  leadIds: string[]
  identityConflict?: boolean
}

export interface LinkedLeadIdentityMatch {
  leadId: string
  contactId: string | null
  companyId: string
  normalizedContactEmail: string | null
  verifiedDomains: string[]
  source?: "conversation" | "campaign"
  identityConflict?: boolean
}

export interface CompanyDomainIdentityMatch {
  companyId: string
  verificationStatus: string
}

export interface CreatedIdentity {
  companyId: string
  contactId: string
  leadId: string
}

export interface IdentityCreationConflict {
  status: "conflict"
  possibleMatches: PossibleIdentityMatch[]
}

export interface PossibleIdentityMatch {
  basis: "exact_email" | "existing_linkage" | "verified_domain" | "domain_claim"
  companyId?: string
  contactId?: string
  leadId?: string
}

export interface EmailIdentityResolutionRepository {
  runResolutionAtomically?<T>(
    operation: (repository: EmailIdentityResolutionRepository) => Promise<T>,
  ): Promise<T>
  findPersistedPossibleMatches?(input: {
    tenantId: string
    possibleMatches: PossibleIdentityMatch[]
  }): Promise<PossibleIdentityMatch[]>
  findExactEmailContacts(input: {
    tenantId: string
    normalizedEmail: string
  }): Promise<ContactIdentityMatch[]>
  findLinkedLeads(input: {
    tenantId: string
    conversationId: string
  }): Promise<LinkedLeadIdentityMatch[]>
  findCompanyDomainMatches(input: {
    tenantId: string
    normalizedDomain: string
  }): Promise<CompanyDomainIdentityMatch[]>
  ensureLeadForContact(input: {
    tenantId: string
    companyId: string
    contactId: string
    normalizedEmail: string
  }): Promise<CreatedIdentity | IdentityCreationConflict>
  createContactLeadForCompany(input: {
    tenantId: string
    companyId: string
    normalizedEmail: string
    senderName: string
  }): Promise<CreatedIdentity | IdentityCreationConflict>
  createUnverifiedIdentity(input: {
    tenantId: string
    normalizedEmail: string
    normalizedDomain: string
    senderName: string
    companyHint: string | undefined
    publicMailboxDomain: boolean
  }): Promise<CreatedIdentity | IdentityCreationConflict>
  linkConversation(input: {
    tenantId: string
    conversationId: string
    leadId: string
  }): Promise<{ status: "linked" } | { status: "conflict"; existingLeadId: string; rollbackRequired?: boolean }>
  markConversationAmbiguous(input: {
    tenantId: string
    conversationId: string
  }): Promise<void>
}

export interface ResolveAcceptedEmailIdentityInput {
  tenantId: string
  conversationId: string
  senderEmail: string
  senderName: string
  companyHint?: string
  signatureDomainHint?: string
}

export type EmailIdentityResolution =
  | {
      status: "linked"
      basis: "exact_email" | "existing_linkage" | "verified_domain" | "created_unverified"
      normalizedEmail: string
      companyId: string
      contactId: string
      leadId: string
    }
  | {
      status: "ambiguous"
      reason:
        | "invalid_sender_email"
        | "duplicate_exact_email"
        | "multiple_exact_leads"
        | "multiple_linked_leads"
        | "multiple_verified_domains"
        | "unverified_domain_claim"
        | "conflicting_identity"
      normalizedEmail: string
      possibleMatches: PossibleIdentityMatch[]
    }

export class IdentityMutationConflictError extends Error {
  readonly possibleMatches: PossibleIdentityMatch[]

  constructor(possibleMatches: PossibleIdentityMatch[]) {
    super("CRM identity mutation encountered conflicting stored identity")
    this.name = "IdentityMutationConflictError"
    this.possibleMatches = possibleMatches
  }
}

export class EmailIdentityRollbackError extends Error {
  readonly resolution: Extract<EmailIdentityResolution, { status: "ambiguous" }>

  constructor(resolution: Extract<EmailIdentityResolution, { status: "ambiguous" }>) {
    super("CRM identity resolution must roll back speculative mutations")
    this.name = "EmailIdentityRollbackError"
    this.resolution = resolution
  }
}

export async function resolveAcceptedEmailIdentity(
  input: ResolveAcceptedEmailIdentityInput,
  repository: EmailIdentityResolutionRepository,
): Promise<EmailIdentityResolution> {
  if (repository.runResolutionAtomically) {
    try {
      return await repository.runResolutionAtomically((transactionRepository) =>
        resolveAcceptedEmailIdentityCore(input, transactionRepository))
    } catch (error) {
      if (!(error instanceof EmailIdentityRollbackError)) throw error
      await repository.markConversationAmbiguous({
        tenantId: input.tenantId,
        conversationId: input.conversationId,
      })
      return validateRollbackAmbiguity(input.tenantId, error.resolution, repository)
    }
  }
  return resolveAcceptedEmailIdentityCore(input, repository)
}

async function resolveAcceptedEmailIdentityCore(
  input: ResolveAcceptedEmailIdentityInput,
  repository: EmailIdentityResolutionRepository,
): Promise<EmailIdentityResolution> {
  const normalizedEmail = normalizeIdentityEmail(input.senderEmail)
  const normalizedDomain = emailDomain(normalizedEmail)
  if (!normalizedEmail || !normalizedDomain) {
    return ambiguous(input, repository, normalizedEmail, "invalid_sender_email", [])
  }

  const exactContacts = await repository.findExactEmailContacts({
    tenantId: input.tenantId,
    normalizedEmail,
  })
  if (exactContacts.length > 1) {
    return ambiguous(
      input,
      repository,
      normalizedEmail,
      "duplicate_exact_email",
      exactContacts.flatMap(exactContactPossibilities),
    )
  }

  const linkedLeads = uniqueLinkedLeads(await repository.findLinkedLeads({
    tenantId: input.tenantId,
    conversationId: input.conversationId,
  }))
  if (linkedLeads.some((candidate) => candidate.identityConflict)) {
    return ambiguous(
      input,
      repository,
      normalizedEmail,
      "conflicting_identity",
      linkedLeads.map(linkedPossibility),
    )
  }

  if (exactContacts.length === 1) {
    const exact = exactContacts[0]
    if (exact.identityConflict) {
      return ambiguous(
        input,
        repository,
        normalizedEmail,
        "conflicting_identity",
        exactContactPossibilities(exact),
      )
    }
    if (exact.leadIds.length > 1) {
      return ambiguous(
        input,
        repository,
        normalizedEmail,
        "multiple_exact_leads",
        exactContactPossibilities(exact),
      )
    }
    const conversationLinks = linkedLeads.filter((candidate) => candidate.source !== "campaign")
    const linkedConflicts = conversationLinks.filter((candidate) =>
      candidate.contactId !== exact.contactId || candidate.companyId !== exact.companyId)
    if (linkedConflicts.length || conversationLinks.length > 1) {
      return ambiguous(
        input,
        repository,
        normalizedEmail,
        "conflicting_identity",
        [
          ...exactContactPossibilities(exact),
          ...conversationLinks.map(linkedPossibility),
        ],
      )
    }
    const identity = exact.leadIds.length === 1
      ? {
          companyId: exact.companyId,
          contactId: exact.contactId,
          leadId: exact.leadIds[0],
        }
      : conversationLinks.length === 1
        ? {
            companyId: exact.companyId,
            contactId: exact.contactId,
            leadId: conversationLinks[0].leadId,
          }
        : await createdIdentity(input, repository, normalizedEmail, () => repository.ensureLeadForContact({
            tenantId: input.tenantId,
            companyId: exact.companyId,
            contactId: exact.contactId,
            normalizedEmail,
          }))
    if ("status" in identity) return identity
    return linkResolved(input, repository, normalizedEmail, "exact_email", identity)
  }

  if (linkedLeads.length > 1) {
    return ambiguous(
      input,
      repository,
      normalizedEmail,
      "multiple_linked_leads",
      linkedLeads.map(linkedPossibility),
    )
  }
  if (linkedLeads.length === 1) {
    const linked = linkedLeads[0]
    const contactConflict = linked.identityConflict || (linked.normalizedContactEmail !== null
      && normalizeIdentityEmail(linked.normalizedContactEmail) !== normalizedEmail
    )
    const domainConflict = !isPublicEmailDomain(normalizedDomain)
      && linked.verifiedDomains.length > 0
      && !linked.verifiedDomains.map(normalizeIdentityDomain).includes(normalizedDomain)
    if (contactConflict || domainConflict) {
      return ambiguous(
        input,
        repository,
        normalizedEmail,
        "conflicting_identity",
        [linkedPossibility(linked)],
      )
    }
    if (!linked.contactId) {
      return ambiguous(
        input,
        repository,
        normalizedEmail,
        "conflicting_identity",
        [linkedPossibility(linked)],
      )
    }
    return linkResolved(input, repository, normalizedEmail, "existing_linkage", {
      companyId: linked.companyId,
      contactId: linked.contactId,
      leadId: linked.leadId,
    })
  }

  const signatureDomain = normalizeIdentityDomain(input.signatureDomainHint ?? "")
  if (signatureDomain && signatureDomain !== normalizedDomain) {
    return ambiguous(input, repository, normalizedEmail, "conflicting_identity", [])
  }

  const publicMailboxDomain = isPublicEmailDomain(normalizedDomain)
  if (!publicMailboxDomain) {
    const domainMatches = uniqueDomainMatches(await repository.findCompanyDomainMatches({
      tenantId: input.tenantId,
      normalizedDomain,
    }))
    const ownershipConflicts = domainMatches.filter((match) => match.verificationStatus === "conflict")
    if (ownershipConflicts.length > 0) {
      return ambiguous(
        input,
        repository,
        normalizedEmail,
        "conflicting_identity",
        ownershipConflicts.map((match) => ({
          basis: "domain_claim",
          companyId: match.companyId,
        })),
      )
    }
    const verified = domainMatches.filter((match) => match.verificationStatus === "verified")
    if (verified.length > 1) {
      return ambiguous(
        input,
        repository,
        normalizedEmail,
        "multiple_verified_domains",
        verified.map(domainPossibility),
      )
    }
    if (verified.length === 1 && domainMatches.some((match) => match.companyId !== verified[0].companyId)) {
      return ambiguous(
        input,
        repository,
        normalizedEmail,
        "conflicting_identity",
        domainMatches.map((match) => ({
          basis: match.verificationStatus === "verified" ? "verified_domain" : "domain_claim",
          companyId: match.companyId,
        })),
      )
    }
    if (verified.length === 1) {
      const identity = await createdIdentity(input, repository, normalizedEmail, () => repository.createContactLeadForCompany({
        tenantId: input.tenantId,
        companyId: verified[0].companyId,
        normalizedEmail,
        senderName: normalizedSenderName(input.senderName, normalizedEmail),
      }))
      if ("status" in identity) return identity
      return linkResolved(input, repository, normalizedEmail, "verified_domain", identity)
    }
    if (domainMatches.length > 0) {
      return ambiguous(
        input,
        repository,
        normalizedEmail,
        "unverified_domain_claim",
        domainMatches.map((match) => ({
          basis: "domain_claim",
          companyId: match.companyId,
        })),
      )
    }
  }

  const identity = await createdIdentity(input, repository, normalizedEmail, () => repository.createUnverifiedIdentity({
    tenantId: input.tenantId,
    normalizedEmail,
    normalizedDomain,
    senderName: normalizedSenderName(input.senderName, normalizedEmail),
    companyHint: normalizedHint(input.companyHint),
    publicMailboxDomain,
  }))
  if ("status" in identity) return identity
  return linkResolved(input, repository, normalizedEmail, "created_unverified", identity)
}

export function normalizeIdentityEmail(value: string): string {
  const normalized = value.trim().toLowerCase()
  const at = normalized.indexOf("@")
  if (at <= 0 || at !== normalized.lastIndexOf("@") || at === normalized.length - 1) return ""
  if (/\s/.test(normalized)) return ""
  return normalized
}

export function normalizeIdentityDomain(value: string): string {
  const normalized = value.trim().toLowerCase()
    .replace(/^mailto:/, "")
    .replace(/^[a-z][a-z0-9+.-]*:\/\//, "")
    .split(/[/?#]/, 1)[0]
    .replace(/^www\./, "")
    .replace(/^\.+|\.+$/g, "")
  return normalized.includes("@") ? emailDomain(normalizeIdentityEmail(normalized)) : normalized
}

function emailDomain(normalizedEmail: string): string {
  return normalizedEmail.split("@")[1] ?? ""
}

function normalizedSenderName(senderName: string, normalizedEmail: string): string {
  return senderName.trim().replace(/\s+/g, " ") || normalizedEmail.split("@")[0]
}

function normalizedHint(value: string | undefined): string | undefined {
  const normalized = value?.trim().replace(/\s+/g, " ")
  return normalized || undefined
}

function exactContactPossibilities(match: ContactIdentityMatch): PossibleIdentityMatch[] {
  return match.leadIds.length
    ? match.leadIds.map((leadId) => ({
        basis: "exact_email",
        companyId: match.companyId,
        contactId: match.contactId,
        leadId,
      }))
    : [{
        basis: "exact_email",
        companyId: match.companyId,
        contactId: match.contactId,
      }]
}

function linkedPossibility(match: LinkedLeadIdentityMatch): PossibleIdentityMatch {
  return {
    basis: "existing_linkage",
    ...(match.companyId ? { companyId: match.companyId } : {}),
    ...(match.contactId ? { contactId: match.contactId } : {}),
    leadId: match.leadId,
  }
}

function domainPossibility(match: CompanyDomainIdentityMatch): PossibleIdentityMatch {
  return {
    basis: "verified_domain",
    companyId: match.companyId,
  }
}

function uniqueLinkedLeads(matches: LinkedLeadIdentityMatch[]): LinkedLeadIdentityMatch[] {
  const byLead = new Map<string, LinkedLeadIdentityMatch>()
  for (const match of matches) if (!byLead.has(match.leadId)) byLead.set(match.leadId, match)
  return Array.from(byLead.values())
}

function uniqueDomainMatches(matches: CompanyDomainIdentityMatch[]): CompanyDomainIdentityMatch[] {
  const byCompany = new Map<string, CompanyDomainIdentityMatch>()
  for (const match of matches) {
    const current = byCompany.get(match.companyId)
    if (!current || match.verificationStatus === "verified") byCompany.set(match.companyId, match)
  }
  return Array.from(byCompany.values())
}

async function linkResolved(
  input: ResolveAcceptedEmailIdentityInput,
  repository: EmailIdentityResolutionRepository,
  normalizedEmail: string,
  basis: Extract<EmailIdentityResolution, { status: "linked" }>["basis"],
  identity: CreatedIdentity,
): Promise<EmailIdentityResolution> {
  const linked = await repository.linkConversation({
    tenantId: input.tenantId,
    conversationId: input.conversationId,
    leadId: identity.leadId,
  })
  if (linked.status === "conflict") {
    const resolution = ambiguousResolution(normalizedEmail, "conflicting_identity", [
      {
        basis: basis === "existing_linkage" ? "existing_linkage" : basis === "verified_domain" ? "verified_domain" : "exact_email",
        companyId: identity.companyId,
        contactId: identity.contactId,
        leadId: identity.leadId,
      },
      {
        basis: "existing_linkage",
        leadId: linked.existingLeadId,
      },
    ])
    if (linked.rollbackRequired) {
      throw new EmailIdentityRollbackError(resolution)
    }
    await repository.markConversationAmbiguous({
      tenantId: input.tenantId,
      conversationId: input.conversationId,
    })
    return resolution
  }
  return {
    status: "linked",
    basis,
    normalizedEmail,
    ...identity,
  }
}

async function ambiguous(
  input: ResolveAcceptedEmailIdentityInput,
  repository: EmailIdentityResolutionRepository,
  normalizedEmail: string,
  reason: Extract<EmailIdentityResolution, { status: "ambiguous" }>["reason"],
  possibleMatches: PossibleIdentityMatch[],
): Promise<Extract<EmailIdentityResolution, { status: "ambiguous" }>> {
  await repository.markConversationAmbiguous({
    tenantId: input.tenantId,
    conversationId: input.conversationId,
  })
  return ambiguousResolution(normalizedEmail, reason, possibleMatches)
}

function ambiguousResolution(
  normalizedEmail: string,
  reason: Extract<EmailIdentityResolution, { status: "ambiguous" }>["reason"],
  possibleMatches: PossibleIdentityMatch[],
): Extract<EmailIdentityResolution, { status: "ambiguous" }> {
  return {
    status: "ambiguous",
    reason,
    normalizedEmail,
    possibleMatches,
  }
}

async function createdIdentity(
  input: ResolveAcceptedEmailIdentityInput,
  repository: EmailIdentityResolutionRepository,
  normalizedEmail: string,
  operation: () => Promise<CreatedIdentity | IdentityCreationConflict>,
): Promise<CreatedIdentity | Extract<EmailIdentityResolution, { status: "ambiguous" }>> {
  let identity: CreatedIdentity | IdentityCreationConflict
  try {
    identity = await operation()
  } catch (error) {
    if (!(error instanceof IdentityMutationConflictError)) throw error
    throw new EmailIdentityRollbackError(ambiguousResolution(
      normalizedEmail,
      "conflicting_identity",
      error.possibleMatches,
    ))
  }
  if (!("status" in identity)) return identity
  return ambiguous(
    input,
    repository,
    normalizedEmail,
    "conflicting_identity",
    identity.possibleMatches,
  )
}

export async function validateRollbackAmbiguity(
  tenantId: string,
  resolution: Extract<EmailIdentityResolution, { status: "ambiguous" }>,
  repository: EmailIdentityResolutionRepository,
): Promise<Extract<EmailIdentityResolution, { status: "ambiguous" }>> {
  if (resolution.possibleMatches.length === 0) return resolution
  const possibleMatches = repository.findPersistedPossibleMatches
    ? await repository.findPersistedPossibleMatches({
        tenantId,
        possibleMatches: resolution.possibleMatches,
      })
    : []
  return { ...resolution, possibleMatches }
}
