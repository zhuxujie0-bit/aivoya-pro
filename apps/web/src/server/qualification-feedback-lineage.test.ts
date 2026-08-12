import { describe, expect, it } from "vitest"

import { NORMALIZED_OUTCOME_TYPES } from "./qualification-feedback-lineage"

describe("qualification feedback lineage domain", () => {
  it("keeps uncertain outcome classification explicit", () => {
    expect(NORMALIZED_OUTCOME_TYPES).toContain("UNKNOWN")
    expect(NORMALIZED_OUTCOME_TYPES).toHaveLength(13)
  })
})
