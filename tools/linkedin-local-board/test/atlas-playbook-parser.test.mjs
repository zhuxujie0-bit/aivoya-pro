import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import {
  operatorIdsInCell,
  parseCampaigns,
  parseCapabilityFaces,
  parseDifferentiators,
  parseOperatorGaps,
  parseSequenceSteps,
  readTables,
  sliceSection,
} from '../atlas/playbook-parser.mjs';

const BOARD_ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const PLAYBOOK = join(BOARD_ROOT, 'research', 'linkedin-collection-playbook.md');
const INTERFACE_MAP = join(BOARD_ROOT, 'research', 'linkedin-interface-map.md');

function miniPlaybook(gapRows) {
  return [
    '# 攻略',
    '',
    '## 6. 算子缺口与实现顺序',
    '',
    '| # | 算子 | 能力面 | 页面类型 | 理由 |',
    '|---|---|---|---|---|',
    ...gapRows,
    '',
    '## 7. 之后',
    '',
  ].join('\n');
}

test('章节切片只取到下一个同级标题为止', () => {
  const source = ['## 3. 甲', '内容甲', '### 3.1 子', '子内容', '## 4. 乙', '内容乙'].join('\n');
  const section = sliceSection(source, /^##\s+3\.\s/u);
  assert.equal(section.heading, '## 3. 甲');
  assert.ok(section.body.includes('子内容'));
  assert.ok(!section.body.includes('内容乙'));
  assert.equal(sliceSection(source, /^##\s+9\.\s/u), null);
});

test('表格解析剥掉分隔行并保留表头', () => {
  const tables = readTables(['| 算子 | 状态 |', '|---|---|', '| `a.b@1` | ✅ |', '', '正文'].join('\n'));
  assert.equal(tables.length, 1);
  assert.deepEqual(tables[0].header, ['算子', '状态']);
  assert.deepEqual(tables[0].rows, [['`a.b@1`', '✅']]);
});

test('单元格里的缩写算子名继承前一个算子的族名', () => {
  assert.deepEqual(operatorIdsInCell('`profile.open-services@1` / `read-services@1`'), [
    'profile.open-services@1',
    'profile.read-services@1',
  ]);
  assert.deepEqual(operatorIdsInCell('没有算子'), []);
  assert.throws(() => operatorIdsInCell('`read-only@1`'), /PLAYBOOK_PARSE_FAILED/u);
});

test('§6 缺口数量跟着文档行数变，不是写死的', () => {
  const two = parseOperatorGaps(miniPlaybook([
    '| 1 | `alpha.one@1` | A | PROFILE | 理由一 |',
    '| 2 | `beta.two@1` | B | COMPANY | 理由二 |',
  ]));
  assert.equal(two.gaps.length, 2);
  assert.deepEqual(two.gaps.map((gap) => gap.operatorIds), [['alpha.one@1'], ['beta.two@1']]);

  const five = parseOperatorGaps(miniPlaybook([
    '| 1 | `a.one@1` | A | PROFILE | x |',
    '| 2 | `a.two@1` | A | PROFILE | x |',
    '| 3 | `a.three@1` | A | PROFILE | x |',
    '| 4 | `a.four@1` | A | PROFILE | x |',
    '| 5 | `a.five@1` | A | PROFILE | x |',
  ]));
  assert.equal(five.gaps.length, 5);
});

test('缺少 §6 章节时报错而不是返回零', () => {
  assert.throws(() => parseOperatorGaps('# 空文档\n'), /攻略缺少 §6/u);
});

test('序列解析只取围栏内的算子并保持顺序', () => {
  const block = [
    '```text',
    'company.enter@1                进入公司页',
    '  ── 判断门：跳过 ──',
    'profile.read-section@1(experience)    ← 最高优先',
    'profile.open-section@1 + read(about)  佐证',
    '```',
    'company.read-overview@1 出现在围栏外，不算',
  ].join('\n');
  const steps = parseSequenceSteps(block);
  assert.deepEqual(steps.map((step) => step.operatorId), [
    'company.enter@1',
    'profile.read-section@1',
    'profile.open-section@1',
  ]);
  assert.equal(steps[0].note, '进入公司页');
});

test('真实攻略 §6 解析出十二条缺口，含缩写补全的那一行', async () => {
  const playbook = await readFile(PLAYBOOK, 'utf8');
  const { gaps } = parseOperatorGaps(playbook);
  assert.equal(gaps.length, 12);
  assert.deepEqual(gaps.at(-1).operatorIds, ['profile.open-services@1', 'profile.read-services@1']);
  for (const gap of gaps) assert.ok(gap.operatorIds.length > 0);
});

test('真实攻略 §3 解析出七个能力面，每个都有算子表', async () => {
  const faces = parseCapabilityFaces(await readFile(PLAYBOOK, 'utf8'));
  assert.deepEqual(faces.map((face) => face.letter), ['A', 'B', 'C', 'D', 'E', 'F', 'G']);
  for (const face of faces) assert.ok(face.operatorIds.length > 0, `能力面 ${face.letter} 没有算子`);
});

test('真实攻略 §4 解析出三条战役加一条共用精读序列', async () => {
  const campaigns = parseCampaigns(await readFile(PLAYBOOK, 'utf8'));
  assert.deepEqual(campaigns.map((campaign) => campaign.number), ['4.1', '4.2', '4.3', '4.5']);
  assert.deepEqual(campaigns.map((campaign) => campaign.shared), [false, false, false, true]);
  assert.equal(campaigns[0].steps[0].operatorId, 'company.enter@1');
});

test('真实地图 §7 解析出四类差异化优势', async () => {
  const items = parseDifferentiators(await readFile(INTERFACE_MAP, 'utf8'));
  assert.deepEqual(items.map((item) => item.name), ['动态情报', '信任与新鲜度', '求职意向', '服务供给']);
});
