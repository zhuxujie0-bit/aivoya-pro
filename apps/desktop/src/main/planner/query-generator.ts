import { isMapSurface, type TaskDraft } from '@aivoya/contracts'
import type { ChatModel } from '../ai-models.js'

// 用户输入的是中文产品词（如“汽车冲压件”），此前被原样送进 Google——
// 字段名叫 englishQuery，装的却是中文，返回的必然是中文资讯/问答/榜单而不是企业。
// 这里把它转成若干条“面向企业”的英文检索式：准确的行业术语 + 近义词 + 商业意图词。

// 只给模型一句角色描述不管用——实测选“找经销商”仍然生成 manufacturer / factory / OEM。
// 改为给每个角色一组**必须命中的意图词**，并在 prompt 里强制要求每条检索式至少用其一。
// 「找采购商」是这里面最难的：搜 buyers/sourcing 返回的仍然是卖家，
// 因为在 Google 上为这些词做 SEO 的就是供应商本身。真正的采购方不会宣传“我要买冲压件”，
// 但他们会发布**招募供应商**的页面——supplier registration / become a supplier /
// vendor portal / RFQ。改成打这类页面，才找得到真正在采购的企业。
const ROLE_INTENT: Readonly<Record<string, readonly string[]>> = {
  buyer: [
    'become a supplier', 'supplier registration', 'vendor registration',
    'supplier portal', 'procurement portal', 'request for quotation',
    'supply chain contact', 'purchasing department',
  ],
  manufacturer: ['manufacturer', 'factory', 'OEM', 'supplier', 'producer'],
  distributor: ['distributor', 'wholesaler', 'reseller', 'trading company', 'stockist'],
  importer: ['importer', 'import company', 'trading company', 'sourcing agent'],
  possible_end_user: ['company', 'plant', 'workshop', 'assembly'],
  all: ['manufacturer', 'supplier', 'distributor', 'buyers', 'company'],
}

function intentWords(roles: readonly string[]): string[] {
  const words = new Set<string>()
  for (const role of roles) for (const word of ROLE_INTENT[role] ?? ROLE_INTENT.all!) words.add(word)
  return [...words]
}

// 网页搜索按页面文本匹配，意图短语（"become a supplier"）能打中采购页；
// Google 地图按商家名称/类别匹配，长句和意图短语几乎搜不到——实测
// "become a supplier" tire 在地图上 50 家目标只召回 10 家大卖场。
// 纯地图计划必须发简短的商家类别词，两种 prompt 不能混用。
function isMapsOnly(draft: TaskDraft): boolean {
  return draft.channels.length > 0 && draft.channels.every(isMapSurface)
}

export function buildQueryPrompt(draft: TaskDraft): { system: string; user: string } {
  const roles = draft.companyRoles.length > 0 ? draft.companyRoles : ['buyer']
  if (isMapsOnly(draft)) {
    return {
      system: [
        '你是 Google 地图获客的关键词专家。把用户的产品/行业描述转成地图商家类别检索词。',
        '输出 JSON：{"queries": ["...", "..."]}，4 到 8 条。',
        '',
        '硬性要求：',
        '1. 每条是简短的商家**类别词**（2 到 4 个单词），地图按商家名称/类别匹配，',
        '   长句、问句、意图短语都搜不到。例：tire → tire shop / tire wholesaler /',
        '   tire distributor / tyre dealer。',
        '2. 覆盖近义词、行业叫法和英美拼写变体（tire/tyre）。',
        `3. 用户想找「${roles.join('/')}」类型的企业——给出这类企业的类别词，`,
        '   不要 become a supplier 这类意图短语，它们在地图上匹配不到商家。',
        '4. 不要地名——地域由程序单独处理，重复会污染检索。',
        '5. 不要引号，不要 site:/filetype:/减号 等高级语法。全英文小写，每条不超过 40 个字符。',
        '',
        '不确定就少给几条，不要编造不存在的品类。',
      ].join('\n'),
      user: JSON.stringify({
        product: draft.originalInput,
        targetRoles: roles,
        exclusions: draft.exclusions,
      }),
    }
  }
  // 对话式找客户（未显式选角色）：用户用一句自然语言描述，产品/企业类型/地域可能都在里面。
  // 此前空角色被默认成 buyer，于是强塞 "supplier registration/become a supplier" 招募供应商的意图词——
  // 用户想找「灭蚊器的美国零售商」，却搜出一堆「Become a Supplier」页。这里改为让模型读懂整句自己判断。
  if (draft.companyRoles.length === 0) {
    return {
      system: [
        '你是 B2B 外贸获客的检索式专家。用户用一句自然语言描述想找的客户，里面可能同时包含',
        '产品、企业类型（制造商/经销商/批发商/零售商/采购商）和地域。请读懂它，转成 4 到 8 条英文 Google 检索式。',
        '输出 JSON：{"queries": ["...", "..."]}。',
        '',
        '硬性要求：',
        '1. 用准确的**行业术语**翻译产品词，覆盖近义词与拼写变体。',
        '   例：灭蚊器 → mosquito zapper / bug zapper / mosquito killer / insect trap。',
        '2. 从描述里判断**目标企业类型**，用对应英文词，别套用与描述不符的类型：',
        '   零售商 → retailer / store / shop / buy online；经销商/批发 → distributor / wholesaler / reseller / stockist；',
        '   制造商/工厂 → manufacturer / factory / OEM；进口商 → importer / import company；',
        '   采购商（招募供应商的大企业） → "become a supplier" / "supplier registration" / vendor portal。',
        '3. 描述里若有**地域**（如“美国/德国”），把国家或地区英文名带进检索式（例：mosquito zapper retailer usa）；没有就不加。',
        '4. 不要 site:/filetype:/减号排除等高级语法。每条不超过 90 字符，全英文小写；',
        '   核心术语或意图短语可用双引号精确匹配，但不要给整句加引号。',
        '',
        '不确定就少给几条，不要编造不存在的品类。',
      ].join('\n'),
      user: JSON.stringify({ request: draft.originalInput, exclusions: draft.exclusions }),
    }
  }
  const intents = intentWords(roles)
  return {
    system: [
      '你是 B2B 外贸获客的检索式专家。把用户的产品/行业描述转成英文 Google 检索式。',
      '输出 JSON：{"queries": ["...", "..."]}，4 到 8 条。',
      '',
      '硬性要求：',
      '1. 用准确的**行业术语**翻译，不要字面直译。',
      '   例：汽车冲压件 → automotive stamping parts / metal stampings / pressed metal components，',
      '   而不是 "automobile punching piece"。',
      '2. 覆盖**近义词与行业变体**，让几条检索式打到同一品类的不同叫法。',
      '3. 每条都必须包含下列**意图词**中的至少一个（原样使用，不要替换成同类词）：',
      `   ${intents.join(' / ')}`,
      '   这决定了搜到的是哪一类企业。选了“经销商”就不能生成 manufacturer/factory，反之亦然。',
      '   同时这也让 Google 返回企业官网，而不是科普文章、问答帖、行业榜单。',
      '   意图词是短语时（如 "become a supplier"）请用双引号包住该短语，让 Google 精确匹配；',
      '   产品词放在短语外面，例如："supplier registration" automotive stamping parts',
      '4. 不要加地名——地域由程序单独拼接，重复会污染检索。',
      '5. 不要用 site: / filetype: / 减号排除等高级语法，会把结果收得过窄。',
      '6. 每条不超过 90 个字符，全英文小写即可。核心术语可以用双引号，但不要给整句加引号。',
      '',
      '不确定就少给几条，不要编造不存在的品类。',
    ].join('\n'),
    user: JSON.stringify({
      product: draft.originalInput,
      targetRoles: roles,
      requiredIntentWords: intents,
      exclusions: draft.exclusions,
    }),
  }
}

export async function generateSearchQueries(
  draft: TaskDraft,
  model: ChatModel,
): Promise<string[] | null> {
  try {
    const prompt = buildQueryPrompt(draft)
    const response = await fetch(`${model.baseUrl}/chat/completions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${model.apiKey}` },
      signal: AbortSignal.timeout(45_000),
      body: JSON.stringify({
        model: model.model,
        response_format: { type: 'json_object' },
        temperature: model.temperature ?? 0.3,
        messages: [
          { role: 'system', content: prompt.system },
          { role: 'user', content: prompt.user },
        ],
      }),
    })
    if (!response.ok) {
      // 402 = 余额不足，401 = key 失效。必须留痕：静默退化会让用户以为 AI 扩词生效了，
      // 实际是原始关键词裸奔（"tire" 直接搜 Google，全是目录站，最终 0 入库）。
      console.warn(`[query-generator] ${model.label} 返回 HTTP ${response.status}，检索式退化为原始输入`)
      return null
    }
    const data = await response.json() as { choices?: Array<{ message?: { content?: string } }> }
    const content = data.choices?.[0]?.message?.content
    if (!content) return null
    const parsed = JSON.parse(content) as { queries?: unknown }
    return sanitizeQueries(parsed.queries)
  } catch (error) {
    console.warn('[query-generator] 模型调用异常，检索式退化为原始输入:', error instanceof Error ? error.message : error)
    return null
  }
}

// 补齐循环：上一轮跑完仍不足目标数时，把「已试过的检索式 + 已找到的域名 + 缺口」喂回模型，
// 让它生成一批**新角度**的检索式去补齐并提质。返回已去重、且不与已试过重复的新检索式。
export async function refineSearchQueries(input: {
  readonly product: string
  readonly roles: readonly string[]
  readonly triedQueries: readonly string[]
  readonly foundDomains: readonly string[]
  readonly need: number
}, model: ChatModel): Promise<string[] | null> {
  const { product, roles, triedQueries, foundDomains, need } = input
  const system = [
    '你是 B2B 外贸获客的检索式专家。上一轮已经找过一批客户，但还没达到目标数量。',
    '请基于「已试过的检索式」和「已找到的公司域名」，生成一批**新角度**的英文 Google 检索式，',
    '帮我补齐缺口，并尽量命中更对口、更高质量的目标企业。',
    '输出 JSON：{"queries": ["...", "..."]}。',
    '',
    '硬性要求：',
    '1. 不要重复或近似「已试过的检索式」——换行业术语、近义词、细分品类、上下游、应用场景、企业类型说法等新角度。',
    `2. 覆盖目标企业类型（${roles.length > 0 ? roles.join('/') : '制造商/经销商/批发商/进口商/零售商'}）对应的英文词。`,
    '3. 用准确行业术语翻译产品词，避免字面直译；每条不超过 90 字符，全英文小写。',
    '4. 不要 site:/filetype:/减号等高级语法；不要加地名（地域由程序单独处理）。',
    '5. 优先能命中企业官网的说法，避开会返回商城/榜单/资讯的宽泛词，以提升线索质量。',
    `6. 给约 ${Math.max(6, need * 2)} 条，宁多勿少（程序会去重并按需取用）。`,
  ].join('\n')
  const user = JSON.stringify({
    product,
    targetRoles: roles,
    triedQueries: triedQueries.slice(0, 40),
    alreadyFoundDomains: foundDomains.slice(0, 40),
    stillNeed: need,
  })
  try {
    const response = await fetch(`${model.baseUrl}/chat/completions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${model.apiKey}` },
      // 补采精修放宽到 60s：Kimi K3 / MiMo 是推理模型，先想再答更慢，30s 常超时导致补采拿不到新词。
      signal: AbortSignal.timeout(60_000),
      body: JSON.stringify({
        model: model.model,
        response_format: { type: 'json_object' },
        temperature: model.temperature ?? 0.5,
        messages: [{ role: 'system', content: system }, { role: 'user', content: user }],
      }),
    })
    if (!response.ok) {
      console.warn(`[query-refine] ${model.label} 返回 HTTP ${response.status}`)
      return null
    }
    const data = await response.json() as { choices?: Array<{ message?: { content?: string } }> }
    const content = data.choices?.[0]?.message?.content
    if (!content) return null
    const parsed = JSON.parse(content) as { queries?: unknown }
    const queries = sanitizeQueries(parsed.queries)
    if (!queries) return null
    const tried = new Set(triedQueries.map((query) => query.toLowerCase().trim()))
    return queries.filter((query) => !tried.has(query.toLowerCase().trim()))
  } catch (error) {
    console.warn('[query-refine] 模型调用异常:', error instanceof Error ? error.message : error)
    return null
  }
}

// 模型偶尔会违反约束（加地名、加 site:、超长、重复）。这里做确定性收口，
// 拿不到合规结果就返回 null，调用方回落到原始输入——宁可退化，不能污染检索。
export function sanitizeQueries(value: unknown): string[] | null {
  if (!Array.isArray(value)) return null
  const seen = new Set<string>()
  const queries: string[] = []
  for (const item of value) {
    if (typeof item !== 'string') continue
    const collapsed = item.replace(/\s+/gu, ' ').trim()
    // 只在**整句**被引号包住时剥掉（那样 Google 会做精确匹配，命中面过窄）。
    // 核心术语加引号是合法用法，如 `"metal stampings" supplier`，必须原样保留。
    const query = /^"[^"]*"$/u.test(collapsed) || /^'[^']*'$/u.test(collapsed)
      ? collapsed.slice(1, -1).trim()
      : collapsed
    if (!query || query.length > 90) continue
    if (/\b(?:site|filetype|inurl|intitle):/iu.test(query)) continue
    // 必须是英文检索式：出现 CJK 说明没翻译成功，这条不能用。
    if (/[㐀-鿿぀-ヿ가-힯]/u.test(query)) continue
    const key = query.toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    queries.push(query)
    if (queries.length >= 8) break
  }
  return queries.length > 0 ? queries : null
}
