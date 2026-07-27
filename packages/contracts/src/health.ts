import { z } from 'zod'

export const ServiceNameSchema = z.enum(['api', 'worker'])
export type ServiceName = z.infer<typeof ServiceNameSchema>

export const HealthStateSchema = z.enum(['ok', 'degraded', 'unavailable'])
export type HealthState = z.infer<typeof HealthStateSchema>

export const DependencyHealthSchema = z.object({
  name: z.string().min(1),
  status: z.enum(['ok', 'unavailable']),
  latencyMs: z.number().int().nonnegative(),
}).strict()
export type DependencyHealth = z.infer<typeof DependencyHealthSchema>

export const HealthResponseSchema = z.object({
  status: HealthStateSchema,
  dependencies: z.array(DependencyHealthSchema).optional(),
}).strict()
export type HealthResponse = z.infer<typeof HealthResponseSchema>
