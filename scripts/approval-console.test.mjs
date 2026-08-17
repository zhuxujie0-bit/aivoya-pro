import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import process from 'node:process'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

const CONSOLE = fileURLToPath(new URL('./approval-console.mjs', import.meta.url))
const REPO = dirname(dirname(CONSOLE))

function queue() {
  return mkdtempSync(join(tmpdir(), 'aivoya-approvals-'))
}

function run(args, input = '') {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [CONSOLE, ...args], { cwd: REPO })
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
  for (const field of ['reviewId', 'tenantId', 'contentVersion', 'audienceHash', 'scheduleHash', 'channel', 'idempotencyKey']) {
    assert.equal(decision[field], request[field], `${field} must be carried through from the request`)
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
