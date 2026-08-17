#!/usr/bin/env node
/**
 * 人工审批台 — the only place an approval can be granted.
 *
 * An Agent may put a send in front of a person. It may not answer for them. This is the answering
 * end: it reads what is waiting, shows a person what they are about to allow, and writes down what
 * they decided. Nothing else in the system writes a decision.
 *
 *   node scripts/approval-console.mjs                 # work through what is waiting
 *   node scripts/approval-console.mjs --seed          # put one sample request in the queue
 *   node scripts/approval-console.mjs --dir <path>    # use a different queue directory
 *   node scripts/approval-console.mjs --list          # show the queue without deciding anything
 *
 * The queue is two directories of JSON files, on purpose: it can be read, edited and inspected with
 * no database and no server, which is what "does human intervention work at all" needs to answer.
 */
import { createHash, createPrivateKey, createPublicKey, generateKeyPairSync, randomUUID, sign as signBytes } from 'node:crypto'
import { existsSync, linkSync, mkdirSync, readFileSync, readdirSync, renameSync, unlinkSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { createInterface } from 'node:readline/promises'
import { join, resolve } from 'node:path'
import process from 'node:process'

const args = process.argv.slice(2)
const flag = (name) => args.includes(`--${name}`)
const option = (name, fallback) => {
  const index = args.indexOf(`--${name}`)
  return index >= 0 && args[index + 1] ? args[index + 1] : fallback
}

// Outside the repository on purpose. The queue is live state a person is working through; keeping
// it in the working tree would mean approvals showing up as uncommitted files and a branch switch
// changing what is waiting to be approved.
const ROOT = resolve(option('dir', join(homedir(), '.aivoya-approvals')))
const PENDING = join(ROOT, 'pending')
const DECISIONS = join(ROOT, 'decisions')

const BOLD = '[1m'
const DIM = '[2m'
const GREEN = '[32m'
const RED = '[31m'
const YELLOW = '[33m'
const RESET = '[0m'


const PRIVATE_KEY_PATH = join(ROOT, '.console-key.pem')
const PUBLIC_KEY_PATH = join(ROOT, 'console-public-key.pem')
const PUBLIC_KEY_NOTICE = [
  '# 仅供查看 / DISPLAY COPY ONLY',
  '# 验证不使用此文件；可信公钥只从 macOS 钥匙串读取。',
  '# Verification never reads this file; the trust anchor is read only from macOS Keychain.',
].join('\n')

/**
 * Whether the public-key file in the queue is the copy this console writes for reading.
 *
 * It has to be asked, because that copy and a genuine leftover key file are the same path. Without
 * the question the console deadlocks itself: clear the Keychain entries to recover from a bad pair
 * and the next run finds its own display copy, reads it as half of a legacy pair, and refuses to
 * create anything — with a message naming no file.
 */
function isDisplayCopy(path) {
  try {
    return readFileSync(path, 'utf8').includes('DISPLAY COPY ONLY')
  } catch {
    return false
  }
}

function explainKeychainRecovery(problem) {
  console.log(`${RED}${problem}${RESET}`)
  console.log(`${YELLOW}不会覆盖现有条目。请确认无需保留旧审批密钥后，手动删除这两个钥匙串条目再重开审批台：${RESET}`)
  console.log('  security delete-generic-password -s com.aivoya.approval-console -a ed25519-private-key')
  console.log('  security delete-generic-password -s com.aivoya.approval-console -a ed25519-public-key')
}

/**
 * The console's signing key, created once and kept in macOS Keychain.
 *
 * A cross-family review dropped a hand-written decision straight into the decisions directory and
 * everything downstream accepted it: the shape parsed, the applicability check said yes, and this
 * console reported the request as decided. "Only a person may send" was resting on the discipline
 * that no Agent code writes decisions, and discipline stops no process that can write a file.
 *
 * Signing turns that into something checkable. Both halves live behind the operating system's
 * Keychain boundary. The queue's public-key file is explicitly only a display copy; neither this
 * console nor the applicability verifier trusts it.
 */
async function consoleSigningKey(contracts, ask) {
  let privateKeyPem = contracts.readApprovalConsolePrivateKeyFromKeychain()
  let publicKeyPem = contracts.readApprovalConsolePublicKeyFromKeychain()

  const hasPrivateKeyEntry = privateKeyPem !== null
  const hasPublicKeyEntry = publicKeyPem !== null
  if (hasPrivateKeyEntry !== hasPublicKeyEntry) {
    explainKeychainRecovery('钥匙串中的审批密钥对不完整，已拒绝运行；不会回退读取队列文件。')
    return null
  }

  if (hasPrivateKeyEntry && hasPublicKeyEntry) {
    try {
      contracts.validateApprovalConsoleKeyPair({ privateKeyPem, publicKeyPem })
    } catch (error) {
      explainKeychainRecovery(`钥匙串中的审批密钥无效或不匹配，已拒绝运行：${error.message}`)
      return null
    }
  } else {
    const hasLegacyPrivate = existsSync(PRIVATE_KEY_PATH)
    const hasLegacyPublic = existsSync(PUBLIC_KEY_PATH) && !isDisplayCopy(PUBLIC_KEY_PATH)
    if (hasLegacyPrivate || hasLegacyPublic) {
      if (!hasLegacyPrivate || !hasLegacyPublic) {
        console.log(`${RED}发现不完整的旧密钥文件，已拒绝导入。${RESET}`)
        console.log(`${YELLOW}确认无需保留后删除它，再重开审批台：${RESET}`)
        console.log(`  rm ${hasLegacyPrivate ? PRIVATE_KEY_PATH : PUBLIC_KEY_PATH}`)
        return null
      }
      console.log(`${YELLOW}检测到旧版队列密钥。它们尚未被钥匙串信任。${RESET}`)
      const confirmation = await ask('人工确认这是原审批台密钥对后输入 IMPORT（其他输入均拒绝）： ')
      if (confirmation?.trim() !== 'IMPORT') {
        console.log(`${RED}未获得人工确认，不导入、不审批。${RESET}`)
        return null
      }
      privateKeyPem = readFileSync(PRIVATE_KEY_PATH, 'utf8')
      publicKeyPem = readFileSync(PUBLIC_KEY_PATH, 'utf8')
      try {
        const derived = createPublicKey(createPrivateKey(privateKeyPem))
          .export({ type: 'spki', format: 'pem' }).toString().trim()
        if (derived !== publicKeyPem.trim()) throw new Error('key mismatch')
      } catch {
        console.log(`${RED}旧密钥对无效或不匹配，已拒绝导入。${RESET}`)
        return null
      }
      try {
        contracts.storeApprovalConsoleKeyPairInKeychain({ privateKeyPem, publicKeyPem })
        privateKeyPem = contracts.readApprovalConsolePrivateKeyFromKeychain()
        publicKeyPem = contracts.readApprovalConsolePublicKeyFromKeychain()
      } catch (error) {
        console.log(`${RED}无法把旧密钥对导入 macOS 钥匙串，已拒绝审批：${error.message}${RESET}`)
        return null
      }
      console.log(`${GREEN}已经人工确认并导入 macOS 钥匙串。${RESET}`)
    } else {
      const { privateKey, publicKey } = generateKeyPairSync('ed25519')
      privateKeyPem = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString()
      publicKeyPem = publicKey.export({ type: 'spki', format: 'pem' }).toString()
      try {
        contracts.storeApprovalConsoleKeyPairInKeychain({ privateKeyPem, publicKeyPem })
        privateKeyPem = contracts.readApprovalConsolePrivateKeyFromKeychain()
        publicKeyPem = contracts.readApprovalConsolePublicKeyFromKeychain()
      } catch (error) {
        console.log(`${RED}无法在 macOS 钥匙串保存并校验审批密钥对，已拒绝审批：${error.message}${RESET}`)
        return null
      }
      console.log(`${DIM}已在 macOS 钥匙串生成审批台签名密钥对。${RESET}`)
    }
  }

  if (privateKeyPem === null || publicKeyPem === null) {
    explainKeychainRecovery('钥匙串写入后无法回读完整审批密钥对，已拒绝运行。')
    return null
  }

  const displayTemporary = join(ROOT, `.${randomUUID()}.public-key.tmp`)
  writeFileSync(displayTemporary, `${PUBLIC_KEY_NOTICE}\n${publicKeyPem.trim()}\n`, { flag: 'wx', mode: 0o644 })
  renameSync(displayTemporary, PUBLIC_KEY_PATH)
  console.log(`${DIM}展示用公钥副本（验证不使用）：${PUBLIC_KEY_PATH}${RESET}`)
  return createPrivateKey(privateKeyPem)
}

/** The bytes signed over: every field except the signature, in a stable order. */
function signingPayload(decision) {
  const ordered = {}
  for (const key of Object.keys(decision).sort()) ordered[key] = decision[key]
  return JSON.stringify(ordered)
}

function ensureDirs() {
  mkdirSync(PENDING, { recursive: true })
  mkdirSync(DECISIONS, { recursive: true })
}

function readJsonFiles(directory) {
  let names
  try {
    names = readdirSync(directory).filter((name) => name.endsWith('.json')).sort()
  } catch {
    return []
  }
  const records = []
  for (const name of names) {
    try {
      records.push({ name, record: JSON.parse(readFileSync(join(directory, name), 'utf8')) })
    } catch {
      console.error(`${YELLOW}跳过读不出来的文件: ${name}${RESET}`)
    }
  }
  return records
}

function decidedReviewIds(contracts, publicKeyPem) {
  const decided = new Set()
  if (!contracts || !publicKeyPem) return decided
  for (const { record } of readJsonFiles(DECISIONS)) {
    const checked = contracts.decision.safeParse(record)
    if (checked.success && contracts.verifyApprovalSignature(checked.data, publicKeyPem)) {
      decided.add(checked.data.reviewId)
    }
  }
  return decided
}

function shortHash(value) {
  return typeof value === 'string' && value.length > 16 ? `${value.slice(0, 8)}…${value.slice(-4)}` : String(value ?? '')
}

function localTime(value) {
  if (!value) return ''
  const parsed = new Date(value)
  return Number.isNaN(parsed.getTime()) ? String(value) : parsed.toLocaleString('zh-CN', { hour12: false })
}

function render(pending, index, total, renderedApprovalContent) {
  const summary = pending.summary ?? {}
  const lines = [
    '',
    `${BOLD}─── 待人工批准  ${index + 1}/${total} ───────────────────────────────${RESET}`,
    '',
    `  审核编号    ${pending.reviewId}`,
    `  账户        ${pending.tenantId}`,
    `  提交时间    ${localTime(pending.requestedAt)}`,
    `  提交方      ${pending.requestedBy}`,
    '',
    `  ${BOLD}要发什么${RESET}    ${summary.whatIsBeingSent ?? '(未说明)'}`,
    `  收件人数    ${summary.recipientCount ?? '(未说明)'}`,
  ]
  if (summary.checksSummary) lines.push(`  检查情况    ${summary.checksSummary}`)
  lines.push(
    `  发件账号    ${summary.senderAddress ?? '(未说明)'}`,
    `  回信到      ${summary.replyToAddress ?? '(未说明)'}`,
    `  附件        ${(summary.attachments ?? []).map(({ name }) => name).join('、') || '无'}`,
  )

  // The message itself, not a description of it. A review pointed out that a person was deciding on
  // Agent-written prose while the approval bound hashes nobody could check — so a summary that lied
  // got a genuine yes. What is on screen is now the text whose digest is bound.
  lines.push('', `  ${BOLD}── 正文（这就是要发出去的内容）──${RESET}`)
  for (const line of renderedApprovalContent(summary.content).split('\n')) lines.push(`  ${line}`)

  lines.push(
    '',
    `  ${DIM}这次批准将绑定到：${RESET}`,
    `  ${DIM}  内容        ${pending.contentVersion} · ${shortHash(pending.contentHash)}${RESET}`,
    `  ${DIM}  受众        ${shortHash(pending.audienceHash)}${RESET}`,
    `  ${DIM}  排程        ${shortHash(pending.scheduleHash)}${RESET}`,
    `  ${DIM}  渠道        ${pending.channel} · 账号 ${pending.senderAccountId}${RESET}`,
    `  ${DIM}  回信地址    ${shortHash(pending.replyToHash)}${RESET}`,
    `  ${DIM}  附件        ${shortHash(pending.attachmentsHash)}${RESET}`,
    `  ${DIM}  渲染        ${shortHash(pending.renderingFingerprint)}${RESET}`,
    `  ${DIM}  这一次发送  ${pending.idempotencyKey}${RESET}`,
    `  ${DIM}  以上任何一项在批准后发生变化，本次批准自动失效。${RESET}`,
    '',
    `  ${GREEN}[a]${RESET} 批准    ${RED}[r]${RESET} 驳回    [s] 跳过    [q] 退出`,
    '',
  )
  console.log(lines.join('\n'))
}

/**
 * The contract the written decision has to satisfy, if it can be loaded.
 *
 * Loaded lazily and tolerantly: this console is meant to run before anything is built. When the
 * contract is available every decision is checked against it before being written, because a person
 * finishing an approval and getting back a record the system silently refuses is worse than being
 * told at the time. That happened on the first real use.
 */
async function loadContracts() {
  try {
    const contracts = await import('@aivoya/contracts')
    if (!contracts.humanApprovalDecisionSchema || !contracts.pendingApprovalSchema
      || !contracts.readApprovalConsolePublicKeyFromKeychain
      || !contracts.readApprovalConsolePrivateKeyFromKeychain
      || !contracts.storeApprovalConsoleKeyPairInKeychain
      || !contracts.validateApprovalConsoleKeyPair
      || !contracts.verifyApprovalSignature
      || !contracts.renderedApprovalContent
      || !contracts.approvalContentHash
      || !contracts.approvalReplyToHash
      || !contracts.approvalAttachmentsHash) return null
    return {
      decision: contracts.humanApprovalDecisionSchema,
      pending: contracts.pendingApprovalSchema,
      readApprovalConsolePublicKeyFromKeychain: contracts.readApprovalConsolePublicKeyFromKeychain,
      readApprovalConsolePrivateKeyFromKeychain: contracts.readApprovalConsolePrivateKeyFromKeychain,
      storeApprovalConsoleKeyPairInKeychain: contracts.storeApprovalConsoleKeyPairInKeychain,
      validateApprovalConsoleKeyPair: contracts.validateApprovalConsoleKeyPair,
      verifyApprovalSignature: contracts.verifyApprovalSignature,
      renderedApprovalContent: contracts.renderedApprovalContent,
      approvalContentHash: contracts.approvalContentHash,
      approvalReplyToHash: contracts.approvalReplyToHash,
      approvalAttachmentsHash: contracts.approvalAttachmentsHash,
    }
  } catch {
    return null
  }
}

function writeDecision(pending, verdict, reason, approvedBy, validForHours, signingKey) {
  const approvedAt = new Date()
  const expiresAt = new Date(approvedAt.getTime() + validForHours * 3_600_000)
  const decision = {
    schemaVersion: 'human-approval-decision/v1',
    reviewId: pending.reviewId,
    tenantId: pending.tenantId,
    requestedAt: pending.requestedAt,
    requestedBy: pending.requestedBy,
    decision: verdict,
    approvedBy,
    approvedAt: approvedAt.toISOString(),
    expiresAt: expiresAt.toISOString(),
    contentVersion: pending.contentVersion,
    contentHash: pending.contentHash,
    audienceHash: pending.audienceHash,
    scheduleHash: pending.scheduleHash,
    channel: pending.channel,
    senderAccountId: pending.senderAccountId,
    replyToHash: pending.replyToHash,
    attachmentsHash: pending.attachmentsHash,
    renderingFingerprint: pending.renderingFingerprint,
    idempotencyKey: pending.idempotencyKey,
    whatIsBeingSent: pending.whatIsBeingSent,
    recipientCount: pending.recipientCount,
    checksSummary: pending.checksSummary,
    senderAddress: pending.senderAddress,
    ...(reason ? { reason } : {}),
  }
  return {
    ...decision,
    signature: signBytes(null, Buffer.from(signingPayload(decision), 'utf8'), signingKey).toString('base64'),
  }
}

function commitDecision(decision, contracts, publicKeyPem) {
  // The name comes from a digest, not from the review id. A review supplied an id of
  // `../../../tmp/whatever`, a person approved it in the ordinary way, and the decision landed
  // outside the queue while the request still showed as waiting. An id that is checked today can
  // stop being checked tomorrow; a digest cannot become a path.
  const file = join(DECISIONS, `${createHash('sha256').update(decision.reviewId).digest('hex').slice(0, 32)}.json`)
  const temporary = join(DECISIONS, `.${randomUUID()}.tmp`)
  writeFileSync(temporary, `${JSON.stringify(decision, null, 2)}\n`, { flag: 'wx', mode: 0o600 })
  try {
    linkSync(temporary, file)
    return { status: 'written', file }
  } catch (error) {
    if (error?.code === 'EEXIST') {
      try {
        const occupied = JSON.parse(readFileSync(file, 'utf8'))
        const checked = contracts.decision.safeParse(occupied)
        if (checked.success && checked.data.reviewId === decision.reviewId
          && contracts.verifyApprovalSignature(checked.data, publicKeyPem)) {
          return { status: 'existing-valid-decision' }
        }
      } catch {
        // A missing, unreadable or malformed occupant is not an existing decision.
      }
      return { status: 'occupied' }
    }
    throw error
  } finally {
    unlinkSync(temporary)
  }
}

function describeSchemaIssues(error) {
  return (error?.issues ?? []).map((issue) => `${issue.path.join('.') || '(整体)'}：${issue.message}`)
}

/**
 * Ask, and treat the input ending as an answer of its own rather than hanging forever. Without
 * this, closing the terminal or reaching the end of piped input leaves the prompt waiting on a
 * promise nothing will ever settle.
 *
 * Note on what keeps this honest: it is not that the terminal cannot be scripted — it can. The
 * guarantee is structural and lives elsewhere. No Agent code path writes a decision; the request
 * shape has no field a decision could occupy. This program is the answering end, and a person is
 * the one expected to run it.
 */
function asker(rl) {
  // Lines are pulled one at a time rather than asked for. Asking works at a terminal and loses
  // buffered lines when input is piped in, which would make this untestable and would silently
  // skip questions for anyone driving it from a script.
  const lines = rl[Symbol.asyncIterator]()
  return async (prompt) => {
    process.stdout.write(prompt)
    const { value, done } = await lines.next()
    if (done) return null
    if (!process.stdin.isTTY) process.stdout.write(`${value}\n`)
    return value
  }
}

const SAMPLE_BODY = [
  '您好，',
  '',
  '我们生产的除尘滤芯在入口含尘 220 g/Nm³ 工况下完成过测试，随附第三方检测报告。',
  '如果贵司的窑尾工况接近这个区间，或许值得聊十分钟。',
  '',
  '袁和过滤',
].join('\n')

async function seed() {
  ensureDirs()
  const contracts = await loadContracts()
  if (!contracts) {
    console.log(`${RED}契约包没构建，无法生成符合摘要约定的示例。${RESET}`)
    return
  }
  const reviewId = `review-${randomUUID().slice(0, 8)}`
  const content = { subject: '适配水泥窑尾工况的除尘滤芯', body: SAMPLE_BODY }
  const attachments = [{
    name: 'third-party-test-report.pdf',
    contentHash: createHash('sha256').update('sample third-party report bytes').digest('hex'),
  }]
  const pending = {
    schemaVersion: 'pending-approval/v1',
    reviewId,
    tenantId: '11111111-1111-4111-8111-111111111111',
    requestedAt: new Date().toISOString(),
    requestedBy: 'shouheng/request-send-approval',
    contentVersion: 'content/7',
    contentHash: contracts.approvalContentHash(content),
    audienceHash: createHash('sha256').update('audience:12-cement-buyers').digest('hex'),
    scheduleHash: createHash('sha256').update('schedule:2026-08-18T09:00+08:00').digest('hex'),
    channel: 'email',
    senderAccountId: 'sales-outbound-01',
    replyToHash: contracts.approvalReplyToHash('sales@yuanhe.example'),
    attachmentsHash: contracts.approvalAttachmentsHash(attachments),
    renderingFingerprint: createHash('sha256').update('template:first-contact/industrial@1.0.0').digest('hex'),
    idempotencyKey: `send-${new Date().toISOString().slice(0, 10)}-batch-3`,
    whatIsBeingSent: '面向水泥与金属加工板块 12 家买家的首次触达邮件',
    recipientCount: 12,
    checksSummary: '18 项发送前检查全部有效，无阻断项；静默时段、受众范围、附件结论三项交叉核对通过。',
    senderAddress: 'sales@yuanhe.example',
    summary: {
      whatIsBeingSent: '面向水泥与金属加工板块 12 家买家的首次触达邮件',
      recipientCount: 12,
      checksSummary: '18 项发送前检查全部有效，无阻断项；静默时段、受众范围、附件结论三项交叉核对通过。',
      content,
      attachments,
      senderAddress: 'sales@yuanhe.example',
      replyToAddress: 'sales@yuanhe.example',
    },
  }
  const file = join(PENDING, `${reviewId}.json`)
  writeFileSync(file, `${JSON.stringify(pending, null, 2)}\n`)
  console.log(`已放入一条示例待批：${file}`)
}

async function list() {
  ensureDirs()
  const contracts = await loadContracts()
  if (!contracts) {
    console.log(`\n${RED}契约包没构建，无法可信地列出待批与决定。${RESET}\n`)
    return
  }
  const privateKeyPem = contracts.readApprovalConsolePrivateKeyFromKeychain()
  const publicKeyPem = contracts.readApprovalConsolePublicKeyFromKeychain()
  if ((privateKeyPem === null) !== (publicKeyPem === null)) {
    explainKeychainRecovery('钥匙串中的审批密钥对不完整，无法可信地统计决定。')
    return
  }
  if (privateKeyPem !== null && publicKeyPem !== null) {
    try {
      contracts.validateApprovalConsoleKeyPair({ privateKeyPem, publicKeyPem })
    } catch (error) {
      explainKeychainRecovery(`钥匙串中的审批密钥无效或不匹配，无法可信地统计决定：${error.message}`)
      return
    }
  }
  const decided = decidedReviewIds(contracts, publicKeyPem)
  const waiting = []
  let malformed = 0
  for (const { record } of readJsonFiles(PENDING)) {
    // Same check as the deciding path. A malformed request that still reads as waiting is how the
    // queue starts disagreeing with itself.
    if (contracts && !contracts.pending.safeParse(record).success) {
      malformed += 1
      continue
    }
    if (!decided.has(record.reviewId)) waiting.push(record)
  }
  console.log(`队列目录：${ROOT}`)
  console.log(`待批 ${waiting.length} 条，已决定 ${decided.size} 条${malformed ? `，跳过不合规 ${malformed} 条` : ''}`)
  for (const record of waiting) {
    console.log(`  ${record.reviewId}  ${record.summary?.whatIsBeingSent ?? ''}`)
  }
}

function endedEarly() {
  // Input ran out mid-question. Nothing half-decided is written; whatever was not answered stays
  // in the queue for someone to come back to.
  console.log(`\n${DIM}输入结束，未决定的仍在队列里。${RESET}\n`)
}

async function run() {
  ensureDirs()
  const contracts = await loadContracts()
  if (!contracts) {
    // Refusing here rather than writing anyway. A person finishing an approval and getting back a
    // record the system will not read is worse than being told up front that it cannot be checked —
    // and now that a decision must be signed and validated, an unchecked write is worse still.
    console.log(`\n${RED}契约包没构建，无法校验将要写出的内容，因此不受理审批。${RESET}`)
    console.log(`${DIM}先在仓库根目录跑一次 npm run build，再回来。${RESET}\n`)
    return
  }
  // Anything an Agent wrote is checked before a person is asked to look at it. The queue is a
  // directory an Agent writes into, so what arrives there is input, not fact.
  const candidates = []
  for (const { name, record } of readJsonFiles(PENDING)) {
    const rawContent = record?.summary?.content
    if (rawContent && typeof rawContent.body === 'string') {
      const rendered = {
        ...(typeof rawContent.subject === 'string' ? { subject: rawContent.subject.trim() } : {}),
        body: rawContent.body.trim(),
      }
      if (record.contentHash !== contracts.approvalContentHash(rendered)) {
        console.log(`${YELLOW}跳过一条不合规的待批（${name}）：这条记录的正文与它声称的 contentHash 不一致${RESET}`)
        continue
      }
    }
    const checked = contracts.pending.safeParse(record)
    if (!checked.success) {
      console.log(`${YELLOW}跳过一条不合规的待批（${name}）：${describeSchemaIssues(checked.error)[0] ?? '形状不符'}${RESET}`)
      continue
    }
    candidates.push({ name, record: checked.data })
  }

  const counts = new Map()
  for (const { record } of candidates) counts.set(record.reviewId, (counts.get(record.reviewId) ?? 0) + 1)
  const unique = candidates.filter(({ name, record }) => {
    if (counts.get(record.reviewId) === 1) return true
    console.log(`${YELLOW}跳过重复审核编号的待批（${name}）：${record.reviewId}${RESET}`)
    return false
  })

  if (unique.length === 0) {
    console.log(`\n队列里没有待批的内容。${DIM}（--seed 可以放一条示例进去）${RESET}`)
    console.log(`队列目录：${ROOT}\n`)
    return
  }

  const rl = createInterface({ input: process.stdin, output: process.stdout })
  const ask = asker(rl)
  try {
    const signingKey = await consoleSigningKey(contracts, ask)
    if (!signingKey) return
    const publicKeyPem = contracts.readApprovalConsolePublicKeyFromKeychain()
    if (!publicKeyPem) {
      console.log(`${RED}钥匙串中取不到可信公钥，已拒绝审批；不会回退读取文件。${RESET}`)
      return
    }
    const decided = decidedReviewIds(contracts, publicKeyPem)
    const waiting = unique.filter(({ record }) => !decided.has(record.reviewId))
    if (waiting.length === 0) {
      console.log(`\n队列里没有待批的内容。${DIM}（--seed 可以放一条示例进去）${RESET}`)
      console.log(`队列目录：${ROOT}\n`)
      return
    }

    const who = await ask(`${BOLD}请输入你的账户标识（直接回车用一个测试用标识）：${RESET} `)
    if (who === null) return endedEarly()
    const approvedBy = who.trim() || '00000000-0000-4000-8000-000000000001'

    for (const [index, { record }] of waiting.entries()) {
      render(record, index, waiting.length, contracts.renderedApprovalContent)
      const answer = await ask('  你的决定： ')
      if (answer === null) return endedEarly()
      const key = answer.trim().toLowerCase()

      if (key === 'q') {
        console.log('\n已退出，剩下的仍在队列里。\n')
        return
      }
      if (key === 's' || key === '') {
        console.log(`  ${DIM}已跳过，仍在队列里。${RESET}`)
        continue
      }
      if (key !== 'a' && key !== 'r') {
        console.log(`  ${YELLOW}没听懂「${key}」，当作跳过。${RESET}`)
        continue
      }

      const verdict = key === 'a' ? 'approved' : 'rejected'
      const firstReason = await ask(verdict === 'rejected'
        ? '  驳回理由（必填，下一版要照着改）： '
        : '  批准备注（可留空）： ')
      if (firstReason === null) return endedEarly()
      let reason = firstReason.trim()

      while (verdict === 'rejected' && !reason) {
        const again = await ask(`  ${YELLOW}驳回必须写理由，否则下一版无从改起：${RESET} `)
        if (again === null) return endedEarly()
        reason = again.trim()
      }

      let validForHours = 24
      if (verdict === 'approved') {
        const answerHours = await ask('  这次批准多少小时内有效？（直接回车＝24）： ')
        if (answerHours === null) return endedEarly()
        const hours = Number(answerHours.trim() || '24')
        validForHours = Number.isFinite(hours) && hours > 0 && hours <= 8_760 ? hours : 24
        if (validForHours !== hours) console.log(`  ${YELLOW}无效的有效期，已使用 24 小时。${RESET}`)
      }

      const decision = writeDecision(record, verdict, reason || undefined, approvedBy, validForHours, signingKey)

      {
        const checked = contracts.decision.safeParse(decision)
        if (!checked.success) {
          // Do not write it. A decision the system will refuse is worse than no decision, because
          // the person walks away believing they answered.
          console.log(`\n  ${RED}这条决定系统读不进去，没有写入。${RESET}`)
          for (const issue of describeSchemaIssues(checked.error)) console.log(`    ✗ ${issue}`)
          console.log(`  ${DIM}这一条仍在队列里，改好上面这些再来一次。${RESET}`)
          continue
        }
      }

      const committed = commitDecision(decision, contracts, publicKeyPem)
      if (committed.status === 'existing-valid-decision') {
        console.log(`  ${RED}这个审核编号已有一条合法且验签通过的决定，本次不会覆盖。${RESET}`)
        continue
      }
      if (committed.status === 'occupied') {
        console.log(`  ${RED}决定文件名已被占用；本次决定没有写入。这里没有可确认的合法既有决定，请处理占位文件后重新审批。${RESET}`)
        continue
      }
      console.log(verdict === 'approved'
        ? `  ${GREEN}已批准${RESET}，${validForHours} 小时内有效。写入：${committed.file}`
        : `  ${RED}已驳回${RESET}。写入：${committed.file}`)
    }
    console.log('\n队列处理完毕。\n')
  } finally {
    rl.close()
  }
}

if (flag('seed')) await seed()
else if (flag('list')) await list()
else await run()
