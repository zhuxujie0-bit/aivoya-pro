import type { Lead } from "./leads-data"

export function mergePersistedLeads(
  current: readonly Lead[],
  incoming: readonly Lead[],
  locallyMutatedIds: ReadonlySet<string>,
): Lead[] {
  const currentById = new Map(current.map((lead) => [lead.id, lead]))
  const merged: Lead[] = []
  const seen = new Set<string>()

  for (const persisted of incoming) {
    if (seen.has(persisted.id)) continue
    seen.add(persisted.id)
    const local = currentById.get(persisted.id)
    merged.push(locallyMutatedIds.has(persisted.id) && local ? local : persisted)
  }

  for (const lead of current) {
    if (seen.has(lead.id)) continue
    seen.add(lead.id)
    merged.push(lead)
  }

  return merged
}

export function upsertPersistedLead(current: readonly Lead[], saved: Lead): Lead[] {
  return [saved, ...current.filter((lead) => lead.id !== saved.id)]
}
