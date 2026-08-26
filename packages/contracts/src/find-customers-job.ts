import { z } from 'zod'

/**
 * find-customers 工作流（观澜→猎影→知音）的 job 契约。
 *
 * INPUT（持久化到 background_jobs.input，由 findCustomersJobInputSchema 校验）：
 *   析微(xiwei) 已在 web 侧算出的产品七维知识原样透传，作为链路种子（worker 不重算）。
 * OUTPUT（写入 background_jobs.result，由 findCustomersJobResultSchema 校验；web 轮询读回）：
 *   三个 agent 的结构化产出，形状与 growth-run-api 的每-agent JSON 对齐，故 SPA 渲染不变。
 *
 * JOB TYPE 常量在 jobs.ts 的 jobTypeSchema 里登记；此文件仅定义 input/result schema，
 * 并被 jobs.ts 的 jobViewSchema 判别联合引用。
 */

export const FIND_CUSTOMERS_JOB_TYPE = 'agent.find-customers.v1' as const

/* ============================== INPUT ============================== */

/** 析微(xiwei) 七维知识。 */
export const findCustomersKnowledgeSchema = z.object({
  facts: z.array(z.string()),
  advantages: z.array(z.string()),
  benefits: z.array(z.string()),
  roles: z.array(z.string()),
  scenarios: z.array(z.string()),
  limits: z.array(z.string()),
  credibility: z.array(z.string()),
}).strict()

export const findCustomersProductSchema = z.object({
  productName: z.string().min(1),
  confidence: z.number().int().min(0).max(100),
  summary: z.string(),
  knowledge: findCustomersKnowledgeSchema,
}).strict()

/** 可选的观澜预置策略；缺省时由 worker 内的观澜生成。 */
export const findCustomersStrategySchema = z.object({
  targetMarkets: z.array(z.object({
    country: z.string(),
    reason: z.string(),
  }).strict()).optional(),
  searchKeywords: z.array(z.string()).optional(),
}).strict()

export const findCustomersJobInputSchema = z.object({
  findCustomersRunId: z.string().uuid(),
  product: findCustomersProductSchema,
  strategy: findCustomersStrategySchema.optional(),
}).strict()
export type FindCustomersJobInput = z.infer<typeof findCustomersJobInputSchema>

/* ============================== OUTPUT ============================== */

const guanlanOutputSchema = z.object({
  targetMarkets: z.array(z.object({
    country: z.string(),
    reason: z.string(),
  })),
  buyerArchetypes: z.array(z.unknown()),
  searchKeywords: z.array(z.string()),
  timingSignals: z.array(z.string()),
})

const lieyingOutputSchema = z.object({
  buyers: z.array(z.object({
    company: z.string(),
    country: z.string(),
    role: z.string(),
    whyFit: z.string(),
    contactHint: z.string(),
  })),
  source: z.string(),
  count: z.number().int().nonnegative(),
  queries: z.array(z.string()),
})

const zhiyinOutputSchema = z.object({
  scored: z.array(z.object({
    company: z.string(),
    score: z.number(),
    credibility: z.string(),
    purchaseMaturity: z.string(),
    priority: z.string(),
    valueHypothesis: z.string(),
  })),
})

const agentRunSummarySchema = z.object({
  agentId: z.enum(['guanlan', 'lieying', 'zhiyin']),
  runId: z.string().uuid(),
  status: z.enum(['SUCCEEDED', 'FAILED']),
})

/**
 * result schema 有意保持 passthrough（非 .strict()）：worker 端的产出形状可能携带
 * 额外可观测字段，且 SPA 只读它关心的键；过严会让 getView 的 canonical parse 反而
 * 更脆。核心的 guanlan/lieying/zhiyin/agentRuns/memory 键仍被明确校验。
 */
export const findCustomersJobResultSchema = z.object({
  findCustomersRunId: z.string().uuid(),
  guanlan: guanlanOutputSchema,
  lieying: lieyingOutputSchema,
  zhiyin: zhiyinOutputSchema,
  agentRuns: z.array(agentRunSummarySchema),
  memory: z.object({
    recalledCounts: z.object({
      guanlan: z.number().int().nonnegative(),
      lieying: z.number().int().nonnegative(),
      zhiyin: z.number().int().nonnegative(),
    }),
  }),
})
export type FindCustomersJobResult = z.infer<typeof findCustomersJobResultSchema>
