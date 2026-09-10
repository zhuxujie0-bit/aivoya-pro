#!/usr/bin/env -S npx tsx
/**
 * 产品图 / 产品文字  ->  HS 编码
 *
 *   ./scripts/use-node26 npx tsx scripts/hscode-resolve.mts --image <路径>
 *   ./scripts/use-node26 npx tsx scripts/hscode-resolve.mts --text "产品描述"
 *
 * 不向用户追问任何信息。
 *
 * 核心分工：模型不负责记编码，只负责它擅长的两件事 ——
 *   1. 看图/读文，说清这是什么东西（材质、结构、用途、可见标识）并给出检索措辞
 *   2. 判断一条海关裁定讲的商品与目标商品是不是同一类
 * 编码本身全部来自 CBP 实际裁定，每一个都能回溯到裁定编号与年份。
 *
 * 实测依据（2026-08-26）：通用搜索引擎产不出编码，两个 LLM 直接判编码在有权威
 * 答案的样本上只对了一半。所以链路设计成「模型做语义、裁定给结论」。
 */
import { createHash } from 'node:crypto'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { basename, dirname, extname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { fetch as undiciFetch, ProxyAgent } from 'undici'

const HERE = dirname(fileURLToPath(import.meta.url))
const ROOT = resolve(HERE, '..')
const OUT_DIR = resolve(ROOT, 'data/hscode-multisource')

const UA =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'

// .env 的值不支持行内注释：parseSecretsEnv 只做 slice(sep+1)，写 # 会被当成值的一部分
function parseSecretsEnv(value: string): Record<string, string> {
  return Object.fromEntries(
    value.split(/\r?\n/u).flatMap((line) => {
      const sep = line.indexOf('=')
      return sep > 0 ? [[line.slice(0, sep), line.slice(sep + 1)]] : []
    }),
  )
}

function arg(name: string, fallback?: string): string | undefined {
  const i = process.argv.indexOf(name)
  return i > 0 && process.argv[i + 1] ? process.argv[i + 1] : fallback
}

// ---------------------------------------------------------------- 模型调用

type LlmConfig = {
  endpoint: string
  model: string
  apiKey: string
  dispatcher: InstanceType<typeof ProxyAgent> | undefined
}

function llmConfig(secrets: Record<string, string>): LlmConfig {
  const proxyUrl = secrets.OPENAI_IMAGE_PROXY_URL ?? secrets.HTTPS_PROXY
  return {
    endpoint: `${(secrets.OPENAI_BASE_URL ?? 'https://api.openai.com').replace(/\/+$/u, '')}/v1/chat/completions`,
    model: secrets.OPENAI_MODEL ?? 'gpt-5.6-luna',
    apiKey: secrets.OPENAI_API_KEY ?? '',
    // 必须用 undici 自己的 ProxyAgent 配 undici 自己的 fetch：
    // Node 内置 fetch 拿到 userland undici 的 dispatcher 会抛 invalid onRequestStart method
    dispatcher: proxyUrl ? new ProxyAgent(proxyUrl) : undefined,
  }
}

/** 逐次调用的 token 用量，用于核算集成后的真实增量成本 */
const USAGE: { step: string; prompt: number; completion: number }[] = []

async function callLlm(
  cfg: LlmConfig,
  messages: unknown[],
  schemaName: string,
  schema: unknown,
): Promise<any> {
  const res = await undiciFetch(cfg.endpoint, {
    method: 'POST',
    dispatcher: cfg.dispatcher,
    headers: { Authorization: `Bearer ${cfg.apiKey}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      model: cfg.model,
      messages,
      // 不要在这里加 temperature：gpt-5.6-luna 只接受默认值 1，传 0 会被拒（400,
      // "does not support 0 with this model"）。检索词的可复现性因此无法靠降温解决，
      // 改用结论级缓存兜底 —— 同一输入直接复用上次结论。
      max_completion_tokens: 4000,
      response_format: { type: 'json_schema', json_schema: { name: schemaName, strict: true, schema } },
    }),
    signal: AbortSignal.timeout(240_000),
  })
  if (!res.ok) throw new Error(`LLM ${res.status}: ${(await res.text()).slice(0, 300)}`)
  const payload = (await res.json()) as {
    choices: { message: { content: string } }[]
    usage?: { prompt_tokens?: number; completion_tokens?: number }
  }
  USAGE.push({
    step: schemaName,
    prompt: payload.usage?.prompt_tokens ?? 0,
    completion: payload.usage?.completion_tokens ?? 0,
  })
  return JSON.parse(payload.choices[0].message.content)
}

// ---------------------------------------------------------------- 第一步：认货

const IDENTIFY_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['productName', 'material', 'structure', 'purpose', 'visibleMarks', 'searchTerms', 'coreTerms'],
  properties: {
    productName: { type: 'string', description: '英文通用品名，用海关会用的措辞而非营销名' },
    material: { type: 'string', description: '主要材质；不确定写 unknown' },
    structure: { type: 'string', description: '结构与形态，一句话' },
    purpose: { type: 'string', description: '用途与装在什么上面' },
    visibleMarks: {
      type: 'array',
      items: { type: 'string' },
      description: '图上可见的品牌、丝印、型号、认证标志；没有则空数组。不要猜测',
    },
    searchTerms: {
      type: 'array',
      minItems: 4,
      maxItems: 8,
      items: { type: 'string' },
      description: '检索海关裁定的英文措辞，每条 2 到 4 个词，覆盖不同归类角度（材质向、功能向、形态向）',
    },
    coreTerms: {
      type: 'array',
      minItems: 2,
      maxItems: 4,
      items: { type: 'string' },
      description: '最核心的名词短语，每条 1 到 2 个词，用作检索不到时的兜底',
    },
  },
} as const

const IDENTIFY_SYSTEM = [
  'You identify goods for customs classification purposes.',
  'Describe only what is actually observable. If a property is not determinable, say unknown.',
  'Never invent brand names, certifications, or specifications.',
  'searchTerms will be sent to the US CBP customs rulings database (CROSS), which indexes',
  'ruling subject lines written by customs officers. Phrase them the way a customs officer',
  'would name the article — e.g. "tubular braided protective sleeve", not "premium cable wrap".',
  'Vary the angle across terms: what it is made of, what it does, what shape it takes.',
  'CROSS matches phrases, not meaning: a long phrase returns nothing. Keep searchTerms to',
  '2-4 words and coreTerms to 1-2 words. "liquid CPU cooler" finds rulings; "all-in-one',
  'liquid CPU cooling system with radiator and pump" finds none.',
].join('\n')

type Identity = {
  productName: string
  material: string
  structure: string
  purpose: string
  visibleMarks: string[]
  searchTerms: string[]
  coreTerms: string[]
}

async function identify(cfg: LlmConfig, input: { image?: string; text?: string }): Promise<Identity> {
  const content: unknown[] = []
  if (input.text) {
    content.push({ type: 'text', text: `Identify this product:\n${input.text}` })
  }
  if (input.image) {
    const bytes = await readFile(input.image)
    const ext = extname(input.image).slice(1).toLowerCase() || 'png'
    const mime = ext === 'jpg' ? 'jpeg' : ext
    content.push({ type: 'text', text: 'Identify the product in this photograph.' })
    content.push({
      type: 'image_url',
      image_url: { url: `data:image/${mime};base64,${bytes.toString('base64')}` },
    })
  }
  return callLlm(
    cfg,
    [
      { role: 'system', content: IDENTIFY_SYSTEM },
      { role: 'user', content },
    ],
    'product_identity_v1',
    IDENTIFY_SCHEMA,
  )
}

// ---------------------------------------------------------------- 第二步：查裁定

type Ruling = {
  rulingNumber: string
  subject: string
  rulingDate: string
  tariffs: string[]
}

/**
 * 从品名机械派生递减长度的短语。
 *
 * 为什么必须有这一步：检索词由模型生成，而 gpt-5.6-luna 不支持降低随机性。
 * 实测同一段水冷描述两次运行，一次给出 "liquid CPU cooler" 命中关键裁定得到
 * CONFIRMED，另一次只给 "all-in-one liquid CPU cooler" 这种长措辞，
 * CROSS 是短语匹配、一条都没命中，结论翻成 NO_BASIS。
 *
 * 英文名词短语的核心在右侧，所以逐个砍掉左侧修饰词就能得到核心短语，
 * 且完全确定 —— 既补上模型漏掉的措辞，也让裁定缓存的键稳定下来。
 */
export function derivePhrases(name: string): string[] {
  const words = name.trim().split(/\s+/u).filter(Boolean)
  const out: string[] = []
  for (let start = 0; start <= words.length - 2; start += 1) {
    const phrase = words.slice(start).join(' ')
    if (phrase.length >= 6) out.push(phrase)
    if (out.length >= 4) break
  }
  return out
}

/**
 * 裁定检索结果缓存。
 *
 * 缓存的是公共数据 —— 海关裁定是公开文件，与哪个客户上传的无关，
 * 因此按检索词全站共用一份，不含任何客户信息，不构成数据边界问题。
 * 客户上传的资料与生成的手册是一客一份的产物，不在此列。
 *
 * 有效期取 30 天：裁定库是增量发布的，既有裁定不会改写，新增裁定一个月内补上足够及时。
 */
const CACHE_DIR = resolve(OUT_DIR, 'cache')
const CACHE_TTL_MS = 30 * 24 * 60 * 60 * 1000

const cacheStats = { hit: 0, miss: 0 }

function cacheKey(term: string): string {
  return createHash('sha256').update(`cross/v1/${term.toLowerCase().trim()}`).digest('hex').slice(0, 32)
}

async function readCache(term: string): Promise<Ruling[] | null> {
  try {
    const raw = await readFile(resolve(CACHE_DIR, `${cacheKey(term)}.json`), 'utf8')
    const entry = JSON.parse(raw) as { fetchedAt: string; term: string; rulings: Ruling[] }
    if (Date.now() - new Date(entry.fetchedAt).getTime() > CACHE_TTL_MS) return null
    return entry.rulings
  } catch {
    return null
  }
}

async function writeCache(term: string, rulings: Ruling[]): Promise<void> {
  try {
    await mkdir(CACHE_DIR, { recursive: true })
    await writeFile(
      resolve(CACHE_DIR, `${cacheKey(term)}.json`),
      JSON.stringify({ fetchedAt: new Date().toISOString(), term, rulings }, null, 2),
    )
  } catch {
    // 缓存写失败不影响判定，静默跳过
  }
}

async function crossSearch(term: string): Promise<Ruling[]> {
  const cached = await readCache(term)
  if (cached) {
    cacheStats.hit += 1
    return cached
  }
  cacheStats.miss += 1
  const url = `https://rulings.cbp.gov/api/search?term=${encodeURIComponent(term)}&pageSize=15&collection=ALL`
  const res = await undiciFetch(url, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(30_000) })
  if (!res.ok) throw new Error(`CROSS ${res.status}`)
  const json = (await res.json()) as { rulings?: Ruling[] }
  const rulings = (json.rulings ?? []).filter((r) => Array.isArray(r.tariffs) && r.tariffs.length > 0)
  await writeCache(term, rulings)
  return rulings
}

// ---------------------------------------------------------------- 第三步：判相关性

const RELEVANCE_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['judgements'],
  properties: {
    judgements: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['rulingNumber', 'relation', 'applicableTariff', 'reason'],
        properties: {
          rulingNumber: { type: 'string' },
          relation: {
            type: 'string',
            enum: ['same_article', 'similar_article', 'unrelated'],
            description: 'same_article 仅用于确实是同一种商品；拿不准用 similar_article',
          },
          applicableTariff: {
            type: 'string',
            description:
              '该裁定列出的税号中，哪一个对应目标商品本身。必须原样抄自这条裁定的税号列表。'
              + '判为 unrelated 时填空字符串。',
          },
          reason: { type: 'string', description: '一句话，不超过 25 词' },
        },
      },
    },
  },
} as const

const RELEVANCE_SYSTEM = [
  'You judge whether a customs ruling concerns the same KIND of article as a target product.',
  '',
  'same_article — the ruling covers THE SAME ARTICLE, not merely the same broad family.',
  '  Brand, model number, size, colour and trade name are irrelevant — customs classifies',
  '  articles, not models. But the article itself must match: same form, same function,',
  '  same manner of manufacture where that bears on classification.',
  '    YES: "liquid CPU coolers (510LC, 550LC, 570LC)" for a 360mm all-in-one liquid cooler.',
  '    YES: "polyester tubular braided sleeve" for a PET braided cable sleeve.',
  '',
  'similar_article — related but NOT the same article. Use this whenever you are tempted',
  '  to reason "both are X-type components". Sharing a material, a broad family or an',
  '  industry is NOT sameness.',
  '    A locking plate, for a fine-blanked toothed plate: similar_article, NOT same.',
  '    A drive shaft plate, for a fine-blanked toothed plate: similar_article, NOT same.',
  '    Cooling fans alone, for a complete liquid cooler: similar_article.',
  '',
  'unrelated — a different kind of goods that merely shares a word. A ruling on bicycle',
  '  brake cable housing, for a braided cable sleeve, is unrelated.',
  '',
  'If a phrase like "the same general kind of", "the same type of component" or "both are',
  'automotive parts" appears in your reasoning, the answer is similar_article, not same_article.',
  '',
  'Judge every ruling given. Do not omit any.',
  '',
  'One ruling often covers several articles and therefore lists several tariff numbers.',
  'Pick the ONE that applies to the target article itself. Never pick a Chapter 98 or 99',
  'number (9903.xx etc) — those are US trade-remedy surcharges, not classifications.',
].join('\n')

type Judgement = { rulingNumber: string; relation: string; applicableTariff: string; reason: string }

async function judge(cfg: LlmConfig, id: Identity, rulings: Ruling[]): Promise<Judgement[]> {
  const list = rulings.map(
    (r) => `${r.rulingNumber} | ${r.rulingDate.slice(0, 10)} | tariffs: ${r.tariffs.join(', ')} | ${r.subject}`,
  )
  const out = await callLlm(
    cfg,
    [
      { role: 'system', content: RELEVANCE_SYSTEM },
      {
        role: 'user',
        content: [
          'TARGET PRODUCT',
          `  name:      ${id.productName}`,
          `  material:  ${id.material}`,
          `  structure: ${id.structure}`,
          `  purpose:   ${id.purpose}`,
          '',
          'RULINGS (number | date | tariffs | subject)',
          ...list.map((l) => `  ${l}`),
        ].join('\n'),
      },
    ],
    'ruling_relevance_v1',
    RELEVANCE_SCHEMA,
  )
  return out.judgements ?? []
}

// ---------------------------------------------------------------- 第四步：聚合

const WEIGHT: Record<string, number> = { same_article: 3, similar_article: 1, unrelated: 0 }

type Scored = {
  code6: string
  score: number
  sameCount: number
  latestYear: number
  rulings: { number: string; year: number; relation: string }[]
}

/** 98/99 章不是商品归类，是美国的贸易救济与特殊条款，不能当作编码结论 */
function isTradeRemedy(code6: string): boolean {
  const ch = code6.slice(0, 2)
  return ch === '98' || ch === '99'
}

function aggregate(rulings: Ruling[], judgements: Judgement[]): Scored[] {
  const byNumber = new Map(rulings.map((r) => [r.rulingNumber, r]))
  const acc = new Map<string, Scored>()
  for (const j of judgements) {
    const w = WEIGHT[j.relation] ?? 0
    if (w === 0) continue
    const r = byNumber.get(j.rulingNumber)
    if (!r) continue
    const year = Number(r.rulingDate.slice(0, 4)) || 0

    // 一条裁定常含多个税号（整机 + 零件 + 附加税号）。只取模型指认的那一个；
    // 指认不出来才退回全部税号，且只按较低权重计入。
    const picked = j.applicableTariff?.replace(/\D/g, '').slice(0, 6)
    const codes =
      picked && picked.length === 6
        ? [picked]
        : [...new Set(r.tariffs.map((t) => t.replace(/\D/g, '').slice(0, 6)))]
    const trusted = Boolean(picked && picked.length === 6)

    for (const code6 of codes) {
      if (code6.length < 6 || isTradeRemedy(code6)) continue
      const cur =
        acc.get(code6) ?? { code6, score: 0, sameCount: 0, latestYear: 0, rulings: [] }
      cur.score += trusted ? w : 1
      if (j.relation === 'same_article' && trusted) cur.sameCount += 1
      cur.latestYear = Math.max(cur.latestYear, year)
      cur.rulings.push({ number: j.rulingNumber, year, relation: j.relation })
      acc.set(code6, cur)
    }
  }
  // 排序把年份放在权重之前：归类立场会随时间变（实测水冷从 8419 转向 8473），
  // 一条 2022 年的同物裁定比三条 2006 年的更能代表当前口径。
  return [...acc.values()].sort(
    (a, b) => b.sameCount - a.sameCount || b.latestYear - a.latestYear || b.score - a.score,
  )
}

/** 立场被视为已更替的年份差 */
const SUPERSEDE_GAP = 5

// ---------------------------------------------------------------- 第五步：查条文

async function htsDescribe(code6: string): Promise<string> {
  const dotted = `${code6.slice(0, 4)}.${code6.slice(4, 6)}`
  try {
    const res = await undiciFetch(
      `https://hts.usitc.gov/reststop/search?keyword=${encodeURIComponent(dotted)}`,
      { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(25_000) },
    )
    if (!res.ok) return ''
    const rows = (await res.json()) as { htsno: string; description: string }[]
    const hit = rows.find((r) => r.htsno?.replace(/\D/g, '').startsWith(code6))
    return hit?.description ?? ''
  } catch {
    return ''
  }
}

// ---------------------------------------------------------------- 结论

type Verdict = 'CONFIRMED' | 'NEEDS_REVIEW' | 'DISPUTED' | 'NO_BASIS'

/**
 * 判为 CONFIRMED 所需的最少同物裁定数。
 *
 * 这是一道不依赖模型判断质量的结构性闸门。实测中模型曾把「锁定板」与「传动轴板」
 * 判成精冲齿板的同类，理由是「同属钢制板类部件」——单条这样的误判就足以产出一个
 * 带裁定编号、看起来可信的错误编码。要求至少两条独立裁定相互印证，
 * 单条误判便无法直接成为结论。
 *
 * 代价是只有单条裁定支持的正确结论也会降级为待复核。这是有意的取舍：
 * 单条先例本就该由人看一眼，而错误编码进入对外材料的代价高得多。
 */
const MIN_RULINGS_FOR_CONFIRMED = 2

function decide(scored: Scored[]): { verdict: Verdict; note: string } {
  if (scored.length === 0 || scored[0].sameCount === 0) {
    // 不给编码，但把最接近的交出去 —— 人工复核需要一个起点，
    // 空手比给错编码好，给个标着「未确认」的线索比空手好。
    const hint = scored
      .slice(0, 3)
      .map((s) => `${s.code6}(${s.latestYear || '?'})`)
      .join('、')
    return {
      verdict: 'NO_BASIS',
      note: hint
        ? `没有裁定被判定为同一种商品，不给出编码。仅有近似先例指向 ${hint}，未经确认，不得直接使用`
        : '没有任何裁定被判定为同一种商品，不给出编码',
    }
  }
  const [top, second] = scored
  const leads = !second || top.sameCount > second.sameCount
  if (leads && top.sameCount < MIN_RULINGS_FOR_CONFIRMED) {
    return {
      verdict: 'NEEDS_REVIEW',
      note: `${top.code6} 只有 ${top.sameCount} 条同物裁定（${top.rulings
        .filter((r) => r.relation === 'same_article')
        .map((r) => `${r.number}(${r.year})`)
        .join('、')}）支持。单条先例不足以自动采用，需人工确认后方可使用`,
    }
  }
  if (leads) {
    return { verdict: 'CONFIRMED', note: `唯一或明显领先的同物裁定支持 ${top.code6}` }
  }
  // 同物裁定数持平时看年份：差距够大就认为旧口径已被取代，而不是报争议。
  const gap = top.latestYear - second.latestYear
  if (gap >= SUPERSEDE_GAP) {
    const note = `${top.code6}（${top.latestYear}）与 ${second.code6}（${second.latestYear}）同物裁定数相同，`
      + `相隔 ${gap} 年，采用较新口径；旧口径供人工复核`
    // 同一道闸门：靠年份分出胜负，也不能只有一条裁定就直接采用
    return top.sameCount >= MIN_RULINGS_FOR_CONFIRMED
      ? { verdict: 'CONFIRMED', note }
      : { verdict: 'NEEDS_REVIEW', note: `${note}。但仅 ${top.sameCount} 条同物裁定支持，需人工确认` }
  }
  return {
    verdict: 'DISPUTED',
    note: `${top.code6} 与 ${second.code6} 的同物裁定数与年份都相近，需人工判定`,
  }
}

// ---------------------------------------------------------------- 主流程

async function main() {
  const image = arg('--image')
  const text = arg('--text')
  if (!image && !text) {
    console.error('用法：--image <路径> 或 --text "产品描述"')
    process.exit(2)
  }
  const secrets = parseSecretsEnv(await readFile(arg('--secrets', resolve(ROOT, '.env'))!, 'utf8'))
  const cfg = llmConfig(secrets)
  await mkdir(OUT_DIR, { recursive: true })

  const t0 = Date.now()
  console.log(`输入：${image ? `图片 ${basename(image)}` : `文字「${text}」`}`)

  // 结论级缓存：同一输入直接复用上次结论。
  // 必要性来自模型侧的限制 —— gpt-5.6-luna 不支持降温，同一输入两次生成的检索词
  // 只有约四成重合，裁定缓存因此打折。按输入内容缓存结论可以完全绕开这一点。
  const inputFingerprint = createHash('sha256')
    .update(image ? await readFile(image) : Buffer.from(text ?? ''))
    .digest('hex')
    .slice(0, 32)
  const verdictCachePath = resolve(CACHE_DIR, `verdict-${inputFingerprint}.json`)
  if (!process.argv.includes('--no-cache')) {
    try {
      const cached = JSON.parse(await readFile(verdictCachePath, 'utf8'))
      if (Date.now() - new Date(cached.cachedAt).getTime() <= CACHE_TTL_MS && cached.payload) {
        console.log('\n命中结论缓存，未产生任何模型调用与对外请求')
        console.log(`  结论 ${cached.payload.verdict}`)
        if (cached.payload.verdict === 'CONFIRMED') console.log(`  HS 编码 ${cached.payload.scored?.[0]?.code6}`)
        console.log(`  ${cached.payload.note}`)
        console.log(`  原判定时间 ${cached.cachedAt}`)
        // 缓存命中同样要落输出文件，否则下游读不到，链路在这里断掉
        const cachedOut = arg('--out')
          ? resolve(arg('--out')!)
          : resolve(OUT_DIR, `resolve-${image ? basename(image, extname(image)) : `text-${inputFingerprint.slice(0, 8)}`}.json`)
        await writeFile(cachedOut, JSON.stringify(cached.payload, null, 2))
        console.log(`  已写出 ${cachedOut}`)
        console.log('（加 --no-cache 可强制重算）')
        return
      }
    } catch {
      // 无缓存或已过期，正常走完整流程
    }
  }

  const id = await identify(cfg, { image, text })
  console.log(`\n认货：${id.productName}`)
  console.log(`  材质 ${id.material}`)
  console.log(`  结构 ${id.structure}`)
  console.log(`  用途 ${id.purpose}`)
  console.log(`  可见标识 ${id.visibleMarks.length > 0 ? id.visibleMarks.join(' / ') : '无'}`)
  console.log(`  检索词 ${id.searchTerms.length} 个`)

  const seen = new Map<string, Ruling>()
  const usedTerms: string[] = []

  async function sweep(terms: string[]): Promise<void> {
    for (const term of terms) {
      usedTerms.push(term)
      const before = cacheStats.hit
      try {
        const hits = await crossSearch(term)
        for (const r of hits) seen.set(r.rulingNumber, r)
        const fromCache = cacheStats.hit > before
        console.log(`    「${term}」${hits.length} 条${fromCache ? '（缓存）' : ''}`)
        // 命中缓存就没有对外请求，无需限速
        if (!fromCache) await new Promise((r) => setTimeout(r, 500))
      } catch (err) {
        console.error(`    「${term}」失败 ${err instanceof Error ? err.message : err}`)
        // 对外请求失败后退避，避免连续打同一个不可用的服务
        await new Promise((r) => setTimeout(r, 2000))
      }
    }
  }

  console.log('\n检索裁定：')
  // 品名本身往往就是裁定标题里的措辞；再机械派生出递减长度的短语，
  // 补上模型可能漏掉的核心措辞，这部分不依赖模型发挥，因此每次都一样。
  await sweep([...new Set([
    ...derivePhrases(id.productName),
    ...id.searchTerms,
  ])])
  // CROSS 是短语匹配不是语义匹配，长措辞会一条都搜不到。
  // 实测「all-in-one liquid CPU cooling system」返回 0，而「liquid CPU cooler」有命中。
  // 命中太少时同样要补，否则关键裁定会因为措辞差一个词而漏掉。
  if (seen.size < 8 && id.coreTerms.length > 0) {
    console.log('  命中偏少，补跑核心词：')
    await sweep(id.coreTerms.filter((t) => !usedTerms.includes(t)))
  }

  const rulings = [...seen.values()]
  console.log(`  合计 ${rulings.length} 条`)
  if (rulings.length === 0) {
    console.log('\n结论：NO_BASIS —— 裁定库中没有可用先例，不给出编码')
    const noBasisPath = arg('--out')
      ? resolve(arg('--out')!)
      : resolve(OUT_DIR, `resolve-${image ? basename(image, extname(image)) : `text-${inputFingerprint.slice(0, 8)}`}.json`)
    await writeFile(
      noBasisPath,
      JSON.stringify({ input: { image, text }, identity: id, usedTerms, rulings: [], judgements: [], scored: [], verdict: 'NO_BASIS', note: '检索不到任何裁定' }, null, 2),
    )
    return
  }

  const judgements = await judge(cfg, id, rulings)
  const same = judgements.filter((j) => j.relation === 'same_article')
  const similar = judgements.filter((j) => j.relation === 'similar_article')
  console.log(`  判定为同一商品 ${same.length} 条，近似 ${similar.length} 条，无关 ${judgements.length - same.length - similar.length} 条`)

  const scored = aggregate(rulings, judgements)
  const { verdict, note } = decide(scored)

  console.log('\n候选编码：')
  for (const s of scored.slice(0, 5)) {
    const desc = await htsDescribe(s.code6)
    console.log(`  ${s.code6}  同物 ${s.sameCount}  权重 ${s.score}  最新 ${s.latestYear || '-'}  ${desc.slice(0, 55)}`)
    for (const r of s.rulings.filter((x) => x.relation === 'same_article').slice(0, 3)) {
      console.log(`      ${r.number} (${r.year})`)
    }
  }

  console.log(`\n结论：${verdict}`)
  console.log(`  ${note}`)
  if (verdict === 'CONFIRMED' || verdict === 'NEEDS_REVIEW') {
    const top = scored[0]
    console.log(`  HS 编码 ${top.code6}${verdict === 'NEEDS_REVIEW' ? '（待人工确认，不得直接用于对外材料）' : ''}`)
    console.log(`  依据 ${top.rulings.filter((r) => r.relation === 'same_article').map((r) => `${r.number}(${r.year})`).join(', ')}`)
  }

  // 文件名带输入指纹：多个文字案例若都写 resolve-text.json，后跑的会覆盖先跑的，
  // 下游再去读就拿到了别的产品的结论。调用方也可用 --out 显式指定。
  const outPath = arg('--out')
    ? resolve(arg('--out')!)
    : resolve(OUT_DIR, `resolve-${image ? basename(image, extname(image)) : `text-${inputFingerprint.slice(0, 8)}`}.json`)
  const payload = {
    input: { image, text },
    identity: id,
    usedTerms,
    rulings,
    judgements,
    scored,
    verdict,
    note,
    usage: USAGE,
    elapsedMs: Date.now() - t0,
  }
  await writeFile(outPath, JSON.stringify(payload, null, 2))
  console.log(`\n裁定检索：缓存命中 ${cacheStats.hit}，实际请求 ${cacheStats.miss}`)
  console.log('用量：')
  for (const u of USAGE) {
    console.log(`  ${u.step.padEnd(22)} 输入 ${String(u.prompt).padStart(6)}  输出 ${String(u.completion).padStart(5)}`)
  }
  const totalIn = USAGE.reduce((s, u) => s + u.prompt, 0)
  const totalOut = USAGE.reduce((s, u) => s + u.completion, 0)
  console.log(`  ${'合计'.padEnd(20)} 输入 ${String(totalIn).padStart(6)}  输出 ${String(totalOut).padStart(5)}`)
  // 缓存整份结果而不只是结论：下游要用 rulings 与 judgements 构造证据，
  // 只存结论会让缓存命中时的链路缺一半数据。
  await mkdir(CACHE_DIR, { recursive: true }).catch(() => {})
  await writeFile(
    verdictCachePath,
    JSON.stringify({ cachedAt: new Date().toISOString(), payload }, null, 2),
  ).catch(() => {})

  console.log(`\n用时 ${((Date.now() - t0) / 1000).toFixed(1)}s，写入 ${outPath}`)
}

main().catch((err) => {
  console.error(err)
  process.exit(1)
})
