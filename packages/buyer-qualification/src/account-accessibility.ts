import { createHash } from 'node:crypto'

import {
  accountAccessibilityResultSchema,
  type AccountAccessibilityContact,
  type AccountAccessibilityResult,
  type AccountAccessibilitySignal,
  accountAccessibilitySignalSchema,
} from '@aivoya/contracts'

export interface AccountAccessibilityEvidence {
  id: string
  tenantId: string
  structured: boolean
  confidence: number
  observedAt: string
  expiresAt?: string
}

const CONTACT_CRITERIA = [
  'identity',
  'currentEmployment',
  'roleRelevance',
  'seniority',
  'decisionInfluence',
  'emailReachability',
  'linkedinReachability',
  'whatsappReachability',
  'zeroBounceVerification',
  'freshness',
] as const

const CHANNELS = ['EMAIL', 'LINKEDIN', 'WHATSAPP', 'PHONE', 'GENERAL', 'OTHER'] as const
const CHANNEL_KEYS = ['reachability', 'suppression'] as const
const PROCUREMENT_CRITERIA = [
  'procurementStakeholderDetected',
  'procurementContactCoverage',
  'channelBreadth',
] as const
const FRICTION_CRITERIA = [
  'unsubscribe',
  'hardBounce',
  'complaint',
  'manualSuppression',
  'channelBlock',
] as const
const LOCKIN_CRITERIA = [
  'incumbentDetected',
  'incumbentEvidenceFreshness',
  'incumbentSwitchingFriction',
] as const

type Channel = (typeof CHANNELS)[number]
type ChannelKey = (typeof CHANNEL_KEYS)[number]
type ContactCriterion = (typeof CONTACT_CRITERIA)[number]
type ProcurementCriterion = (typeof PROCUREMENT_CRITERIA)[number]
type FrictionCriterion = (typeof FRICTION_CRITERIA)[number]
type LockinCriterion = (typeof LOCKIN_CRITERIA)[number]
type SignalState = AccountAccessibilitySignal['state']

type AtomicSignal = {
  value: boolean
  evidenceRefs: string[]
  reason: string
  inferred?: boolean
  notApplicable?: boolean
}

export interface AccountAccessibilityContactInput {
  id: string
  signals: Partial<Record<ContactCriterion, AtomicSignal[]>>
}

export interface AccountAccessibilityChannelInput {
  channel: Channel
  reachability?: AtomicSignal[]
  suppression?: AtomicSignal[]
}

export interface AccountAccessibilityProcurementInput {
  signals: Partial<Record<ProcurementCriterion, AtomicSignal[]>>
}

export interface AccountAccessibilityFrictionInput {
  signals: Partial<Record<FrictionCriterion, AtomicSignal[]>>
  suppressionHistory?: Array<{ key: string; reason: string }>
}

export interface AccountAccessibilityLockInInput {
  signals: Partial<Record<LockinCriterion, AtomicSignal[]>>
}

export interface ResolveAccountAccessibilityInput {
  tenantId: string
  companyId: string
  evaluatedAt: string
  contacts: AccountAccessibilityContactInput[]
  channelCoverage: AccountAccessibilityChannelInput[]
  procurement?: AccountAccessibilityProcurementInput
  approvedVendorFriction?: AccountAccessibilityFrictionInput
  incumbentLockIn?: AccountAccessibilityLockInInput
  evidence: AccountAccessibilityEvidence[]
}

const MODEL_VERSION = 'account-accessibility/explicit-v1' as const
const MODEL_FINGERPRINT = sha256(canonicalize({
  modelVersion: MODEL_VERSION,
  channels: CHANNELS,
  contactCriteria: CONTACT_CRITERIA,
  procurementCriteria: PROCUREMENT_CRITERIA,
  frictionCriteria: FRICTION_CRITERIA,
  lockInCriteria: LOCKIN_CRITERIA,
  channelKeys: CHANNEL_KEYS,
}))

const IMPACTS: Record<string, AccountAccessibilitySignal['impact']> = {
  identity: 'MEDIUM',
  currentEmployment: 'HIGH',
  roleRelevance: 'HIGH',
  seniority: 'MEDIUM',
  decisionInfluence: 'HIGH',
  emailReachability: 'MEDIUM',
  linkedinReachability: 'MEDIUM',
  whatsappReachability: 'MEDIUM',
  zeroBounceVerification: 'HIGH',
  freshness: 'HIGH',
  reachability: 'MEDIUM',
  suppression: 'HIGH',
  procurementStakeholderDetected: 'HIGH',
  procurementContactCoverage: 'HIGH',
  channelBreadth: 'MEDIUM',
  unsubscribe: 'HIGH',
  hardBounce: 'HIGH',
  complaint: 'HIGH',
  manualSuppression: 'MEDIUM',
  channelBlock: 'MEDIUM',
  incumbentDetected: 'MEDIUM',
  incumbentEvidenceFreshness: 'MEDIUM',
  incumbentSwitchingFriction: 'HIGH',
  reachableRelevantContacts: 'HIGH',
}

const SUGGESTIONS: Record<string, string> = {
  identity: 'verified_company_identity',
  currentEmployment: 'verified_employment',
  roleRelevance: 'verified_role_evidence',
  seniority: 'verified_seniority_signal',
  decisionInfluence: 'verified_decision_influence',
  emailReachability: 'verified_email_channel',
  linkedinReachability: 'verified_linkedin_channel',
  whatsappReachability: 'verified_whatsapp_channel',
  zeroBounceVerification: 'email_verifier',
  freshness: 'observed_timestamp',
  reachability: 'channel_reachability',
  suppression: 'channel_suppression',
  procurementStakeholderDetected: 'procurement_mapping',
  procurementContactCoverage: 'procurement_coverage',
  channelBreadth: 'channel_breadth',
  unsubscribe: 'unsub_list',
  hardBounce: 'bounce_list',
  complaint: 'complaint_list',
  manualSuppression: 'manual_suppression',
  channelBlock: 'channel_block_list',
  incumbentDetected: 'incumbent_detected',
  incumbentEvidenceFreshness: 'incumbent_evidence',
  incumbentSwitchingFriction: 'incumbent_switching_friction',
  reachableRelevantContacts: 'reachable_relevant_contacts',
}

function impactFor(criterion: string): AccountAccessibilitySignal['impact'] {
  return requiredMapValue(IMPACTS, criterion, 'impact')
}

function suggestionFor(criterion: string): string {
  return requiredMapValue(SUGGESTIONS, criterion, 'suggested evidence type')
}

function requiredMapValue<T>(values: Readonly<Record<string, T>>, key: string, label: string): T {
  const value = values[key]
  if (value === undefined) {
    throw new AccountAccessibilityError(`${key}: missing ${label} configuration`)
  }
  return value
}

export class AccountAccessibilityError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'AccountAccessibilityError'
  }
}

export function resolveAccountAccessibility(input: ResolveAccountAccessibilityInput): AccountAccessibilityResult {
  const tenantId = input.tenantId.trim()
  const companyId = input.companyId.trim()
  const evaluatedAt = new Date(input.evaluatedAt)

  if (!tenantId || !companyId) {
    throw new AccountAccessibilityError('tenantId and companyId are required')
  }
  if (Number.isNaN(evaluatedAt.getTime())) {
    throw new AccountAccessibilityError('evaluation timestamp must be valid ISO datetime')
  }

  if (findDuplicates(input.evidence.map((raw) => raw.id.trim())).length > 0) {
    throw new AccountAccessibilityError('duplicate evidence ids are not allowed')
  }

  const normalizedEvidence = input.evidence
    .map((rawEvidence) => normalizeEvidence(rawEvidence, evaluatedAt, tenantId))
    .sort((left, right) => left.id.localeCompare(right.id))
  const evidenceById = new Map<string, AccountAccessibilityEvidence>()
  for (const evidence of normalizedEvidence) {
    evidenceById.set(evidence.id, evidence)
  }

  const warnings = new Set<string>()
  const evaluatedContacts = normalizeContacts(input.contacts)

  const contactSignals = evaluatedContacts.map((contact) => {
    const resolved = CONTACT_CRITERIA.reduce<Record<ContactCriterion, AccountAccessibilitySignal>>((acc, key) => {
      const assertions = contact.signals[key] ?? []
      acc[key] = resolveBooleanCriterion({
        criterion: `contact:${key}`,
        assertions,
        impact: impactFor(key),
        suggestedEvidenceType: suggestionFor(key),
        evidenceById,
        evaluatedAt,
        warnings,
      })
      return acc
    }, {} as Record<ContactCriterion, AccountAccessibilitySignal>)

    return {
      id: contact.id,
      identity: resolved.identity,
      currentEmployment: resolved.currentEmployment,
      roleRelevance: resolved.roleRelevance,
      seniority: resolved.seniority,
      decisionInfluence: resolved.decisionInfluence,
      emailReachability: resolved.emailReachability,
      linkedinReachability: resolved.linkedinReachability,
      whatsappReachability: resolved.whatsappReachability,
      zeroBounceVerification: resolved.zeroBounceVerification,
      freshness: resolved.freshness,
    } satisfies AccountAccessibilityContact
  })

  const reachabilityByChannel = buildChannelGroupings(input.channelCoverage)
  const channelCoverage = CHANNELS.flatMap((channel) => {
    const grouped = reachabilityByChannel.get(channel)
    if (!grouped) {
      return []
    }

    return [{
      channel,
      reachability: resolveBooleanCriterion({
        criterion: `channel:${channel}:reachability`,
        assertions: grouped.reachability,
        impact: impactFor('reachability'),
        suggestedEvidenceType: suggestionFor('reachability'),
        evidenceById,
        evaluatedAt,
        warnings,
      }),
      suppression: resolveBooleanCriterion({
        criterion: `channel:${channel}:suppression`,
        assertions: grouped.suppression,
        impact: impactFor('suppression'),
        suggestedEvidenceType: suggestionFor('suppression'),
        evidenceById,
        evaluatedAt,
        warnings,
      }),
    }]
  })

  const procurement = resolveProcurementSignals({
    contacts: contactSignals,
    procurementInput: input.procurement?.signals,
    evidenceById,
    evaluatedAt,
    warnings,
  })

  const friction = resolveBooleanSignalsByCriterion({
    criteria: FRICTION_CRITERIA,
    criterionToSignalInput: input.approvedVendorFriction?.signals,
    evidenceById,
    evaluatedAt,
    impacts: IMPACTS,
    suggestions: SUGGESTIONS,
    warnings,
  })

  const lockIn = resolveBooleanSignalsByCriterion({
    criteria: LOCKIN_CRITERIA,
    criterionToSignalInput: input.incumbentLockIn?.signals,
    evidenceById,
    evaluatedAt,
    impacts: IMPACTS,
    suggestions: SUGGESTIONS,
    warnings,
  })

  const reachableRelevantContacts = resolveRatioCriterion({
    criterion: 'reachableRelevantContacts',
    assertions: deriveReachableContactSignals(contactSignals, warnings),
    impact: impactFor('reachableRelevantContacts'),
    suggestedEvidenceType: suggestionFor('reachableRelevantContacts'),
    evidenceById,
    evaluatedAt,
    warnings,
  })

  const inputFingerprint = sha256(canonicalize({
    tenantId,
    companyId,
    evaluatedAt: evaluatedAt.toISOString(),
    evidence: normalizedEvidence,
    contacts: contactSignals,
    channelCoverage,
    procurement,
    friction,
    lockIn,
    warnings: uniqueSorted([...warnings]),
  }))

  const suppressionHistory = uniqueSuppressionHistory(input.approvedVendorFriction?.suppressionHistory)

  return accountAccessibilityResultSchema.parse({
    modelVersion: MODEL_VERSION,
    modelFingerprint: MODEL_FINGERPRINT,
    inputFingerprint,
    tenantId,
    companyId,
    evaluatedAt: evaluatedAt.toISOString(),
    contacts: contactSignals,
    reachableRelevantContacts,
    channelCoverage,
    procurementAccessibility: {
      procurementStakeholderDetected: procurement.procurementStakeholderDetected,
      procurementContactCoverage: procurement.procurementContactCoverage,
      channelBreadth: procurement.channelBreadth,
    },
    approvedVendorFriction: {
      ...friction,
      suppressionHistory,
    },
    incumbentLockIn: lockIn,
    warnings: uniqueSorted([...warnings]),
  })
}

function resolveProcurementSignals(params: {
  contacts: AccountAccessibilityContact[]
  procurementInput: Partial<Record<ProcurementCriterion, AtomicSignal[]>> | undefined
  evidenceById: Map<string, AccountAccessibilityEvidence>
  evaluatedAt: Date
  warnings: Set<string>
}) {
  if (params.procurementInput && Object.keys(params.procurementInput).length > 0) {
    return resolveBooleanSignalsByCriterion({
      criteria: PROCUREMENT_CRITERIA,
      criterionToSignalInput: params.procurementInput,
      evidenceById: params.evidenceById,
      evaluatedAt: params.evaluatedAt,
      impacts: IMPACTS,
      suggestions: SUGGESTIONS,
      warnings: params.warnings,
    })
  }

  const inferredContacts = params.contacts.flatMap((contact): AtomicSignal[] => {
    const required = [
      contact.currentEmployment,
      contact.roleRelevance,
      contact.decisionInfluence,
    ]
    if (!required.every(isKnownSignal)) {
      params.warnings.add(`contact:${contact.id}: procurement_access_unknown`)
      return []
    }

    return [{
      value: required.every((signal) => signal.value === 1),
      evidenceRefs: uniqueSorted(required.flatMap((signal) => signal.evidenceIds)),
      reason: `contact:${contact.id}: procurement stakeholder criteria`,
      inferred: true,
    }]
  })

  const detectedAssertion: AtomicSignal[] = inferredContacts.length === 0
    ? []
    : [{
      value: inferredContacts.some((assertion) => assertion.value),
      evidenceRefs: uniqueSorted(inferredContacts.flatMap((assertion) => assertion.evidenceRefs)),
      reason: 'at least one known contact satisfies procurement stakeholder criteria',
      inferred: true,
    }]

  const procurementStakeholderDetected = resolveBooleanCriterion({
    criterion: 'procurementStakeholderDetected',
    assertions: detectedAssertion,
    impact: impactFor('procurementStakeholderDetected'),
    suggestedEvidenceType: suggestionFor('procurementStakeholderDetected'),
    evidenceById: params.evidenceById,
    evaluatedAt: params.evaluatedAt,
    warnings: params.warnings,
    defaultState: 'UNKNOWN',
  })

  const procurementContactCoverage = resolveRatioCriterion({
    criterion: 'procurementContactCoverage',
    assertions: inferredContacts,
    impact: impactFor('procurementContactCoverage'),
    suggestedEvidenceType: suggestionFor('procurementContactCoverage'),
    evidenceById: params.evidenceById,
    evaluatedAt: params.evaluatedAt,
    warnings: params.warnings,
    defaultState: 'UNKNOWN',
  })

  const channelRatioAssertions = (['emailReachability', 'linkedinReachability', 'whatsappReachability'] as const)
    .flatMap((criterion): AtomicSignal[] => {
      const signals = params.contacts.map((contact) => contact[criterion])
      const known = signals.filter(isKnownSignal)
      if (known.some((signal) => signal.value === 1)) {
        return [{
          value: true,
          evidenceRefs: uniqueSorted(known.flatMap((signal) => signal.evidenceIds)),
          reason: `${criterion}: at least one contact is reachable`,
          inferred: true,
        }]
      }
      if (signals.length > 0 && known.length === signals.length) {
        return [{
          value: false,
          evidenceRefs: uniqueSorted(known.flatMap((signal) => signal.evidenceIds)),
          reason: `${criterion}: all known contacts are unreachable`,
          inferred: true,
        }]
      }
      return []
    })

  const channelBreadth = resolveRatioCriterion({
    criterion: 'channelBreadth',
    assertions: channelRatioAssertions,
    impact: impactFor('channelBreadth'),
    suggestedEvidenceType: suggestionFor('channelBreadth'),
    evidenceById: params.evidenceById,
    evaluatedAt: params.evaluatedAt,
    warnings: params.warnings,
    defaultState: 'UNKNOWN',
  })

  return {
    procurementStakeholderDetected,
    procurementContactCoverage,
    channelBreadth,
  }
}

function resolveBooleanSignalsByCriterion(params: {
  criteria: readonly string[]
  criterionToSignalInput: Partial<Record<string, AtomicSignal[]>> | undefined
  evidenceById: Map<string, AccountAccessibilityEvidence>
  evaluatedAt: Date
  impacts: Record<string, AccountAccessibilitySignal['impact']>
  suggestions: Record<string, string>
  warnings: Set<string>
}) {
  const out: Record<string, AccountAccessibilitySignal> = {}

  for (const criterion of params.criteria) {
    const assertions = params.criterionToSignalInput?.[criterion] ?? []
    out[criterion] = resolveBooleanCriterion({
      criterion,
      assertions,
      impact: requiredMapValue(params.impacts, criterion, 'impact'),
      suggestedEvidenceType: requiredMapValue(params.suggestions, criterion, 'suggested evidence type'),
      evidenceById: params.evidenceById,
      evaluatedAt: params.evaluatedAt,
      warnings: params.warnings,
    })
  }

  return out
}

function resolveBooleanCriterion(params: {
  criterion: string
  assertions: readonly AtomicSignal[]
  impact: AccountAccessibilitySignal['impact']
  suggestedEvidenceType: string
  evidenceById: Map<string, AccountAccessibilityEvidence>
  evaluatedAt: Date
  warnings: Set<string>
  defaultState?: SignalState
}): AccountAccessibilitySignal {
  if (params.assertions.length === 0) {
    const state = params.defaultState ?? 'UNKNOWN'
    return accountAccessibilitySignalSchema.parse({
      state,
      value: undefined,
      evidenceIds: [],
      explanation: `${params.criterion}: no assertion provided`,
      impact: params.impact,
      suggestedEvidenceType: params.suggestedEvidenceType,
    })
  }

  const resolvedAssertions = resolveInputAssertions({
    criterion: params.criterion,
    assertions: [...params.assertions],
    evidenceById: params.evidenceById,
    evaluatedAt: params.evaluatedAt,
  })

  const applicable = resolvedAssertions.filter((entry) => !entry.notApplicable)
  if (applicable.length === 0) {
    return accountAccessibilitySignalSchema.parse({
      state: 'NOT_APPLICABLE',
      value: undefined,
      evidenceIds: [],
      explanation: `${params.criterion}: explicitly not applicable`,
      impact: params.impact,
      suggestedEvidenceType: params.suggestedEvidenceType,
    })
  }

  const stale = applicable.filter((entry) => entry.stale)
  const active = applicable.filter((entry) => entry.active)
  if (active.length > 0 && stale.length > 0) {
    params.warnings.add(
      `${params.criterion}: ignored_stale_evidence ${uniqueSorted(stale.flatMap((entry) => entry.evidenceRefs)).join(',')}`,
    )
  }
  if (active.length === 0) {
    if (stale.length > 0) {
      params.warnings.add(`${params.criterion}: stale_evidence_only`)
      return accountAccessibilitySignalSchema.parse({
        state: 'STALE',
        value: deriveRatioFromBooleans(stale.map((item) => item.value)),
        evidenceIds: uniqueSorted(stale.flatMap((item) => item.evidenceRefs)),
        explanation: `${params.criterion}: only stale evidence available (${formatAssertionReasons(stale)})`,
        impact: params.impact,
        suggestedEvidenceType: params.suggestedEvidenceType,
        derivation: {
          ruleId: `derived:${params.criterion}:stale`,
          inputEvidenceIds: uniqueSorted(stale.flatMap((item) => item.evidenceRefs)),
        },
      })
    }

    return accountAccessibilitySignalSchema.parse({
      state: params.defaultState ?? 'UNKNOWN',
      value: undefined,
      evidenceIds: [],
      explanation: `${params.criterion}: no active evidence`,
      impact: params.impact,
      suggestedEvidenceType: params.suggestedEvidenceType,
    })
  }

  const observedValues = Array.from(new Set(active.map((entry) => entry.value)))
  if (observedValues.length > 1) {
    return accountAccessibilitySignalSchema.parse({
      state: 'CONTRADICTED',
      value: undefined,
      evidenceIds: uniqueSorted(active.flatMap((item) => item.evidenceRefs)),
      explanation: `${params.criterion}: conflicting assertions (${formatAssertionReasons(active)})`,
      impact: params.impact,
      suggestedEvidenceType: params.suggestedEvidenceType,
      contradiction: {
        evidenceIds: uniqueSorted(active.flatMap((item) => item.evidenceRefs)),
        reason: `${params.criterion}: assertions disagree on value`,
      },
      derivation: {
        ruleId: `derived:${params.criterion}:conflict`,
        inputEvidenceIds: uniqueSorted(active.flatMap((item) => item.evidenceRefs)),
      },
    })
  }

  const sameValue = observedValues[0] ?? false
  const state = active.some((entry) => entry.inferred) && !active.some((entry) => !entry.inferred)
    ? 'INFERRED'
    : 'OBSERVED'

  return accountAccessibilitySignalSchema.parse({
    state,
    value: sameValue ? 1 : 0,
    evidenceIds: uniqueSorted(active.flatMap((item) => item.evidenceRefs)),
    explanation: `${params.criterion}: ${formatAssertionReasons(active)}`,
    impact: params.impact,
    suggestedEvidenceType: params.suggestedEvidenceType,
    derivation: active.every((entry) => entry.inferred)
      ? {
        ruleId: `derived:${params.criterion}`,
        inputEvidenceIds: uniqueSorted(active.flatMap((entry) => entry.evidenceRefs)),
      }
      : undefined,
  })
}

function resolveRatioCriterion(params: {
  criterion: string
  assertions: readonly AtomicSignal[]
  impact: AccountAccessibilitySignal['impact']
  suggestedEvidenceType: string
  evidenceById: Map<string, AccountAccessibilityEvidence>
  evaluatedAt: Date
  warnings: Set<string>
  defaultState?: SignalState
}): AccountAccessibilitySignal {
  if (params.assertions.length === 0) {
    return accountAccessibilitySignalSchema.parse({
      state: params.defaultState ?? 'UNKNOWN',
      value: undefined,
      evidenceIds: [],
      explanation: `${params.criterion}: no assertions`,
      impact: params.impact,
      suggestedEvidenceType: params.suggestedEvidenceType,
    })
  }

  const resolvedAssertions = resolveInputAssertions({
    criterion: params.criterion,
    assertions: [...params.assertions],
    evidenceById: params.evidenceById,
    evaluatedAt: params.evaluatedAt,
  })

  const applicable = resolvedAssertions.filter((entry) => !entry.notApplicable)
  if (applicable.length === 0) {
    return accountAccessibilitySignalSchema.parse({
      state: 'NOT_APPLICABLE',
      value: undefined,
      evidenceIds: [],
      explanation: `${params.criterion}: not applicable`,
      impact: params.impact,
      suggestedEvidenceType: params.suggestedEvidenceType,
    })
  }

  const active = applicable.filter((entry) => entry.active)
  const stale = applicable.filter((entry) => entry.stale)
  if (active.length > 0 && stale.length > 0) {
    params.warnings.add(
      `${params.criterion}: ignored_stale_evidence ${uniqueSorted(stale.flatMap((entry) => entry.evidenceRefs)).join(',')}`,
    )
  }
  if (active.length === 0) {
    if (applicable.every((entry) => entry.stale)) {
      params.warnings.add(`${params.criterion}: stale_evidence_only`)
      return accountAccessibilitySignalSchema.parse({
        state: 'STALE',
        value: 0,
        evidenceIds: uniqueSorted(applicable.flatMap((entry) => entry.evidenceRefs)),
        explanation: `${params.criterion}: only stale evidence available`,
        impact: params.impact,
        suggestedEvidenceType: params.suggestedEvidenceType,
        derivation: {
          ruleId: `derived:${params.criterion}:stale`,
          inputEvidenceIds: uniqueSorted(applicable.flatMap((entry) => entry.evidenceRefs)),
        },
      })
    }

    return accountAccessibilitySignalSchema.parse({
      state: params.defaultState ?? 'UNKNOWN',
      value: undefined,
      evidenceIds: [],
      explanation: `${params.criterion}: no active assertions`,
      impact: params.impact,
      suggestedEvidenceType: params.suggestedEvidenceType,
    })
  }

  const numerator = active.filter((entry) => entry.value).length
  const denominator = active.length
  const ratio = denomSafeRatio(numerator, denominator)
  const inferred = active.every((entry) => entry.inferred)
  const state: SignalState = inferred ? 'INFERRED' : 'OBSERVED'

  return accountAccessibilitySignalSchema.parse({
    state,
    value: ratio,
    evidenceIds: uniqueSorted(active.flatMap((entry) => entry.evidenceRefs)),
    explanation: `${params.criterion}: ratio of positive assertions (${formatAssertionReasons(active)})`,
    impact: params.impact,
    suggestedEvidenceType: params.suggestedEvidenceType,
    derivation: inferred ? {
      ruleId: `derived:${params.criterion}`,
      inputEvidenceIds: uniqueSorted(active.flatMap((entry) => entry.evidenceRefs)),
    } : undefined,
  })
}

function normalizeContacts(contacts: readonly AccountAccessibilityContactInput[]): ReadonlyArray<{ id: string; signals: Partial<Record<ContactCriterion, AtomicSignal[]>> }> {
  const duplicateIds = findDuplicates(contacts.map((contact) => contact.id.trim()))
  if (duplicateIds.length > 0) {
    throw new AccountAccessibilityError(`duplicate contact ids are not allowed: ${duplicateIds.join(', ')}`)
  }

  const normalized = contacts.map((contact) => {
    if (!contact.id.trim()) {
      throw new AccountAccessibilityError('contact id is required')
    }

    const sortedSignals: Partial<Record<ContactCriterion, AtomicSignal[]>> = {}
    for (const key of CONTACT_CRITERIA) {
      const assertions = contact.signals[key] ?? []
      const normalizedAssertions = assertions.map((assertion, index) => {
        const reason = assertion.reason?.trim()
        if (!reason) {
          throw new AccountAccessibilityError(`contact ${contact.id} ${key}[${index}]: reason is required`)
        }
        return {
          value: Boolean(assertion.value),
          evidenceRefs: uniqueSorted((assertion.evidenceRefs ?? []).map((item) => item.trim()).filter(Boolean)),
          reason,
          inferred: Boolean(assertion.inferred),
          notApplicable: Boolean(assertion.notApplicable),
        }
      }).sort((left, right) => left.reason.localeCompare(right.reason))

      if (normalizedAssertions.length > 0) {
        sortedSignals[key] = normalizedAssertions
      }
    }

    return {
      id: contact.id.trim(),
      signals: sortedSignals,
    }
  })

  return [...normalized].sort((left, right) => left.id.localeCompare(right.id))
}

function buildChannelGroupings(channelCoverage: readonly AccountAccessibilityChannelInput[]): Map<Channel, { reachability: AtomicSignal[]; suppression: AtomicSignal[] }> {
  const map = new Map<Channel, { reachability: AtomicSignal[]; suppression: AtomicSignal[] }>()

  for (const entry of channelCoverage) {
    const channel = entry.channel
    const grouped = map.get(channel) ?? { reachability: [], suppression: [] }

    grouped.reachability = [
      ...grouped.reachability,
      ...normalizeChannelAssertions(entry.reachability ?? [], 'reachability'),
    ]
    grouped.suppression = [
      ...grouped.suppression,
      ...normalizeChannelAssertions(entry.suppression ?? [], 'suppression'),
    ]

    map.set(channel, grouped)
  }

  return map
}

function normalizeChannelAssertions(assertions: readonly AtomicSignal[], kind: ChannelKey): AtomicSignal[] {
  return assertions.map((assertion, index) => {
    const reason = assertion.reason?.trim()
    if (!reason) {
      throw new AccountAccessibilityError(`${kind} assertion ${index}: reason is required`)
    }

    return {
      value: Boolean(assertion.value),
      evidenceRefs: uniqueSorted((assertion.evidenceRefs ?? []).map((item) => item.trim()).filter(Boolean)),
      reason,
      inferred: Boolean(assertion.inferred),
      notApplicable: Boolean(assertion.notApplicable),
    }
  })
}

function deriveReachableContactSignals(
  contacts: readonly AccountAccessibilityContact[],
  warnings: Set<string>,
): AtomicSignal[] {
  return contacts.flatMap((contact): AtomicSignal[] => {
    const relevanceSignals = [
      contact.identity,
      contact.currentEmployment,
      contact.roleRelevance,
      contact.decisionInfluence,
    ]
    if (!relevanceSignals.every(isKnownSignal)) {
      warnings.add(`contact:${contact.id}: relevance_or_employment_unknown`)
      return []
    }

    const channelSignals = [
      contact.emailReachability,
      contact.linkedinReachability,
      contact.whatsappReachability,
    ]
    const knownChannels = channelSignals.filter(isKnownSignal)
    const anyReachable = knownChannels.some((signal) => signal.value === 1)
    const reachabilityKnown = anyReachable || knownChannels.length === channelSignals.length
    if (!reachabilityKnown) {
      warnings.add(`contact:${contact.id}: reachability_unknown`)
      return []
    }

    return [{
      value: relevanceSignals.every((signal) => signal.value === 1) && anyReachable,
      evidenceRefs: uniqueSorted([
        ...relevanceSignals.flatMap((signal) => signal.evidenceIds),
        ...knownChannels.flatMap((signal) => signal.evidenceIds),
      ]),
      reason: `contact:${contact.id}: relevance, employment, influence, and channel reachability`,
      inferred: true,
    }]
  })
}

function isKnownSignal(signal: AccountAccessibilitySignal): boolean {
  return (signal.state === 'OBSERVED' || signal.state === 'INFERRED') && signal.value !== undefined
}

function formatAssertionReasons(assertions: ReadonlyArray<{ reason: string }>): string {
  return uniqueSorted(assertions.map((assertion) => assertion.reason)).join('; ')
}

function resolveInputAssertions(params: {
  criterion: string
  assertions: readonly AtomicSignal[]
  evidenceById: Map<string, AccountAccessibilityEvidence>
  evaluatedAt: Date
}) {
  return params.assertions.map((assertion, index) => {
    const evidenceRefs = uniqueSorted(assertion.evidenceRefs)
    if (!assertion.notApplicable && !assertion.inferred && evidenceRefs.length === 0) {
      throw new AccountAccessibilityError(`${params.criterion}[${index}] requires evidence or explicit inference`)
    }

    for (const evidenceRef of evidenceRefs) {
      const evidence = params.evidenceById.get(evidenceRef)
      if (!evidence) {
        throw new AccountAccessibilityError(`${params.criterion}[${index}] references missing evidence ${evidenceRef}`)
      }
      if (Date.parse(evidence.observedAt) > params.evaluatedAt.getTime()) {
        throw new AccountAccessibilityError(`evidence ${evidenceRef} observed after evaluation`)
      }
    }

    const stale = evidenceRefs.length > 0
      ? evidenceRefs.every((ref) => {
        const evidence = params.evidenceById.get(ref)
        if (!evidence) {
          return false
        }
        if (!evidence.expiresAt) {
          return false
        }
        return new Date(evidence.expiresAt).getTime() <= params.evaluatedAt.getTime()
      })
      : false

    const active = evidenceRefs.length === 0 ? assertion.inferred === true : evidenceRefs.some((ref) => {
      const evidence = params.evidenceById.get(ref)
      if (!evidence) {
        return false
      }
      return !evidence.expiresAt || new Date(evidence.expiresAt).getTime() > params.evaluatedAt.getTime()
    })

    return {
      value: Boolean(assertion.value),
      evidenceRefs,
      reason: assertion.reason.trim(),
      notApplicable: Boolean(assertion.notApplicable),
      inferred: Boolean(assertion.inferred),
      stale,
      active,
    }
  })
}

function uniqueSuppressionHistory(raw?: Array<{ key: string; reason: string }>): Array<{ key: string; reason: string }> {
  if (!raw || raw.length === 0) {
    return []
  }

  const out = raw
    .map((entry) => ({
      key: entry.key.trim(),
      reason: entry.reason.trim(),
    }))
    .filter((entry) => entry.key && entry.reason)

  const seen = new Set<string>()
  const deduped: Array<{ key: string; reason: string }> = []
  for (const item of out) {
    const marker = `${item.key}::${item.reason}`
    if (seen.has(marker)) {
      continue
    }
    seen.add(marker)
    deduped.push(item)
  }

  return deduped.sort((left, right) => {
    if (left.key === right.key) {
      return left.reason.localeCompare(right.reason)
    }
    return left.key.localeCompare(right.key)
  })
}

function normalizeEvidence(item: AccountAccessibilityEvidence, evaluatedAt: Date, tenantId: string): AccountAccessibilityEvidence {
  const evidenceId = item.id.trim()
  if (!evidenceId) {
    throw new AccountAccessibilityError('evidence id is required')
  }
  if (!item.tenantId.trim()) {
    throw new AccountAccessibilityError(`evidence ${evidenceId} missing tenant`)
  }
  if (item.tenantId.trim() !== tenantId) {
    throw new AccountAccessibilityError(`evidence ${evidenceId} belongs to another tenant`)
  }
  if (!item.structured) {
    throw new AccountAccessibilityError(`evidence ${evidenceId} must be structured`)
  }
  if (!Number.isFinite(item.confidence) || item.confidence < 0 || item.confidence > 1) {
    throw new AccountAccessibilityError(`evidence ${evidenceId} confidence must be between 0 and 1`)
  }
  if (!item.observedAt) {
    throw new AccountAccessibilityError(`evidence ${evidenceId} missing observedAt`)
  }

  const observedAtTime = Date.parse(item.observedAt)
  if (Number.isNaN(observedAtTime)) {
    throw new AccountAccessibilityError(`evidence ${evidenceId} observedAt invalid`)
  }
  if (observedAtTime > evaluatedAt.getTime()) {
    throw new AccountAccessibilityError(`evidence ${evidenceId} observed after evaluation`)
  }

  if (item.expiresAt) {
    const expiresAt = Date.parse(item.expiresAt)
    if (Number.isNaN(expiresAt)) {
      throw new AccountAccessibilityError(`evidence ${evidenceId} expiresAt invalid`)
    }
    if (expiresAt < observedAtTime) {
      throw new AccountAccessibilityError(`evidence ${evidenceId} expiresAt precedes observedAt`)
    }
  }

  return {
    id: evidenceId,
    tenantId,
    structured: true,
    confidence: item.confidence,
    observedAt: new Date(observedAtTime).toISOString(),
    ...(item.expiresAt ? { expiresAt: new Date(item.expiresAt).toISOString() } : {}),
  }
}

function deriveRatioFromBooleans(values: boolean[]): number {
  if (values.length === 0) {
    return 0
  }
  return Number((values.filter((value) => value).length / values.length).toFixed(4))
}

function denomSafeRatio(numerator: number, denominator: number): number {
  if (denominator <= 0) {
    return 0
  }
  return Number((Math.min(1, Math.max(0, numerator / denominator))).toFixed(4))
}

function findDuplicates(values: string[]): string[] {
  const seen = new Set<string>()
  const duplicates = new Set<string>()

  for (const value of values) {
    const normalized = value.trim()
    if (seen.has(normalized)) {
      duplicates.add(normalized)
    }
    seen.add(normalized)
  }

  return [...duplicates]
}

function uniqueSorted(values: readonly string[]): string[] {
  return [...new Set(values.map((value) => value.trim()).filter(Boolean))].sort()
}

function canonicalize(value: unknown): string {
  return JSON.stringify(sortValue(value))
}

function sortValue(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map((entry) => sortValue(entry))
  }

  if (!value || typeof value !== 'object') {
    return value
  }

  const record = value as Record<string, unknown>
  return Object.fromEntries(
    Object.keys(record).sort().map((key) => [key, sortValue(record[key])]),
  )
}

function sha256(value: string): string {
  return createHash('sha256').update(value).digest('hex')
}
