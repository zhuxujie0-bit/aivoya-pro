/**
 * Localhost server for the LinkedIn capability atlas.
 *
 * Port 3388, so it never collides with the collector board on 3377, and it does
 * not touch that server's routes or behaviour.
 *
 * Nothing here reaches LinkedIn. The only inputs are files inside this repo:
 * the operator registry, the agent-contracts operator directory, and the two
 * research documents. The model is rebuilt on every request so editing a
 * document or adding a contract directory shows up on refresh.
 */

import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { buildAtlas } from './atlas-model.mjs';
import { atlasStylesheet } from './atlas-css.mjs';
import { renderAtlasHtml } from './atlas-view.mjs';
import { runFixture } from './fixture-run.mjs';

export const HOST = '127.0.0.1';
export const PORT = 3388;

const ATLAS_DIR = dirname(fileURLToPath(import.meta.url));
const BOARD_ROOT = dirname(ATLAS_DIR);
const REPO_ROOT = resolve(BOARD_ROOT, '..', '..');

export const DEFAULT_PATHS = Object.freeze({
  contractsRoot: join(REPO_ROOT, 'packages', 'agent-contracts', 'operators'),
  playbookPath: join(BOARD_ROOT, 'research', 'linkedin-collection-playbook.md'),
  interfaceMapPath: join(BOARD_ROOT, 'research', 'linkedin-interface-map.md'),
  designTokensPath: join(BOARD_ROOT, 'src', 'renderer', 'index.css'),
  registryPath: join(BOARD_ROOT, 'operator-registry.mjs'),
  clientScriptPath: join(ATLAS_DIR, 'atlas-client.js'),
});

const SECURITY_HEADERS = Object.freeze({
  'content-security-policy': "default-src 'none'; style-src 'self'; script-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'none'",
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'no-referrer',
  'cache-control': 'no-store',
});

/**
 * Re-import the registry with a cache-busting query so an edit to
 * operator-registry.mjs is picked up by a browser refresh, not only by a
 * restart. Local dev tool; the cost of the extra module instances is fine and
 * the honesty of "refresh reflects the code" is the point.
 */
async function loadRegistry(registryPath) {
  const url = pathToFileURL(registryPath);
  url.searchParams.set('atlas', String(Date.now()));
  const module = await import(url.href);
  return { registry: module.OPERATOR_REGISTRY, contractOf: module.operatorContract, getOperatorDefinition: module.getOperatorDefinition };
}

export async function loadAtlas(paths = DEFAULT_PATHS) {
  const { registry, contractOf } = await loadRegistry(paths.registryPath);
  const model = await buildAtlas({
    contractsRoot: paths.contractsRoot,
    playbookPath: paths.playbookPath,
    interfaceMapPath: paths.interfaceMapPath,
    registry,
    contractOf,
  });
  return model;
}

function send(response, status, type, body) {
  response.writeHead(status, { ...SECURITY_HEADERS, 'content-type': type });
  response.end(body);
}

function sendJson(response, status, payload) {
  send(response, status, 'application/json; charset=utf-8', JSON.stringify(payload));
}

async function readBody(request, limit = 64 * 1024) {
  const chunks = [];
  let size = 0;
  for await (const chunk of request) {
    size += chunk.length;
    if (size > limit) throw new Error('REQUEST_TOO_LARGE');
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString('utf8');
}

/**
 * Locate a fixture by (operatorId, filename) through the model only. The
 * filename is matched against the fixtures the model already discovered, so no
 * caller-supplied string ever reaches the filesystem.
 */
export function findFixture(model, operatorId, fixtureFile) {
  const operator = model.operators.find((row) => row.id === operatorId);
  if (!operator) return { error: `未知算子：${operatorId}` };
  const fixture = operator.fixtures.find((entry) => entry.file === fixtureFile);
  if (!fixture) return { error: `算子 ${operatorId} 没有 fixture ${fixtureFile}` };
  return { fixture };
}

export function createAtlasServer(paths = DEFAULT_PATHS) {
  return createServer(async (request, response) => {
    try {
      const url = new URL(request.url ?? '/', `http://${HOST}:${PORT}`);
      if (request.method === 'GET' && (url.pathname === '/' || url.pathname === '/index.html')) {
        const model = await loadAtlas(paths);
        send(response, 200, 'text/html; charset=utf-8', renderAtlasHtml(model));
        return;
      }
      if (request.method === 'GET' && url.pathname === '/atlas.css') {
        const css = await readFile(paths.designTokensPath, 'utf8');
        send(response, 200, 'text/css; charset=utf-8', atlasStylesheet(css));
        return;
      }
      if (request.method === 'GET' && url.pathname === '/atlas.js') {
        send(response, 200, 'text/javascript; charset=utf-8', await readFile(paths.clientScriptPath, 'utf8'));
        return;
      }
      if (request.method === 'GET' && url.pathname === '/api/atlas') {
        sendJson(response, 200, await loadAtlas(paths));
        return;
      }
      if (request.method === 'POST' && url.pathname === '/api/fixture-run') {
        let payload;
        try { payload = JSON.parse(await readBody(request)); } catch { sendJson(response, 400, { error: '请求体不是合法 JSON' }); return; }
        const model = await loadAtlas(paths);
        const found = findFixture(model, payload?.operatorId, payload?.fixture);
        if (found.error) { sendJson(response, 404, { error: found.error }); return; }
        const { getOperatorDefinition, contractOf } = await loadRegistry(paths.registryPath);
        const result = runFixture(found.fixture.payload, { getOperatorDefinition, operatorContract: contractOf });
        sendJson(response, 200, {
          ...result,
          fixture: found.fixture.file,
          given: found.fixture.payload.given ?? null,
          expect: found.fixture.payload.expect ?? null,
        });
        return;
      }
      sendJson(response, 404, { error: `未知路径：${url.pathname}` });
    } catch (error) {
      sendJson(response, 500, { error: error instanceof Error ? error.message : String(error) });
    }
  });
}

const invokedDirectly = process.argv[1] && resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url));
if (invokedDirectly) {
  const server = createAtlasServer();
  server.listen(PORT, HOST, () => {
    process.stdout.write(`LinkedIn 能力缺口图：http://${HOST}:${PORT}\n`);
  });
}
