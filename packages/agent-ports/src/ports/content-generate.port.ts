import { z } from 'zod'

import { PortError, definePort } from '../port-contract.js'

/**
 * Content generation, as the Agent sees it.
 *
 * The request deliberately has nowhere to put finished text. Independent review on 2026-08-17 found
 * that all three Zhibi skills, and Zhiyin's value hypothesis, were binders: the caller handed them
 * the final blocks, subject and call to action, and the skill re-signed them. The cheapest way to
 * make that impossible is a request shape with no field the answer could hide in — so this one
 * carries references, constraints and an approved-claim set, and nothing else.
 *
 * A `fake` implementation generates deterministically from these inputs, `recorded` replays a
 * captured real generation, and `live` reaches an LLM. The Agent cannot tell which answered, which
 * is what lets the tests stay offline while the field contract stays honest.
 */
export const CONTENT_PURPOSES = [
  'outreach_draft',
  'inbox_reply',
  'revision',
] as const

export const CONTENT_CHANNELS = ['email', 'linkedin', 'whatsapp', 'wecom'] as const

/** Channels whose messages carry a subject line. The others must not invent one. */
const SUBJECT_CHANNELS = new Set<string>(['email'])

export const CONTENT_BLOCK_KINDS = ['paragraph', 'bullet', 'heading', 'signature'] as const

const artifactPointer = z.object({
  artifactId: z.string().min(1).max(256),
  fingerprint: z.string().regex(/^[0-9a-f]{64}$/),
}).strict()

const requestSchema = z.object({
  purpose: z.enum(CONTENT_PURPOSES),
  channel: z.enum(CONTENT_CHANNELS),
  /** BCP-47 subtag. The generator writes in this language; the Agent does not translate after. */
  language: z.string().min(2).max(16),
  valueHypothesisRef: artifactPointer,
  audienceRef: artifactPointer,
  /**
   * The complete set of claims this content may assert. Non-empty on purpose: content that asserts
   * nothing approved has no business being generated, and an empty set is the easy way to smuggle
   * an unbounded generation past the claim boundary.
   */
  approvedClaimIds: z.array(z.string().min(1)).min(1).max(200),
  toneProfile: z.string().min(1).max(64),
  maxWords: z.number().int().min(1).max(5_000),
}).strict()

export type ContentGenerateRequest = z.infer<typeof requestSchema>

const responseSchema = z.object({
  blocks: z.array(z.object({
    kind: z.enum(CONTENT_BLOCK_KINDS),
    text: z.string().min(1).max(20_000),
  }).strict()).min(1).max(100),
  subject: z.string().min(1).max(400).nullable(),
  /** Which of the approved claims the generator actually used. Always a subset of the request. */
  claimIdsUsed: z.array(z.string().min(1)).max(200),
  /** Identifies what produced this draft, so a generated artifact is always attributable. */
  generatorVersion: z.string().min(1).max(128),
}).strict()

export type ContentGenerateResult = z.infer<typeof responseSchema>

function fail(code: 'PORT_INVALID_RESPONSE' | 'PORT_CONTENT_CLAIM_NOT_APPROVED' | 'PORT_CONTENT_BUDGET_EXCEEDED'): never {
  throw new PortError(code, false, 'content.generate')
}

function str(value: unknown): string {
  if (typeof value !== 'string' || value.length === 0) fail('PORT_INVALID_RESPONSE')
  return value
}

function countWords(text: string): number {
  const trimmed = text.trim()
  return trimmed.length === 0 ? 0 : trimmed.split(/\s+/u).length
}

export const contentGeneratePort = definePort({
  portId: 'content.generate',
  requestVersion: 'content.generate/request/1',
  responseVersion: 'content.generate/response/1',
  requestSchema,
  responseSchema,
  parseResponse: (raw, request) => {
    const rawBlocks = raw.blocks
    if (!Array.isArray(rawBlocks) || rawBlocks.length === 0) fail('PORT_INVALID_RESPONSE')

    const blocks = rawBlocks.map((entry) => {
      if (typeof entry !== 'object' || entry === null || Array.isArray(entry)) fail('PORT_INVALID_RESPONSE')
      const block = entry as Record<string, unknown>
      const kind = str(block.kind)
      if (!(CONTENT_BLOCK_KINDS as readonly string[]).includes(kind)) fail('PORT_INVALID_RESPONSE')
      return { kind: kind as (typeof CONTENT_BLOCK_KINDS)[number], text: str(block.text) }
    })

    const words = blocks.reduce((total, block) => total + countWords(block.text), 0)
    if (words > request.maxWords) {
      // Budget is part of the contract, not a hint. A generator that overruns it has produced
      // something the caller cannot use, and silently truncating here would hide that.
      fail('PORT_CONTENT_BUDGET_EXCEEDED')
    }

    const rawClaims = raw.claim_ids_used
    if (!Array.isArray(rawClaims)) fail('PORT_INVALID_RESPONSE')
    const approved = new Set(request.approvedClaimIds)
    const claimIdsUsed = rawClaims.map((entry) => {
      const claim = str(entry)
      if (!approved.has(claim)) {
        // This is the approved-claim boundary. Reporting which claims were used is only useful if
        // using an unapproved one is refused here rather than noticed downstream.
        fail('PORT_CONTENT_CLAIM_NOT_APPROVED')
      }
      return claim
    })

    const requiresSubject = SUBJECT_CHANNELS.has(request.channel)
    const rawSubject = raw.subject
    if (requiresSubject && (typeof rawSubject !== 'string' || rawSubject.length === 0)) {
      fail('PORT_INVALID_RESPONSE')
    }
    const subject = typeof rawSubject === 'string' && rawSubject.length > 0 ? rawSubject : null

    return {
      blocks,
      subject: requiresSubject ? subject : null,
      claimIdsUsed,
      generatorVersion: str(raw.generator_version),
    }
  },
})
