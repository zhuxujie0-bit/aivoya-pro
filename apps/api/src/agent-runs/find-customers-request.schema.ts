import { z } from 'zod'

/**
 * Request-body validation for POST /api/v1/agent-runs/find-customers.
 *
 * Declared locally (not imported from @aivoya/contracts) so this module compiles
 * ahead of the Integrate agent's shared edit that adds findCustomersJobInputSchema
 * to packages/contracts. The shape is the INPUT payload from the approved design:
 * the 析微(xiwei) product knowledge the web already computed, plus an optional
 * 观澜 pre-seed strategy. When Integrate lands the contract file, this can be
 * swapped for the canonical schema without changing the controller.
 */

const stringArray = z.array(z.string()).max(64)

export const findCustomersKnowledgeSchema = z
  .object({
    facts: stringArray,
    advantages: stringArray,
    benefits: stringArray,
    roles: stringArray,
    scenarios: stringArray,
    limits: stringArray,
    credibility: stringArray,
  })
  .strict()

export const findCustomersProductSchema = z
  .object({
    productName: z.string().min(1).max(500),
    confidence: z.number().int().min(0).max(100),
    summary: z.string().max(8000),
    knowledge: findCustomersKnowledgeSchema,
  })
  .strict()

export const findCustomersStrategySchema = z
  .object({
    targetMarkets: z
      .array(z.object({ country: z.string().min(1), reason: z.string() }).strict())
      .max(50)
      .optional(),
    searchKeywords: stringArray.optional(),
  })
  .strict()

export const findCustomersRunRequestSchema = z
  .object({
    product: findCustomersProductSchema,
    strategy: findCustomersStrategySchema.optional(),
  })
  .strict()

export type FindCustomersRunRequestBody = z.infer<typeof findCustomersRunRequestSchema>
