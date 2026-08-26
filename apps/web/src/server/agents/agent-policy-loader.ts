import { readdir, readFile, stat } from "node:fs/promises"
import path from "node:path"
import { z } from "zod"

/**
 * Agent-shaped autonomous inbox reply: policy loader.
 *
 * Behavior for 执笔(write) / 守衡(review) / 拾节(send) lives in editable files under
 *   packages/agent-contracts/agents/{zhibi,shouheng,feishu}/autonomous-inbox/
 * so tuning tone, key-nodes, caps, or the on/off switch is a FILE edit, not a code change.
 *
 * Every file is optional and independently validated. A missing or malformed file logs a
 * warning and falls back to a built-in default that reproduces the previous hardcoded
 * behavior — a bad edit never hard-fails an inbound reply.
 *
 * Files are cached and re-read only when their mtime changes (hot-reload; no restart needed).
 */

// ---- Public policy shapes -------------------------------------------------

export interface CompiledPattern {
  id: string
  regex: RegExp
  reason: string
}

export interface WritePolicy {
  enabled: boolean
  model: string | null
  temperature: number | null
  maxInputChars: number
  requireSameLanguage: boolean
  signature: string | null
  /**
   * System prompts keyed by language ("default" is always present). Populated from
   * system-prompt.md (default) and any system-prompt.<lang>.md siblings (e.g. system-prompt.en.md).
   * Resolve with resolveSystemPrompt().
   */
  systemPrompts: Record<string, string>
}

export interface ReviewPolicy {
  onUncertain: "hold" | "allow"
  maxReplyChars: number
  escalationPatterns: CompiledPattern[]
  bannedDraftPatterns: CompiledPattern[]
}

export interface QuietHours {
  start: number
  end: number
  tz: string
}

export interface SendPolicy {
  enabled: boolean
  allowedChannels: string[]
  quietHours: QuietHours | null
  dailyCapPerConversation: number
  dailyCapPerTenant: number
  minDelaySeconds: number
  idempotencyKeyTemplate: string
}

export interface AgentInboxPolicies {
  write: WritePolicy
  review: ReviewPolicy
  send: SendPolicy
}

// ---- Built-in defaults (== previous hardcoded behavior) -------------------

const DEFAULT_SYSTEM_PROMPT =
  "你是一名专业的 B2B 外贸销售代表。用与客户相同的语言，写一段简洁、真诚、有帮助的邮件回复正文。"
  + "只依据客户来信内容作答，不虚构价格、规格、库存、交期或任何承诺；若客户询问这些，礼貌说明会尽快跟进。"
  + "不要包含主题行、称呼占位或签名，只输出正文段落。"

const DEFAULT_ESCALATIONS: CompiledPattern[] = [
  { id: "pricing", regex: /报价|报个价|价格|报盘|quote|pricing|\bprice\b/i, reason: "报价/价格" },
  { id: "contract", regex: /合同|协议|条款|contract|agreement|\bterms\b/i, reason: "合同/条款" },
  { id: "complaint", regex: /投诉|不满|差评|complaint|退款|退货|refund|return/i, reason: "投诉/退款" },
  { id: "invoice", regex: /发票|开票|invoice|税号|\bvat\b/i, reason: "发票/税号" },
  { id: "legal", regex: /律师|法律|诉讼|legal|lawyer|lawsuit/i, reason: "法律/律师" },
  { id: "payment", regex: /付款|汇款|打款|银行|账号|wire\s*transfer|bank\s*account|payment\s*details/i, reason: "付款/银行" },
  { id: "discount", regex: /折扣|优惠|discount|账期|payment\s*terms/i, reason: "折扣/账期" },
]

const DEFAULT_WRITE: WritePolicy = {
  enabled: true,
  model: null,
  temperature: null,
  maxInputChars: 4000,
  requireSameLanguage: true,
  signature: null,
  systemPrompts: { default: DEFAULT_SYSTEM_PROMPT },
}

const DEFAULT_REVIEW: ReviewPolicy = {
  onUncertain: "hold",
  maxReplyChars: 4000,
  escalationPatterns: DEFAULT_ESCALATIONS,
  bannedDraftPatterns: [],
}

const DEFAULT_SEND: SendPolicy = {
  enabled: true,
  allowedChannels: ["email"],
  quietHours: null,
  dailyCapPerConversation: 20,
  dailyCapPerTenant: 500,
  minDelaySeconds: 0,
  idempotencyKeyTemplate: "auto:{conversationId}:{uid}",
}

// ---- Raw file schemas -----------------------------------------------------

const patternSchema = z.object({
  id: z.string().min(1),
  pattern: z.string().min(1),
  flags: z.string().optional(),
  reason: z.string().optional(),
})

const writeSchema = z.object({
  enabled: z.boolean().optional(),
  model: z.string().nullable().optional(),
  temperature: z.number().nullable().optional(),
  maxInputChars: z.number().int().positive().optional(),
  requireSameLanguage: z.boolean().optional(),
  signature: z.string().nullable().optional(),
}).passthrough()

const reviewSchema = z.object({
  onUncertain: z.enum(["hold", "allow"]).optional(),
  maxReplyChars: z.number().int().positive().optional(),
  escalationPatterns: z.array(patternSchema).optional(),
  bannedDraftPatterns: z.array(patternSchema).optional(),
}).passthrough()

const sendSchema = z.object({
  enabled: z.boolean().optional(),
  allowedChannels: z.array(z.string()).optional(),
  quietHours: z.object({
    start: z.number().int().min(0).max(23),
    end: z.number().int().min(0).max(23),
    tz: z.string().min(1),
  }).nullable().optional(),
  dailyCapPerConversation: z.number().int().nonnegative().optional(),
  dailyCapPerTenant: z.number().int().nonnegative().optional(),
  minDelaySeconds: z.number().nonnegative().optional(),
  idempotencyKeyTemplate: z.string().min(1).optional(),
}).passthrough()

// ---- Directory resolution -------------------------------------------------

function candidateDirs(env: Record<string, string | undefined>): string[] {
  const dirs: string[] = []
  if (env.AGENT_POLICY_DIR && env.AGENT_POLICY_DIR.trim()) dirs.push(env.AGENT_POLICY_DIR.trim())
  dirs.push(path.resolve(process.cwd(), "packages/agent-contracts/agents"))
  dirs.push(path.resolve(process.cwd(), "../../packages/agent-contracts/agents"))
  return dirs
}

let resolvedBaseDir: string | undefined
async function baseDir(env: Record<string, string | undefined>): Promise<string> {
  if (resolvedBaseDir) return resolvedBaseDir
  for (const dir of candidateDirs(env)) {
    try {
      await stat(path.join(dir, "zhibi", "autonomous-inbox", "write.policy.json"))
      resolvedBaseDir = dir
      return dir
    } catch {
      // try next candidate
    }
  }
  // Nothing found; return first candidate so subsequent reads fail into defaults with a stable path.
  resolvedBaseDir = candidateDirs(env)[0] ?? path.resolve(process.cwd(), "packages/agent-contracts/agents")
  return resolvedBaseDir
}

// ---- mtime-cached file reads ----------------------------------------------

interface CacheEntry<T> { mtimeMs: number; value: T }
const jsonCache = new Map<string, CacheEntry<unknown>>()
const textCache = new Map<string, CacheEntry<string>>()

async function readCachedJson(file: string): Promise<unknown | null> {
  let mtimeMs: number
  try {
    mtimeMs = (await stat(file)).mtimeMs
  } catch {
    return null
  }
  const cached = jsonCache.get(file)
  if (cached && cached.mtimeMs === mtimeMs) return cached.value
  try {
    const parsed = JSON.parse(await readFile(file, "utf8"))
    jsonCache.set(file, { mtimeMs, value: parsed })
    return parsed
  } catch (error) {
    console.error(`[agent-policy] failed to parse ${path.basename(file)}: ${(error as Error).message} — using defaults`)
    return null
  }
}

async function readCachedText(file: string): Promise<string | null> {
  let mtimeMs: number
  try {
    mtimeMs = (await stat(file)).mtimeMs
  } catch {
    return null
  }
  const cached = textCache.get(file)
  if (cached && cached.mtimeMs === mtimeMs) return cached.value
  const value = await readFile(file, "utf8")
  textCache.set(file, { mtimeMs, value })
  return value
}

// ---- Compilation helpers --------------------------------------------------

function compilePatterns(raw: z.infer<typeof patternSchema>[] | undefined, fallback: CompiledPattern[]): CompiledPattern[] {
  if (!raw) return fallback
  const compiled: CompiledPattern[] = []
  for (const entry of raw) {
    try {
      compiled.push({
        id: entry.id,
        regex: new RegExp(entry.pattern, entry.flags ?? "i"),
        reason: entry.reason ?? entry.id,
      })
    } catch (error) {
      console.error(`[agent-policy] invalid regex for pattern "${entry.id}": ${(error as Error).message} — skipped`)
    }
  }
  return compiled
}

const PROMPT_MARKER = "<!-- PROMPT BELOW -->"
function extractPrompt(markdown: string): string {
  // lastIndexOf, not indexOf: the human-readable intro above the marker may itself mention the
  // literal marker string when explaining the convention — the real marker is the last one.
  const idx = markdown.lastIndexOf(PROMPT_MARKER)
  const body = idx >= 0 ? markdown.slice(idx + PROMPT_MARKER.length) : markdown
  return body.trim()
}

// Discover system-prompt.md (default) and any system-prompt.<lang>.md siblings, e.g.
// system-prompt.en.md → key "en", system-prompt.zh.md → key "zh". Missing default → built-in.
const PROMPT_FILE = /^system-prompt(?:\.([a-z][a-z0-9-]*))?\.md$/i
async function loadSystemPrompts(zhibiDir: string): Promise<Record<string, string>> {
  let entries: string[]
  try {
    entries = await readdir(zhibiDir)
  } catch {
    return { default: DEFAULT_WRITE.systemPrompts.default }
  }
  const prompts: Record<string, string> = {}
  for (const name of entries) {
    const match = PROMPT_FILE.exec(name)
    if (!match) continue
    const key = match[1] ? match[1].toLowerCase() : "default"
    const text = await readCachedText(path.join(zhibiDir, name))
    if (text) prompts[key] = extractPrompt(text)
  }
  if (!prompts.default) prompts.default = DEFAULT_WRITE.systemPrompts.default
  return prompts
}

/** Resolve the best system prompt for an inbound language, falling back to the default. */
export function resolveSystemPrompt(prompts: Record<string, string>, language?: string | null): string {
  if (language && language.trim()) {
    const s = language.trim().toLowerCase()
    const base = s.split(/[-_\s]/)[0] ?? s
    const keys = [s, base]
    if (base.startsWith("zh") || s.includes("chinese") || s.includes("中")) keys.push("zh")
    if (base.startsWith("en") || s.includes("english")) keys.push("en")
    for (const key of keys) {
      if (prompts[key]) return prompts[key]
    }
  }
  return prompts.default ?? DEFAULT_WRITE.systemPrompts.default
}

// ---- Public entry point ---------------------------------------------------

export async function loadInboxPolicies(env: Record<string, string | undefined>): Promise<AgentInboxPolicies> {
  const dir = await baseDir(env)
  const zhibiDir = path.join(dir, "zhibi", "autonomous-inbox")
  const shouhengDir = path.join(dir, "shouheng", "autonomous-inbox")
  const feishuDir = path.join(dir, "feishu", "autonomous-inbox")

  // 执笔 write
  const writeRaw = await readCachedJson(path.join(zhibiDir, "write.policy.json"))
  const writeParsed = writeSchema.safeParse(writeRaw ?? {})
  const w = writeParsed.success ? writeParsed.data : {}
  if (writeRaw && !writeParsed.success) console.error(`[agent-policy] write.policy.json invalid — using defaults for invalid fields`)
  const systemPrompts = await loadSystemPrompts(zhibiDir)
  const write: WritePolicy = {
    enabled: w.enabled ?? DEFAULT_WRITE.enabled,
    model: w.model ?? DEFAULT_WRITE.model,
    temperature: w.temperature ?? DEFAULT_WRITE.temperature,
    maxInputChars: w.maxInputChars ?? DEFAULT_WRITE.maxInputChars,
    requireSameLanguage: w.requireSameLanguage ?? DEFAULT_WRITE.requireSameLanguage,
    signature: w.signature ?? DEFAULT_WRITE.signature,
    systemPrompts,
  }

  // 守衡 review
  const reviewRaw = await readCachedJson(path.join(shouhengDir, "review.policy.json"))
  const reviewParsed = reviewSchema.safeParse(reviewRaw ?? {})
  const r = reviewParsed.success ? reviewParsed.data : {}
  if (reviewRaw && !reviewParsed.success) console.error(`[agent-policy] review.policy.json invalid — using defaults for invalid fields`)
  const review: ReviewPolicy = {
    onUncertain: r.onUncertain ?? DEFAULT_REVIEW.onUncertain,
    maxReplyChars: r.maxReplyChars ?? DEFAULT_REVIEW.maxReplyChars,
    escalationPatterns: compilePatterns(r.escalationPatterns, DEFAULT_REVIEW.escalationPatterns),
    bannedDraftPatterns: compilePatterns(r.bannedDraftPatterns, DEFAULT_REVIEW.bannedDraftPatterns),
  }

  // 拾节 send
  const sendRaw = await readCachedJson(path.join(feishuDir, "send.policy.json"))
  const sendParsed = sendSchema.safeParse(sendRaw ?? {})
  const s = sendParsed.success ? sendParsed.data : {}
  if (sendRaw && !sendParsed.success) console.error(`[agent-policy] send.policy.json invalid — using defaults for invalid fields`)
  const send: SendPolicy = {
    enabled: s.enabled ?? DEFAULT_SEND.enabled,
    allowedChannels: s.allowedChannels ?? DEFAULT_SEND.allowedChannels,
    quietHours: s.quietHours ?? DEFAULT_SEND.quietHours,
    dailyCapPerConversation: s.dailyCapPerConversation ?? DEFAULT_SEND.dailyCapPerConversation,
    dailyCapPerTenant: s.dailyCapPerTenant ?? DEFAULT_SEND.dailyCapPerTenant,
    minDelaySeconds: s.minDelaySeconds ?? DEFAULT_SEND.minDelaySeconds,
    idempotencyKeyTemplate: s.idempotencyKeyTemplate ?? DEFAULT_SEND.idempotencyKeyTemplate,
  }

  return { write, review, send }
}
