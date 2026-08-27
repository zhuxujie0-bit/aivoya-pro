#!/usr/bin/env -S npx tsx
/**
 * HS 编码权威源比对
 *
 * 两个源，都免费、无 key、直连可达：
 *   CROSS —— 美国海关实际归类裁定，给的是有法律效力的结论，带裁定编号与日期
 *   HTS   —— 美国税则条文全文，给的是编码对应的法定描述
 *
 * 与上一轮双模型盲审的结果放在一起比，看权威源是否收敛，以及模型判的对不对。
 *
 * 注意 HTS 是朴素全文匹配，搜 liquid 会命中 Cashew nut shell liquid，
 * 所以它只作校验源（拿编码查条文），不作候选产出源。
 */
import { mkdir, writeFile } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { SAMPLES, type Sample } from './hscode-multisource.mts'

const HERE = dirname(fileURLToPath(import.meta.url))
const OUT_DIR = resolve(HERE, '..', 'data/hscode-multisource')

const UA =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'

/**
 * 每个样本给多个措辞。同一个源用不同问法各查一次，
 * 是最省成本的一种盲测：若同源不同问法就已经分歧，多源比对无从谈起。
 */
const QUERIES: Record<string, string[]> = {
  'aio-cooler': ['liquid cooling CPU', 'liquid CPU cooler', 'water cooling computer radiator'],
  'fineblank-plate': ['fine blanked steel plate', 'stamped toothed plate', 'blanked gear plate'],
  'pet-sleeving': ['braided expandable sleeving', 'braided sleeving wire harness', 'textile braided sleeve cable'],
}

// ---------------------------------------------------------------- CROSS

type Ruling = {
  rulingNumber: string
  subject: string
  rulingDate: string
  tariffs: string[]
  collection: string
}

async function crossSearch(term: string): Promise<Ruling[]> {
  const url = `https://rulings.cbp.gov/api/search?term=${encodeURIComponent(term)}&pageSize=20&collection=ALL`
  const res = await fetch(url, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(30_000) })
  if (!res.ok) throw new Error(`CROSS ${res.status}`)
  const json = (await res.json()) as { rulings?: Ruling[] }
  return json.rulings ?? []
}

// ---------------------------------------------------------------- HTS

type HtsRow = { htsno: string; description: string; general: string | null }

async function htsLookup(code6: string): Promise<HtsRow[]> {
  // 用 6 位前缀反查条文，确认这个编码的法定描述是什么
  const dotted = `${code6.slice(0, 4)}.${code6.slice(4, 6)}`
  const url = `https://hts.usitc.gov/reststop/search?keyword=${encodeURIComponent(dotted)}`
  const res = await fetch(url, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(30_000) })
  if (!res.ok) throw new Error(`HTS ${res.status}`)
  const rows = (await res.json()) as HtsRow[]
  return rows.filter((r) => r.htsno?.replace(/\D/g, '').startsWith(code6.slice(0, 4)))
}

// ---------------------------------------------------------------- 归一与统计

function tariffTo6(t: string): string {
  const d = t.replace(/\D/g, '')
  return d.slice(0, 6)
}

/** 只保留与产品明显相关的裁定：标题里要出现查询词的实词之一 */
function isRelevant(subject: string, term: string): boolean {
  const words = term.toLowerCase().split(/\s+/).filter((w) => w.length > 3)
  const s = subject.toLowerCase()
  return words.some((w) => s.includes(w))
}

type SampleReport = {
  sampleId: string
  label: string
  priorLuna: string
  priorGemini: string
  queries: string[]
  rulings: (Ruling & { code6: string[]; matchedQuery: string })[]
  /** 6 位编码 -> 支持它的裁定数 */
  distribution: Record<string, number>
  /** 各编码最新一条裁定的年份，用于看立场是否变过 */
  latestYear: Record<string, number>
  htsDescriptions: Record<string, string>
  verdict: string
}

async function runSample(sample: Sample): Promise<SampleReport> {
  const queries = QUERIES[sample.id] ?? [sample.queryEn]
  const seen = new Set<string>()
  const rulings: SampleReport['rulings'] = []

  for (const q of queries) {
    let batch: Ruling[] = []
    try {
      batch = await crossSearch(q)
    } catch (err) {
      console.error(`  查询失败 ${q}: ${err instanceof Error ? err.message : err}`)
      continue
    }
    for (const r of batch) {
      if (seen.has(r.rulingNumber)) continue
      if (!Array.isArray(r.tariffs) || r.tariffs.length === 0) continue
      if (!isRelevant(r.subject ?? '', q)) continue
      seen.add(r.rulingNumber)
      rulings.push({ ...r, code6: [...new Set(r.tariffs.map(tariffTo6))], matchedQuery: q })
    }
    await new Promise((r) => setTimeout(r, 800))
  }

  const distribution: Record<string, number> = {}
  const latestYear: Record<string, number> = {}
  for (const r of rulings) {
    const year = Number((r.rulingDate ?? '').slice(0, 4)) || 0
    for (const c of r.code6) {
      distribution[c] = (distribution[c] ?? 0) + 1
      latestYear[c] = Math.max(latestYear[c] ?? 0, year)
    }
  }

  // 对出现最多的前 3 个编码查条文描述
  const top = Object.entries(distribution)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 3)
    .map(([c]) => c)
  const htsDescriptions: Record<string, string> = {}
  for (const c of top) {
    try {
      const rows = await htsLookup(c)
      const exact = rows.find((r) => r.htsno?.replace(/\D/g, '').startsWith(c))
      if (exact) htsDescriptions[c] = exact.description
    } catch {
      /* 条文查不到不影响裁定结论 */
    }
  }

  const codes = Object.keys(distribution)
  let verdict: string
  if (codes.length === 0) verdict = 'NO_BASIS：没有找到相关裁定'
  else if (codes.length === 1) verdict = `收敛于 ${codes[0]}`
  else verdict = `存在 ${codes.length} 个候选，需看年份与描述`

  return {
    sampleId: sample.id,
    label: sample.label,
    priorLuna: sample.priorLuna,
    priorGemini: sample.priorGemini,
    queries,
    rulings,
    distribution,
    latestYear,
    htsDescriptions,
    verdict,
  }
}

async function main() {
  await mkdir(OUT_DIR, { recursive: true })
  const reports: SampleReport[] = []

  for (const sample of SAMPLES) {
    console.log(`\n===== ${sample.label}`)
    const rep = await runSample(sample)
    reports.push(rep)

    console.log(`  相关裁定 ${rep.rulings.length} 条`)
    const sorted = Object.entries(rep.distribution).sort((a, b) => b[1] - a[1])
    for (const [code, n] of sorted) {
      const desc = rep.htsDescriptions[code] ?? ''
      console.log(
        `    ${code}  ${String(n).padStart(2)} 条支持  最新 ${rep.latestYear[code] || '-'}  ${desc.slice(0, 60)}`,
      )
    }
    console.log(`  上轮 Luna ${rep.priorLuna} / Gemini ${rep.priorGemini}`)
    const hitLuna = rep.distribution[rep.priorLuna] ? '命中' : '未命中'
    const hitGemini = rep.distribution[rep.priorGemini] ? '命中' : '未命中'
    console.log(`  裁定是否支持：Luna ${hitLuna}，Gemini ${hitGemini}`)
    console.log(`  ${rep.verdict}`)
  }

  const path = resolve(OUT_DIR, 'authority.json')
  await writeFile(path, JSON.stringify(reports, null, 2))
  console.log(`\n写入 ${path}`)
}

main().catch((err) => {
  console.error(err)
  process.exit(1)
})
