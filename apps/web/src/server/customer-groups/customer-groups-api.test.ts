import { describe, expect, it } from "vitest"

import {
  handleCustomerGroupsApiRequest,
  type CustomerGroupRepository,
} from "./customer-groups-api"
import { createInMemoryCustomerGroupRepository } from "./customer-groups-in-memory-repository"

const TENANT = "default"

function ctx(userId: string, repository: CustomerGroupRepository) {
  return { tenantId: TENANT, userId, repository }
}

function get(path: string): Request {
  return new Request(`https://app.test${path}`, { method: "GET" })
}

function post(path: string, body: unknown): Request {
  return new Request(`https://app.test${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  })
}

function del(path: string): Request {
  return new Request(`https://app.test${path}`, { method: "DELETE" })
}

describe("customer groups api", () => {
  it("creates a group, then lists it with a zero member count", async () => {
    const repository = createInMemoryCustomerGroupRepository()
    const created = await handleCustomerGroupsApiRequest(
      post("/api/v1/customer-groups", { name: "US Mosquito Control Distributors" }),
      ctx("user-a", repository),
    )
    expect(created.status).toBe(201)
    const createdBody = await created.json()
    expect(createdBody.ok).toBe(true)
    expect(createdBody.group).toMatchObject({ name: "US Mosquito Control Distributors", memberCount: 0 })

    const listed = await handleCustomerGroupsApiRequest(get("/api/v1/customer-groups"), ctx("user-a", repository))
    const listedBody = await listed.json()
    expect(listedBody.groups).toHaveLength(1)
    expect(listedBody.groups[0].name).toBe("US Mosquito Control Distributors")
  })

  it("rejects a duplicate name for the same owner", async () => {
    const repository = createInMemoryCustomerGroupRepository()
    await handleCustomerGroupsApiRequest(post("/api/v1/customer-groups", { name: "Buyers" }), ctx("user-a", repository))
    const dup = await handleCustomerGroupsApiRequest(post("/api/v1/customer-groups", { name: "Buyers" }), ctx("user-a", repository))
    expect(dup.status).toBe(409)
    expect((await dup.json()).error.code).toBe("group_duplicate")
  })

  it("rejects an empty or missing name", async () => {
    const repository = createInMemoryCustomerGroupRepository()
    const blank = await handleCustomerGroupsApiRequest(post("/api/v1/customer-groups", { name: "   " }), ctx("user-a", repository))
    expect(blank.status).toBe(400)
    const missing = await handleCustomerGroupsApiRequest(post("/api/v1/customer-groups", {}), ctx("user-a", repository))
    expect(missing.status).toBe(400)
  })

  it("adds members idempotently and reports the member count", async () => {
    const repository = createInMemoryCustomerGroupRepository({ knownLeadIds: ["lead-1", "lead-2", "lead-3"] })
    const created = await handleCustomerGroupsApiRequest(post("/api/v1/customer-groups", { name: "G" }), ctx("user-a", repository))
    const groupId = (await created.json()).group.id

    const first = await handleCustomerGroupsApiRequest(
      post(`/api/v1/customer-groups/${groupId}/members`, { leadIds: ["lead-1", "lead-2"] }),
      ctx("user-a", repository),
    )
    expect((await first.json()).group.memberCount).toBe(2)

    // Re-adding lead-2 plus a new lead-3 must not double-count lead-2.
    const second = await handleCustomerGroupsApiRequest(
      post(`/api/v1/customer-groups/${groupId}/members`, { leadIds: ["lead-2", "lead-3"] }),
      ctx("user-a", repository),
    )
    expect((await second.json()).group.memberCount).toBe(3)
  })

  it("removes a member idempotently", async () => {
    const repository = createInMemoryCustomerGroupRepository({ knownLeadIds: ["lead-1"] })
    const created = await handleCustomerGroupsApiRequest(post("/api/v1/customer-groups", { name: "G" }), ctx("user-a", repository))
    const groupId = (await created.json()).group.id
    await handleCustomerGroupsApiRequest(post(`/api/v1/customer-groups/${groupId}/members`, { leadIds: ["lead-1"] }), ctx("user-a", repository))

    const removed = await handleCustomerGroupsApiRequest(del(`/api/v1/customer-groups/${groupId}/members/lead-1`), ctx("user-a", repository))
    expect((await removed.json()).group.memberCount).toBe(0)
    // Removing again is a no-op, not an error.
    const again = await handleCustomerGroupsApiRequest(del(`/api/v1/customer-groups/${groupId}/members/lead-1`), ctx("user-a", repository))
    expect(again.status).toBe(200)
  })

  it("keeps groups private: another user cannot see or mutate them", async () => {
    const repository = createInMemoryCustomerGroupRepository({ knownLeadIds: ["lead-1"] })
    const created = await handleCustomerGroupsApiRequest(post("/api/v1/customer-groups", { name: "A's group" }), ctx("user-a", repository))
    const groupId = (await created.json()).group.id

    // user-b sees an empty list...
    const listedByB = await handleCustomerGroupsApiRequest(get("/api/v1/customer-groups"), ctx("user-b", repository))
    expect((await listedByB.json()).groups).toHaveLength(0)

    // ...and cannot add members to user-a's group.
    const addByB = await handleCustomerGroupsApiRequest(
      post(`/api/v1/customer-groups/${groupId}/members`, { leadIds: ["lead-1"] }),
      ctx("user-b", repository),
    )
    expect(addByB.status).toBe(404)
    expect((await addByB.json()).error.code).toBe("group_not_found")
  })

  it("rejects unknown routes and methods", async () => {
    const repository = createInMemoryCustomerGroupRepository()
    const notFound = await handleCustomerGroupsApiRequest(get("/api/v1/customer-groups/x/other"), ctx("user-a", repository))
    expect(notFound.status).toBe(404)
    const wrongMethod = await handleCustomerGroupsApiRequest(del("/api/v1/customer-groups"), ctx("user-a", repository))
    expect(wrongMethod.status).toBe(405)
  })
})
