import { describe, expect, it } from "vitest"

import { LEADS } from "./leads-data"

describe("lead pool data", () => {
  it("does not seed the lead pool with synthetic demo leads", () => {
    expect(LEADS).toEqual([])
  })
})
