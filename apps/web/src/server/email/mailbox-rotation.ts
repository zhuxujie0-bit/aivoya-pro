// Mailbox rotation planner.
//
// Cold-outreach deliverability depends on spreading a batch of recipients across
// many connected mailboxes instead of blasting them all from one address. Each
// mailbox may only safely send a small number of messages per day (see the 40/day
// provider defaults), and mailboxes that are still "warming" must send even fewer.
//
// This module is the pure decision layer: given the eligible mailboxes and the
// recipients, it decides who is sent from which mailbox. It performs no I/O so it
// can be unit-tested exhaustively; the caller (executeRotatedSend) is responsible
// for actually sending each assigned batch through the existing per-mailbox path.

export interface RotationMailbox {
  id: string
  email: string
  /** Account lifecycle status; only "connected" and "warming" mailboxes may send. */
  status: string
  /** Configured maximum sends per day for this mailbox. */
  dailyLimit: number
  /** Sends already made on `sentTodayDate`. */
  sentToday: number
  /** ISO date (yyyy-mm-dd) the `sentToday` counter refers to. */
  sentTodayDate: string
}

export interface MailboxRotationOptions {
  /** Today's key (yyyy-mm-dd) used to reset stale per-day counters. */
  today: string
  /** Hard cap applied to warming mailboxes regardless of their daily limit. */
  warmingDailyCap?: number
  /** Optional per-run ceiling applied to every mailbox (e.g. pacing a single blast). */
  maxPerMailbox?: number
}

export interface MailboxAssignment<Recipient> {
  mailboxId: string
  email: string
  recipients: Recipient[]
}

export interface MailboxRotationPlan<Recipient> {
  assignments: MailboxAssignment<Recipient>[]
  /** Recipients that exceeded the total remaining daily capacity of all mailboxes. */
  deferred: Recipient[]
  /** Sum of remaining capacity across eligible mailboxes. */
  totalCapacity: number
  eligibleMailboxCount: number
}

const DEFAULT_WARMING_DAILY_CAP = 10

/**
 * Remaining sends a mailbox may make right now, honouring day resets, warming
 * caps and an optional per-run ceiling. Returns 0 for ineligible mailboxes.
 */
export function mailboxRemainingCapacity(mailbox: RotationMailbox, options: MailboxRotationOptions): number {
  if (mailbox.status !== "connected" && mailbox.status !== "warming") return 0

  const usedToday = mailbox.sentTodayDate === options.today ? mailbox.sentToday : 0
  let remaining = mailbox.dailyLimit - usedToday

  if (mailbox.status === "warming") {
    const cap = options.warmingDailyCap ?? DEFAULT_WARMING_DAILY_CAP
    remaining = Math.min(remaining, cap - usedToday)
  }
  if (options.maxPerMailbox !== undefined) {
    remaining = Math.min(remaining, options.maxPerMailbox)
  }
  return Math.max(0, remaining)
}

/**
 * Distribute recipients across eligible mailboxes using capacity-aware round
 * robin. Each pass hands one recipient to every mailbox that still has room, so
 * volume is spread evenly rather than filling one mailbox before the next.
 * Recipients that do not fit anywhere are returned in `deferred`.
 */
export function planMailboxRotation<Recipient>(
  mailboxes: readonly RotationMailbox[],
  recipients: readonly Recipient[],
  options: MailboxRotationOptions,
): MailboxRotationPlan<Recipient> {
  // Deterministic ordering keeps planning reproducible and testable.
  const eligible = mailboxes
    .map((mailbox) => ({ mailbox, remaining: mailboxRemainingCapacity(mailbox, options) }))
    .filter((entry) => entry.remaining > 0)
    .sort((a, b) => a.mailbox.id.localeCompare(b.mailbox.id))

  const totalCapacity = eligible.reduce((sum, entry) => sum + entry.remaining, 0)
  const buckets = eligible.map((entry) => ({
    mailboxId: entry.mailbox.id,
    email: entry.mailbox.email,
    remaining: entry.remaining,
    recipients: [] as Recipient[],
  }))

  let index = 0
  const queue = [...recipients]
  const deferred: Recipient[] = []

  while (queue.length > 0) {
    const bucket = buckets[index % buckets.length]
    // If every bucket is full the remaining recipients cannot be placed today.
    if (buckets.every((candidate) => candidate.remaining <= 0)) break
    if (bucket && bucket.remaining > 0) {
      bucket.recipients.push(queue.shift() as Recipient)
      bucket.remaining -= 1
    }
    index += 1
  }
  deferred.push(...queue)

  return {
    assignments: buckets
      .filter((bucket) => bucket.recipients.length > 0)
      .map((bucket) => ({ mailboxId: bucket.mailboxId, email: bucket.email, recipients: bucket.recipients })),
    deferred,
    totalCapacity,
    eligibleMailboxCount: eligible.length,
  }
}
