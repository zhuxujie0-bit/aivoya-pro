/**
 * Build the capability atlas: what the LinkedIn collector claims to be able to
 * do, versus what actually exists in code right now.
 *
 * Every count in the returned model is derived — from the operator registry,
 * from the contract directory on disk, and from the research documents. None of
 * them is written down here. Change a document or add a contract directory and
 * the model changes with it; that is the property the page is built to have.
 */

import { readFile, readdir } from 'node:fs/promises';
import path from 'node:path';

import { OPERATOR_REGISTRY, operatorContract } from '../operator-registry.mjs';
import { canFollow, explainFollow, loadOperatorContracts } from '../../../packages/agent-contracts/scripts/operator-contract.mjs';
import { parseCampaigns, parseCapabilityFaces, parseDifferentiators, parseOperatorGaps } from './playbook-parser.mjs';

/** Tri-state, deliberately. UNKNOWN is not NO — see `canFollow`'s doc comment. */
export const FOLLOW_YES = 'YES';
export const FOLLOW_NO = 'NO';
export const FOLLOW_UNKNOWN = 'UNKNOWN';

function fail(code, detail) {
  const error = new Error(`${code}: ${detail}`);
  error.code = code;
  throw error;
}

/**
 * Which registry operators have been migrated to the agent-contracts operator
 * directory. Reads the directory; never assumes a number.
 */
export async function scanContractMigration(contractsRoot, registry = OPERATOR_REGISTRY) {
  const contracts = await loadOperatorContracts(contractsRoot);
  const registryIds = Object.keys(registry);
  const migrated = registryIds.filter((id) => contracts.has(id));
  const orphans = [...contracts.keys()].filter((id) => !Object.hasOwn(registry, id));
  return {
    done: migrated.length,
    total: registryIds.length,
    migratedIds: migrated,
    pendingIds: registryIds.filter((id) => !contracts.has(id)),
    orphanContractIds: orphans,
    contracts,
  };
}

async function readFixtures(directory) {
  let names;
  try {
    names = (await readdir(path.join(directory, 'fixtures'), { withFileTypes: true }))
      .filter((entry) => entry.isFile() && entry.name.endsWith('.json'))
      .map((entry) => entry.name)
      .sort();
  } catch (error) {
    if (error?.code === 'ENOENT') return [];
    throw error;
  }
  const fixtures = [];
  for (const name of names) {
    const raw = await readFile(path.join(directory, 'fixtures', name), 'utf8');
    let parsed;
    try { parsed = JSON.parse(raw); } catch { fail('INVALID_FIXTURE', `${name} 不是合法 JSON`); }
    fixtures.push({ file: name, outcome: typeof parsed?.outcome === 'string' ? parsed.outcome : null, payload: parsed });
  }
  return fixtures;
}

/** One row per registry operator, with the contract half filled in or left null. */
export async function buildOperatorRows(migration, registry = OPERATOR_REGISTRY) {
  const rows = [];
  for (const [id, definition] of Object.entries(registry)) {
    const contract = migration.contracts.get(id) ?? null;
    rows.push({
      id,
      labelZh: definition.labelZh ?? null,
      securityClass: definition.securityClass,
      requires: { pageTypes: [...definition.requires.pageTypes], anchor: definition.requires.anchor },
      // null means "this operator has never declared where it lands". The view
      // must render that as 未声明, never as an empty or invented page type.
      ensures: definition.ensures ? { pageType: definition.ensures.pageType, anchors: [...definition.ensures.anchors] } : null,
      action: definition.action,
      postcondition: definition.postcondition,
      migrated: contract !== null,
      contractDirectory: contract ? contract.directory : null,
      fixtures: contract ? await readFixtures(contract.directory) : [],
    });
  }
  return rows;
}

/**
 * The real `canFollow` answer for every ordered pair. An operator that has not
 * declared `ensures` makes `canFollow` throw; that throw is the UNKNOWN cell,
 * and it is reported as UNKNOWN rather than collapsed into NO.
 */
export function buildFollowMatrix(ids, contractOf = operatorContract) {
  const cells = ids.map((from) => ids.map((to) => {
    if (from === to) return { from, to, state: FOLLOW_UNKNOWN, self: true, reasons: [], blockedBy: [] };
    let left;
    let right;
    try { left = contractOf(from); } catch { left = null; }
    try { right = contractOf(to); } catch { right = null; }
    try {
      const yes = canFollow(left, right);
      return { from, to, state: yes ? FOLLOW_YES : FOLLOW_NO, self: false, reasons: yes ? [] : explainFollow(left, right), blockedBy: [] };
    } catch (error) {
      if (error?.code !== 'OPERATOR_CONTRACT_INCOMPLETE') throw error;
      const blockedBy = [];
      if (!left) blockedBy.push(from);
      if (!right) blockedBy.push(to);
      return { from, to, state: FOLLOW_UNKNOWN, self: false, reasons: [error.message], blockedBy };
    }
  }));
  const counts = { [FOLLOW_YES]: 0, [FOLLOW_NO]: 0, [FOLLOW_UNKNOWN]: 0 };
  for (const row of cells) for (const cell of row) { if (!cell.self) counts[cell.state] += 1; }
  return { ids: [...ids], cells, counts, decidablePairs: counts[FOLLOW_YES] + counts[FOLLOW_NO], totalPairs: ids.length * (ids.length - 1) };
}

/** §6 backlog, checked against the registry rather than against the prose. */
export function buildPlannedOperators(gaps, registry = OPERATOR_REGISTRY) {
  const items = gaps.map((gap) => {
    const implemented = gap.operatorIds.filter((id) => Object.hasOwn(registry, id));
    return {
      order: gap.order,
      operatorIds: gap.operatorIds,
      capabilityFace: gap.capabilityFace,
      pageTypes: gap.pageTypes,
      rationale: gap.rationale,
      implementedIds: implemented,
      done: implemented.length === gap.operatorIds.length,
    };
  });
  return { done: items.filter((item) => item.done).length, total: items.length, items };
}

/**
 * The four capabilities the interface map calls differentiating, resolved to
 * the playbook capability face that owns them, and then to the registry. An
 * advantage counts as covered only when every operator its face names exists.
 */
export function buildDifferentiators(differentiators, faces, registry = OPERATOR_REGISTRY) {
  const items = differentiators.map((advantage) => {
    const face = faces.find((candidate) => candidate.title.startsWith(advantage.name));
    if (!face) fail('DIFFERENTIATOR_UNMAPPED', `地图 §7 的「${advantage.name}」在攻略 §3 找不到对应能力面`);
    const present = face.operatorIds.filter((id) => Object.hasOwn(registry, id));
    const missing = face.operatorIds.filter((id) => !Object.hasOwn(registry, id));
    return {
      name: advantage.name,
      signals: advantage.signals,
      usage: advantage.usage,
      risk: advantage.risk,
      faceLetter: face.letter,
      faceTitle: face.title,
      operatorIds: face.operatorIds,
      implementedIds: present,
      missingIds: missing,
      done: missing.length === 0,
    };
  });
  return { done: items.filter((item) => item.done).length, total: items.length, items };
}

/** Campaign steps resolved against the registry: which ones can run today. */
export function buildCampaigns(campaigns, registry = OPERATOR_REGISTRY) {
  return campaigns.map((campaign) => {
    const steps = campaign.steps.map((step, index) => ({
      index: index + 1,
      operatorId: step.operatorId,
      note: step.note,
      exists: Object.hasOwn(registry, step.operatorId),
      labelZh: registry[step.operatorId]?.labelZh ?? null,
    }));
    const missing = steps.filter((step) => !step.exists);
    return {
      number: campaign.number,
      title: campaign.title,
      shared: campaign.shared,
      steps,
      readySteps: steps.length - missing.length,
      totalSteps: steps.length,
      missingIds: [...new Set(missing.map((step) => step.operatorId))],
      runnable: missing.length === 0,
    };
  });
}

/**
 * "Migrated" has two independent sources: a contract directory under
 * packages/agent-contracts/operators, and an `ensures` block in the registry.
 * They are supposed to agree. When they do not, the page must say so rather
 * than let a reader guess which half is authoritative.
 */
export function findContractDrift(rows) {
  return rows
    .filter((row) => row.migrated !== (row.ensures !== null))
    .map((row) => ({
      id: row.id,
      hasContractDirectory: row.migrated,
      hasRegistryEnsures: row.ensures !== null,
      detail: row.migrated
        ? '契约目录已存在，但 operator-registry.mjs 还没声明 ensures'
        : 'operator-registry.mjs 声明了 ensures，但契约目录不存在',
    }));
}

export function buildCapabilityFaces(faces, registry = OPERATOR_REGISTRY) {
  return faces.map((face) => ({
    letter: face.letter,
    number: face.number,
    title: face.title,
    operators: face.operatorIds.map((id) => ({ id, exists: Object.hasOwn(registry, id) })),
    implemented: face.operatorIds.filter((id) => Object.hasOwn(registry, id)).length,
    total: face.operatorIds.length,
  }));
}

/**
 * Assemble everything. `registry` is injectable so tests can prove the numbers
 * track their inputs instead of being baked in.
 */
export async function buildAtlas({ contractsRoot, playbookPath, interfaceMapPath, registry = OPERATOR_REGISTRY, contractOf = operatorContract, now = () => new Date() }) {
  const [playbook, interfaceMap] = await Promise.all([readFile(playbookPath, 'utf8'), readFile(interfaceMapPath, 'utf8')]);
  const migration = await scanContractMigration(contractsRoot, registry);
  const operators = await buildOperatorRows(migration, registry);
  const faces = parseCapabilityFaces(playbook);
  const planned = buildPlannedOperators(parseOperatorGaps(playbook).gaps, registry);
  const differentiators = buildDifferentiators(parseDifferentiators(interfaceMap), faces, registry);
  const campaigns = buildCampaigns(parseCampaigns(playbook), registry);
  return {
    generatedAt: now().toISOString(),
    sources: {
      playbook: playbookPath,
      interfaceMap: interfaceMapPath,
      contractsRoot,
      registryOperatorCount: Object.keys(registry).length,
    },
    progress: {
      contractMigration: {
        label: '算子契约迁移',
        done: migration.done,
        total: migration.total,
        pendingIds: migration.pendingIds,
        orphanContractIds: migration.orphanContractIds,
      },
      plannedOperators: { label: '待补算子实现', done: planned.done, total: planned.total },
      differentiators: { label: '差异化优势覆盖', done: differentiators.done, total: differentiators.total },
    },
    operators,
    contractDrift: findContractDrift(operators),
    follow: buildFollowMatrix(operators.map((row) => row.id), contractOf),
    planned,
    differentiators,
    campaigns,
    capabilityFaces: buildCapabilityFaces(faces, registry),
  };
}
