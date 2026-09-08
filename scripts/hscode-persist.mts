#!/usr/bin/env -S npx tsx
/**
 * 把 HS 编码判定结果真正写入数据库。
 *
 *   ./scripts/use-node26 npx tsx scripts/hscode-persist.mts <resolve-*.json> [--read-back]
 *
 * 写入的是析微产品画像的断言表，不是新建的表：
 *   product_qualification_profile_assertions            判据、状态、值、置信度
 *   product_qualification_profile_assertion_evidence    每条支撑裁定作为一条证据
 *
 * 置信度与来源都落库：
 *   confidence  数值置信度
 *   state       OBSERVED（两条以上同物裁定）/ INFERRED（单条，待复核）/ CONTRADICTED / UNKNOWN
 *   evidence    每条裁定的编号与详情页地址，来源类型固定为 trade
 *
 * 判定结果拿不到依据时不写入 —— 与「要么不写，要么写明情况」一致。
 */
import { readFile } from 'node:fs/promises'
import { createHash, randomUUID } from 'node:crypto'
import { resolve } from 'node:path'

// 用项目自己的客户端工厂，而不是直接 new PrismaClient：
// Prisma 7 走 driver adapter，datasources / datasourceUrl 两种旧写法都会被拒。
import { createDatabaseClient } from '../packages/database/src/client.js'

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

/** 判定结论 -> 析微事实状态。现成枚举全部覆盖，无需新增。 */
const STATE_BY_VERDICT = {
  CONFIRMED: 'OBSERVED',
  NEEDS_REVIEW: 'INFERRED',
  DISPUTED: 'CONTRADICTED',
  NO_BASIS: 'UNKNOWN',
} as const

/**
 * 推导规则标识：编码由单条同物裁定推出，未达到两条相互印证的门槛，需人工确认。
 * 库里的检查约束要求 INFERRED 状态必须声明推导规则，此处即该规则的名字。
 */
const DERIVATION_RULE_SINGLE_RULING = 'hscode/single-ruling-needs-review@1'

/** 演示用固定标识；接入流程时由上游传入真实租户与产品 */
const DEMO = {
  tenantId: '11111111-1111-4111-8111-111111111111',
  tenantSlug: 'hscode-demo',
  productId: '22222222-2222-4222-8222-222222222222',
  userId: '33333333-3333-4333-8333-333333333333',
}

function sha256(v: string): string {
  return createHash('sha256').update(v).digest('hex')
}

async function main() {
  const path = process.argv[2]
  if (!path) {
    console.error('用法：hscode-persist.mts <resolve-*.json> [--read-back]')
    process.exit(2)
  }
  const out = JSON.parse(await readFile(resolve(path), 'utf8')) as ResolveOutput

  const supporting = out.judgements.filter((j) => j.relation === 'same_article')
  if (supporting.length === 0) {
    console.log(`结论 ${out.verdict}：没有同物裁定，不写入数据库`)
    console.log(`  ${out.note}`)
    return
  }

  const password = (await readFile(resolve(import.meta.dirname, '../.env'), 'utf8'))
    .split(/\r?\n/u)
    .find((l) => l.startsWith('AIVOYA_MIGRATOR_PASSWORD='))
    ?.slice('AIVOYA_MIGRATOR_PASSWORD='.length)
  const url =
    process.env.HSCODE_DATABASE_URL
    ?? `postgresql://aivoya_migrator:${password}@127.0.0.1:5432/aivoya`

  const prisma = createDatabaseClient(url)

  try {
    // 这些表启用了行级安全，策略以会话变量 app.tenant_id 判定租户归属。
    // 正确做法是设置租户上下文，而不是关掉策略 —— 关掉等于把多租户隔离一并关掉。
    await prisma.$executeRawUnsafe(`SET app.tenant_id = '${DEMO.tenantId}'`)
    await prisma.$executeRawUnsafe(`SET app.actor_id = '${DEMO.userId}'`)

    const now = new Date()
    const top = out.scored[0]
    const codes = out.verdict === 'DISPUTED'
      ? out.scored.slice(0, 2).map((s) => s.code6)
      : [top.code6]

    // 前置实体：真实流程里这些已由上游创建，此处保证演示可独立运行。
    // 租户的创建人是外键，所以用户要先于租户建立。
    await prisma.user.upsert({
      where: { id: DEMO.userId },
      update: {},
      create: {
        id: DEMO.userId,
        emailNormalized: 'hscode-demo@example.invalid',
        displayName: 'HScode 演示账号',
      },
    })
    await prisma.tenant.upsert({
      where: { id: DEMO.tenantId },
      update: {},
      create: {
        id: DEMO.tenantId,
        slug: DEMO.tenantSlug,
        name: 'HScode 演示租户',
        createdById: DEMO.userId,
      },
    })
    await prisma.product.upsert({
      where: { tenantId_id: { tenantId: DEMO.tenantId, id: DEMO.productId } },
      update: { name: out.identity.productName.slice(0, 160) },
      create: {
        id: DEMO.productId,
        tenantId: DEMO.tenantId,
        name: out.identity.productName.slice(0, 160),
        description: out.identity.structure,
        createdById: DEMO.userId,
        updatedById: DEMO.userId,
      },
    })
    const profile = await prisma.productQualificationProfile.upsert({
      where: { tenantId_productId: { tenantId: DEMO.tenantId, productId: DEMO.productId } },
      update: {},
      create: {
        tenantId: DEMO.tenantId,
        productId: DEMO.productId,
        createdById: DEMO.userId,
        updatedById: DEMO.userId,
      },
    })

    // 每次判定产出一个新的画像版本，旧版本保留 —— 编码会随裁定更新而变，需要可追溯
    const canonical = JSON.stringify({ criterion: 'identity.hsCodes', codes, verdict: out.verdict })
    const semanticFingerprint = sha256(canonical)

    // 语义指纹在库里是唯一的，这是幂等保护：同一份判定结果重复入库应当被拒而非产生重复版本。
    // 先查再写，把约束冲突变成可读的跳过提示。
    const existing = await prisma.productQualificationProfileVersion.findFirst({
      where: { tenantId: DEMO.tenantId, profileId: profile.id, semanticFingerprint },
      select: { id: true, profileVersion: true, createdAt: true },
    })
    if (existing) {
      console.log(`产品：${out.identity.productName}`)
      console.log(`判定：${out.verdict} -> 状态 ${STATE_BY_VERDICT[out.verdict]}`)
      console.log('')
      console.log('该判定结果已在库中，跳过写入（语义指纹相同）：')
      console.log(`  已有版本 ${existing.profileVersion}（id ${existing.id}）`)
      console.log(`  写入时间 ${existing.createdAt.toISOString()}`)
      return
    }
    // 版本、断言、证据必须同生共死：此前未用事务，一次中途失败在库里留下了
    // 一个没有任何断言的孤儿版本。画像版本号也在事务内自增，避免并发下取到同一个号。
    const { version, assertion, evidenceCount } = await prisma.$transaction(async (tx) => {
      // 事务内的连接是新的，租户上下文要重新设置，否则行级安全会拦截
      await tx.$executeRawUnsafe(`SET LOCAL app.tenant_id = '${DEMO.tenantId}'`)
      await tx.$executeRawUnsafe(`SET LOCAL app.actor_id = '${DEMO.userId}'`)

      const current = await tx.productQualificationProfile.findUniqueOrThrow({
        where: { id: profile.id },
        select: { currentVersionNumber: true },
      })
      const versionNumber = current.currentVersionNumber + 1

      const createdVersion = await tx.productQualificationProfileVersion.create({
        data: {
          tenantId: DEMO.tenantId,
          profileId: profile.id,
          productId: DEMO.productId,
          versionNumber,
          profileVersion: `hscode/${versionNumber}`,
          profileFingerprint: semanticFingerprint,
          semanticFingerprint,
          schemaVersion: 'hscode-resolve/1',
          effectiveAt: now,
          canonicalMetadata: {
            source: 'cbp-cross',
            verdict: out.verdict,
            note: out.note,
            productName: out.identity.productName,
          },
          evidenceRefs: supporting.map((j) => RULING_URL(j.rulingNumber)),
          unstructuredEvidenceRefs: [],
          createdById: DEMO.userId,
        },
      })
      await tx.productQualificationProfile.update({
        where: { id: profile.id },
        data: { currentVersionNumber: versionNumber, updatedById: DEMO.userId },
      })

      const createdAssertion = await tx.productQualificationProfileAssertion.create({
        data: {
          tenantId: DEMO.tenantId,
          profileVersionId: createdVersion.id,
          criterion: 'identity.hsCodes',
          state: STATE_BY_VERDICT[out.verdict],
          value: codes,
          confidence: out.verdict === 'CONFIRMED' ? 0.9 : 0.6,
          reason: out.note.slice(0, 2000),
          observedAt: now,
          // 库里有检查约束：INFERRED 必须带推导规则，非 INFERRED 必须不带。
          // 这条约束要求推断可追溯到具体规则，正是我们想要的严格性。
          derivationRuleId:
            STATE_BY_VERDICT[out.verdict] === 'INFERRED' ? DERIVATION_RULE_SINGLE_RULING : null,
        },
      })

      // 每条支撑裁定入证据表：引用种类为外部权威，来源标识为裁定详情页
      let count = 0
      for (const j of supporting) {
        if (!out.rulings.some((x) => x.rulingNumber === j.rulingNumber)) continue
        await tx.productQualificationProfileAssertionEvidence.create({
          data: {
            id: randomUUID(),
            tenantId: DEMO.tenantId,
            assertionId: createdAssertion.id,
            evidenceRef: RULING_URL(j.rulingNumber),
            role: 'SUPPORTING',
            referenceKind: 'CANONICAL_EXTERNAL',
          },
        })
        count += 1
      }
      return { version: createdVersion, assertion: createdAssertion, evidenceCount: count }
    })

    console.log(`产品：${out.identity.productName}`)
    console.log(`判定：${out.verdict} -> 状态 ${STATE_BY_VERDICT[out.verdict]}`)
    console.log('')
    console.log('已写入数据库：')
    console.log(`  画像版本   ${version.profileVersion}（id ${version.id}）`)
    console.log(`  断言       ${assertion.criterion} = ${JSON.stringify(codes)}`)
    console.log(`  状态       ${assertion.state}`)
    console.log(`  置信度     ${assertion.confidence}`)
    console.log(`  证据       ${evidenceCount} 条`)

    if (process.argv.includes('--read-back')) {
      console.log('\n从数据库读回校验：')
      const back = await prisma.productQualificationProfileAssertion.findUnique({
        where: { id: assertion.id },
        include: { evidenceLinks: true },
      })
      if (!back) {
        console.log('  读回失败：查不到刚写入的断言')
        process.exitCode = 1
        return
      }
      console.log(`  判据       ${back.criterion}`)
      console.log(`  状态       ${back.state}`)
      console.log(`  值         ${JSON.stringify(back.value)}`)
      console.log(`  置信度     ${back.confidence}`)
      console.log(`  证据条数   ${back.evidenceLinks.length}`)
      for (const e of back.evidenceLinks.slice(0, 3)) {
        console.log(`    ${e.role} ${e.referenceKind} ${e.evidenceRef}`)
      }
      const ok = back.evidenceLinks.length === evidenceCount
        && JSON.stringify(back.value) === JSON.stringify(codes)
      console.log(`\n  读回校验 ${ok ? '通过' : '不通过'}`)
      if (!ok) process.exitCode = 1
    }
  } finally {
    await prisma.$disconnect()
  }
}

main().catch((err) => {
  console.error(err)
  process.exit(1)
})
