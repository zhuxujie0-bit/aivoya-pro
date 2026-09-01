const DEFAULT_FRESHNESS_MS = 5 * 60 * 1_000;

export function shouldSyncAccountProfile({
  profileUrl,
  lastProfileUrl,
  lastSyncedAt,
  now,
  freshnessMs = DEFAULT_FRESHNESS_MS,
}) {
  if (!profileUrl) return false;
  if (profileUrl !== lastProfileUrl) return true;
  if (!Number.isFinite(lastSyncedAt)) return true;
  return now - lastSyncedAt >= freshnessMs;
}
