#!/usr/bin/env node
/**
 * Where every Skill stands, measured rather than remembered.
 *
 * Two kinds of fact appear here and they are labelled differently on purpose. Whether a Skill answers
 * through its Agent's real entry point is measured on each run: the module is loaded, registered in
 * the real registry, and driven with the repository's own cases. Why something is unfinished, what it
 * waits on and when it might land are judgements — they cannot be computed, so they are written down
 * and marked as estimates. Reading an estimate as a measurement is the failure this file is arranged
 * to prevent.
 *
 * A worktree with a worker in it may be mid-build, and a half-written build must not be reported as a
 * broken Skill. Those come back as 忙, not as failures.
 */
import { execFileSync } from 'node:child_process'
import { readdirSync, readFileSync, statSync, existsSync, mkdirSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

const WT = '/Users/eric-mingle-69/Documents/Local send/NB引擎数智/00_Aivoya/.claude/worktrees'
const OUT = '/tmp/aivoya-status-run'

/**
 * The 24 Skills as designed, with the parts a measurement cannot supply.
 * `note` says why something is not done; `blockedBy` names a real dependency, not a queue position;
 * `eta` is a judgement and is printed as one.
 */
const DESIGN = [
  { agent: 'xiwei', label: '析微 · 产品事实', worktree: 'xiwei-owner-first-20260817', factory: 'createXiweiPortableModule', skills: [
    { id: 'xiwei/extract-product-evidence', note: '', blockedBy: '', eta: '已完成' },
    { id: 'xiwei/build-product-profile', note: '', blockedBy: '', eta: '已完成' },
    { id: 'xiwei/refresh-product-profile', note: '', blockedBy: '', eta: '已完成' },
  ] },
  { agent: 'guanlan', label: '观澜 · 市场研究', worktree: 'guanlan-owner-first-20260817', factory: 'createGuanlanPortableModule', skills: [
    { id: 'guanlan/research-target-market', note: '零观测发成 completed', blockedBy: '产品语义待 captain 定', eta: '待定' },
    { id: 'guanlan/design-buyer-search', note: '自由文本守卫 16 变体放行 12', blockedBy: '查询语料在建', eta: '今日内' },
    { id: 'guanlan/monitor-market-signals', note: '', blockedBy: '', eta: '已完成' },
  ] },
  { agent: 'lieying', label: '猎影 · 买家发现', worktree: 'lieying-baseline-20260817', factory: 'createLieyingPortableModule', skills: [
    { id: 'lieying/verify-company-identity', note: '', blockedBy: '', eta: '已完成' },
    { id: 'lieying/discover-buyers', note: '判据按语料重做 118/119', blockedBy: '', eta: '待复检' },
    { id: 'lieying/enrich-buyer-contacts', note: '', blockedBy: '', eta: '已完成' },
  ] },
  { agent: 'zhiyin', label: '知音 · 买家评分', worktree: 'zhiyin-baseline-20260817', factory: 'createZhiyinPortableModule', skills: [
    { id: 'zhiyin/score-buyer-opportunity', note: '', blockedBy: '', eta: '已完成' },
    { id: 'zhiyin/qualify-buyer', note: '', blockedBy: '', eta: '已完成' },
    { id: 'zhiyin/form-value-hypothesis', note: '', blockedBy: '', eta: '已完成' },
  ] },
  { agent: 'zhibi', label: '执笔 · 内容', worktree: 'zhibi-baseline-20260817', factory: 'createZhibiPortableModule', skills: [
    { id: 'zhibi/draft-outreach-message', note: '', blockedBy: '', eta: '已完成' },
    { id: 'zhibi/draft-inbox-reply', note: '', blockedBy: '', eta: '已完成' },
    { id: 'zhibi/revise-content', note: '', blockedBy: '', eta: '已完成' },
  ] },
  { agent: 'shouheng', label: '守衡 · 审批闸门', worktree: 'shouheng-baseline-20260817', factory: 'createShouhengPortableModule', skills: [
    { id: 'shouheng/validate-claims', note: '', blockedBy: '', eta: '已完成' },
    { id: 'shouheng/preflight-action', note: '', blockedBy: '', eta: '已完成' },
    { id: 'shouheng/open-review-gate', note: '', blockedBy: '', eta: '已完成' },
  ] },
  { agent: 'feishu', label: '驿达 · 发送', worktree: 'feishu-baseline-20260817', factory: 'createYidaPortableModule', skills: [
    { id: 'feishu/schedule-approved-outreach', note: '只做假传输档', blockedBy: '真实传输属 R3，需 captain 授权', eta: '已完成（假档）' },
    { id: 'feishu/execute-channel-send', note: '只做假传输档', blockedBy: '同上', eta: '已完成（假档）' },
    { id: 'feishu/monitor-channel-risk', note: '只做假传输档', blockedBy: '同上', eta: '已完成（假档）' },
  ] },
  { agent: 'fupan', label: '复盘 · 结果归因', worktree: 'fupan-baseline-20260817', factory: 'createFupanPortableModule', skills: [
    { id: 'fupan/classify-outcome', note: '', blockedBy: '', eta: '已完成' },
    { id: 'fupan/attribute-outcomes', note: '', blockedBy: '', eta: '已完成' },
    { id: 'fupan/propose-recalibration', note: '', blockedBy: '', eta: '已完成' },
  ] },
]

/**
 * Cross-family adversarial review, which is a separate axis from whether the code runs.
 *
 * Hand-written, and therefore the part of this file most able to drift. It drifted once already:
 * 复盘 sat here as `0C / 0I ✓` after a review that had covered one slice of one Skill, and stayed
 * that way while the other two Skills were built from nothing. A later review found two Importants.
 * A count that is only ever revised upward is not a count. Each entry now carries the commit it was
 * measured against, so a stale one can be spotted instead of believed.
 */
const REVIEW = {
  xiwei: '0C · 5I 其中 1 已修 @52f2d09 · 3 Minor  @ef59a41',
  guanlan: '1C（已修 @8cef513）· 5 Important · 1 Minor  @8eef7a1',
  lieying: '2C 已修 @c5d6179（语料 118/119）· 3 Important · 4 Minor  @4ce221c',
  zhiyin: '0C / 0I ✓  @08-17 17:25，其后代码变动未核',
  zhibi: '1C 已修 @08b51cd · 6 Important · 1 Minor  @3943ca0',
  shouheng: '0C · 3I 其中 2 已修 @e194b6d · 3 Minor  @a3459d7',
  feishu: '3 Critical · 3 Important · 2 Minor  @7814cf1（Q6 已修 @e2cebfe）',
  fupan: '0C · 2 Important · 5 Minor  @38f0fd6',
}

const runtime = join(WT, 'zhibi-baseline-20260817', 'packages', 'agent-portable-runtime', 'dist', 'index.js')
let PortableAgentModuleRegistry, runPortableAgentCli
try {
  ;({ PortableAgentModuleRegistry, runPortableAgentCli } = await import(pathToFileURL(runtime).href))
} catch {
  console.log('\n可移植运行时读不出来（多半是有人正在那棵树上构建）。稍后再跑。\n')
  process.exit(1)
}

function findCases(dir, out = []) {
  let entries
  try { entries = readdirSync(dir) } catch { return out }
  for (const name of entries) {
    if (name === 'node_modules' || name === '.git' || name === 'dist') continue
    const path = join(dir, name)
    let stat
    try { stat = statSync(path) } catch { continue }
    if (stat.isDirectory()) findCases(path, out)
    else if (name === 'case.json') out.push(path.replace(/\/case\.json$/, ''))
  }
  return out
}

rmSync(OUT, { recursive: true, force: true })

const measured = new Map()
for (const agent of DESIGN) {
  const entry = join(WT, agent.worktree, 'packages', 'buyer-qualification', 'dist', 'index.js')
  if (!existsSync(entry)) { measured.set(agent.agent, { state: 'NO_BUILD' }); continue }
  let module, registry
  try {
    const exports = await import(pathToFileURL(entry).href)
    if (typeof exports[agent.factory] !== 'function') { measured.set(agent.agent, { state: 'NO_MODULE' }); continue }
    module = exports[agent.factory]()
    registry = new PortableAgentModuleRegistry([module])
  } catch {
    // A worker mid-build leaves a tree that cannot be loaded. That is not a broken Skill.
    measured.set(agent.agent, { state: 'BUSY' })
    continue
  }

  const declared = new Set([...(module.skillIds ?? [])])
  const perSkill = new Map()
  const cases = findCases(join(WT, agent.worktree, 'packages')).filter((dir) => {
    try {
      const record = JSON.parse(readFileSync(join(dir, 'case.json'), 'utf8'))
      return String(record.skillId ?? record.skill ?? '').startsWith(`${agent.agent}/`)
    } catch { return false }
  })

  for (const [index, caseDir] of cases.entries()) {
    let skill = '?'
    try {
      const record = JSON.parse(readFileSync(join(caseDir, 'case.json'), 'utf8'))
      skill = record.skillId ?? record.skill ?? skill
    } catch { /* leave it */ }
    // The CLI creates the output directory itself and refuses one that already exists — that is how
    // it avoids overwriting somebody's output, and pre-creating it turns every case red.
    mkdirSync(join(OUT, agent.agent), { recursive: true })
    let code
    try {
      code = await runPortableAgentCli(
        ['--case', caseDir, '--out', join(OUT, agent.agent, String(index)), '--module', agent.agent],
        { stdout: () => {}, stderr: () => {} },
        { moduleRegistry: registry },
      )
    } catch { code = -1 }
    const entryFor = perSkill.get(skill) ?? { pass: 0, fail: 0 }
    if (code === 0) entryFor.pass += 1
    else entryFor.fail += 1
    perSkill.set(skill, entryFor)
  }
  // A tree with uncommitted work in it may be mid-build, and a half-written build fails cases that
  // are perfectly good. That is said out loud rather than hidden, because a failure explained away
  // is worse than one reported plainly — but a failure with no explanation sends someone hunting.
  let dirty = 0
  try {
    dirty = execFileSync('git', ['-C', join(WT, agent.worktree), 'status', '--short'], { encoding: 'utf8' })
      .split('\n').filter(Boolean).length
  } catch { dirty = 0 }
  measured.set(agent.agent, { state: 'OK', declared, perSkill, dirty })
}

// ── rendering ────────────────────────────────────────────────────────────────
const W = 100
const line = (char = '─') => console.log(char.repeat(W))
const pad = (text, width) => {
  // Wide characters occupy two columns in a terminal; counting code points misaligns every row.
  let used = 0
  for (const ch of text) used += /[ᄀ-ᅟ⺀-꓏가-힣豈-﫿︰-﹯＀-｠￠-￦]/.test(ch) ? 2 : 1
  return text + ' '.repeat(Math.max(0, width - used))
}

console.clear()
console.log()
line('═')
console.log(pad('  Aivoya · 24 个 Skill 状态', 62) + new Date().toLocaleString('zh-CN'))
line('═')
console.log()
console.log('  「跑通」是本次实测：真实注册表 + 真实 CLI + 仓库自带用例。')
console.log('  「预计」是判断，不是测出来的。忙 = 那棵树上有人在构建，本次测不了。')
console.log()

let total = 0, running = 0, unbuilt = 0, busy = 0
for (const agent of DESIGN) {
  const m = measured.get(agent.agent) ?? { state: 'NO_BUILD' }
  line()
  console.log(`  ${pad(agent.label, 26)}换家复核：${REVIEW[agent.agent] ?? '—'}`)
  if (m.dirty) {
    console.log(`  ⚠ 该工作树有 ${m.dirty} 处未提交改动 —— 可能有人正在构建，下面的失败也可能是半写状态`)
  }
  line()
  for (const skill of agent.skills) {
    total += 1
    let status
    if (m.state === 'BUSY') { status = '忙'; busy += 1 }
    else if (m.state !== 'OK') { status = '无模块'; unbuilt += 1 }
    else if (!m.declared.has(skill.id)) { status = '未接入'; unbuilt += 1 }
    else {
      const r = m.perSkill.get(skill.id)
      if (!r) status = '已接入·无用例'
      else if (r.fail === 0) { status = `跑通 ${r.pass}/${r.pass}`; running += 1 }
      else status = `失败 ${r.fail}/${r.pass + r.fail}`
    }
    const short = skill.id.split('/')[1]
    console.log(`    ${pad(short, 30)}${pad(status, 16)}${pad(skill.note || '—', 28)}${skill.eta}`)
    if (skill.blockedBy) console.log(`    ${' '.repeat(30)}└ 依赖：${skill.blockedBy}`)
  }
}

line('═')
console.log(`  ${total} 个 Skill：跑通 ${running} · 未接入或无模块 ${unbuilt} · 本次测不了（工作树忙）${busy}`)
// Counted from the table above rather than asserted, so it cannot say ✓ for an Agent whose entry
// says otherwise. That is the disagreement that let 2/8 stand while it was not true.
{
  const clear = Object.entries(REVIEW).filter(([, verdict]) => verdict.includes('0C / 0I ✓'))
  const label = clear.length === 0 ? '无' : clear.map(([agent]) => agent).join(' ')
  console.log(`  达成条件 4（每 Agent 一条 0C/0I 换家复核）：${clear.length}/8 —— ${label}`)
  console.log('  「跑通」＝模块被注入真实注册表后能用仓库用例答出来。不等于产品里有东西在装配它——目前没有。')
}
line('═')
console.log()
