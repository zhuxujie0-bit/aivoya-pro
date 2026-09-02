import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { dirname, join, relative as pathRelative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';

const ROOT = fileURLToPath(new URL('..', import.meta.url));

test('Electron production files include the complete desktop local import closure and exclude old runners', async () => {
  const builder = await readFile(join(ROOT, 'electron-builder.yml'), 'utf8');
  assert.doesNotMatch(builder, /^\s*-\s+(?:collection-runner|webbridge-client)\.mjs\s*$/mu);
  const files = new Set([...builder.matchAll(/^\s*-\s+([^\s#]+)\s*$/gmu)].map((match) => match[1]));
  const visited = new Set();
  const entry = JSON.parse(await readFile(join(ROOT, 'package.json'), 'utf8')).main;
  assert.ok(files.has(entry), `package.json main ${entry} 不在 production files`);
  const pending = [entry, 'desktop.mjs', 'server.mjs'];
  while (pending.length) {
    const relative = pending.pop();
    if (!relative || visited.has(relative)) continue;
    visited.add(relative);
    const source = await readFile(join(ROOT, relative), 'utf8');
    for (const match of source.matchAll(/from\s+['"](\.\.?\/[^'"]+)['"]/gu)) {
      const dependency = pathRelative(ROOT, resolve(ROOT, dirname(relative), match[1]));
      const normalized = dependency.endsWith('.mjs') || dependency.endsWith('.cjs') ? dependency : `${dependency}.mjs`;
      assert.ok(files.has(normalized) || (normalized.startsWith('operators/') && files.has('operators/**')), `${relative} import ${normalized} 不在 production files`);
      pending.push(normalized);
    }
  }
  assert.ok(visited.has('continuous-collection-workflow.mjs'));
  assert.ok(visited.has('collector-event-store.mjs'));
  assert.ok(visited.has('collector-task-store.mjs'));
  assert.ok(visited.has('native-page-driver.mjs'));
  assert.ok(visited.has('runtime-projection.mjs'));
  assert.ok(visited.has('edge-launcher.mjs'));
  assert.ok(visited.has('browser-bridge-server.mjs'));
});
