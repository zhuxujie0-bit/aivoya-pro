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
 * On a tree that carries all the Skills this runs against that tree's own packages. While they are
 * still arriving on separate branches it will look in sibling checkouts for the ones this branch
 * does not have, and say which branch carries anything it cannot find. That fallback is scaffolding
 * and is expected to stop mattering once the branches land together.
 *
 * The inbound side — WeCom, Apollo and the trade-data providers — is verified separately and is
 * taken as given here. What this shows is what happens after a payload has been received.
 */
import { execFileSync } from 'node:child_process'
import { createHash, generateKeyPairSync, randomUUID, sign } from 'node:crypto'
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

/**
 * Where the Skills are.
 *
 * On a tree that has them all — which is what the integration branch is for — they are simply this
 * repository's packages and nothing below matters. While they are still being delivered on separate
 * branches, one checkout holds only some of them, so sibling worktrees are consulted as a fallback.
 * A capability that is on none of them is named along with the branch that carries it, rather than
 * failing on an import line that says nothing about why.
 */
const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const SIBLINGS = join(REPO, '..')

const CANDIDATE_ROOTS = [REPO]
if (existsSync(SIBLINGS)) {
  for (const name of readdirSync(SIBLINGS).sort()) {
    const path = join(SIBLINGS, name)
    if (path !== REPO && existsSync(join(path, 'packages'))) CANDIDATE_ROOTS.push(path)
  }
}

const loaded = new Map()
async function loadPackage(root, pkg) {
  const key = `${root}::${pkg}`
  if (loaded.has(key)) return loaded.get(key)
  const entry = join(root, 'packages', pkg, 'dist', 'index.js')
  let module = null
  if (existsSync(entry)) {
    try {
      module = await import(pathToFileURL(entry).href)
    } catch {
      module = null
    }
  }
  loaded.set(key, module)
  return module
}

/** The first checkout whose build actually exports this capability. */
async function resolveCapability(pkg, exportName, carriedBy) {
  for (const root of CANDIDATE_ROOTS) {
    const module = await loadPackage(root, pkg)
    if (module && typeof module[exportName] === 'function') return module[exportName]
  }
  throw new Error(`这台机器上没有找到「${exportName}」。它在 ${carriedBy} 那条分支上，还没有合进当前这棵树。`)
}

const extractProductObservations = await resolveCapability('buyer-qualification', 'extractProductObservations', '析微')
const resolveUsableClaims = await resolveCapability('buyer-qualification', 'resolveUsableClaims', '析微')
const composeOutreachBlocks = await resolveCapability('buyer-qualification', 'composeOutreachBlocks', '执笔')
const templateFingerprint = await resolveCapability('buyer-qualification', 'templateFingerprint', '执笔')
const templateApprovalPayload = await resolveCapability('buyer-qualification', 'templateApprovalPayload', '执笔')
const readInboundReply = await resolveCapability('buyer-qualification', 'readInboundReply', '执笔')
const unansweredQuestions = await resolveCapability('buyer-qualification', 'unansweredQuestions', '执笔')
const verifyModelProposals = await resolveCapability('buyer-qualification', 'verifyModelProposals', '执笔')
const OpenAiCompatibleLlmProvider = await resolveCapability('provider-sdk', 'OpenAiCompatibleLlmProvider', 'Provider SDK')

let pendingApprovalSchema = null
let approvalContentHash = null
let approvalReplyToHash = null
let approvalAttachmentsHash = null
for (const root of CANDIDATE_ROOTS) {
  const contracts = await loadPackage(root, 'contracts')
  if (contracts?.pendingApprovalSchema) {
    pendingApprovalSchema = contracts.pendingApprovalSchema
    // The contract cross-checks each of these against what the record shows, so computing them here
    // with anything other than its own functions would only ever produce a record it rejects.
    approvalContentHash = contracts.approvalContentHash
    approvalReplyToHash = contracts.approvalReplyToHash
    approvalAttachmentsHash = contracts.approvalAttachmentsHash
    break
  }
}
if (!pendingApprovalSchema) {
  throw new Error('这台机器上没有找到待审批记录的契约。它在守衡那条分支上，还没有合进当前这棵树。')
}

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

const extraction = extractProductObservations({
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
// 1b. The same document, read by a model, with every reading checked against the source.
// ─────────────────────────────────────────────────────────────────────────────
rule('一之二 · 同一份文档交给模型读，然后逐条回原文核对')

// A real supplier sheet, not a tidy one: two certifications on a line, a range written with a dash,
// a unit the rules tier was never taught. This is the input that made the case for a model tier.
const MESSY_DOC = [
  '产品：PP熔喷滤芯 / PP melt-blown filter cartridge',
  '起订量 2,000 支起（旺季 3,000 支起）',
  '交期：定金后 15-20 个工作日',
  '认证：ISO 9001:2015、FDA 21 CFR 177.1520',
  '精度：1 / 5 / 10 / 25 微米',
].join('\n')

const endpointFile = join(homedir(), '.aivoya-approvals', 'minimax-endpoint.json')
let modelStageRan = false
try {
  const endpoint = JSON.parse(readFileSync(endpointFile, 'utf8'))
  const key = execFileSync('security', ['find-generic-password', '-a', process.env.USER ?? '', '-s', 'aivoya-minimax', '-w'], { encoding: 'utf8' }).trim()

  const provider = new OpenAiCompatibleLlmProvider({
    baseUrl: endpoint.base,
    apiKey: key,
    model: endpoint.model,
    // A reasoning model takes its time before the first token, and a sheet this short does not
    // need much room to answer.
    timeoutMs: 120_000,
    maxInputCharacters: 20_000,
    maxOutputTokens: 2_000,
    // Reading a spec sheet is not a reasoning problem, and on this endpoint thinking is on unless
    // it is turned off. Measured on the same sheet: with it on the model answers in prose and the
    // structured request fails; with it off the answer parses.
    vendorRequestFields: { thinking: { type: 'disabled' } },
  })

  say(`模型：${endpoint.model}　端点：${endpoint.base}`)
  say('输入（比刚才那份乱：一行两个认证、区间交期、中文单位）：')
  for (const line of MESSY_DOC.split('\n')) say(`  │ ${line}`)

  const schema = {
    type: 'object',
    additionalProperties: false,
    required: ['observations'],
    properties: {
      observations: {
        type: 'array',
        items: {
          type: 'object',
          additionalProperties: false,
          required: ['criterion', 'value', 'quote'],
          properties: {
            criterion: { type: 'string' },
            // A single type, not a union. This endpoint rejects a type array outright, which at
            // least fails loudly — unlike the strict flag above, which it accepts and ignores.
            value: { type: 'string' },
            quote: { type: 'string' },
          },
        },
      },
    },
  }

  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), 60_000)
  const completion = await provider.completeStructured(
    {
      schemaName: 'product_observations',
      jsonSchema: schema,
      // The instruction that matters is the last one: the quote has to be copied, not written. A
      // model asked to "cite the source" will happily compose a sentence that sounds like the
      // document, and a composed quote passes a human skim while failing the check below.
      messages: [
        { role: 'system', content: 'You read supplier product sheets and report only what the sheet states. Never infer, never round, never merge two lines into one reading. Output JSON only, with no prose and no code fence.' },
        {
          role: 'user',
          content: `Read this product sheet and list what it states.\n\nReturn exactly this JSON shape:\n{"observations":[{"criterion":"...","value":"...","quote":"..."}]}\n\ncriterion must be one of: minimumOrderQuantity, leadTimeDays, certifications, micronRatings.\nquote must be copied from the sheet character for character and must contain the value.\nOne reading per criterion.\n\n---\n${MESSY_DOC}\n---`,
        },
      ],
      parse: (value) => value,
    },
    { tenantId: TENANT, requestId: `demo-${Date.now()}`, signal: controller.signal },
  )
  clearTimeout(timer)

  const proposals = completion.value?.observations ?? []
  say(`\n模型读出 ${proposals.length} 条，用掉 ${completion.usage.inputTokens} + ${completion.usage.outputTokens} token。`)
  say('每一条都要在原文里找到出处，才算数：')

  const verdict = verifyModelProposals({ documentText: MESSY_DOC, proposals })
  for (const item of verdict.accepted) {
    kv('  收下', `${item.criterion} = ${JSON.stringify(item.value)}`)
    say(`                        出处：「${item.quote}」`)
  }
  for (const item of verdict.rejected) {
    kv('  丢掉', `${item.proposal.criterion} = ${JSON.stringify(item.proposal.value)} — ${item.reasonCode}`)
    say(`                        ${item.detail}`)
  }

  // Whether the model invents anything on this run is not something a demo can promise, so the
  // check is shown working on a reading nobody produced. The sentence below is not in the sheet.
  say('\n如果模型编一条呢？下面这条是我塞进去的，文档里没有这句话：')
  const injected = { criterion: 'capacity', value: '每月 50 万支', quote: '产能：每月 50 万支' }
  say(`  「${injected.quote}」`)
  const injectedVerdict = verifyModelProposals({ documentText: MESSY_DOC, proposals: [injected] })
  kv('  结果', `${injectedVerdict.rejected[0]?.reasonCode ?? '通过了——这不对'} · ${injectedVerdict.rejected[0]?.detail ?? ''}`)
  say('')
  say('  模型在链条里，但它编的东西进不来。')
  modelStageRan = true
} catch (error) {
  const reason = String(error?.message ?? error)
  say(`这一段没跑：${reason.slice(0, 200)}`)
  say('（密钥或端点没就绪时，这一段跳过，其余照跑。跑一次 scripts/setup-minimax-key.command 即可。）')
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

const resolved = resolveUsableClaims({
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
const templateContentFingerprint = templateFingerprint(templateDraft)
const templateApprovalFields = {
  reviewRecordId: 'rv-2026-0151',
  approvedBy: '市场部-李经理',
  approvedAt: '2026-08-01T02:00:00.000Z',
  contentFingerprint: templateContentFingerprint,
  reviewerType: 'HUMAN',
  authenticated: true,
  authenticationEvidenceId: 'human-review-rv-2026-0151',
}
const { publicKey: templateApprovalPublicKey, privateKey: templateApprovalPrivateKey } = generateKeyPairSync('ed25519', {
  publicKeyEncoding: { type: 'spki', format: 'pem' },
  privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
})
const templateApprovalTrust = {
  approvalPublicKeys: new Map([['demo-human-review-key', templateApprovalPublicKey]]),
}
const template = {
  ...templateDraft,
  fingerprint: templateContentFingerprint,
  approval: {
    ...templateApprovalFields,
    signature: {
      algorithm: 'Ed25519',
      keyId: 'demo-human-review-key',
      value: sign(null, Buffer.from(templateApprovalPayload(templateApprovalFields)), templateApprovalPrivateKey).toString('base64'),
    },
  },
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

const composition = composeOutreachBlocks({
  language: 'en',
  buyer,
  seller: { companyName: '宁波精滤工业设备有限公司' },
  claims: composable,
  template,
}, templateApprovalTrust)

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

const refused = composeOutreachBlocks({
  language: 'en',
  buyer: priceBuyer,
  seller: { companyName: '宁波精滤工业设备有限公司' },
  claims: composable,
  template,
}, templateApprovalTrust)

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
    contentHash: approvalContentHash({ subject: composition.subject, body }),
    audienceHash: sha256(JSON.stringify([buyer.companyName])),
    scheduleHash: sha256('immediate'),
    channel: 'email',
    senderAccountId: senderAccount,
    replyToHash: approvalReplyToHash(replyTo),
    attachmentsHash: approvalAttachmentsHash([]),
    renderingFingerprint: template.fingerprint,
    idempotencyKey: `outreach-${reviewId}`,
    summary: {
      whatIsBeingSent: `致 ${buyer.companyName} 的第一封开发信`,
      recipientCount: 1,
      checksSummary: '话术均在批准有效期内；模板指纹与批准记录一致；无附件。',
      content: { subject: composition.subject, body },
      attachments: [],
      senderAddress: senderAccount,
      replyToAddress: replyTo,
    },
  }

  // Validated against the shipping contract before it is written, so a record the console would
  // refuse to show never reaches the queue.
  const parsed = pendingApprovalSchema.safeParse(pending)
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
  const read = readInboundReply({ replyText: reply })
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
    const missed = unansweredQuestions({ questions: read.questions, draftText: draft })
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
