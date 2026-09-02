/**
 * Parse the LinkedIn research documents into structured data.
 *
 * The whole point of the atlas page is that the playbook stops being a text
 * file somebody may or may not have read, and becomes the data source that
 * drives the screen. So every number the page shows must come out of these
 * functions — nothing here returns a literal that was copied from the prose.
 *
 * Pure string in, plain object out. No filesystem, no network.
 */

const OPERATOR_ID_PATTERN = /[a-z][a-z0-9]*\.[a-z0-9-]+@\d+/gu;
const BACKTICKED_TOKEN_PATTERN = /`([a-z][a-z0-9.-]*@\d+)`/gu;

function fail(detail) {
  const error = new Error(`PLAYBOOK_PARSE_FAILED: ${detail}`);
  error.code = 'PLAYBOOK_PARSE_FAILED';
  throw error;
}

function assertString(source) {
  if (typeof source !== 'string' || source.length === 0) fail('文档内容必须是非空字符串');
  return source;
}

/**
 * Slice a markdown section: from the matching heading line up to the next
 * heading of the same or higher level. Returns null when the heading is absent
 * so callers can report a missing section instead of silently producing zero.
 */
export function sliceSection(source, headingPattern) {
  assertString(source);
  const lines = source.split('\n');
  const start = lines.findIndex((line) => headingPattern.test(line));
  if (start === -1) return null;
  const level = (/^(#+)\s/u.exec(lines[start]) ?? [])[1]?.length;
  if (!level) fail(`匹配到的行不是标题：${lines[start]}`);
  let end = lines.length;
  for (let index = start + 1; index < lines.length; index += 1) {
    const match = /^(#+)\s/u.exec(lines[index]);
    if (match && match[1].length <= level) { end = index; break; }
  }
  return { heading: lines[start].trim(), body: lines.slice(start + 1, end).join('\n') };
}

/** Split every markdown table in a block into header cells + row cells. */
export function readTables(block) {
  const tables = [];
  let current = null;
  for (const raw of block.split('\n')) {
    const line = raw.trim();
    const isRow = line.startsWith('|') && line.endsWith('|');
    if (!isRow) { if (current) { tables.push(current); current = null; } continue; }
    const cells = line.slice(1, -1).split('|').map((cell) => cell.trim());
    if (!current) { current = { header: cells, rows: [] }; continue; }
    if (cells.every((cell) => /^:?-{2,}:?$/u.test(cell))) continue;
    current.rows.push(cells);
  }
  if (current) tables.push(current);
  return tables;
}

/**
 * Operator ids written inside a table cell. `§6` row 12 abbreviates the second
 * id (`profile.open-services@1` / `read-services@1`), so a bare token inherits
 * the family of the previous full id in the same cell rather than being dropped.
 */
export function operatorIdsInCell(cell) {
  const ids = [];
  let family = null;
  for (const match of String(cell).matchAll(BACKTICKED_TOKEN_PATTERN)) {
    const token = match[1];
    if (token.includes('.')) { family = token.slice(0, token.indexOf('.')); ids.push(token); continue; }
    if (!family) fail(`无法补全缩写算子名：${token}`);
    ids.push(`${family}.${token}`);
  }
  return ids;
}

/** §6 「算子缺口与实现顺序」— the backlog of operators that do not exist yet. */
export function parseOperatorGaps(playbook) {
  const section = sliceSection(playbook, /^##\s+6\.\s/u);
  if (!section) fail('攻略缺少 §6 算子缺口章节');
  const table = readTables(section.body).find((candidate) => candidate.header.includes('算子'));
  if (!table) fail('§6 没有算子表格');
  const idColumn = table.header.indexOf('算子');
  const faceColumn = table.header.indexOf('能力面');
  const pageColumn = table.header.indexOf('页面类型');
  const reasonColumn = table.header.indexOf('理由');
  const gaps = table.rows.map((cells, index) => {
    const operatorIds = operatorIdsInCell(cells[idColumn] ?? '');
    if (operatorIds.length === 0) fail(`§6 第 ${index + 1} 行没有解析出算子 id`);
    return {
      order: Number.parseInt(cells[0], 10),
      operatorIds,
      capabilityFace: faceColumn === -1 ? null : cells[faceColumn],
      pageTypes: pageColumn === -1 ? null : stripMarkdown(cells[pageColumn]),
      rationale: reasonColumn === -1 ? null : stripMarkdown(cells[reasonColumn]),
    };
  });
  if (gaps.length === 0) fail('§6 表格没有数据行');
  return { section: section.heading, gaps };
}

function stripMarkdown(value) {
  return String(value).replaceAll('**', '').replaceAll('`', '').trim();
}

/** §3 「能力面」— seven capability faces, each with its own operator table. */
export function parseCapabilityFaces(playbook) {
  const section = sliceSection(playbook, /^##\s+3\.\s/u);
  if (!section) fail('攻略缺少 §3 能力面章节');
  const faces = [];
  const lines = section.body.split('\n');
  const headingIndexes = [];
  lines.forEach((line, index) => { if (/^###\s+3\.\d+\s+能力面/u.test(line)) headingIndexes.push(index); });
  if (headingIndexes.length === 0) fail('§3 没有能力面小节');
  headingIndexes.forEach((start, position) => {
    const end = headingIndexes[position + 1] ?? lines.length;
    const heading = lines[start].replace(/^###\s+/u, '').trim();
    const match = /^(3\.\d+)\s+能力面\s+([A-G])：(.+)$/u.exec(heading);
    if (!match) fail(`能力面标题格式无法识别：${heading}`);
    const body = lines.slice(start + 1, end).join('\n');
    const table = readTables(body).find((candidate) => candidate.header.includes('算子'));
    if (!table) fail(`能力面 ${match[2]} 没有算子表格`);
    const idColumn = table.header.indexOf('算子');
    const statusColumn = table.header.indexOf('状态');
    const entries = table.rows.map((cells) => ({
      operatorIds: operatorIdsInCell(cells[idColumn] ?? ''),
      declared: statusColumn === -1 ? '' : cells[statusColumn],
      note: table.header.indexOf('说明') === -1 ? null : stripMarkdown(cells[table.header.indexOf('说明')] ?? ''),
    }));
    faces.push({
      number: match[1],
      letter: match[2],
      title: match[3].trim(),
      entries,
      operatorIds: entries.flatMap((entry) => entry.operatorIds),
    });
  });
  return faces;
}

/**
 * §4 「采集战役」— each campaign is a fenced text block whose lines name
 * operators in execution order. The shared read sequence (§4.5) is returned
 * alongside the three campaigns, flagged as shared, because all three end in it.
 */
export function parseCampaigns(playbook) {
  const section = sliceSection(playbook, /^##\s+4\.\s/u);
  if (!section) fail('攻略缺少 §4 采集战役章节');
  const lines = section.body.split('\n');
  const headingIndexes = [];
  lines.forEach((line, index) => { if (/^###\s+4\.\d+\s/u.test(line)) headingIndexes.push(index); });
  const campaigns = [];
  headingIndexes.forEach((start, position) => {
    const end = headingIndexes[position + 1] ?? lines.length;
    const heading = lines[start].replace(/^###\s+/u, '').trim();
    const numberMatch = /^(4\.\d+)\s+(.+)$/u.exec(heading);
    if (!numberMatch) fail(`战役标题格式无法识别：${heading}`);
    const body = lines.slice(start + 1, end).join('\n');
    const steps = parseSequenceSteps(body);
    if (steps.length === 0) return;
    campaigns.push({
      number: numberMatch[1],
      title: numberMatch[2].trim(),
      shared: /共用/u.test(numberMatch[2]),
      steps,
    });
  });
  if (campaigns.length === 0) fail('§4 没有解析出任何含算子的战役序列');
  return campaigns;
}

/** Operator ids inside fenced blocks, in the order the document lists them. */
export function parseSequenceSteps(block) {
  const steps = [];
  let inFence = false;
  for (const raw of block.split('\n')) {
    if (/^\s*```/u.test(raw)) { inFence = !inFence; continue; }
    if (!inFence) continue;
    const matches = [...raw.matchAll(OPERATOR_ID_PATTERN)];
    if (matches.length === 0) continue;
    const lastMatch = matches.at(-1);
    const note = raw.slice(lastMatch.index + lastMatch[0].length).replace(/^[\s()a-z]*/u, '').trim();
    for (const match of matches) steps.push({ operatorId: match[0], note: match === lastMatch ? note : '' });
  }
  return steps;
}

/** Interface map §7 — the four capabilities the map calls differentiating. */
export function parseDifferentiators(interfaceMap) {
  const section = sliceSection(interfaceMap, /^##\s+7\.\s/u);
  if (!section) fail('地图缺少 §7 差异化优势章节');
  const table = readTables(section.body).find((candidate) => candidate.header.includes('优势'));
  if (!table) fail('§7 没有优势表格');
  const nameColumn = table.header.indexOf('优势');
  const signalColumn = table.header.indexOf('现场独有信号');
  const useColumn = table.header.indexOf('客户研究用途');
  const riskColumn = table.header.findIndex((cell) => cell.includes('风险'));
  const items = table.rows.map((cells) => ({
    name: stripMarkdown(cells[nameColumn] ?? ''),
    signals: signalColumn === -1 ? '' : stripMarkdown(cells[signalColumn]),
    usage: useColumn === -1 ? '' : stripMarkdown(cells[useColumn]),
    risk: riskColumn === -1 ? '' : stripMarkdown(cells[riskColumn]),
  }));
  if (items.length === 0) fail('§7 表格没有数据行');
  return items;
}
