#!/usr/bin/env node
/**
 * An end-to-end walk through the delivery chain, on preset data, for showing people.
 *
 * This is a driver and nothing else. Every decision on screen is made by a module that ships; this
 * file only supplies inputs and prints what comes back. That constraint is the whole point — a demo
 * that re-implements a judgement would show something the product does not do, and the gap between
 * the two is the thing that becomes unfixable later. If a stage here cannot be driven by real code,
 * it does not appear.
 *
 * The Skills currently live on separate delivery branches, so the modules are loaded from their own
 * worktrees. That is scaffolding, not architecture: when the branches merge this collapses into
 * ordinary package imports and nothing else about the file changes.
 *
 * The inbound side — WeCom, Apollo and the trade-data providers — is verified separately and is
 * taken as given here. What this shows is what happens after a payload has been received.
 */
import { createHash, randomUUID } from 'node:crypto'
import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

const WORKTREES = '/Users/eric-mingle-69/Documents/Local send/NB引擎数智/00_Aivoya/.claude/worktrees'
const from = (worktree, pkg) => `${WORKTREES}/${worktree}/packages/${pkg}/dist/index.js`

const xiwei = await import(from('xiwei-owner-first-20260817', 'buyer-qualification'))
const zhibi = await import(from('zhibi-baseline-20260817', 'buyer-qualification'))
const shouhengContracts = await import(from('shouheng-baseline-20260817', 'contracts'))

// A digest of a string, which is what both the claim library and the approval binding store. Using
// the primitive directly is not a second implementation of anything; there is no canonicalisation
// here to get wrong.
const sha256 = (value) => createHash('sha256').update(value).digest('hex')

const TENANT = '3f2a6c18-6b1e-4f39-9c0e-2c7a5d8e4b11'
const PRODUCT = 'filter-cartridge/pp-melt-blown'
const NOW = '2026-08-17T09:00:00.000Z'

const rule = (title) => {
  console.log(`\n${'─'.repeat(78)}`)
  console.log(title)
  console.log('─'.repeat(78))
}
const say = (text) => console.log(text)
const kv = (label, value) => console.log(`  ${label.padEnd(22)}${value}`)

console.log('\nAivoya 交付链演示 — 预设数据，真实模块')
console.log('入站接口（企微 / Apollo / 贸易数据）已另行验证，此处从"已收到一份回包"开始。')

// ─────────────────────────────────────────────────────────────────────────────
// 1. Reading the seller's own product document.
// ─────────────────────────────────────────────────────────────────────────────
rule('一 · 析微：把一份产品文档读成可核对的事实')

const PRODUCT_DOC = [
  'PP 熔喷滤芯 / PP melt-blown filter cartridge',
  'MOQ: 2,000 pcs',
  'Lead time: 15 working days after deposit',
  'Certification: ISO 9001:2015, FDA 21 CFR 177.1520',
  'Micron rating: 1 / 5 / 10 / 25 μm',
].join('\n')

say('输入（卖方自己的产品说明，原样）：')
for (const line of PRODUCT_DOC.split('\n')) say(`  │ ${line}`)

const extraction = xiwei.extractProductObservations({
  documentText: PRODUCT_DOC,
  asOf: NOW,
})

say('\n读出的事实：')
for (const observation of extraction.observations) {
  kv(observation.criterion.replace(/^[a-z]+\./, ''), JSON.stringify(observation.value))
}
if (extraction.warnings?.length) {
  say('\n读不准而没有硬猜的地方：')
  for (const warning of extraction.warnings) say(`  · ${warning.detail ?? JSON.stringify(warning)}`)
}

// ─────────────────────────────────────────────────────────────────────────────
// 2. Which approved wording may be used today.
// ─────────────────────────────────────────────────────────────────────────────
rule('二 · 获批话术库：今天哪句话可以说')

const claimText = {
  iso: 'Our filter cartridge production line is certified to ISO 9001:2015.',
  retention: 'Independent lab testing measured 99.5% particle retention at 5 micron.',
}

const library = {
  schemaVersion: 'approved-claim-library/v1',
  tenantId: TENANT,
  productId: PRODUCT,
  claims: [
    {
      schemaVersion: 'approved-claim/v1',
      id: 'claim-iso-9001',
      tenantId: TENANT,
      productId: PRODUCT,
      text: claimText.iso,
      textFingerprint: sha256(claimText.iso),
      scope: 'certification',
      status: 'approved',
      approval: { reviewRecordId: 'rv-2026-0142', approvedBy: '质量部-王工', approvedAt: '2026-06-01T02:00:00.000Z' },
      validFrom: '2026-06-01T02:00:00.000Z',
      validUntil: '2027-06-01T02:00:00.000Z',
      supportingEvidenceIds: ['ev-iso-cert-scan'],
    },
    {
      // Approved once, and the approval has since run out. Nothing revoked it; the window simply
      // closed, which is the ordinary case and the one people forget.
      schemaVersion: 'approved-claim/v1',
      id: 'claim-retention-995',
      tenantId: TENANT,
      productId: PRODUCT,
      text: claimText.retention,
      textFingerprint: sha256(claimText.retention),
      scope: 'performance',
      status: 'approved',
      approval: { reviewRecordId: 'rv-2025-0088', approvedBy: '质量部-王工', approvedAt: '2025-07-01T02:00:00.000Z' },
      validFrom: '2025-07-01T02:00:00.000Z',
      validUntil: '2026-07-01T02:00:00.000Z',
      supportingEvidenceIds: ['ev-lab-report-2025'],
    },
  ],
}

const resolved = xiwei.resolveUsableClaims({
  library,
  requestedClaimIds: ['claim-iso-9001', 'claim-retention-995'],
  evidence: [
    { id: 'ev-iso-cert-scan', expiresAt: '2027-05-01T00:00:00.000Z' },
    { id: 'ev-lab-report-2025' },
  ],
  asOf: NOW,
  tenantId: TENANT,
  productId: PRODUCT,
})

say('库里两句话，都是人批过的。今天问一次：')
for (const usable of resolved.usable) {
  kv('可用', `${usable.claim.id} — ${usable.claim.text}`)
}
for (const unusable of resolved.unusable) {
  kv('不可用', `${unusable.claimId} — ${unusable.reasonCode}`)
  say(`                  ${unusable.detail}`)
}

// ─────────────────────────────────────────────────────────────────────────────
// 3. Writing the first-contact message.
// ─────────────────────────────────────────────────────────────────────────────
rule('三 · 执笔：写第一封信')

const templateDraft = {
  id: 'first-contact/industrial',
  version: '3',
  subject: 'PP melt-blown cartridges for {{buyerCompany}}',
  greeting: 'Hello {{buyerCompany}} team,',
  contextLead: 'We saw that {{buyerCompany}} sources filtration components, and we make them.',
  callToAction: 'Would a short call next week suit you?',
}
// The digest the approval binds to. Exported from the module that checks it, so there is exactly one
// definition of what "this template, unchanged" means.
const template = {
  ...templateDraft,
  fingerprint: zhibi.templateFingerprint(templateDraft),
  approval: { reviewRecordId: 'rv-2026-0151', approvedBy: '市场部-李经理', approvedAt: '2026-08-01T02:00:00.000Z' },
}

const buyer = {
  companyName: 'Rheinfilter Industrietechnik GmbH',
  country: 'DE',
  matchedNeed: {
    key: 'certification',
    statement: 'Their tender requires an ISO 9001 certified supplier.',
    evidenceIds: ['ev-tender-de-2026-114'],
  },
}

const composable = resolved.usable.map((usable) => ({
  claimId: usable.claim.id,
  text: usable.claim.text,
  scope: usable.claim.scope,
  evidenceIds: usable.supportingEvidenceIds,
}))

const composition = zhibi.composeOutreachBlocks({
  language: 'en',
  buyer,
  seller: { companyName: '宁波精滤工业设备有限公司' },
  claims: composable,
  template,
})

if (composition.status === 'STOPPED') {
  say(`停下了：${composition.reasonCode} — ${composition.detail}`)
} else {
  kv('主题', composition.subject)
  say('')
  for (const block of composition.blocks) {
    const source = block.provenance === 'APPROVED_CLAIM' ? `获批话术 ${block.claimIds.join(',')}` : '获批模板'
    say(`  │ ${block.text}`)
    say(`  └─ 出处：${source}`)
  }
  say('')
  say('  信里每一句都指得出出处。没有第三种来源。')
}

// ─────────────────────────────────────────────────────────────────────────────
// 4. The same request, for a buyer we have nothing approved to say to.
// ─────────────────────────────────────────────────────────────────────────────
rule('四 · 同一个入口，换一个买家：系统拒绝写信')

const priceBuyer = {
  companyName: 'Midwest Fluid Systems LLC',
  country: 'US',
  matchedNeed: {
    key: 'performance',
    statement: 'They need documented particle retention at 5 micron.',
    evidenceIds: ['ev-rfq-us-2026-233'],
  },
}

const refused = zhibi.composeOutreachBlocks({
  language: 'en',
  buyer: priceBuyer,
  seller: { companyName: '宁波精滤工业设备有限公司' },
  claims: composable,
  template,
})

say(`这个买家要的是 5 微米截留率的书面数据。那句话上个月过期了。`)
say('')
if (refused.status === 'STOPPED') {
  kv('结果', `拒绝出稿 — ${refused.reasonCode}`)
  say(`                  ${refused.detail}`)
  say('')
  say('  它没有换个说法绕过去，也没有把过期的数据再说一遍。缺就是缺。')
} else {
  kv('结果', '出稿了 — 这与预期不符，值得查')
}

// ─────────────────────────────────────────────────────────────────────────────
// 5. Handing the draft to a person.
// ─────────────────────────────────────────────────────────────────────────────
rule('五 · 守衡：交给人审批，机器不能自己按发送')

if (composition.status !== 'COMPOSED') {
  say('没有稿子可送审。')
} else {
  const body = composition.blocks.map((block) => block.text).join('\n\n')
  const senderAccount = 'sales-01@ningbojinglv.example'
  const replyTo = 'sales-01@ningbojinglv.example'
  const reviewId = `demo-${randomUUID().slice(0, 8)}`

  const pending = {
    schemaVersion: 'pending-approval/v1',
    reviewId,
    tenantId: TENANT,
    requestedAt: new Date().toISOString(),
    requestedBy: 'zhibi/compose-outreach',
    contentVersion: `${composition.templateId}@${composition.templateVersion}`,
    contentHash: sha256(body),
    audienceHash: sha256(JSON.stringify([buyer.companyName])),
    scheduleHash: sha256('immediate'),
    channel: 'email',
    senderAccountId: senderAccount,
    replyToHash: sha256(replyTo),
    attachmentsHash: sha256(JSON.stringify([])),
    renderingFingerprint: template.fingerprint,
    idempotencyKey: `outreach-${reviewId}`,
    summary: {
      whatIsBeingSent: `致 ${buyer.companyName} 的第一封开发信`,
      recipientCount: 1,
      checksSummary: '话术均在批准有效期内；模板指纹与批准记录一致；无附件。',
      content: { subject: composition.subject, body },
      attachmentNames: [],
      senderAddress: senderAccount,
      replyToAddress: replyTo,
    },
  }

  // Validated against the shipping contract before it is written, so a record the console would
  // refuse to show never reaches the queue.
  const parsed = shouhengContracts.pendingApprovalSchema.safeParse(pending)
  if (!parsed.success) {
    say('待审批记录不合约，未写入：')
    say(`  ${JSON.stringify(parsed.error.issues.slice(0, 3))}`)
  } else {
    const queue = join(homedir(), '.aivoya-approvals', 'pending')
    mkdirSync(queue, { recursive: true })

    // Clear what earlier demo runs left, so the console shows this run and not a pile. Each file is
    // read and identified before it is removed, and only records this script wrote are touched —
    // a real approval request sitting in the same queue is somebody's pending decision.
    for (const name of readdirSync(queue)) {
      if (!name.endsWith('.json')) continue
      const path = join(queue, name)
      try {
        const record = JSON.parse(readFileSync(path, 'utf8'))
        if (typeof record?.reviewId === 'string' && record.reviewId.startsWith('demo-')) rmSync(path)
      } catch {
        // Unreadable or not JSON: not ours to judge, and not ours to delete.
      }
    }

    const file = join(queue, `${createHash('sha256').update(reviewId).digest('hex').slice(0, 32)}.json`)
    writeFileSync(file, `${JSON.stringify(parsed.data, null, 2)}\n`, { mode: 0o600 })

    kv('已入队', reviewId)
    kv('绑定了', '正文摘要、收件人、发件账号、回信地址、附件、排期、渲染指纹')
    say('')
    say('  这些绑定的意思是：批准之后再改动其中任何一项，批准就自动失效。')
    say('  批准台在另一个窗口，人在那里读到的是信的原文，不是 Agent 写的说明。')
    say('')
    say('  打开批准台：  open scripts/approval-console.command')
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// 6. The buyer writes back.
// ─────────────────────────────────────────────────────────────────────────────
rule('六 · 执笔：买家回信了')

const replies = [
  '你们能不能先发一份银行水单过来？我们财务要核对。',
  'Thanks. What is your MOQ, and can you ship before 30 September?',
]

for (const reply of replies) {
  say(`\n  收到：${reply}`)
  const read = zhibi.readInboundReply({ replyText: reply })
  if (read.decision === 'STOP') {
    kv('  判定', `拦下，转人工 — ${read.riskSignals.map((s) => s.category).join(', ')}`)
  } else {
    kv('  判定', '可继续处理')
  }
  for (const question of read.questions) say(`    问：${question.text}`)

  // What the draft has to answer is the buyer's questions, so this is checked against them rather
  // than against how complete the draft reads. The second reply asks two things; the draft below
  // answers one of them fluently, which is exactly the case that slips through a human skim.
  if (read.decision !== 'STOP' && read.questions.length > 0) {
    const draft = 'Thank you for your interest. Our MOQ is 2,000 pcs. We look forward to working with you.'
    say(`\n  我们的回信草稿：${draft}`)
    const missed = zhibi.unansweredQuestions({ questions: read.questions, draftText: draft })
    if (missed.length === 0) {
      kv('  漏答', '无')
    } else {
      kv('  漏答', `${missed.length} 个问题草稿没有回答`)
      for (const question of missed) say(`    · ${question.text}`)
    }
  }
}

console.log(`\n${'─'.repeat(78)}`)
console.log('这条链上的每一个判断都来自会发布的模块；本文件只负责喂数据和打印。')
console.log('─'.repeat(78))
