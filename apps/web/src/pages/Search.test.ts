import { describe, expect, it } from "vitest"

import { autoSavedSearchResultIds } from "./Search"
import type { Task3DisplayResult } from "@/components/pages/search/task3-real-data-workflow"

function row(id: string): Task3DisplayResult {
  return { id } as Task3DisplayResult
}

describe("autoSavedSearchResultIds", () => {
  it("marks only search results already materialized as persisted leads", () => {
    const ids = autoSavedSearchResultIds([
      { id: "result-a", lead: { id: "lead-a" } },
      { id: "result-b" },
      { id: "result-c", lead: null },
      { id: "result-d", lead: { id: "lead-d" } },
    ], [row("result-a"), row("result-b"), row("result-c"), row("result-d")])
    expect([...ids]).toEqual(["result-a", "result-d"])
  })
})
