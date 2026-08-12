import type { EvidenceAuthority, EvidenceAuthorityRegistry } from './agent-memory-event-projector.js'

export class EvidenceAuthorityRegistrationError extends Error {
  constructor(readonly code: 'EVIDENCE_AUTHORITY_DUPLICATE' | 'EVIDENCE_AUTHORITY_NOT_REGISTERED') {
    super(code)
    this.name = 'EvidenceAuthorityRegistrationError'
  }
}

export class StaticEvidenceAuthorityRegistry implements EvidenceAuthorityRegistry {
  private readonly authorities: ReadonlyMap<string, EvidenceAuthority>
  private readonly ids: readonly string[]

  constructor(authorities: readonly EvidenceAuthority[]) {
    const registered = new Map<string, EvidenceAuthority>()
    for (const authority of authorities) {
      if (registered.has(authority.authorityId)) {
        throw new EvidenceAuthorityRegistrationError('EVIDENCE_AUTHORITY_DUPLICATE')
      }
      registered.set(authority.authorityId, authority)
    }
    this.authorities = registered
    this.ids = Object.freeze([...registered.keys()])
    Object.freeze(this)
  }

  get(authorityId: string): EvidenceAuthority {
    const authority = this.authorities.get(authorityId)
    if (!authority) throw new EvidenceAuthorityRegistrationError('EVIDENCE_AUTHORITY_NOT_REGISTERED')
    return authority
  }

  authorityIds(): readonly string[] {
    return this.ids
  }
}
