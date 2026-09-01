import assert from 'node:assert/strict';
import { mkdtemp, mkdir, rename, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

import {
  createBoardServer,
  loadBoardState,
  validateRuntimeSnapshot,
} from '../server.mjs';

const SAMPLE_PROJECT = {
  schemaVersion: 1,
  projectName: 'Test board',
  updatedAt: '2026-09-01T08:00:00.000Z',
  overallProgress: 25,
  milestones: [
    {
      id: 'M-1',
      title: 'Snapshot contract',
      status: 'IN_PROGRESS',
      progress: 25,
      note: 'Fixture',
    },
  ],
};

const SAMPLE_RUNTIME = {
  schemaVersion: 1,
  snapshotId: 'synthetic-test-001',
  generatedAt: '2026-09-01T08:00:00.000Z',
  sourceMode: 'SYNTHETIC_REPLAY',
  liveAccess: 'LIVE_DISABLED',
  connections: [
    {
      id: 'linkedin',
      label: 'LinkedIn',
      status: 'LIVE_DISABLED',
      detail: 'No session exists.',
    },
  ],
  tasks: [
    {
      id: 'TASK-1',
      title: 'Evaluate synthetic profile',
      target: 'SYNTHETIC_PROFILE_A',
      status: 'COMPLETED',
      stage: 'Evidence evaluation',
      employmentClaim: {
        state: 'PRESENT',
        display: '资料声明当前任职',
      },
      result: {
        summary: 'Synthetic result only.',
        confidence: 'DETERMINISTIC_FIXTURE',
      },
      evidenceIds: ['EV-1'],
    },
  ],
  evidence: [
    {
      id: 'EV-1',
      taskId: 'TASK-1',
      kind: 'SYNTHETIC_FIXTURE',
      reference: 'fixture://synthetic/profile-a',
      summary: 'No external source.',
    },
  ],
  events: [
    {
      id: 'EVENT-1',
      at: '2026-09-01T08:00:00.000Z',
      level: 'INFO',
      message: 'Synthetic replay loaded.',
    },
  ],
};

async function makeFixture() {
  const root = await mkdtemp(join(tmpdir(), 'linkedin-local-board-'));
  const publicDir = join(root, 'public');
  const dataDir = join(root, 'data');
  await mkdir(publicDir);
  await mkdir(dataDir);
  await writeFile(join(publicDir, 'index.html'), '<!doctype html><title>Board</title>');
  await writeFile(join(publicDir, 'styles.css'), 'body { color: #111; }');
  await writeFile(join(publicDir, 'app.js'), 'globalThis.boardLoaded = true;');
  await writeFile(join(dataDir, 'project-state.json'), JSON.stringify(SAMPLE_PROJECT));
  await writeFile(join(dataDir, 'runtime-snapshot.json'), JSON.stringify(SAMPLE_RUNTIME));
  await writeFile(join(root, 'secret.txt'), 'must-not-leak');
  return { root, publicDir, dataDir };
}

async function listen(server) {
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  const address = server.address();
  assert.equal(typeof address, 'object');
  return `http://127.0.0.1:${address.port}`;
}

test('GET /api/state reads both state files and exposes explicit truth semantics', async (t) => {
  const fixture = await makeFixture();
  t.after(() => rm(fixture.root, { recursive: true, force: true }));
  const server = createBoardServer(fixture);
  t.after(() => server.close());
  const baseUrl = await listen(server);

  const response = await fetch(`${baseUrl}/api/state`);
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('cache-control'), 'no-store');
  assert.match(response.headers.get('content-security-policy'), /default-src 'self'/);
  assert.match(response.headers.get('content-security-policy'), /connect-src 'self'/);
  const state = await response.json();
  assert.equal(state.project.overallProgress, 25);
  assert.equal(state.runtime.sourceMode, 'SYNTHETIC_REPLAY');
  assert.equal(state.runtime.liveAccess, 'LIVE_DISABLED');
  assert.equal(state.truth.unknownMeaning, 'UNKNOWN ≠ FALSE');
  assert.equal(state.truth.presentMeaning, '资料声明当前任职');
});

test('GET /api/state re-reads atomically replaced project state on every request', async (t) => {
  const fixture = await makeFixture();
  t.after(() => rm(fixture.root, { recursive: true, force: true }));
  const server = createBoardServer(fixture);
  t.after(() => server.close());
  const baseUrl = await listen(server);

  const first = await (await fetch(`${baseUrl}/api/state`)).json();
  assert.equal(first.project.overallProgress, 25);

  const replacement = {
    ...SAMPLE_PROJECT,
    overallProgress: 80,
    updatedAt: '2026-09-01T08:01:00.000Z',
  };
  const tempPath = join(fixture.dataDir, 'project-state.json.tmp');
  await writeFile(tempPath, JSON.stringify(replacement));
  await rename(tempPath, join(fixture.dataDir, 'project-state.json'));

  const second = await (await fetch(`${baseUrl}/api/state`)).json();
  assert.equal(second.project.overallProgress, 80);
});

test('HEAD returns headers without a body for API and static assets', async (t) => {
  const fixture = await makeFixture();
  t.after(() => rm(fixture.root, { recursive: true, force: true }));
  const server = createBoardServer(fixture);
  t.after(() => server.close());
  const baseUrl = await listen(server);

  for (const route of ['/api/state', '/styles.css']) {
    const response = await fetch(`${baseUrl}${route}`, { method: 'HEAD' });
    assert.equal(response.status, 200);
    assert.equal(await response.text(), '');
    assert.equal(response.headers.get('cache-control'), 'no-store');
  }
});

test('non-GET/HEAD methods fail closed with 405', async (t) => {
  const fixture = await makeFixture();
  t.after(() => rm(fixture.root, { recursive: true, force: true }));
  const server = createBoardServer(fixture);
  t.after(() => server.close());
  const baseUrl = await listen(server);

  const response = await fetch(`${baseUrl}/api/state`, { method: 'POST' });
  assert.equal(response.status, 405);
  assert.equal(response.headers.get('allow'), 'GET, HEAD');
  assert.equal(response.headers.get('cache-control'), 'no-store');
});

test('encoded path traversal is rejected and cannot expose adjacent files', async (t) => {
  const fixture = await makeFixture();
  t.after(() => rm(fixture.root, { recursive: true, force: true }));
  const server = createBoardServer(fixture);
  t.after(() => server.close());
  const baseUrl = await listen(server);

  const response = await fetch(`${baseUrl}/%2e%2e%2fsecret.txt`);
  assert.equal(response.status, 403);
  assert.doesNotMatch(await response.text(), /must-not-leak/);
});

test('static serving is an allowlist rather than arbitrary filesystem access', async (t) => {
  const fixture = await makeFixture();
  t.after(() => rm(fixture.root, { recursive: true, force: true }));
  const server = createBoardServer(fixture);
  t.after(() => server.close());
  const baseUrl = await listen(server);

  const indexResponse = await fetch(`${baseUrl}/`);
  assert.equal(indexResponse.status, 200);
  assert.match(indexResponse.headers.get('content-type'), /^text\/html/);

  const secretResponse = await fetch(`${baseUrl}/secret.txt`);
  assert.equal(secretResponse.status, 404);
  assert.doesNotMatch(await secretResponse.text(), /must-not-leak/);
});

test('runtime contract rejects misleading PRESENT wording', () => {
  const invalid = structuredClone(SAMPLE_RUNTIME);
  invalid.tasks[0].employmentClaim.display = '已确认当前任职';

  assert.throws(
    () => validateRuntimeSnapshot(invalid),
    /PRESENT must display exactly “资料声明当前任职”/,
  );
});

test('runtime contract preserves UNKNOWN as evidence insufficiency, not false', () => {
  const valid = structuredClone(SAMPLE_RUNTIME);
  valid.tasks[0].employmentClaim = {
    state: 'UNKNOWN',
    display: '未知（证据不足，不代表否定）',
  };
  assert.doesNotThrow(() => validateRuntimeSnapshot(valid));

  valid.tasks[0].employmentClaim.display = '否';
  assert.throws(
    () => validateRuntimeSnapshot(valid),
    /UNKNOWN must remain evidence-insufficient/,
  );
});

test('loadBoardState fails closed when a state file is malformed', async (t) => {
  const fixture = await makeFixture();
  t.after(() => rm(fixture.root, { recursive: true, force: true }));
  await writeFile(join(fixture.dataDir, 'runtime-snapshot.json'), '{not-json');

  await assert.rejects(() => loadBoardState(fixture.dataDir), /Invalid JSON/);
});
