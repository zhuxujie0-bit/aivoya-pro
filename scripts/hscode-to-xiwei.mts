#!/usr/bin/env -S npx tsx
/**
 * 把 HS 编码判定结果接进析微的产品画像。
 *
 *   ./scripts/use-node26 npx tsx scripts/hscode-to-xiwei.mts <resolve-*.json>
 *
 * 为什么是析微而不是新建表：`identity.hsCodes` 这个判据在析微里早就存在，
 * 值类型是字符串数组，状态枚举、置信度、证据绑定、过期时间全都现成。
 * 观澜的市场简报又以产品画像版本为外键，所以写进画像等于自动流向观澜，
 * 不需要另建管道。数据库一个字段都不用加。
 *
 * 证据怎么绑：析微要求每条观察引用证据段，并明确「调用方提供，规范化器不发明身份」。
 * 一条海关裁定天然就是一段证据 —— 裁定编号作段号、标题作声明、裁定页作来源，
 * 来源类型取 trade（裁定就是贸易归类文件）。
 */
import { readFile } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { resolve } from 'node:path'

import { normalizeXiweiObservations, type XiweiSegmentEvidence } from '../packages/buyer-qualification/src/xiwei-product-evidence.js'

type ResolveOutput = {
  input: { image?: string; text?: string }
  identity: { productName: string; material: string; structure: string; purpose: string }
  rulings: { rulingNumber: string; subject: string; rulingDate: string; tariffs: string[] }[]
  judgements: { rulingNumber: string; relation: string; applicableTariff: string; reason: string }[]
  scored: { code6: string; sameCount: number; latestYear: number }[]
  verdict: 'CONFIRMED' | 'NEEDS_REVIEW' | 'DISPUTED' | 'NO_BASIS'
  note: string
}

const RULING_URL = (n: string) => `https://rulings.cbp.gov/ruling/${n}`

/** 判定结论 -> 析微的事实状态。五个枚举值刚好覆盖，无需新增。 */
function stateFor(verdict: ResolveOutput['verdict']): 'OBSERVED' | 'INFERRED' | 'UNKNOWN' | 'CONTRADICTED' {
  switch (verdict) {
    case 'CONFIRMED':
      return 'OBSERVED'
    // 只有单条先例支撑的结论不是「已观察到的事实」，是推断。
    // 析微下游据此可以区别对待，不会把待复核的编码当成确凿事实使用。
    case 'NEEDS_REVIEW':
      return 'INFERRED'
    case 'DISPUTED':
      return 'CONTRADICTED'
    default:
      return 'UNKNOWN'
  }
}

function sha256(value: string): string {
  return createHash('sha256').update(value).digest('hex')
}

/**
 * 由稳定字符串派生确定性 UUID。
 *
 * 契约要求 knowledgeVersionId 是 UUID，而海关裁定只有 N259735 这样的文号。
 * 同一来源必须每次派生出同一个 UUID，否则证据包指纹会漂移、去重会失效。
 *
 * 注意语义缺口：这个字段本意是指向系统内的知识版本记录，用外部来源派生的 UUID
 * 只是让最小链路能跑通。正式接入时应当先把裁定落成一条知识证据，再引用它的真实版本号。
 */
function deterministicUuid(seed: string): string {
  const h = sha256(seed)
  const variant = ((parseInt(h.slice(16, 17), 16) & 0x3) | 0x8).toString(16)
  return [
    h.slice(0, 8),
    h.slice(8, 12),
    `4${h.slice(13, 16)}`,
    `${variant}${h.slice(17, 20)}`,
    h.slice(20, 32),
  ].join('-')
}

async function main() {
  const path = process.argv[2]
  if (!path) {
    console.error('用法：hscode-to-xiwei.mts <resolve-*.json>')
    process.exit(2)
  }
  const out = JSON.parse(await readFile(resolve(path), 'utf8')) as ResolveOutput

  // 演示用的租户与产品标识；接进流程时由上游传入
  const tenantId = process.env.XIWEI_TENANT_ID ?? '11111111-1111-4111-8111-111111111111'
  const productId = process.env.XIWEI_PRODUCT_ID ?? '22222222-2222-4222-8222-222222222222'
  const capturedAt = new Date().toISOString()

  // 只有被判定为同一商品的裁定才作为证据；近似与无关的不进证据链
  const supporting = out.judgements.filter((j) => j.relation === 'same_article')
  const byNumber = new Map(out.rulings.map((r) => [r.rulingNumber, r]))

  const segments: XiweiSegmentEvidence[] = supporting.flatMap((j) => {
    const r = byNumber.get(j.rulingNumber)
    if (!r) return []
    return [{
      segmentId: `cbp-ruling-${j.rulingNumber}`,
      evidenceId: `cbp-ruling-${j.rulingNumber}`,
      tenantId,
      productId,
      knowledgeVersionId: deterministicUuid(`cbp-cross/${r.rulingDate.slice(0, 4)}`),
      sourceType: 'trade' as const,
      sourceId: RULING_URL(j.rulingNumber),
      claim: r.subject,
      capturedAt,
      observedAt: new Date(r.rulingDate).toISOString(),
      confidence: 0.9,
      critical: false,
    }]
  })

  const top = out.scored[0]
  const codes = (out.verdict === 'CONFIRMED' || out.verdict === 'NEEDS_REVIEW') && top ? [top.code6]
    : out.verdict === 'DISPUTED' ? out.scored.slice(0, 2).map((s) => s.code6)
    : []

  if (segments.length === 0) {
    // 析微要求每条观察至少引用一段证据。拿不到同物裁定就没有证据可引，
    // 此时不产出观察 —— 这与「拿不到依据就不写」是同一条原则。
    console.log(`结论 ${out.verdict}：没有同物裁定，不产出析微观察`)
    console.log(`  ${out.note}`)
    return
  }

  const observation = {
    criterion: 'identity.hsCodes' as const,
    assertionKind: 'VALUE' as const,
    value: codes,
    reason: out.note.slice(0, 500),
    confidence: out.verdict === 'CONFIRMED' ? 0.9 : 0.6,
    segmentIds: segments.map((s) => s.segmentId),
    observedAt: capturedAt,
  }

  const bundle = normalizeXiweiObservations({
    tenantId,
    productId,
    productFileId: '33333333-3333-4333-8333-333333333333',
    parseJobId: '44444444-4444-4444-8444-444444444444',
    bundleVersion: 'hscode-resolve/1',
    sourceFileSha256: sha256(JSON.stringify(out.input)),
    capturedAt,
    asOf: capturedAt,
    observations: [observation],
    segments,
  })

  const fact = bundle.facts['identity.hsCodes']
  console.log(`产品：${out.identity.productName}`)
  console.log(`判定：${out.verdict} -> 析微状态 ${stateFor(out.verdict)}`)
  console.log('')
  console.log('写入析微画像的内容：')
  console.log(`  判据      identity.hsCodes`)
  console.log(`  状态      ${(fact as any)?.state ?? '-'}`)
  console.log(`  值        ${JSON.stringify((fact as any)?.value ?? null)}`)
  console.log(`  置信度    ${(fact as any)?.confidence ?? '-'}`)
  console.log(`  证据条数  ${bundle.evidenceRefs.length}`)
  for (const ref of bundle.evidenceRefs.slice(0, 4)) {
    console.log(`    ${ref.sourceType} ${ref.id} ${ref.sourceId}`)
  }
  console.log('')
  console.log(`证据包指纹 ${bundle.fingerprint.slice(0, 16)}…`)
  if (bundle.warnings.length > 0) console.log(`警告 ${bundle.warnings.join('; ')}`)
}

main().catch((err) => {
  console.error(err)
  process.exit(1)
})
