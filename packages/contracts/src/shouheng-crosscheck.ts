/**
 * 守衡 pre-send crosschecks.  Each existing preflight control is evaluated on
 * its own; these three pure checks compare two already-evaluated sides against
 * each other and BLOCK with a readable reason naming both sides when they
 * disagree.  They read only caller-supplied immutable values.
 */

export type ShouhengCrosscheckDecision = 'ALLOW' | 'BLOCK'

export interface ShouhengCrosscheckResult {
  decision: ShouhengCrosscheckDecision
  /** Readable reason naming the two compared sides; present for ALLOW and BLOCK. */
  reason: string
}

export class ShouhengCrosscheckError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'ShouhengCrosscheckError'
  }
}

const rfc3339Ms = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?(?:Z|[+-]\d{2}:\d{2})$/u
const localTimePattern = /^([01]\d|2[0-3]):[0-5]\d$/u

function allow(reason: string): ShouhengCrosscheckResult {
  return { decision: 'ALLOW', reason }
}

function block(reason: string): ShouhengCrosscheckResult {
  return { decision: 'BLOCK', reason }
}

function requiredText(value: unknown, label: string): string {
  if (typeof value !== 'string') throw new ShouhengCrosscheckError(`${label} must be text`)
  const normalized = value.trim()
  if (!normalized || normalized.length > 1_000) throw new ShouhengCrosscheckError(`${label} must be one to 1000 UTF-16 code units`)
  return normalized
}

function localTimeMinutes(value: unknown, label: string): number {
  const text = requiredText(value, label)
  if (!localTimePattern.test(text)) throw new ShouhengCrosscheckError(`${label} must be an HH:MM local time`)
  const [hours, minutes] = text.split(':').map(Number)
  return hours! * 60 + minutes!
}

function recipientLocalMinutes(sendAt: string, timeZone: string): { minutes: number; localTime: string } {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(Date.parse(sendAt))
  const hour = parts.find((part) => part.type === 'hour')?.value
  const minute = parts.find((part) => part.type === 'minute')?.value
  if (hour === undefined || minute === undefined) throw new ShouhengCrosscheckError('recipient-local time could not be resolved')
  const hours = Number(hour) % 24
  return { minutes: hours * 60 + Number(minute), localTime: `${String(hours).padStart(2, '0')}:${minute}` }
}

export interface ShouhengQuietHoursCrosscheckInput {
  sendAt: string
  recipientTimeZone: string
  quietHours: { start: string; end: string }
}

/** Planned send instant × recipient-local quiet hours.  Judged on recipient-local time, never the sender's. */
export function crosscheckScheduleAgainstQuietHours(input: ShouhengQuietHoursCrosscheckInput): ShouhengCrosscheckResult {
  const sendAt = requiredText(input.sendAt, 'sendAt')
  if (!rfc3339Ms.test(sendAt) || Number.isNaN(Date.parse(sendAt))) {
    throw new ShouhengCrosscheckError('sendAt must be an RFC 3339 timestamp with at most millisecond precision')
  }
  const timeZone = requiredText(input.recipientTimeZone, 'recipientTimeZone')
  try {
    new Intl.DateTimeFormat('en-US', { timeZone })
  } catch {
    throw new ShouhengCrosscheckError('recipientTimeZone must be a valid IANA time zone')
  }
  const start = localTimeMinutes(input.quietHours.start, 'quietHours.start')
  const end = localTimeMinutes(input.quietHours.end, 'quietHours.end')
  const startText = input.quietHours.start.trim()
  const endText = input.quietHours.end.trim()
  if (start === end) return block(`Quiet window ${startText}-${endText} is empty or ambiguous; the planned send at ${sendAt} cannot be checked safely.`)
  const local = recipientLocalMinutes(sendAt, timeZone)
  const inside = start < end
    ? local.minutes >= start && local.minutes < end
    : local.minutes >= start || local.minutes < end
  if (inside) {
    return block(`Planned send at ${sendAt} falls at ${local.localTime} recipient-local time in ${timeZone}, inside the quiet window ${startText}-${endText}.`)
  }
  return allow(`Planned send at ${sendAt} falls at ${local.localTime} recipient-local time in ${timeZone}, outside the quiet window ${startText}-${endText}.`)
}

export interface ShouhengAudienceSide {
  buyerIds: string[]
  contactIds: string[]
}

export interface ShouhengAudienceScopeCrosscheckInput {
  approved: ShouhengAudienceSide
  recipients: ShouhengAudienceSide
}

/** Actual recipients × the approved audience scope.  Shrinking the scope is allowed; exceeding it is blocked. */
export function crosscheckRecipientsAgainstApprovedScope(input: ShouhengAudienceScopeCrosscheckInput): ShouhengCrosscheckResult {
  const approvedBuyers = new Set(input.approved.buyerIds.map((id, index) => requiredText(id, `approved.buyerIds[${index}]`)))
  const approvedContacts = new Set(input.approved.contactIds.map((id, index) => requiredText(id, `approved.contactIds[${index}]`)))
  const recipientBuyers = input.recipients.buyerIds.map((id, index) => requiredText(id, `recipients.buyerIds[${index}]`))
  const recipientContacts = input.recipients.contactIds.map((id, index) => requiredText(id, `recipients.contactIds[${index}]`))
  if (recipientBuyers.length + recipientContacts.length === 0) {
    return block('The actual recipient set is empty, so there is no send audience to compare with the approved scope.')
  }
  const outOfScope = [
    ...recipientBuyers.filter((id) => !approvedBuyers.has(id)),
    ...recipientContacts.filter((id) => !approvedContacts.has(id)),
  ]
  if (outOfScope.length > 0) {
    return block(`Recipients ${outOfScope.join(', ')} are outside the approved audience scope (approved buyers: ${[...approvedBuyers].join(', ') || 'none'}; approved contacts: ${[...approvedContacts].join(', ') || 'none'}).`)
  }
  return allow(`All ${recipientBuyers.length + recipientContacts.length} recipients are within the approved audience scope.`)
}

export interface ShouhengCitation {
  materialId: string
  conclusion: string
}

export interface ShouhengCitationCrosscheckInput {
  citations: ShouhengCitation[]
  attachments: ShouhengCitation[]
}

/** Body-cited conclusions × the conclusions of the attached materials.  A missing material counts as inconsistent. */
export function crosscheckCitationsAgainstAttachments(input: ShouhengCitationCrosscheckInput): ShouhengCrosscheckResult {
  const mismatches: string[] = []
  const attachments = new Map<string, string>()
  input.attachments.forEach((attachment, index) => {
    const materialId = requiredText(attachment.materialId, `attachments[${index}].materialId`)
    const conclusion = requiredText(attachment.conclusion, `attachments[${index}].conclusion`)
    if (attachments.has(materialId)) {
      mismatches.push(`material '${materialId}' appears more than once in the attached materials`)
      return
    }
    attachments.set(materialId, conclusion)
  })
  input.citations.forEach((citation, index) => {
    const materialId = requiredText(citation.materialId, `citations[${index}].materialId`)
    const conclusion = requiredText(citation.conclusion, `citations[${index}].conclusion`)
    const attached = attachments.get(materialId)
    if (attached === undefined) {
      mismatches.push(`the body cites material '${materialId}' with conclusion '${conclusion}', but no such material is attached`)
    } else if (attached !== conclusion) {
      mismatches.push(`the body cites '${conclusion}' from material '${materialId}', but the attached material concludes '${attached}'`)
    }
  })
  if (mismatches.length > 0) {
    return block(`Cited conclusions do not match the attached materials: ${mismatches.join('; ')}.`)
  }
  return allow(`Every cited conclusion matches the conclusion of its attached material.`)
}
