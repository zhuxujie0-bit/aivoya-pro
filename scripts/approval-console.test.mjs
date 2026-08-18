import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { createHash, createPrivateKey, createPublicKey, generateKeyPairSync, sign, verify } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import process from 'node:process'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

const CONSOLE = fileURLToPath(new URL('./approval-console.mjs', import.meta.url))
const KEYCHAIN_PRELOAD = fileURLToPath(new URL('./approval-keychain-test-preload.mjs', import.meta.url))
const REPO = dirname(dirname(CONSOLE))

function queue() {
  return mkdtempSync(join(tmpdir(), 'aivoya-approvals-'))
}

function run(args, input = '') {
  return new Promise((resolve) => {
    const directoryIndex = args.indexOf('--dir')
    const directory = directoryIndex >= 0 ? args[directoryIndex + 1] : tmpdir()
    const child = spawn(process.execPath, ['--import', KEYCHAIN_PRELOAD, CONSOLE, ...args], {
      cwd: REPO,
      env: { ...process.env, AIVOYA_TEST_KEYCHAIN_STORE: join(directory, '.test-keychain.json') },
    })
    let stdout = ''
    let stderr = ''
    child.stdout.on('data', (chunk) => { stdout += chunk })
    child.stderr.on('data', (chunk) => { stderr += chunk })
    child.on('close', (code) => resolve({ code, stdout, stderr }))
    child.stdin.end(input)
  })
}

function decisions(dir) {
  try {
    return readdirSync(join(dir, 'decisions'))
      .filter((name) => name.endsWith('.json'))
      .map((name) => JSON.parse(readFileSync(join(dir, 'decisions', name), 'utf8')))
  } catch {
    return []
  }
}

function pendingRecords(dir) {
  return readdirSync(join(dir, 'pending'))
    .filter((name) => name.endsWith('.json'))
    .map((name) => JSON.parse(readFileSync(join(dir, 'pending', name), 'utf8')))
}

const HUMAN = '33333333-3333-4333-8333-333333333333'

test('a person approving writes a decision pinned to exactly what they were shown', async () => {
  const dir = queue()
  assert.equal((await run(['--dir', dir, '--seed'])).code, 0)
  const [request] = pendingRecords(dir)

  const result = await run(['--dir', dir], `${HUMAN}\na\n看过检测报告\n6\n`)
  assert.equal(result.code, 0)

  const [decision] = decisions(dir)
  assert.equal(decision.decision, 'approved')
  assert.equal(decision.approvedBy, HUMAN)
  assert.equal(decision.reason, '看过检测报告')
  // Pinned to the send, not merely to the request: change any of these later and the approval
  // stops applying.
  for (const field of ['reviewId', 'tenantId', 'requestedAt', 'requestedBy', 'contentVersion', 'audienceHash', 'scheduleHash', 'channel', 'idempotencyKey']) {
    assert.equal(decision[field], request[field], `${field} must be carried through from the request`)
  }
  for (const field of ['senderAddress', 'recipientCount', 'whatIsBeingSent', 'checksSummary']) {
    assert.equal(decision[field], request.summary[field], `${field} must bind exactly what the person saw`)
  }
  assert.ok(Date.parse(decision.expiresAt) > Date.parse(decision.approvedAt))
})

test('the window a person chose is the window that gets written', async () => {
  const dir = queue()
  await run(['--dir', dir, '--seed'])
  await run(['--dir', dir], `${HUMAN}\na\n\n6\n`)
  const [decision] = decisions(dir)
  const hours = (Date.parse(decision.expiresAt) - Date.parse(decision.approvedAt)) / 3_600_000
  assert.equal(Math.round(hours), 6)
})

test('a rejection is not accepted until a reason is given', async () => {
  const dir = queue()
  await run(['--dir', dir, '--seed'])
  // Empty reason first, then a real one. A rejection with no reason leaves the next draft nothing
  // to answer, so the prompt has to come back rather than let it through.
  const result = await run(['--dir', dir], `${HUMAN}\nr\n\n\n附件里的证书过期了\n`)
  assert.equal(result.code, 0)
  assert.match(result.stdout, /驳回必须写理由/)

  const [decision] = decisions(dir)
  assert.equal(decision.decision, 'rejected')
  assert.equal(decision.reason, '附件里的证书过期了')
})

test('input ending mid-question decides nothing at all', async () => {
  const dir = queue()
  await run(['--dir', dir, '--seed'])
  // Only the account identifier, then end of input. Nothing half-decided may be written, and it
  // must exit rather than hang waiting on an answer that is never coming.
  const result = await run(['--dir', dir], `${HUMAN}\n`)
  assert.equal(result.code, 0)
  assert.equal(decisions(dir).length, 0)
  assert.equal(pendingRecords(dir).length, 1)
})

test('skipping leaves the request for someone to come back to', async () => {
  const dir = queue()
  await run(['--dir', dir, '--seed'])
  const result = await run(['--dir', dir], `${HUMAN}\ns\n`)
  assert.equal(result.code, 0)
  assert.equal(decisions(dir).length, 0)

  const listed = await run(['--dir', dir, '--list'])
  assert.match(listed.stdout, /待批 1 条/)
})

test('an answered request does not come back around', async () => {
  const dir = queue()
  await run(['--dir', dir, '--seed'])
  await run(['--dir', dir], `${HUMAN}\na\n\n24\n`)

  const listed = await run(['--dir', dir, '--list'])
  assert.match(listed.stdout, /待批 0 条，已决定 1 条/)

  const second = await run(['--dir', dir], `${HUMAN}\n`)
  assert.match(second.stdout, /队列里没有待批的内容/)
  assert.equal(decisions(dir).length, 1)
})

test('an unrecognised keystroke never counts as approval', async () => {
  const dir = queue()
  await run(['--dir', dir, '--seed'])
  const result = await run(['--dir', dir], `${HUMAN}\nyes\n`)
  assert.equal(decisions(dir).length, 0)
  assert.match(result.stdout, /当作跳过/)
})

test('a decision the system would refuse is not written, and says so on screen', async () => {
  // The first real use ended with a person approving and the record being refused by the contract
  // afterwards, with nothing on screen at the time. Now it is checked before it is written, and a
  // Skill identity is the case that must never get through.
  const dir = queue()
  await run(['--dir', dir, '--seed'])
  const result = await run(['--dir', dir], 'shouheng/request-send-approval\na\n看起来没问题\n24\n')

  assert.equal(result.code, 0)
  assert.match(result.stdout, /系统读不进去，没有写入/)
  assert.match(result.stdout, /不是由 Skill|not by a Skill/)
  assert.equal(decisions(dir).length, 0)
  assert.equal(pendingRecords(dir).length, 1)
})

test('a person may sign with whatever they call themselves', async () => {
  const dir = queue()
  await run(['--dir', dir, '--seed'])
  const result = await run(['--dir', dir], 'test8.17.11.34\na\n看过检测报告\n24\n')
  assert.equal(result.code, 0)
  const [decision] = decisions(dir)
  assert.equal(decision.approvedBy, 'test8.17.11.34')
})

test('Keychain writes use an isolated input stream instead of queued human answers', async () => {
  const dir = queue()
  await run(['--dir', dir, '--seed'])

  const result = await run(['--dir', dir], 'test000000\na\nchecked\n24\n')
  assert.equal(result.code, 0)
  const [decision] = decisions(dir)
  assert.equal(decision.approvedBy, 'test000000')

  // Stored as base64 DER, not base64 PEM: a Keychain password is cut off past 128 characters with
  // no error, and base64 of a PEM is longer than that.
  const stored = JSON.parse(readFileSync(join(dir, '.test-keychain.json'), 'utf8'))
  for (const value of Object.values(stored)) assert.ok(value.length <= 128)
  const privateKey = createPrivateKey({
    key: Buffer.from(stored['ed25519-private-key'], 'base64'), format: 'der', type: 'pkcs8',
  })
  const publicKey = createPublicKey({
    key: Buffer.from(stored['ed25519-public-key'], 'base64'), format: 'der', type: 'spki',
  })
  const probe = Buffer.from('queued-human-input-must-not-become-a-key')
  assert.equal(publicKey.asymmetricKeyType, 'ed25519')
  assert.equal(verify(null, probe, publicKey, sign(null, probe, privateKey)), true)
})

test('existing invalid Keychain entries are never overwritten and show recovery commands', async () => {
  const dir = queue()
  await run(['--dir', dir, '--seed'])
  const storePath = join(dir, '.test-keychain.json')
  const broken = {
    'ed25519-private-key': Buffer.from('invalid private key').toString('base64'),
    'ed25519-public-key': Buffer.from('invalid public key').toString('base64'),
  }
  writeFileSync(storePath, JSON.stringify(broken), { mode: 0o600 })

  const result = await run(['--dir', dir], 'test000000\na\nchecked\n24\n')
  assert.equal(result.code, 0)
  assert.match(result.stdout, /审批密钥无效或不匹配/)
  assert.match(result.stdout, /不会覆盖现有条目/)
  assert.match(result.stdout, /security delete-generic-password .*ed25519-private-key/)
  assert.match(result.stdout, /security delete-generic-password .*ed25519-public-key/)
  assert.deepEqual(JSON.parse(readFileSync(storePath, 'utf8')), broken)
  assert.equal(decisions(dir).length, 0)
})

test('the console is not blocked by the public-key copy it wrote itself', async () => {
  // Recovering from a bad key pair means clearing the Keychain entries, because they are never
  // overwritten. The run after that used to find the display copy this console leaves in the queue,
  // read it as half of a leftover key pair, and refuse to create anything — naming no file, so
  // there was nothing to act on. The queue would stay unusable for good.
  const dir = queue()
  await run(['--dir', dir, '--seed'])
  await run(['--dir', dir], `${HUMAN}\ns\n`)
  assert.ok(existsSync(join(dir, 'console-public-key.pem')))

  writeFileSync(join(dir, '.test-keychain.json'), JSON.stringify({}), { mode: 0o600 })

  const result = await run(['--dir', dir], `${HUMAN}\na\nchecked\n24\n`)
  assert.equal(result.code, 0)
  assert.doesNotMatch(result.stdout, /不完整的旧密钥文件/)
  assert.match(result.stdout, /已在 macOS 钥匙串生成审批台签名密钥对/)
  assert.equal(decisions(dir).length, 1)
})

test('a genuinely half-present legacy key pair is refused, and the file is named', async () => {
  const dir = queue()
  await run(['--dir', dir, '--seed'])
  // A real leftover public key: no display-copy notice, so it is not this console's own artifact.
  writeFileSync(join(dir, 'console-public-key.pem'), generateKeyPairSync('ed25519').publicKey
    .export({ type: 'spki', format: 'pem' }).toString())

  const result = await run(['--dir', dir], `${HUMAN}\na\nchecked\n24\n`)
  assert.equal(result.code, 0)
  assert.match(result.stdout, /不完整的旧密钥文件/)
  assert.match(result.stdout, /rm .*console-public-key\.pem/)
  assert.equal(decisions(dir).length, 0)
})

test('a request whose id is a path decides nothing and writes nowhere', async () => {
  // A review supplied a pending record with an id of ../../../tmp/whatever. A person approved it in
  // the ordinary way and the decision landed outside the queue, while the request still showed as
  // waiting. The queue is a directory an Agent writes into, so what arrives there is input.
  const dir = queue()
  mkdirSync(join(dir, 'pending'), { recursive: true })
  const escaped = join(tmpdir(), `aivoya-escape-${process.pid}.json`)
  writeFileSync(join(dir, 'pending', 'planted.json'), JSON.stringify({
    schemaVersion: 'pending-approval/v1',
    reviewId: `../../../${escaped.replace(/^\/+/, '').replace(/\.json$/, '')}`,
    tenantId: '11111111-1111-4111-8111-111111111111',
    requestedAt: new Date().toISOString(),
    requestedBy: 'shouheng/request-send-approval',
    contentVersion: 'content/7',
    audienceHash: 'a'.repeat(64),
    scheduleHash: 'b'.repeat(64),
    channel: 'email',
    idempotencyKey: 'send-1',
    summary: { whatIsBeingSent: 'x', recipientCount: 1, firstLines: 'y', checksSummary: 'z' },
  }))

  const result = await run(['--dir', dir], `${HUMAN}\na\nlooks fine\n24\n`)
  assert.equal(result.code, 0)
  assert.equal(decisions(dir).length, 0)
  assert.equal(existsSync(escaped), false, 'nothing may be written outside the queue')

  const listed = await run(['--dir', dir, '--list'])
  assert.match(listed.stdout, /跳过不合规 1 条/)
})

test('the queue lives outside the working tree by default', async () => {
  // Approvals are live state a person is working through. Keeping them in the repository would turn
  // them into uncommitted files and let a branch switch change what is waiting to be approved.
  const listed = await run(['--list'])
  const line = listed.stdout.split('\n').find((text) => text.startsWith('队列目录：'))
  assert.ok(line, 'the console reports where its queue lives')
  const path = line.replace('队列目录：', '').trim()
  assert.ok(!path.startsWith(REPO), `queue must not sit inside the repository, got ${path}`)
})

test('content that does not match its binding is rejected before display or approval', async () => {
  const dir = queue()
  await run(['--dir', dir, '--seed'])
  const [request] = pendingRecords(dir)
  request.contentHash = createHash('sha256').update('unseen payload').digest('hex')
  writeFileSync(join(dir, 'pending', `${request.reviewId}.json`), JSON.stringify(request))

  const result = await run(['--dir', dir], `${HUMAN}\na\n\n24\n`)
  assert.equal(result.code, 0)
  assert.match(result.stdout, /这条记录的正文与它声称的 contentHash 不一致/)
  assert.doesNotMatch(result.stdout, /正文（这就是要发出去的内容）/)
  assert.equal(decisions(dir).length, 0)
})

test('a forged decision cannot hide a pending request', async () => {
  const dir = queue()
  await run(['--dir', dir, '--seed'])
  const [request] = pendingRecords(dir)
  mkdirSync(join(dir, 'decisions'), { recursive: true })
  writeFileSync(join(dir, 'decisions', 'planted.json'), JSON.stringify({
    ...request,
    schemaVersion: 'human-approval-decision/v1',
    decision: 'approved',
    approvedBy: HUMAN,
    approvedAt: new Date().toISOString(),
    expiresAt: new Date(Date.now() + 86_400_000).toISOString(),
    signature: 'ZmFrZQ==',
    summary: undefined,
    requestedAt: undefined,
    requestedBy: undefined,
  }, (_key, value) => value === undefined ? undefined : value))

  const listed = await run(['--dir', dir, '--list'])
  assert.match(listed.stdout, /待批 1 条，已决定 0 条/)
})

test('duplicate review ids are all refused instead of overwriting each other', async () => {
  const dir = queue()
  await run(['--dir', dir, '--seed'])
  const [request] = pendingRecords(dir)
  writeFileSync(join(dir, 'pending', 'duplicate.json'), JSON.stringify(request))

  const result = await run(['--dir', dir], `${HUMAN}\na\n\n24\n`)
  assert.match(result.stdout, /跳过重复审核编号/)
  assert.equal(decisions(dir).length, 0)
})

test('terminal control bytes are rejected before display', async () => {
  const dir = queue()
  await run(['--dir', dir, '--seed'])
  const [request] = pendingRecords(dir)
  request.summary.content.body = 'safe\u001b[2Jforged approval screen'
  request.contentHash = createHash('sha256')
    .update(`主题：${request.summary.content.subject}\n${request.summary.content.body}`)
    .digest('hex')
  writeFileSync(join(dir, 'pending', `${request.reviewId}.json`), JSON.stringify(request))

  const result = await run(['--dir', dir], `${HUMAN}\na\n\n24\n`)
  assert.match(result.stdout, /terminal control characters/)
  assert.doesNotMatch(result.stdout, /forged approval screen/)
  assert.equal(decisions(dir).length, 0)
})

test('an extreme approval duration cannot crash the console', async () => {
  const dir = queue()
  await run(['--dir', dir, '--seed'])
  const result = await run(['--dir', dir], `${HUMAN}\na\n\n1e308\n`)
  assert.equal(result.code, 0)
  assert.match(result.stdout, /无效的有效期，已使用 24 小时/)
  assert.equal(decisions(dir).length, 1)
})

test('concurrent consoles never overwrite an existing decision', async () => {
  const dir = queue()
  await run(['--dir', dir, '--seed'])
  await run(['--dir', dir], `${HUMAN}\ns\n`)

  const [approved, rejected] = await Promise.all([
    run(['--dir', dir], `${HUMAN}\na\n\n24\n`),
    run(['--dir', dir], `bob\nr\nnot right\n`),
  ])
  assert.equal(approved.code, 0)
  assert.equal(rejected.code, 0)
  assert.equal(decisions(dir).length, 1)
  assert.match(`${approved.stdout}\n${rejected.stdout}`, /不会覆盖/)
})

test('a preoccupied decision filename is reported as an unsaved decision, not an existing decision', async () => {
  const dir = queue()
  await run(['--dir', dir, '--seed'])
  const [request] = pendingRecords(dir)
  const filename = `${createHash('sha256').update(request.reviewId).digest('hex').slice(0, 32)}.json`
  mkdirSync(join(dir, 'decisions'), { recursive: true })
  const occupied = join(dir, 'decisions', filename)
  writeFileSync(occupied, '{"not":"a valid signed decision"}')

  const result = await run(['--dir', dir], `${HUMAN}\na\nchecked\n24\n`)

  assert.equal(result.code, 0)
  assert.match(result.stdout, /本次决定没有写入/)
  assert.doesNotMatch(result.stdout, /已有决定/)
  assert.equal(readFileSync(occupied, 'utf8'), '{"not":"a valid signed decision"}')
  assert.equal(pendingRecords(dir).length, 1)
})

test('legacy queue keys require one explicit human confirmation before Keychain import', async () => {
  const dir = queue()
  await run(['--dir', dir, '--seed'])
  const keyPair = generateKeyPairSync('ed25519')
  writeFileSync(join(dir, '.console-key.pem'), keyPair.privateKey.export({ type: 'pkcs8', format: 'pem' }))
  writeFileSync(join(dir, 'console-public-key.pem'), keyPair.publicKey.export({ type: 'spki', format: 'pem' }))

  const refused = await run(['--dir', dir], 'NO\n')
  assert.match(refused.stdout, /未获得人工确认，不导入、不审批/)
  assert.equal(existsSync(join(dir, '.test-keychain.json')), false)

  const imported = await run(['--dir', dir], `IMPORT\n${HUMAN}\ns\n`)
  assert.match(imported.stdout, /已经人工确认并导入 macOS 钥匙串/)
  assert.match(readFileSync(join(dir, 'console-public-key.pem'), 'utf8'), /验证不使用此文件/)
})
