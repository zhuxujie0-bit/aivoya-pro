import { describe, expect, it } from "vitest"

import {
  mailboxRemainingCapacity,
  planMailboxRotation,
  type RotationMailbox,
} from "./mailbox-rotation"

const TODAY = "2026-08-17"

function mailbox(overrides: Partial<RotationMailbox> & Pick<RotationMailbox, "id">): RotationMailbox {
  return {
    email: `${overrides.id}@example.com`,
    status: "connected",
    dailyLimit: 40,
    sentToday: 0,
    sentTodayDate: TODAY,
    ...overrides,
  }
}

function recipients(count: number): string[] {
  return Array.from({ length: count }, (_, index) => `lead-${index + 1}@buyer.com`)
}

describe("mailboxRemainingCapacity", () => {
  it("returns full daily limit for a fresh connected mailbox", () => {
    expect(mailboxRemainingCapacity(mailbox({ id: "a" }), { today: TODAY })).toBe(40)
  })

  it("subtracts sends already made today", () => {
    expect(mailboxRemainingCapacity(mailbox({ id: "a", sentToday: 30 }), { today: TODAY })).toBe(10)
  })

  it("resets the counter when the recorded day is stale", () => {
    const stale = mailbox({ id: "a", sentToday: 40, sentTodayDate: "2026-08-16" })
    expect(mailboxRemainingCapacity(stale, { today: TODAY })).toBe(40)
  })

  it("excludes disconnected mailboxes", () => {
    expect(mailboxRemainingCapacity(mailbox({ id: "a", status: "error" }), { today: TODAY })).toBe(0)
  })

  it("caps warming mailboxes at the warming daily cap", () => {
    const warming = mailbox({ id: "a", status: "warming", sentToday: 3 })
    expect(mailboxRemainingCapacity(warming, { today: TODAY, warmingDailyCap: 10 })).toBe(7)
  })

  it("applies an optional per-run ceiling", () => {
    expect(mailboxRemainingCapacity(mailbox({ id: "a" }), { today: TODAY, maxPerMailbox: 5 })).toBe(5)
  })

  it("never returns a negative remaining capacity", () => {
    expect(mailboxRemainingCapacity(mailbox({ id: "a", sentToday: 100 }), { today: TODAY })).toBe(0)
  })
})

describe("planMailboxRotation", () => {
  it("spreads recipients evenly across mailboxes via round robin", () => {
    const plan = planMailboxRotation(
      [mailbox({ id: "a" }), mailbox({ id: "b" }), mailbox({ id: "c" })],
      recipients(9),
      { today: TODAY },
    )
    expect(plan.assignments.map((a) => a.recipients.length)).toEqual([3, 3, 3])
    expect(plan.deferred).toHaveLength(0)
    expect(plan.eligibleMailboxCount).toBe(3)
    // Every recipient is assigned exactly once.
    const assigned = plan.assignments.flatMap((a) => a.recipients)
    expect(new Set(assigned).size).toBe(9)
  })

  it("gives the remainder to the earliest mailboxes but never overloads one", () => {
    const plan = planMailboxRotation(
      [mailbox({ id: "a" }), mailbox({ id: "b" })],
      recipients(5),
      { today: TODAY },
    )
    expect(plan.assignments.map((a) => a.recipients.length)).toEqual([3, 2])
  })

  it("respects each mailbox's remaining capacity", () => {
    const plan = planMailboxRotation(
      [mailbox({ id: "a", dailyLimit: 2 }), mailbox({ id: "b", dailyLimit: 40 })],
      recipients(10),
      { today: TODAY },
    )
    const byId = Object.fromEntries(plan.assignments.map((a) => [a.mailboxId, a.recipients.length]))
    expect(byId.a).toBe(2)
    expect(byId.b).toBe(8)
    expect(plan.deferred).toHaveLength(0)
  })

  it("defers recipients that exceed the total remaining capacity", () => {
    const plan = planMailboxRotation(
      [mailbox({ id: "a", dailyLimit: 2 }), mailbox({ id: "b", dailyLimit: 3 })],
      recipients(10),
      { today: TODAY },
    )
    expect(plan.totalCapacity).toBe(5)
    expect(plan.assignments.flatMap((a) => a.recipients)).toHaveLength(5)
    expect(plan.deferred).toHaveLength(5)
  })

  it("skips mailboxes with no capacity left today", () => {
    const plan = planMailboxRotation(
      [mailbox({ id: "a", sentToday: 40 }), mailbox({ id: "b" })],
      recipients(4),
      { today: TODAY },
    )
    expect(plan.assignments).toHaveLength(1)
    expect(plan.assignments[0]?.mailboxId).toBe("b")
    expect(plan.assignments[0]?.recipients).toHaveLength(4)
  })

  it("defers everything when no mailbox is eligible", () => {
    const plan = planMailboxRotation(
      [mailbox({ id: "a", status: "error" }), mailbox({ id: "b", status: "disconnected" })],
      recipients(3),
      { today: TODAY },
    )
    expect(plan.assignments).toHaveLength(0)
    expect(plan.deferred).toHaveLength(3)
    expect(plan.totalCapacity).toBe(0)
  })

  it("blends warming and connected mailboxes under their respective caps", () => {
    const plan = planMailboxRotation(
      [mailbox({ id: "a", status: "warming" }), mailbox({ id: "b", status: "connected" })],
      recipients(50),
      { today: TODAY, warmingDailyCap: 5 },
    )
    const byId = Object.fromEntries(plan.assignments.map((a) => [a.mailboxId, a.recipients.length]))
    expect(byId.a).toBe(5) // warming capped
    expect(byId.b).toBe(40) // connected full limit
    expect(plan.deferred).toHaveLength(5) // 50 - 45
  })

  it("returns an empty plan for an empty recipient list", () => {
    const plan = planMailboxRotation([mailbox({ id: "a" })], [], { today: TODAY })
    expect(plan.assignments).toHaveLength(0)
    expect(plan.deferred).toHaveLength(0)
  })
})
