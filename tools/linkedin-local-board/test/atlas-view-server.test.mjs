import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import { atlasStylesheet, extractRootTokens } from '../atlas/atlas-css.mjs';
import { escapeHtml, renderAtlasHtml } from '../atlas/atlas-view.mjs';
import { runFixture } from '../atlas/fixture-run.mjs';
import { DEFAULT_PATHS, PORT, createAtlasServer, findFixture, loadAtlas } from '../atlas/server.mjs';

const BOARD_ROOT = dirname(dirname(fileURLToPath(import.meta.url)));

function fakeModel(overrides = {}) {
  const operators = overrides.operators ?? [
    {
      id: 'demo.one@1',
      labelZh: '演示一',
      securityClass: 'READ',
      requires: { pageTypes: ['AUTHENTICATED'], anchor: 'ENTRY' },
      ensures: { pageType: 'PROFILE', anchors: ['PROFILE_SECTION'] },
      action: 'A',
      postcondition: 'B',
      migrated: true,
      contractDirectory: '/tmp/demo.one',
      fixtures: [{ file: 'success.json', outcome: 'success', payload: {} }],
    },
    {
      id: 'demo.two@1',
      labelZh: '演示二',
      securityClass: 'READ',
      requires: { pageTypes: ['PROFILE'], anchor: 'PROFILE_SECTION' },
      ensures: null,
      action: 'C',
      postcondition: 'D',
      migrated: false,
      contractDirectory: null,
      fixtures: [],
    },
  ];
  return {
    generatedAt: '2026-09-03T00:00:00.000Z',
    sources: { playbook: 'p.md', interfaceMap: 'm.md', contractsRoot: '/tmp/contracts', registryOperatorCount: operators.length },
    progress: {
      contractMigration: { label: '算子契约迁移', done: 1, total: 2, pendingIds: ['demo.two@1'], orphanContractIds: [] },
      plannedOperators: { label: '待补算子实现', done: 0, total: 3 },
      differentiators: { label: '差异化优势覆盖', done: 0, total: 4 },
    },
    operators,
    contractDrift: [],
    follow: {
      ids: operators.map((row) => row.id),
      cells: [
        [{ from: 'demo.one@1', to: 'demo.one@1', state: 'UNKNOWN', self: true, reasons: [], blockedBy: [] },
          { from: 'demo.one@1', to: 'demo.two@1', state: 'UNKNOWN', self: false, reasons: ['OPERATOR_CONTRACT_INCOMPLETE: 后一个算子没有声明 requires/ensures'], blockedBy: ['demo.two@1'] }],
        [{ from: 'demo.two@1', to: 'demo.one@1', state: 'UNKNOWN', self: false, reasons: ['OPERATOR_CONTRACT_INCOMPLETE: 前一个算子没有声明 requires/ensures'], blockedBy: ['demo.two@1'] },
          { from: 'demo.two@1', to: 'demo.two@1', state: 'UNKNOWN', self: true, reasons: [], blockedBy: [] }],
      ],
      counts: { YES: 0, NO: 0, UNKNOWN: 2 },
      decidablePairs: 0,
      totalPairs: 2,
    },
    planned: { done: 0, total: 3, items: [] },
    differentiators: { done: 0, total: 4, items: [] },
    campaigns: [{
      number: '4.1',
      title: '战役一',
      shared: false,
      steps: [
        { index: 1, operatorId: 'demo.one@1', note: '第一步', exists: true, labelZh: '演示一' },
        { index: 2, operatorId: 'nowhere.zero@1', note: '第二步', exists: false, labelZh: null },
      ],
      readySteps: 1,
      totalSteps: 2,
      missingIds: ['nowhere.zero@1'],
      runnable: false,
    }],
    capabilityFaces: [{ letter: 'A', number: '3.1', title: '甲', operators: [{ id: 'demo.one@1', exists: true }], implemented: 1, total: 1 }],
    ...overrides,
  };
}

test('设计令牌直接取自 renderer 的 :root，缺失时报错', async () => {
  const css = await readFile(join(BOARD_ROOT, 'src', 'renderer', 'index.css'), 'utf8');
  const tokens = extractRootTokens(css);
  assert.match(tokens, /--pine-600:/u);
  assert.match(tokens, /--amber-500:/u);
  assert.match(tokens, /--font-mono:/u);
  // Shell-only declarations must not leak into the atlas page.
  assert.doesNotMatch(tokens, /^\s*background:/mu);
  assert.throws(() => extractRootTokens('body { color: red; }'), /MISSING_DESIGN_TOKENS/u);
  assert.ok(atlasStylesheet(css).includes('.gap-bar'));
});

test('HTML 转义挡住尖括号与引号', () => {
  assert.equal(escapeHtml('<a href="x">&\'</a>'), '&lt;a href=&quot;x&quot;&gt;&amp;&#39;&lt;/a&gt;');
});

test('未迁移算子的 ensures 渲染为「未声明」，不是空值也不是占位页面类型', () => {
  const html = renderAtlasHtml(fakeModel());
  assert.ok(html.includes('<span class="undeclared">未声明</span>'));
  assert.ok(html.includes('当前 1 / 2 个未声明'));
});

test('一致时不显示漂移横幅，不一致时点名到具体算子', () => {
  assert.ok(!renderContains(fakeModel({ contractDrift: [] }), 'contractDrift 为空时不该出现', 'class="drift"'));
  const html = renderAtlasHtml(fakeModel({
    contractDrift: [{ id: 'drift.one@1', hasContractDirectory: true, hasRegistryEnsures: false, detail: '契约目录已存在，但 operator-registry.mjs 还没声明 ensures' }],
  }));
  assert.ok(html.includes('契约目录与注册表不一致（1 处）'));
  assert.ok(html.includes('drift.one@1'));
});

function renderContains(model, _why, needle) {
  return renderAtlasHtml(model).includes(needle);
}

test('未知接续渲染成 unknown 而不是 no，提示文案明说「不是不能接」', () => {
  const html = renderAtlasHtml(fakeModel());
  assert.ok(html.includes('class="cell unknown"'));
  assert.ok(!html.includes('class="cell no"'));
  assert.ok(html.includes('未知（未声明契约，不是不能接）'));
  assert.ok(html.includes('可判定 0 对，未知 2 对'));
});

test('缺口卡片把未完成量写在正面', () => {
  const html = renderAtlasHtml(fakeModel());
  assert.ok(html.includes('还差 1 项'));
  assert.ok(html.includes('还差 3 项（100% 未完成）'));
  assert.ok(html.includes('还差 4 项（100% 未完成）'));
});

test('战役里没实现的算子被标为未实现', () => {
  const html = renderAtlasHtml(fakeModel());
  assert.ok(html.includes('nowhere.zero@1'));
  assert.ok(html.includes('<b>未实现</b>'));
  assert.ok(html.includes('1 / 2 步可执行'));
});

test('没有 fixture 时显示空态，不用示例数据填充', () => {
  const model = fakeModel();
  model.operators = model.operators.map((row) => ({ ...row, fixtures: [] }));
  const html = renderAtlasHtml(model);
  assert.ok(html.includes('目前没有任何算子带 fixtures'));
  assert.ok(!html.includes('fixture-row'));
});

test('页面声明不访问 LinkedIn，且不引用任何外部资源', () => {
  const html = renderAtlasHtml(fakeModel());
  assert.ok(html.includes('本页不打开 LinkedIn'));
  assert.ok(!/https?:\/\//u.test(html), '页面不应出现任何外部 URL');
});

test('真实 fixture 在契约层跑通，且明确标注没有打开浏览器', async () => {
  const base = join(BOARD_ROOT, '..', '..', 'packages', 'agent-contracts', 'operators', 'linkedin', 'profile.enter-standard', 'fixtures');
  for (const name of ['success.json', 'blocked.json']) {
    const result = runFixture(JSON.parse(await readFile(join(base, name), 'utf8')));
    assert.equal(result.verdict, 'PASS', `${name}: ${JSON.stringify(result.steps)}`);
    assert.equal(result.kind, 'CONTRACT_ONLY');
    assert.match(result.disclaimer, /不打开浏览器/u);
    assert.equal(result.steps.length, 3);
  }
});

test('fixture 期望与实际前置条件不符时判 FAIL，不放行', async () => {
  const base = join(BOARD_ROOT, '..', '..', 'packages', 'agent-contracts', 'operators', 'linkedin', 'profile.enter-standard', 'fixtures');
  const fixture = JSON.parse(await readFile(join(base, 'success.json'), 'utf8'));
  fixture.given.page_state.anchorKey = 'SEARCH_FORM';
  const result = runFixture(fixture);
  assert.equal(result.verdict, 'FAIL');
  assert.equal(result.steps[1].status, 'FAIL');
});

test('fixture 只能按模型里已发现的文件名查找，路径穿越拿不到东西', async () => {
  const model = await loadAtlas();
  assert.ok(findFixture(model, 'profile.enter-standard@1', 'success.json').fixture);
  assert.match(findFixture(model, 'profile.enter-standard@1', '../../../etc/passwd').error, /没有 fixture/u);
  assert.match(findFixture(model, 'not.an.operator@1', 'success.json').error, /未知算子/u);
});

test('端口固定为 3388，不与 3377 看板冲突', () => {
  assert.equal(PORT, 3388);
  assert.ok(DEFAULT_PATHS.contractsRoot.endsWith(join('packages', 'agent-contracts', 'operators')));
});

test('服务端真实响应页面、样式与接口', async (t) => {
  const server = createAtlasServer();
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const base = `http://127.0.0.1:${server.address().port}`;

  const page = await fetch(`${base}/`);
  assert.equal(page.status, 200);
  assert.match(page.headers.get('content-security-policy') ?? '', /default-src 'none'/u);
  const html = await page.text();
  assert.ok(html.includes('声称有的能力，现在还差多少'));
  assert.ok(html.includes('未声明'));

  const css = await fetch(`${base}/atlas.css`);
  assert.equal(css.status, 200);
  assert.match(await css.text(), /--pine-600:/u);

  const script = await fetch(`${base}/atlas.js`);
  assert.equal(script.status, 200);

  const api = await fetch(`${base}/api/atlas`);
  const model = await api.json();
  assert.equal(model.operators.length, model.sources.registryOperatorCount);

  const run = await fetch(`${base}/api/fixture-run`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ operatorId: 'profile.enter-standard@1', fixture: 'success.json' }),
  });
  assert.equal(run.status, 200);
  const result = await run.json();
  assert.equal(result.verdict, 'PASS');
  assert.equal(result.kind, 'CONTRACT_ONLY');

  const missing = await fetch(`${base}/api/fixture-run`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ operatorId: 'profile.enter-standard@1', fixture: '../secret.json' }),
  });
  assert.equal(missing.status, 404);

  assert.equal((await fetch(`${base}/nope`)).status, 404);
});
