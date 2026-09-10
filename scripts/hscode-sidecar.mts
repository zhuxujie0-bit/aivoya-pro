#!/usr/bin/env -S npx tsx
/**
 * HS 编码判定的旁路触发器。
 *
 *   ./scripts/use-node26 npx tsx scripts/hscode-sidecar.mts --image <路径>
 *   ./scripts/use-node26 npx tsx scripts/hscode-sidecar.mts --text "描述"
 *
 * 为什么是旁路而不是手册链路的一个检查点：
 * 手册链路由 11 个固定检查点串联，完工校验按检查点数量核对，数量不符或任一未成功
 * 即判定整个工作流不完整。把 HS 判定加为必经步骤会带来两个后果 ——
 * 历史任务全部变为「不完整」，以及新步骤一旦失败整本手册无法产出。
 * 海关接口超时导致手册出不来，这个代价不能接受。HS 编码是附加值，
 * 不应具备阻断主产物的能力。
 *
 * 失败隔离靠子进程：判定跑在独立进程里，它崩溃、超时、被杀都不会影响调用方。
 * 本触发器**永远以 0 退出**，判定成败通过 stdout 的结构化结果传达。
 */
import { spawn } from 'node:child_process'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = dirname(fileURLToPath(import.meta.url))

/** 判定整体超时。超过即放弃，主链路不等它。 */
const TIMEOUT_MS = 180_000

type StepResult = {
  step: string
  ok: boolean
  detail: string
}

function runStep(step: string, script: string, args: string[]): Promise<StepResult> {
  return new Promise((done) => {
    const child = spawn(
      resolve(HERE, 'use-node26'),
      ['npx', 'tsx', resolve(HERE, script), ...args],
      { cwd: resolve(HERE, '..'), stdio: ['ignore', 'pipe', 'pipe'] },
    )
    let out = ''
    let err = ''
    const timer = setTimeout(() => {
      child.kill('SIGKILL')
    }, TIMEOUT_MS)

    child.stdout.on('data', (chunk) => { out += String(chunk) })
    child.stderr.on('data', (chunk) => { err += String(chunk) })
    child.on('error', (e) => {
      clearTimeout(timer)
      done({ step, ok: false, detail: `无法启动：${e.message}` })
    })
    child.on('close', (code, signal) => {
      clearTimeout(timer)
      if (signal === 'SIGKILL') {
        done({ step, ok: false, detail: `超时 ${TIMEOUT_MS / 1000}s，已放弃` })
      } else if (code !== 0) {
        const tail = (err || out).trim().split('\n').slice(-2).join(' ').slice(0, 200)
        done({ step, ok: false, detail: `退出码 ${code}：${tail}` })
      } else {
        done({ step, ok: true, detail: out.trim().split('\n').slice(-14).join('\n') })
      }
    })
  })
}

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(name)
  return i > 0 && process.argv[i + 1] ? process.argv[i + 1] : undefined
}

async function main() {
  const image = arg('--image')
  const text = arg('--text')
  if (!image && !text) {
    // 连输入都没有也不报错退出 —— 旁路的任何异常都不该让调用方感知为失败
    console.log(JSON.stringify({ triggered: false, reason: '未提供输入' }))
    return
  }

  const passthrough = image ? ['--image', image] : ['--text', text!]
  const started = Date.now()

  const resolveStep = await runStep('判定', 'hscode-resolve.mts', passthrough)
  if (!resolveStep.ok) {
    console.log('旁路：判定未完成，主链路不受影响')
    console.log(`  ${resolveStep.detail}`)
    return
  }
  console.log(resolveStep.detail)

  const name = image
    ? `resolve-${image.split('/').pop()!.replace(/\.[^.]+$/, '')}.json`
    : 'resolve-text.json'
  const payload = resolve(HERE, '..', 'data/hscode-multisource', name)

  const writeStep = await runStep('入画像', 'hscode-to-xiwei.mts', [payload])
  if (!writeStep.ok) {
    console.log('\n旁路：判定成功但未能写入画像，主链路不受影响')
    console.log(`  ${writeStep.detail}`)
    return
  }
  console.log(`\n${writeStep.detail}`)
  console.log(`\n旁路完成，用时 ${((Date.now() - started) / 1000).toFixed(1)}s`)
}

// 任何未预期的异常同样吞掉：旁路不得让调用方以非零退出
main().catch((err) => {
  console.log('旁路：出现未预期异常，主链路不受影响')
  console.log(`  ${err instanceof Error ? err.message : String(err)}`)
})
