#!/usr/bin/env node
/**
 * Find out which MiniMax endpoint this key actually works against, by asking all of them.
 *
 * There are two regions and two wire protocols, and which combination a key belongs to depends on
 * where it was bought — a guess based on physical location gets it wrong. So nothing is assumed:
 * each is called once with the smallest possible request, and the first that answers is recorded.
 *
 * The key arrives through the environment, from the keychain. It is never printed, never written,
 * and never passed as an argument.
 */
import { writeFileSync, mkdirSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

const KEY = process.env.MINIMAX_API_KEY
if (!KEY) {
  console.error('没有拿到密钥。')
  process.exit(1)
}

const MODEL = 'MiniMax-M3'
const CANDIDATES = [
  { label: '国内站 · OpenAI 兼容', base: 'https://api.minimaxi.com/v1', wire: 'openai' },
  { label: '国际站 · OpenAI 兼容', base: 'https://api.minimax.io/v1', wire: 'openai' },
  { label: '国内站 · Anthropic 兼容', base: 'https://api.minimaxi.com/anthropic', wire: 'anthropic' },
  { label: '国际站 · Anthropic 兼容', base: 'https://api.minimax.io/anthropic', wire: 'anthropic' },
]

// The smallest question that still proves the model answered rather than the gateway.
const ASK = 'Reply with exactly the word: ready'

async function probe(candidate) {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), 30_000)
  try {
    const url = candidate.wire === 'openai'
      ? `${candidate.base}/chat/completions`
      : `${candidate.base}/v1/messages`
    const headers = candidate.wire === 'openai'
      ? { 'content-type': 'application/json', authorization: `Bearer ${KEY}` }
      : { 'content-type': 'application/json', 'x-api-key': KEY, 'anthropic-version': '2023-06-01' }
    const body = candidate.wire === 'openai'
      ? { model: MODEL, messages: [{ role: 'user', content: ASK }], max_tokens: 16 }
      : { model: MODEL, max_tokens: 16, messages: [{ role: 'user', content: ASK }] }

    const started = Date.now()
    const response = await fetch(url, {
      method: 'POST',
      headers,
      body: JSON.stringify(body),
      signal: controller.signal,
    })
    const elapsed = Date.now() - started
    const text = await response.text()
    if (!response.ok) {
      // The status and the provider's own words, with nothing added. A guess about what went wrong
      // is worse than the message, because it sends the reader somewhere the provider did not.
      return { ok: false, detail: `HTTP ${response.status} · ${text.slice(0, 180).replace(/\s+/g, ' ')}` }
    }
    const parsed = JSON.parse(text)
    const answer = candidate.wire === 'openai'
      ? parsed?.choices?.[0]?.message?.content
      : parsed?.content?.[0]?.text
    if (typeof answer !== 'string' || answer.trim().length === 0) {
      return { ok: false, detail: `返回了 200，但没有取到正文：${text.slice(0, 180)}` }
    }
    return { ok: true, elapsed, answer: answer.trim().slice(0, 60) }
  } catch (error) {
    const reason = error?.name === 'AbortError' ? '超时 30 秒' : String(error?.message ?? error).slice(0, 160)
    return { ok: false, detail: reason }
  } finally {
    clearTimeout(timer)
  }
}

let chosen = null
for (const candidate of CANDIDATES) {
  process.stdout.write(`  ${candidate.label.padEnd(24)}`)
  const result = await probe(candidate)
  if (result.ok) {
    console.log(`通 · ${result.elapsed}ms · 模型答："${result.answer}"`)
    if (!chosen) chosen = { ...candidate, elapsed: result.elapsed }
  } else {
    console.log(`不通 · ${result.detail}`)
  }
}

if (!chosen) {
  console.log('\n四条都不通。密钥、区域或网络三者之一有问题；上面每一条都是服务方自己的回话，没有我的推测。')
  process.exit(2)
}

// Record only where to send requests. The key stays in the keychain; this file is safe to read.
const dir = join(homedir(), '.aivoya-approvals')
mkdirSync(dir, { recursive: true })
writeFileSync(
  join(dir, 'minimax-endpoint.json'),
  `${JSON.stringify({ base: chosen.base, wire: chosen.wire, model: MODEL, verifiedAt: new Date().toISOString() }, null, 2)}\n`,
  { mode: 0o600 },
)

console.log(`\n选定：${chosen.label}（最先答上来的一条，${chosen.elapsed}ms）`)
console.log('端点已记下，密钥留在钥匙串里。')
