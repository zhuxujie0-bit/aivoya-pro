import assert from 'node:assert/strict';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import { OPERATOR_REGISTRY } from '../operator-registry.mjs';
import {
  FOLLOW_NO,
  FOLLOW_UNKNOWN,
  FOLLOW_YES,
  buildAtlas,
  buildCampaigns,
  buildDifferentiators,
  buildFollowMatrix,
  buildOperatorRows,
  buildPlannedOperators,
  findContractDrift,
  scanContractMigration,
} from '../atlas/atlas-model.mjs';

const BOARD_ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const REPO_ROOT = join(BOARD_ROOT, '..', '..');

async function writeContractDirectory(root, operatorId, { requires, ensures }) {
  const name = operatorId.replace(/@\d+$/u, '');
  const directory = join(root, 'linkedin', name);
  await mkdir(directory, { recursive: true });
  const frontmatter = [
    '---',
    'schema_version: 1',
    `name: ${name}`,
    `operator_id: ${operatorId}`,
    'description: fake operator used by the atlas tests',
    'version: 1.0.0',
    'security_class: READ',
    'input_schema: input.schema.json',
    'output_schema: output.schema.json',
    'requires:',
    `  page_type: [${requires.page_type.join(', ')}]`,
    `  anchor: ${requires.anchor}`,
    'ensures:',
    `  page_type: ${ensures.page_type}`,
    '  anchors:',
    ...ensures.anchors.map((anchor) => `    - ${anchor}`),
    '---',
    '',
    `# ${operatorId}`,
    '',
  ].join('\n');
  await writeFile(join(directory, 'SKILL.md'), frontmatter, 'utf8');
  return directory;
}

const FAKE_REGISTRY = Object.freeze({
  'demo.one@1': {
    name: 'demo.one@1',
    labelZh: '演示一',
    securityClass: 'READ',
    requires: { pageTypes: ['AUTHENTICATED'], anchor: 'ENTRY' },
    ensures: { pageType: 'PROFILE', anchors: ['PROFILE_SECTION'] },
    action: 'DEMO_ONE',
    postcondition: 'DEMO_ONE_DONE',
  },
  'demo.two@1': {
    name: 'demo.two@1',
    labelZh: '演示二',
    securityClass: 'READ',
    requires: { pageTypes: ['PROFILE'], anchor: 'PROFILE_SECTION' },
    ensures: null,
    action: 'DEMO_TWO',
    postcondition: 'DEMO_TWO_DONE',
  },
});

test('契约迁移进度跟着目录里的契约数变化，不是写死的', async () => {
  const root = await mkdtemp(join(tmpdir(), 'atlas-contracts-'));
  try {
    const empty = await scanContractMigration(root, FAKE_REGISTRY);
    assert.equal(empty.done, 0);
    assert.equal(empty.total, 2);
    assert.deepEqual(empty.pendingIds, ['demo.one@1', 'demo.two@1']);

    await writeContractDirectory(root, 'demo.one@1', {
      requires: { page_type: ['AUTHENTICATED'], anchor: 'ENTRY' },
      ensures: { page_type: 'PROFILE', anchors: ['PROFILE_SECTION'] },
    });
    const one = await scanContractMigration(root, FAKE_REGISTRY);
    assert.equal(one.done, 1);
    assert.deepEqual(one.pendingIds, ['demo.two@1']);

    await writeContractDirectory(root, 'demo.two@1', {
      requires: { page_type: ['PROFILE'], anchor: 'PROFILE_SECTION' },
      ensures: { page_type: 'COMPANY', anchors: ['COMPANY_OVERVIEW'] },
    });
    const two = await scanContractMigration(root, FAKE_REGISTRY);
    assert.equal(two.done, 2);
    assert.deepEqual(two.pendingIds, []);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('契约目录里有注册表没有的算子时被单独报出来，不混进进度分子', async () => {
  const root = await mkdtemp(join(tmpdir(), 'atlas-orphan-'));
  try {
    await writeContractDirectory(root, 'ghost.operator@1', {
      requires: { page_type: ['PROFILE'], anchor: 'PROFILE_SECTION' },
      ensures: { page_type: 'PROFILE', anchors: ['PROFILE_SECTION'] },
    });
    const scan = await scanContractMigration(root, FAKE_REGISTRY);
    assert.equal(scan.done, 0);
    assert.deepEqual(scan.orphanContractIds, ['ghost.operator@1']);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('未声明 ensures 的算子在行数据里保持 null，不被填占位值', async () => {
  const root = await mkdtemp(join(tmpdir(), 'atlas-rows-'));
  try {
    const migration = await scanContractMigration(root, FAKE_REGISTRY);
    const rows = await buildOperatorRows(migration, FAKE_REGISTRY);
    const two = rows.find((row) => row.id === 'demo.two@1');
    assert.equal(two.ensures, null);
    assert.equal(two.migrated, false);
    assert.deepEqual(two.fixtures, []);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('契约目录与注册表 ensures 不一致时被点名，不悄悄挑一边', () => {
  const rows = [
    { id: 'ok.both@1', migrated: true, ensures: { pageType: 'PROFILE', anchors: ['A'] } },
    { id: 'ok.neither@1', migrated: false, ensures: null },
    { id: 'drift.dir-only@1', migrated: true, ensures: null },
    { id: 'drift.registry-only@1', migrated: false, ensures: { pageType: 'PROFILE', anchors: ['A'] } },
  ];
  const drift = findContractDrift(rows);
  assert.deepEqual(drift.map((entry) => entry.id), ['drift.dir-only@1', 'drift.registry-only@1']);
  assert.match(drift[0].detail, /还没声明 ensures/u);
  assert.match(drift[1].detail, /契约目录不存在/u);
  assert.deepEqual(findContractDrift(rows.slice(0, 2)), []);
});

test('接续矩阵区分未知与不能接：未声明的一端算未知', () => {
  const contracts = {
    'a@1': { requires: { page_type: ['AUTHENTICATED'], anchor: 'ENTRY' }, ensures: { page_type: 'PROFILE', anchors: ['PROFILE_SECTION'] } },
    'b@1': { requires: { page_type: ['PROFILE'], anchor: 'PROFILE_SECTION' }, ensures: { page_type: 'PROFILE', anchors: ['PROFILE_SECTION'] } },
    'c@1': { requires: { page_type: ['COMPANY'], anchor: 'COMPANY_OVERVIEW' }, ensures: { page_type: 'COMPANY', anchors: ['COMPANY_OVERVIEW'] } },
    'd@1': null,
  };
  const matrix = buildFollowMatrix(['a@1', 'b@1', 'c@1', 'd@1'], (id) => contracts[id]);
  const cell = (from, to) => matrix.cells[matrix.ids.indexOf(from)][matrix.ids.indexOf(to)];

  assert.equal(cell('a@1', 'b@1').state, FOLLOW_YES);
  assert.equal(cell('a@1', 'c@1').state, FOLLOW_NO);
  assert.ok(cell('a@1', 'c@1').reasons.length > 0, '不能接续必须给出理由');
  assert.equal(cell('a@1', 'd@1').state, FOLLOW_UNKNOWN);
  assert.equal(cell('d@1', 'a@1').state, FOLLOW_UNKNOWN);
  assert.notEqual(cell('a@1', 'd@1').state, FOLLOW_NO);
  assert.deepEqual(cell('a@1', 'd@1').blockedBy, ['d@1']);

  assert.equal(matrix.totalPairs, 12);
  assert.equal(matrix.counts[FOLLOW_YES] + matrix.counts[FOLLOW_NO] + matrix.counts[FOLLOW_UNKNOWN], 12);
  assert.equal(matrix.decidablePairs, matrix.counts[FOLLOW_YES] + matrix.counts[FOLLOW_NO]);
});

test('待补算子进度按注册表实际有没有该算子计算', () => {
  const gaps = [
    { order: 1, operatorIds: ['demo.one@1'], capabilityFace: 'A', pageTypes: 'PROFILE', rationale: 'x' },
    { order: 2, operatorIds: ['nowhere.zero@1'], capabilityFace: 'B', pageTypes: 'COMPANY', rationale: 'y' },
    { order: 3, operatorIds: ['demo.two@1', 'nowhere.zero@1'], capabilityFace: 'C', pageTypes: 'PROFILE', rationale: 'z' },
  ];
  const progress = buildPlannedOperators(gaps, FAKE_REGISTRY);
  assert.equal(progress.total, 3);
  assert.equal(progress.done, 1);
  assert.deepEqual(progress.items.map((item) => item.done), [true, false, false]);

  const noneImplemented = buildPlannedOperators(gaps, {});
  assert.equal(noneImplemented.done, 0);
});

test('差异化优势覆盖要求能力面点名的算子全部存在', () => {
  const differentiators = [{ name: '甲优势', signals: '', usage: '', risk: '' }, { name: '乙优势', signals: '', usage: '', risk: '' }];
  const faces = [
    { letter: 'A', number: '3.1', title: '甲优势（全部已实现）', operatorIds: ['demo.one@1', 'demo.two@1'] },
    { letter: 'B', number: '3.2', title: '乙优势（缺一个）', operatorIds: ['demo.one@1', 'nowhere.zero@1'] },
  ];
  const progress = buildDifferentiators(differentiators, faces, FAKE_REGISTRY);
  assert.equal(progress.total, 2);
  assert.equal(progress.done, 1);
  assert.deepEqual(progress.items[1].missingIds, ['nowhere.zero@1']);
});

test('地图里的优势在攻略里找不到对应能力面时报错，不静默算作未覆盖', () => {
  assert.throws(
    () => buildDifferentiators([{ name: '丙优势' }], [{ letter: 'A', number: '3.1', title: '甲优势', operatorIds: [] }], FAKE_REGISTRY),
    /DIFFERENTIATOR_UNMAPPED/u,
  );
});

test('战役步骤逐个标记算子是否已存在', () => {
  const built = buildCampaigns([{
    number: '4.1',
    title: '战役一',
    shared: false,
    steps: [{ operatorId: 'demo.one@1', note: '第一步' }, { operatorId: 'nowhere.zero@1', note: '第二步' }],
  }], FAKE_REGISTRY);
  assert.equal(built[0].totalSteps, 2);
  assert.equal(built[0].readySteps, 1);
  assert.equal(built[0].runnable, false);
  assert.deepEqual(built[0].missingIds, ['nowhere.zero@1']);
  assert.equal(built[0].steps[0].labelZh, '演示一');
});

test('对真实仓库构建的图谱，分母来自注册表与文档本身', async () => {
  const model = await buildAtlas({
    contractsRoot: join(REPO_ROOT, 'packages', 'agent-contracts', 'operators'),
    playbookPath: join(BOARD_ROOT, 'research', 'linkedin-collection-playbook.md'),
    interfaceMapPath: join(BOARD_ROOT, 'research', 'linkedin-interface-map.md'),
  });
  const registryIds = Object.keys(OPERATOR_REGISTRY);
  assert.equal(model.progress.contractMigration.total, registryIds.length);
  assert.equal(model.operators.length, registryIds.length);
  assert.equal(model.progress.contractMigration.done + model.progress.contractMigration.pendingIds.length, registryIds.length);
  assert.equal(model.follow.totalPairs, registryIds.length * (registryIds.length - 1));
  assert.equal(model.progress.differentiators.total, model.differentiators.items.length);
  assert.equal(model.progress.plannedOperators.total, model.planned.items.length);
  // Every campaign step must resolve to a decision, never to silence.
  for (const campaign of model.campaigns) {
    assert.equal(campaign.readySteps + campaign.steps.filter((step) => !step.exists).length, campaign.totalSteps);
  }
});
