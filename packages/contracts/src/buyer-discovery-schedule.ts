import { z } from 'zod'

import {
  buyerDiscoveryProviderRequestTemplatesSchema,
  buyerDiscoveryTradeTimelineSchema,
  buyerDiscoveryVersionFingerprintSchema,
} from './buyer-discovery-request.js'

const localTimeSchema = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/u)

const timeZoneSchema = z.string().min(1).max(128).transform((timeZone, context) => {
  if (/^[+-]\d{2}:\d{2}$/u.test(timeZone)
    || (!timeZone.includes('/') && timeZone.toUpperCase() !== 'UTC')) {
    context.addIssue({ code: 'custom', message: 'timeZone must be a valid IANA time zone' })
    return z.NEVER
  }
  try {
    const canonical = new Intl.DateTimeFormat(undefined, { timeZone }).resolvedOptions().timeZone
    if (canonical !== 'UTC' && !canonical.includes('/')) {
      context.addIssue({ code: 'custom', message: 'timeZone must be a valid IANA time zone' })
      return z.NEVER
    }
    return canonical
  } catch {
    context.addIssue({ code: 'custom', message: 'timeZone must be a valid IANA time zone' })
    return z.NEVER
  }
})

const onceDefinitionSchema = z.object({
  kind: z.literal('ONCE'),
  runAt: z.string().datetime({ offset: true }).regex(
    /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?(?:Z|[+-]\d{2}:\d{2})$/u,
    'runAt must have at most millisecond precision',
  ).refine(
    (runAt) => new Date(runAt).getTime() > Date.now(),
    'runAt must be a future instant',
  ),
}).strict()

const dailyDefinitionSchema = z.object({
  kind: z.literal('DAILY'),
  timeZone: timeZoneSchema,
  localTime: localTimeSchema,
}).strict()

const weeklyDefinitionSchema = z.object({
  kind: z.literal('WEEKLY'),
  timeZone: timeZoneSchema,
  localTime: localTimeSchema,
  isoWeekdays: z.array(z.number().int().min(1).max(7)).min(1).max(7).superRefine((weekdays, context) => {
    for (let index = 1; index < weekdays.length; index += 1) {
      if (weekdays[index - 1]! >= weekdays[index]!) {
        context.addIssue({
          code: 'custom',
          path: [index],
          message: 'isoWeekdays must be unique and sorted in ascending order',
        })
      }
    }
  }).transform((weekdays) => [...weekdays].sort((left, right) => left - right)),
}).strict()

export const buyerDiscoveryScheduleDefinitionSchema = z.discriminatedUnion('kind', [
  onceDefinitionSchema,
  dailyDefinitionSchema,
  weeklyDefinitionSchema,
])

export const buyerDiscoveryScheduleRequestTemplateSchema = z.object({
  schemaVersion: z.literal('buyer-discovery/request-v1'),
  tenantId: z.string().uuid(),
  productProfile: buyerDiscoveryVersionFingerprintSchema,
  searchStrategy: buyerDiscoveryVersionFingerprintSchema,
  providerRequests: buyerDiscoveryProviderRequestTemplatesSchema,
  tradeTimeline: buyerDiscoveryTradeTimelineSchema.optional(),
}).strict()

export const buyerDiscoveryScheduleCreateSchema = z.object({
  id: z.string().uuid(),
  tenantId: z.string().uuid(),
  createdById: z.string().uuid(),
  definition: buyerDiscoveryScheduleDefinitionSchema,
  requestTemplate: buyerDiscoveryScheduleRequestTemplateSchema,
  maxAttempts: z.number().int().min(1).max(20),
}).strict().superRefine((schedule, context) => {
  if (schedule.tenantId !== schedule.requestTemplate.tenantId) {
    context.addIssue({
      code: 'custom',
      path: ['requestTemplate', 'tenantId'],
      message: 'requestTemplate tenantId must match the schedule tenantId',
    })
  }
})

export type BuyerDiscoveryScheduleDefinition = z.infer<typeof buyerDiscoveryScheduleDefinitionSchema>
export type BuyerDiscoveryScheduleRequestTemplate = z.infer<typeof buyerDiscoveryScheduleRequestTemplateSchema>
export type BuyerDiscoveryScheduleCreate = z.infer<typeof buyerDiscoveryScheduleCreateSchema>
