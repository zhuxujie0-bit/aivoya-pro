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

function patch(path: string, body: unknown): Request {
  return new Request(`https://app.test${path}`, {
    method: "PATCH",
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

  it("renames a group and keeps its members", async () => {
    const repository = createInMemoryCustomerGroupRepository({ knownLeadIds: ["lead-1"] })
    const created = await handleCustomerGroupsApiRequest(post("/api/v1/customer-groups", { name: "Old name" }), ctx("user-a", repository))
    const groupId = (await created.json()).group.id
    await handleCustomerGroupsApiRequest(post(`/api/v1/customer-groups/${groupId}/members`, { leadIds: ["lead-1"] }), ctx("user-a", repository))

    const renamed = await handleCustomerGroupsApiRequest(patch(`/api/v1/customer-groups/${groupId}`, { name: "New name" }), ctx("user-a", repository))
    expect(renamed.status).toBe(200)
    // A rename touches the name only — the membership count must survive it.
    expect((await renamed.json()).group).toMatchObject({ id: groupId, name: "New name", memberCount: 1 })

    const listed = await handleCustomerGroupsApiRequest(get("/api/v1/customer-groups"), ctx("user-a", repository))
    expect((await listed.json()).groups.map((group: { name: string }) => group.name)).toEqual(["New name"])
  })

  it("rejects renaming onto another of the owner's group names, but allows a no-op rename", async () => {
    const repository = createInMemoryCustomerGroupRepository()
    await handleCustomerGroupsApiRequest(post("/api/v1/customer-groups", { name: "Buyers" }), ctx("user-a", repository))
    const second = await handleCustomerGroupsApiRequest(post("/api/v1/customer-groups", { name: "Prospects" }), ctx("user-a", repository))
    const groupId = (await second.json()).group.id

    const clash = await handleCustomerGroupsApiRequest(patch(`/api/v1/customer-groups/${groupId}`, { name: "Buyers" }), ctx("user-a", repository))
    expect(clash.status).toBe(409)
    expect((await clash.json()).error.code).toBe("group_duplicate")

    // Renaming to its own current name hits the same row, so it must not report a conflict.
    const sameName = await handleCustomerGroupsApiRequest(patch(`/api/v1/customer-groups/${groupId}`, { name: "Prospects" }), ctx("user-a", repository))
    expect(sameName.status).toBe(200)
  })

  it("deletes a group and its membership without deleting the leads", async () => {
    const repository = createInMemoryCustomerGroupRepository({ knownLeadIds: ["lead-1"] })
    const created = await handleCustomerGroupsApiRequest(post("/api/v1/customer-groups", { name: "Doomed" }), ctx("user-a", repository))
    const groupId = (await created.json()).group.id
    await handleCustomerGroupsApiRequest(post(`/api/v1/customer-groups/${groupId}/members`, { leadIds: ["lead-1"] }), ctx("user-a", repository))

    const deleted = await handleCustomerGroupsApiRequest(del(`/api/v1/customer-groups/${groupId}`), ctx("user-a", repository))
    expect(deleted.status).toBe(200)
    expect((await deleted.json()).ok).toBe(true)

    // The group and its membership rows are gone...
    const listed = await handleCustomerGroupsApiRequest(get("/api/v1/customer-groups"), ctx("user-a", repository))
    expect((await listed.json()).groups).toHaveLength(0)
    const staleMember = await handleCustomerGroupsApiRequest(del(`/api/v1/customer-groups/${groupId}/members/lead-1`), ctx("user-a", repository))
    expect(staleMember.status).toBe(404)

    // ...but lead-1 itself still exists in the customer library and can be regrouped.
    const regrouped = await handleCustomerGroupsApiRequest(post("/api/v1/customer-groups", { name: "Reborn" }), ctx("user-a", repository))
    const newGroupId = (await regrouped.json()).group.id
    const readded = await handleCustomerGroupsApiRequest(
      post(`/api/v1/customer-groups/${newGroupId}/members`, { leadIds: ["lead-1"] }),
      ctx("user-a", repository),
    )
    expect((await readded.json()).group.memberCount).toBe(1)
  })

  it("keeps rename and delete private: another user cannot touch them", async () => {
    const repository = createInMemoryCustomerGroupRepository()
    const created = await handleCustomerGroupsApiRequest(post("/api/v1/customer-groups", { name: "A's group" }), ctx("user-a", repository))
    const groupId = (await created.json()).group.id

    const renameByB = await handleCustomerGroupsApiRequest(patch(`/api/v1/customer-groups/${groupId}`, { name: "B's group" }), ctx("user-b", repository))
    expect(renameByB.status).toBe(404)
    expect((await renameByB.json()).error.code).toBe("group_not_found")

    const deleteByB = await handleCustomerGroupsApiRequest(del(`/api/v1/customer-groups/${groupId}`), ctx("user-b", repository))
    expect(deleteByB.status).toBe(404)
    expect((await deleteByB.json()).error.code).toBe("group_not_found")

    // user-a's group is untouched by both attempts.
    const listed = await handleCustomerGroupsApiRequest(get("/api/v1/customer-groups"), ctx("user-a", repository))
    expect((await listed.json()).groups[0].name).toBe("A's group")
  })

  it("rejects unknown routes and methods", async () => {
    const repository = createInMemoryCustomerGroupRepository()
    const notFound = await handleCustomerGroupsApiRequest(get("/api/v1/customer-groups/x/other"), ctx("user-a", repository))
    expect(notFound.status).toBe(404)
    const wrongMethod = await handleCustomerGroupsApiRequest(del("/api/v1/customer-groups"), ctx("user-a", repository))
    expect(wrongMethod.status).toBe(405)
  })
})
