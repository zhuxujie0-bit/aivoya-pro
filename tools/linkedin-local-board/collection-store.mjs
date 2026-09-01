import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

import {
  canonicalizeLinkedInProfileUrl,
  validateCollectionRecord,
} from './collection-contract.mjs';
import { updateRuntimeSnapshot } from './runtime-store.mjs';

const DEFAULT_FRESHNESS_MS = 24 * 60 * 60 * 1_000;
const DEFAULT_MAX_RECORDS = 50;

export function createCollectionStore(dataDir, {
  freshnessMs = DEFAULT_FRESHNESS_MS,
  maxRecords = DEFAULT_MAX_RECORDS,
} = {}) {
  validateStoreOptions(freshnessMs, maxRecords);
  return Object.freeze({
    findFresh(profileUrl, now = new Date()) {
      return findFreshCollection(dataDir, profileUrl, now, freshnessMs);
    },
    save(record) {
      return storeCollectionRecord(dataDir, record, { maxRecords });
    },
  });
}

export async function storeCollectionRecord(
  dataDir,
  record,
  { maxRecords = DEFAULT_MAX_RECORDS } = {},
) {
  validateStoreOptions(DEFAULT_FRESHNESS_MS, maxRecords);
  validateCollectionRecord(record);
  await updateRuntimeSnapshot(dataDir, (runtime) => {
    const cache = Array.isArray(runtime.collectionCache) ? runtime.collectionCache : [];
    for (const cached of cache) validateCollectionRecord(cached);
    const collectionCache = [
      record,
      ...cache.filter(({ profileUrl }) => profileUrl !== record.profileUrl),
    ].slice(0, maxRecords);
    return {
      ...runtime,
      updatedAt: newestTimestamp(runtime.updatedAt, record.observedAt),
      collectionCache,
    };
  });
  return record;
}

async function findFreshCollection(dataDir, profileUrl, now, freshnessMs) {
  const canonicalUrl = canonicalizeLinkedInProfileUrl(profileUrl);
  const nowMs = normalizeNow(now);
  const runtime = JSON.parse(await readFile(join(dataDir, 'runtime-snapshot.json'), 'utf8'));
  const cache = Array.isArray(runtime.collectionCache) ? runtime.collectionCache : [];
  for (const record of cache) validateCollectionRecord(record);
  const record = cache.find((candidate) => candidate.profileUrl === canonicalUrl);
  if (!record) return null;
  const age = nowMs - Date.parse(record.observedAt);
  return age >= 0 && age <= freshnessMs ? record : null;
}

function validateStoreOptions(freshnessMs, maxRecords) {
  if (!Number.isSafeInteger(freshnessMs) || freshnessMs < 0) {
    throw new TypeError('缓存新鲜度无效');
  }
  if (!Number.isSafeInteger(maxRecords) || maxRecords < 1 || maxRecords > 100) {
    throw new TypeError('缓存记录上限无效');
  }
}

function normalizeNow(value) {
  const timestamp = value instanceof Date ? value.getTime() : Date.parse(value);
  if (!Number.isFinite(timestamp)) throw new TypeError('缓存查询时间无效');
  return timestamp;
}

function newestTimestamp(left, right) {
  return Date.parse(left) >= Date.parse(right) ? left : right;
}
