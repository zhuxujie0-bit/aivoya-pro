/**
 * Checking what a model claims to have read in a document.
 *
 * The rules-based reader handles the notations we anticipated and stays silent on the rest, which is
 * correct but leaves real facts on the floor: a certification line naming two standards yielded one,
 * and the other vanished without even a warning. A model reads that line without trouble. It will
 * also, asked the same question on a different day, produce a figure that is not in the document at
 * all, and the two outcomes are indistinguishable from the answer alone.
 *
 * So nothing here trusts the answer. Every proposal must carry the span of the document it came
 * from, that span has to appear in the document character for character, and the value has to be
 * present in the span it cites. A proposal that fails any of these is dropped and named — not
 * lowered in confidence, not passed along with a caveat, because a caveat downstream is read as a
 * fact by the next reader.
 *
 * What this deliberately does not do is judge whether the reading is *sensible*. A quote can be
 * genuine and the interpretation still wrong, and that judgement belongs to a person looking at
 * both. This closes the gap between "the model said so" and "the document says so", which is the
 * gap through which invented numbers travel.
 */

/** One thing a model claims the document says, and where it says it. */
export interface ModelProposedObservation {
  criterion: string
  value: string | number
  /** The span of the document the value was read from, copied rather than described. */
  quote: string
}

export type ProposalRejectionReason =
  /** The cited span is not in the document. The most common shape of an invented reading. */
  | 'QUOTE_NOT_IN_DOCUMENT'
  /** The span is real, but the value is not in it — the citation points somewhere else. */
  | 'VALUE_NOT_IN_QUOTE'
  /** Two proposals for the same thing. Which one is right is not ours to pick. */
  | 'CONFLICTING_PROPOSALS'
  | 'EMPTY_QUOTE'

export interface RejectedProposal {
  proposal: ModelProposedObservation
  reasonCode: ProposalRejectionReason
  detail: string
}

export interface VerifiedProposals {
  accepted: ModelProposedObservation[]
  rejected: RejectedProposal[]
}

export interface VerifyModelProposalsInput {
  documentText: string
  proposals: readonly ModelProposedObservation[]
}

/**
 * Whitespace differs between what a model echoes back and what the document holds — a line break
 * becomes a space, runs of spaces collapse — without any of that changing which words were quoted.
 * Nothing else is normalised: case, digits and punctuation all stay as written, because those are
 * exactly where an altered quote would hide.
 */
function collapseWhitespace(value: string): string {
  return value.replace(/\s+/g, ' ').trim()
}

function valueAppearsIn(value: string | number, quote: string): boolean {
  const needle = collapseWhitespace(String(value))
  const haystack = collapseWhitespace(quote)
  if (needle.length === 0) return false
  if (haystack.includes(needle)) return true

  // A number written 2,000 in the document and read back as 2000 is the same number, and refusing it
  // would reject correct readings for a formatting difference. Only separators are ignored, so 2000
  // still does not match a span that says 3000.
  const strippedNeedle = needle.replace(/[,\s]/g, '')
  const strippedHaystack = haystack.replace(/[,\s]/g, '')
  return strippedNeedle.length > 0 && strippedHaystack.includes(strippedNeedle)
}

export function verifyModelProposals(input: VerifyModelProposalsInput): VerifiedProposals {
  const document = collapseWhitespace(input.documentText)
  const accepted: ModelProposedObservation[] = []
  const rejected: RejectedProposal[] = []

  // Two readings of the same thing cancel each other. Picking the first, the longest or the more
  // confident one would be choosing on grounds that have nothing to do with the document.
  const byCriterion = new Map<string, ModelProposedObservation[]>()
  for (const proposal of input.proposals) {
    const group = byCriterion.get(proposal.criterion)
    if (group) group.push(proposal)
    else byCriterion.set(proposal.criterion, [proposal])
  }

  for (const proposal of input.proposals) {
    const siblings = byCriterion.get(proposal.criterion) ?? []
    const distinctValues = new Set(siblings.map((sibling) => String(sibling.value)))
    if (distinctValues.size > 1) {
      rejected.push({
        proposal,
        reasonCode: 'CONFLICTING_PROPOSALS',
        detail: `同一项给出了 ${distinctValues.size} 个不同的值，无法判断哪个对。`,
      })
      continue
    }

    if (collapseWhitespace(proposal.quote).length === 0) {
      rejected.push({ proposal, reasonCode: 'EMPTY_QUOTE', detail: '没有给出原文出处。' })
      continue
    }

    if (!document.includes(collapseWhitespace(proposal.quote))) {
      rejected.push({
        proposal,
        reasonCode: 'QUOTE_NOT_IN_DOCUMENT',
        detail: '引用的原文在文档里找不到。',
      })
      continue
    }

    if (!valueAppearsIn(proposal.value, proposal.quote)) {
      rejected.push({
        proposal,
        reasonCode: 'VALUE_NOT_IN_QUOTE',
        detail: '引用的原文是真的，但这个值不在其中。',
      })
      continue
    }

    // A duplicate of an already-accepted, identical reading adds nothing and is not an error.
    if (!accepted.some((item) => item.criterion === proposal.criterion)) accepted.push(proposal)
  }

  return { accepted, rejected }
}
