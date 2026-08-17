#!/usr/bin/env node
/**
 * Does the approval gate actually work?
 *
 * The question cannot be answered from a sandbox. Two defects in the Keychain write reached a person
 * with the whole test suite green, because every test handed the module a substitute for the one
 * thing that was broken. What settles it is a person signing an approval and the signature verifying
 * against the key the operating system is holding — so this reports the state before, and checks the
 * result after.
 *
 *   node scripts/approval-gate-check.mjs --status         # what is in Keychain, before anything
 *   node scripts/approval-gate-check.mjs --verify --dir X # check what a person just signed
 *
 * Nothing here prints key material. Answers only: present, usable, matching.
 */
import { readFileSync, readdirSync } from 'node:fs'
import { join, resolve } from 'node:path'
import process from 'node:process'

const args = process.argv.slice(2)
const flag = (name) => args.includes(`--${name}`)
const option = (name, fallback) => {
  const index = args.indexOf(`--${name}`)
  return index >= 0 && args[index + 1] ? args[index + 1] : fallback
}

const GREEN = '[32m'
const RED = '[31m'
const YELLOW = '[33m'
const DIM = '[2m'
const BOLD = '[1m'
const RESET = '[0m'

const yes = `${GREEN}是${RESET}`
const no = `${RED}否${RESET}`

async function contracts() {
  try {
    return await import('@aivoya/contracts')
  } catch {
    console.log(`${RED}契约包没构建。先在仓库根目录跑 npm run build --workspace @aivoya/contracts。${RESET}`)
    return null
  }
}

/** What the operating system is holding, said in verdicts rather than in key material. */
async function status() {
  const api = await contracts()
  if (!api) return 1

  const privateKeyPem = api.readApprovalConsolePrivateKeyFromKeychain()
  const publicKeyPem = api.readApprovalConsolePublicKeyFromKeychain()
  const hasPrivate = privateKeyPem !== null
  const hasPublic = publicKeyPem !== null

  console.log(`${BOLD}钥匙串里的审批密钥${RESET}`)
  console.log(`  私钥条目存在      ${hasPrivate ? yes : no}`)
  console.log(`  公钥条目存在      ${hasPublic ? yes : no}`)

  if (!hasPrivate && !hasPublic) {
    console.log(`\n${DIM}两个条目都不存在——审批台第一次运行时会生成一对。这是干净的起点。${RESET}`)
    return 0
  }
  if (hasPrivate !== hasPublic) {
    console.log(`\n${RED}只有一半。审批台不会覆盖现有条目，必须先删掉再重开。${RESET}`)
    return 2
  }

  try {
    api.validateApprovalConsoleKeyPair({ privateKeyPem, publicKeyPem })
    console.log(`  两者是匹配的 Ed25519  ${yes}`)
    console.log(`\n${GREEN}钥匙串里是一对可用的密钥。${RESET}`)
    return 0
  } catch (error) {
    console.log(`  两者是匹配的 Ed25519  ${no}`)
    console.log(`\n${RED}条目在，但不是可用的密钥对：${error.message}${RESET}`)
    return 2
  }
}

/**
 * The part that settles it: every decision in the queue, checked against the Keychain public key.
 *
 * A decision that parses is not a decision that was signed by this console. The gate is working only
 * when the signature verifies against the key the operating system is holding — which is the exact
 * check that was returning false.
 */
async function verify() {
  const api = await contracts()
  if (!api) return 1
  const dir = resolve(option('dir', join(process.env.HOME ?? '.', '.aivoya-approvals')))
  const decisionsDir = join(dir, 'decisions')

  const publicKeyPem = api.readApprovalConsolePublicKeyFromKeychain()
  if (publicKeyPem === null) {
    console.log(`${RED}钥匙串里没有公钥，无法验签。${RESET}`)
    return 2
  }

  let names
  try {
    names = readdirSync(decisionsDir).filter((name) => name.endsWith('.json')).sort()
  } catch {
    names = []
  }

  let verified = 0
  let refused = 0
  console.log(`${BOLD}验签结果${RESET}  ${DIM}${decisionsDir}${RESET}`)
  for (const name of names) {
    let record
    try {
      record = JSON.parse(readFileSync(join(decisionsDir, name), 'utf8'))
    } catch {
      console.log(`  ${YELLOW}读不出来${RESET}  ${name}`)
      refused += 1
      continue
    }
    const checked = api.humanApprovalDecisionSchema.safeParse(record)
    if (!checked.success) {
      console.log(`  ${RED}形状不符${RESET}  ${name}`)
      refused += 1
      continue
    }
    if (api.verifyApprovalSignature(checked.data, publicKeyPem)) {
      verified += 1
      console.log(`  ${GREEN}验签通过${RESET}  ${checked.data.decision}  ${checked.data.reviewId}`
        + `  ${DIM}签署人 ${checked.data.approvedBy}${RESET}`)
    } else {
      refused += 1
      console.log(`  ${RED}验签失败${RESET}  ${checked.data.reviewId}`)
    }
  }

  console.log('')
  console.log(`  已决定并验签通过  ${verified}`)
  console.log(`  未通过            ${refused}`)
  console.log('')
  if (verified >= 1 && refused === 0) {
    console.log(`${GREEN}${BOLD}闸门在工作：真人签下的批准，验签通过。${RESET}`)
    return 0
  }
  if (verified === 0) {
    console.log(`${RED}${BOLD}闸门没有恢复：没有一条经过验签的批准。${RESET}`)
    return 3
  }
  console.log(`${YELLOW}${BOLD}有通过的，也有没通过的——先看清楚上面哪一条没过。${RESET}`)
  return 4
}

process.exit(flag('verify') ? await verify() : await status())
