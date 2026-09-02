/**
 * Server-render the atlas. Everything the page asserts is already in `model`,
 * so a `curl` of this page shows exactly what a browser shows — no client-side
 * fetch is needed to see the numbers.
 *
 * Rendering rule enforced throughout: an operator that has not declared
 * `ensures` renders as 未声明 and its follow cells render as UNKNOWN. Nothing
 * here substitutes a placeholder for a missing declaration, and nothing here
 * renders UNKNOWN with the same treatment as NO.
 */

import { FOLLOW_NO, FOLLOW_UNKNOWN, FOLLOW_YES } from './atlas-model.mjs';

export function escapeHtml(value) {
  return String(value)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function pct(done, total) {
  if (!total) return 0;
  return Math.round((done / total) * 1000) / 10;
}

function gapCard(entry, detail) {
  const remaining = entry.total - entry.done;
  const state = entry.done === 0 ? 'empty' : entry.done === entry.total ? 'complete' : 'partial';
  return `<article class="gap-card ${state}">
  <h3>${escapeHtml(entry.label)}</h3>
  <p class="gap-figure"><span class="gap-done">${entry.done}</span><span class="gap-total">/ ${entry.total}</span></p>
  <div class="gap-bar" role="img" aria-label="${escapeHtml(entry.label)} 已完成 ${entry.done} / ${entry.total}"><i style="width:${pct(entry.done, entry.total)}%"></i></div>
  <p class="gap-remaining">还差 ${remaining} 项（${100 - pct(entry.done, entry.total)}% 未完成）</p>
  ${detail ? `<p class="gap-detail">${detail}</p>` : ''}
</article>`;
}

function operatorRow(row) {
  const ensures = row.ensures
    ? `<code>${escapeHtml(row.ensures.pageType)}</code><br><span class="anchors mono">${row.ensures.anchors.map(escapeHtml).join(' · ')}</span>`
    : '<span class="undeclared">未声明</span>';
  const fixtures = row.fixtures.length === 0
    ? '<span class="tag plain">无</span>'
    : row.fixtures.map((fixture) => `<span class="tag ${fixture.outcome === 'success' ? 'yes' : 'unknown'}">${escapeHtml(fixture.file.replace(/\.json$/u, ''))}</span>`).join(' ');
  return `<tr>
  <td><code>${escapeHtml(row.id)}</code></td>
  <td>${escapeHtml(row.labelZh ?? '—')}</td>
  <td><span class="tag plain">${escapeHtml(row.securityClass)}</span></td>
  <td><code>${row.requires.pageTypes.map(escapeHtml).join(' / ')}</code><br><span class="anchors mono">${escapeHtml(row.requires.anchor)}</span></td>
  <td>${ensures}</td>
  <td>${row.migrated ? '<span class="tag yes">已迁移</span>' : '<span class="tag unknown">未迁移</span>'}</td>
  <td>${fixtures}</td>
</tr>`;
}

/**
 * "已迁移" comes from the contract directory; `ensures` comes from the
 * registry. When the two disagree the page says which half is missing instead
 * of picking one and looking consistent.
 */
function renderDrift(drift) {
  if (drift.length === 0) return '';
  const items = drift.map((entry) => `<li><code>${escapeHtml(entry.id)}</code>：${escapeHtml(entry.detail)}</li>`).join('');
  return `<div class="drift"><b>契约目录与注册表不一致（${drift.length} 处）</b><ul>${items}</ul></div>`;
}

function followMatrix(follow, operators) {
  const labelOf = new Map(operators.map((row) => [row.id, row.labelZh ?? row.id]));
  const head = follow.ids.map((id, index) => `<th class="colhead" scope="col"><span>${index + 1}. ${escapeHtml(id)}</span></th>`).join('');
  const body = follow.cells.map((row, rowIndex) => {
    const cells = row.map((cell) => {
      if (cell.self) return '<td class="cell self" title="同一算子，不参与判定">·</td>';
      const glyph = cell.state === FOLLOW_YES ? '✓' : cell.state === FOLLOW_NO ? '✕' : '?';
      const klass = cell.state === FOLLOW_YES ? 'yes' : cell.state === FOLLOW_NO ? 'no' : 'unknown';
      const stateZh = cell.state === FOLLOW_YES ? '可接续' : cell.state === FOLLOW_NO ? '不能接续' : '未知（未声明契约，不是不能接）';
      const why = cell.reasons.length ? `：${cell.reasons.join('；')}` : '';
      return `<td class="cell ${klass}" title="${escapeHtml(`${cell.from} → ${cell.to}｜${stateZh}${why}`)}">${glyph}</td>`;
    }).join('');
    const id = follow.ids[rowIndex];
    return `<tr><th class="rowhead" scope="row">${rowIndex + 1}. ${escapeHtml(id)}<span class="anchors"> ${escapeHtml(labelOf.get(id) ?? '')}</span></th>${cells}</tr>`;
  }).join('');
  return `<div class="matrix-wrap"><table class="matrix"><thead><tr><th class="corner"></th>${head}</tr></thead><tbody>${body}</tbody></table></div>`;
}

function campaignBlock(campaign) {
  const steps = campaign.steps.map((step) => `<li class="${step.exists ? 'present' : 'missing'}">
    <span class="idx">${step.index}</span>
    <span class="oid">${escapeHtml(step.operatorId)}</span>
    <span class="step-note">${step.exists ? escapeHtml(step.labelZh ?? '') : '<b>未实现</b>'}${step.note ? `　${escapeHtml(step.note)}` : ''}</span>
  </li>`).join('');
  const blocked = campaign.missingIds.length > 0;
  return `<article class="campaign">
  <header>
    <h3>§${escapeHtml(campaign.number)}　${escapeHtml(campaign.title)}${campaign.shared ? '　<span class="tag plain">三条战役共用</span>' : ''}</h3>
    <span class="score ${blocked ? 'blocked' : 'ready'}">${campaign.readySteps} / ${campaign.totalSteps} 步可执行${blocked ? `　缺 ${campaign.missingIds.length} 个算子` : ''}</span>
  </header>
  <ol>${steps}</ol>
</article>`;
}

function fixturePanel(operators) {
  const rows = operators.flatMap((row) => row.fixtures.map((fixture) => ({ operatorId: row.id, file: fixture.file, outcome: fixture.outcome })));
  if (rows.length === 0) {
    return `<div class="empty-state">目前没有任何算子带 fixtures。这里不会用示例数据填充。</div>`;
  }
  const list = rows.map((row) => `<div class="fixture-row">
  <code>${escapeHtml(row.operatorId)}</code>
  <span class="tag plain">${escapeHtml(row.file)}</span>
  <span class="tag ${row.outcome === 'success' ? 'yes' : 'unknown'}">期望 ${escapeHtml(row.outcome ?? '未标注')}</span>
  <button type="button" data-operator="${escapeHtml(row.operatorId)}" data-fixture="${escapeHtml(row.file)}">实跑</button>
  <span class="fixture-verdict" data-for="${escapeHtml(`${row.operatorId}::${row.file}`)}"></span>
</div>`).join('');
  return `<div class="fixture-panel">${list}<pre class="fixture-out" id="fixture-out">点「实跑」执行。契约层实跑：只调用算子自己的 inputSchema / outputSchema 与 requires 判定，不打开浏览器、不访问 LinkedIn。</pre></div>`;
}

export function renderAtlasHtml(model) {
  const { progress, follow } = model;
  const migration = progress.contractMigration;
  const undeclared = model.operators.filter((row) => row.ensures === null).length;
  const decidable = follow.decidablePairs;

  const cards = [
    gapCard(migration, `未迁移 ${migration.pendingIds.length} 个：${migration.pendingIds.slice(0, 4).map(escapeHtml).join('、')}${migration.pendingIds.length > 4 ? ` 等 ${migration.pendingIds.length} 个` : ''}`),
    gapCard(progress.plannedOperators, `来源：攻略 §6 的实现顺序表，逐条对照 operator-registry.mjs 是否已有同名算子`),
    gapCard(progress.differentiators, `来源：地图 §7 四类优势 → 攻略 §3 对应能力面 → 能力面点名的算子是否全部存在`),
  ].join('');

  const campaignBlocks = model.campaigns.map(campaignBlock).join('');
  const faces = model.capabilityFaces.map((face) => `<tr>
  <td><b>${escapeHtml(face.letter)}</b></td>
  <td>${escapeHtml(face.title)}</td>
  <td>${face.implemented} / ${face.total}</td>
  <td>${face.operators.map((op) => `<span class="tag ${op.exists ? 'yes' : 'unknown'}">${escapeHtml(op.id)}</span>`).join(' ')}</td>
</tr>`).join('');

  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>LinkedIn 能力缺口图 · 本地</title>
<link rel="stylesheet" href="/atlas.css">
</head>
<body>
<div class="page">
<header class="masthead">
  <p class="eyebrow">Aivoya · LinkedIn 采集 · 本地缺口图</p>
  <h1>声称有的能力，现在还差多少</h1>
  <p class="lede">这一页不统计做了多少，只统计还缺多少。所有数字都是打开页面时由代码从 <code>operator-registry.mjs</code>、<code>packages/agent-contracts/operators/</code> 目录和两份研究文档现算的；改了代码或文档，刷新即变。</p>
  <div class="meta">
    <span>生成于 ${escapeHtml(model.generatedAt)}</span>
    <span>算子注册表 ${model.sources.registryOperatorCount} 个</span>
    <span>契约目录 ${escapeHtml(model.sources.contractsRoot)}</span>
    <span>攻略 ${escapeHtml(model.sources.playbook)}</span>
    <span>地图 ${escapeHtml(model.sources.interfaceMap)}</span>
  </div>
  <p class="boundary">本页不打开 LinkedIn、不发起任何 LinkedIn 请求、不触碰登录态。数据全部来自本地文件与本地计算。</p>
</header>

<nav class="jump">
  <a href="#gaps">缺口总览</a>
  <a href="#campaigns">战役映射</a>
  <a href="#operators">算子清单</a>
  <a href="#follow">接续关系</a>
  <a href="#faces">能力面</a>
  <a href="#fixtures">fixture 实跑</a>
</nav>

<section id="gaps">
  <h2>1. 缺口总览</h2>
  <p class="note">条纹部分是没做的。三个数分别由目录扫描、攻略 §6 表格解析、地图 §7 与攻略 §3 的交叉解析算出。</p>
  <div class="gap-cards">${cards}</div>
</section>

<section id="campaigns">
  <h2>2. 战役映射（攻略 §4）</h2>
  <p class="note">攻略里的三条战役，逐步对照注册表。带波浪下划线的是文档里写了、代码里没有的算子。</p>
  ${campaignBlocks}
</section>

<section id="operators">
  <h2>3. 算子清单（注册表全部 ${model.operators.length} 个）</h2>
  <p class="note">未迁移到契约体系的算子没有 <code>ensures</code>，这里如实写「未声明」，不填占位值。当前 ${undeclared} / ${model.operators.length} 个未声明。</p>
  ${renderDrift(model.contractDrift ?? [])}
  <table>
    <thead><tr><th>算子 id</th><th>中文名</th><th>安全等级</th><th>requires（页面 / 锚点）</th><th>ensures（结束落点）</th><th>契约迁移</th><th>fixtures</th></tr></thead>
    <tbody>${model.operators.map(operatorRow).join('')}</tbody>
  </table>
</section>

<section id="follow">
  <h2>4. 接续关系（canFollow 实算）</h2>
  <p class="note">
    ${follow.totalPairs} 个有序算子对里，可判定 ${decidable} 对，未知 ${follow.counts[FOLLOW_UNKNOWN]} 对。
    未知不是「不能接」——<code>canFollow</code> 对未声明契约的算子抛 <code>OPERATOR_CONTRACT_INCOMPLETE</code>，
    表示无法静态判定。把它显示成「不能接」等于替代码下了一个更强的结论。
  </p>
  <p class="note">可判定：<b>${decidable} / ${follow.totalPairs}</b>（${pct(decidable, follow.totalPairs)}%）。其中可接续 ${follow.counts[FOLLOW_YES]} 对、不能接续 ${follow.counts[FOLLOW_NO]} 对。</p>
  <div class="matrix-legend">
    <span><i class="swatch yes"></i>✓ 可接续（两端都已声明，且落点满足前置）</span>
    <span><i class="swatch no"></i>✕ 不能接续（两端都已声明，落点不满足前置）</span>
    <span><i class="swatch unknown"></i>? 未知（至少一端未声明契约）</span>
    <span><i class="swatch self"></i>· 同一算子</span>
  </div>
  <p class="note">行 = 前一个算子，列 = 后一个算子。鼠标悬停单元格看判定理由。</p>
  ${followMatrix(follow, model.operators)}
</section>

<section id="faces">
  <h2>5. 能力面（攻略 §3）</h2>
  <p class="note">七个能力面各自点名的算子，有多少已存在于注册表。</p>
  <table>
    <thead><tr><th>面</th><th>名称</th><th>已实现 / 点名</th><th>算子</th></tr></thead>
    <tbody>${faces}</tbody>
  </table>
</section>

<section id="fixtures">
  <h2>6. fixture 实跑（契约层）</h2>
  <p class="note">执行的是算子自己的 <code>inputSchema</code>、<code>outputSchema</code> 和 <code>requires</code> 判定，不打开浏览器、不访问 LinkedIn。因此 PASS 的含义是「声明的契约接受这份 fixture」，不是「算子在真实站点上能跑通」。</p>
  ${fixturePanel(model.operators)}
</section>
</div>
<script src="/atlas.js"></script>
</body>
</html>`;
}
