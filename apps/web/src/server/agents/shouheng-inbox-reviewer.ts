import type { ReviewPolicy } from "./agent-policy-loader"

/**
 * 守衡 (shouheng) · autonomous inbox reviewer.
 *
 * The compliance / key-node gate. All rules come from the review policy (review.policy.json):
 * - reviewInbound: pre-check the customer's message against escalationPatterns. A hit means a
 *   "key node" (quote, contract, complaint, invoice, legal, payment, discount, …) — hold for a
 *   human instead of auto-sending.
 * - reviewDraft: post-check the AI draft. Even if the inbound was clean, hold when the draft
 *   itself leaks a banned claim (explicit price, percentage, absolute guarantee) or runs too long.
 */

export type ReviewVerdict = { verdict: "allow" } | { verdict: "hold"; reason: string }

export function reviewInbound(input: {
  subject?: string | null
  text?: string | null
  policy: ReviewPolicy
}): ReviewVerdict {
  const haystack = `${input.subject ?? ""}\n${(input.text ?? "").trim()}`
  for (const pattern of input.policy.escalationPatterns) {
    if (pattern.regex.test(haystack)) {
      return { verdict: "hold", reason: `key-node:${pattern.id}(${pattern.reason})` }
    }
  }
  return { verdict: "allow" }
}

export function reviewDraft(input: {
  draftBody: string
  policy: ReviewPolicy
}): ReviewVerdict {
  const body = input.draftBody
  if (body.length > input.policy.maxReplyChars) {
    return { verdict: "hold", reason: `draft-too-long:${body.length}>${input.policy.maxReplyChars}` }
  }
  for (const pattern of input.policy.bannedDraftPatterns) {
    if (pattern.regex.test(body)) {
      return { verdict: "hold", reason: `draft-leak:${pattern.id}(${pattern.reason})` }
    }
  }
  return { verdict: "allow" }
}
