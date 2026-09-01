import assert from 'node:assert/strict';
import test from 'node:test';

import { shouldSyncAccountProfile } from '../account-sync-policy.mjs';

test('本人主页变化时立即重新同步账号', () => {
  assert.equal(shouldSyncAccountProfile({
    profileUrl: 'https://www.linkedin.com/in/new-account/',
    lastProfileUrl: 'https://www.linkedin.com/in/old-account/',
    lastSyncedAt: 1_788_255_000_000,
    now: 1_788_255_001_000,
  }), true);
});

test('同一账号在新鲜期内不重复加载资料页', () => {
  assert.equal(shouldSyncAccountProfile({
    profileUrl: 'https://www.linkedin.com/in/sample-person/',
    lastProfileUrl: 'https://www.linkedin.com/in/sample-person/',
    lastSyncedAt: 1_788_255_000_000,
    now: 1_788_255_001_000,
  }), false);
});

test('同一账号超过新鲜期后允许刷新资料声明', () => {
  assert.equal(shouldSyncAccountProfile({
    profileUrl: 'https://www.linkedin.com/in/sample-person/',
    lastProfileUrl: 'https://www.linkedin.com/in/sample-person/',
    lastSyncedAt: 1_788_255_000_000,
    now: 1_788_255_301_000,
  }), true);
});
