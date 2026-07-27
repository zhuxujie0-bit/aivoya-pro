import { z } from 'zod'

export const listQuerySchema = z.object({
  cursor: z.string().min(1).max(2048).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
}).strict()

export type ListQuery = z.infer<typeof listQuerySchema>

export function cursorPageSchema<T extends z.ZodType>(itemSchema: T) {
  return z.object({
    items: z.array(itemSchema).max(100),
    nextCursor: z.string().min(1).max(2048).nullable(),
  }).strict()
}
