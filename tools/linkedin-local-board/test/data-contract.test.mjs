import assert from 'node:assert/strict';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import { loadBoardState } from '../server.mjs';

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));

test('shipped runtime snapshot is deterministic synthetic replay with live access disabled', async () => {
  const state = await loadBoardState(join(ROOT, 'data'));
  assert.equal(state.runtime.sourceMode, 'SYNTHETIC_REPLAY');
  assert.equal(state.runtime.liveAccess, 'LIVE_DISABLED');
  assert.ok(state.runtime.snapshotId.startsWith('synthetic-'));
  assert.ok(state.runtime.tasks.length > 0);
  assert.ok(state.runtime.evidence.every((item) => item.kind === 'SYNTHETIC_FIXTURE'));
  assert.ok(state.runtime.evidence.every((item) => item.reference.startsWith('fixture://')));
});

test('shipped project progress comes from the project state file', async () => {
  const state = await loadBoardState(join(ROOT, 'data'));
  assert.equal(state.project.projectName, 'LinkedIn 本地只读任务看板');
  assert.ok(state.project.milestones.length >= 4);
  assert.ok(state.project.overallProgress >= 0 && state.project.overallProgress <= 100);
});

test('shipped employment claims preserve truth labels', async () => {
  const state = await loadBoardState(join(ROOT, 'data'));
  const claims = state.runtime.tasks
    .map((task) => task.employmentClaim)
    .filter(Boolean);
  assert.ok(claims.some((claim) => claim.state === 'PRESENT'));
  assert.ok(claims.some((claim) => claim.state === 'UNKNOWN'));
  assert.ok(
    claims
      .filter((claim) => claim.state === 'PRESENT')
      .every((claim) => claim.display === '资料声明当前任职'),
  );
  assert.ok(
    claims
      .filter((claim) => claim.state === 'UNKNOWN')
      .every((claim) => claim.display === '未知（证据不足，不代表否定）'),
  );
});
