import { z } from 'zod'

export const SearchSurfaceSchema = z.enum([
  'google_search',
  'bing_search',
  'google_maps',
  'bing_maps',
  'google_lens',
  'bing_visual_search',
])

export const CompanyRoleSchema = z.enum([
  'buyer',
  'distributor',
  'importer',
  'manufacturer',
  'wholesaler',
  'retailer',
  'service_provider',
  'possible_end_user',
  'all',
])

export const TaskStatusSchema = z.enum([
  'draft',
  'ready',
  'queued',
  'running',
  'paused',
  'needs_user',
  'user_controlled',
  'completed',
  'failed',
  'cancelled',
])

export const GuidedFieldSchema = z.enum([
  'company_roles',
  'market',
  'map_location',
  'radius',
  'target_count',
  'channels',
  'image',
])

export const GeoCenterSchema = z.object({
  latitude: z.number().min(-90).max(90),
  longitude: z.number().min(-180).max(180),
}).strict()

export const SearchLocationSchema = z.discriminatedUnion('mode', [
  z.object({ mode: z.literal('global') }).strict(),
  z.object({
    mode: z.literal('area'),
    country: z.string().trim().min(2).max(80),
    region: z.string().trim().min(1).max(120).optional(),
  }).strict(),
  z.object({
    mode: z.literal('radius'),
    country: z.string().trim().min(2).max(80).optional(),
    city: z.string().trim().min(1).max(120).optional(),
    center: GeoCenterSchema.optional(),
    radiusKm: z.number().min(1).max(500),
  }).strict().refine(({ city, center }) => city !== undefined || center !== undefined, {
    message: 'A map search requires a city or map-selected center',
    path: ['city'],
  }),
])

export const SearchImageSchema = z.object({
  localAssetId: z.string().uuid(),
  uploadId: z.string().uuid(),
  sha256: z.string().regex(/^[a-f0-9]{64}$/),
  mimeType: z.enum(['image/jpeg', 'image/png', 'image/webp']),
  size: z.number().int().positive().max(10 * 1024 * 1024),
}).strict()

function uniqueValues(values: readonly string[]): boolean {
  return new Set(values).size === values.length
}

export const TaskDraftSchema = z.object({
  originalInput: z.string().trim().min(1).max(2_000),
  companyRoles: z.array(CompanyRoleSchema).max(9),
  exclusions: z.array(z.string().trim().min(1).max(120)).max(20),
  location: SearchLocationSchema,
  targetCount: z.number().int().min(1).max(500),
  channels: z.array(SearchSurfaceSchema).max(6),
  images: z.array(SearchImageSchema).max(5),
  confirmedFields: z.array(GuidedFieldSchema).max(7).default([]),
}).strict().superRefine(({ companyRoles, channels, images, confirmedFields }, context) => {
  for (const [path, values] of [
    ['companyRoles', companyRoles],
    ['channels', channels],
    ['images', images.map(({ localAssetId }) => localAssetId)],
    ['confirmedFields', confirmedFields],
  ] as const) {
    if (!uniqueValues(values)) {
      context.addIssue({ code: 'custom', message: `${path} must be unique`, path: [path] })
    }
  }
  if (companyRoles.includes('all') && companyRoles.length > 1) {
    context.addIssue({ code: 'custom', message: 'all cannot be combined with other company roles', path: ['companyRoles'] })
  }
})

export const SearchTaskSchema = z.object({
  id: z.string().uuid(),
  surface: SearchSurfaceSchema,
  englishQuery: z.string().trim().min(1).max(500),
  resultLimit: z.number().int().min(1).max(500),
  imageAssetIds: z.array(z.string().uuid()).max(5).default([]),
  enabled: z.boolean().default(true),
  status: TaskStatusSchema,
}).strict().refine(({ imageAssetIds }) => uniqueValues(imageAssetIds), {
  message: 'imageAssetIds must be unique',
  path: ['imageAssetIds'],
})

const mapSurfaces: ReadonlySet<SearchSurface> = new Set(['google_maps', 'bing_maps'])
const visualSurfaces: ReadonlySet<SearchSurface> = new Set(['google_lens', 'bing_visual_search'])

export function isMapSurface(surface: SearchSurface): boolean {
  return mapSurfaces.has(surface)
}

export function isVisualSurface(surface: SearchSurface): boolean {
  return visualSurfaces.has(surface)
}

export const SearchPlanSchema = z.object({
  id: z.string().uuid(),
  originalInput: z.string().trim().min(1).max(2_000),
  translatedIntent: z.string().trim().min(1).max(2_000),
  companyRoles: z.array(CompanyRoleSchema).min(1).max(9),
  exclusions: z.array(z.string().trim().min(1).max(120)).max(20),
  location: SearchLocationSchema,
  targetCount: z.number().int().min(1).max(500),
  images: z.array(SearchImageSchema).max(5),
  tasks: z.array(SearchTaskSchema).min(1).max(72),
}).strict().superRefine((plan, context) => {
  const enabledTasks = plan.tasks.filter(({ enabled }) => enabled)
  if (enabledTasks.length === 0) {
    context.addIssue({ code: 'custom', message: 'At least one task must be enabled', path: ['tasks'] })
  }
  if (!uniqueValues(plan.tasks.map(({ id }) => id))) {
    context.addIssue({ code: 'custom', message: 'Task ids must be unique', path: ['tasks'] })
  }
  if (!uniqueValues(plan.images.map(({ localAssetId }) => localAssetId))) {
    context.addIssue({ code: 'custom', message: 'Image asset ids must be unique', path: ['images'] })
  }
  if (plan.companyRoles.includes('all') && plan.companyRoles.length > 1) {
    context.addIssue({ code: 'custom', message: 'all cannot be combined with other company roles', path: ['companyRoles'] })
  }

  const attachedImages = new Set(plan.images.map(({ localAssetId }) => localAssetId))
  for (const [index, task] of plan.tasks.entries()) {
    if (!task.enabled) continue
    if (isMapSurface(task.surface) && plan.location.mode !== 'radius') {
      context.addIssue({ code: 'custom', message: 'Map tasks require a radius location', path: ['tasks', index, 'surface'] })
    }
    if (isVisualSurface(task.surface)) {
      // google_lens 兼容旧的 Lens 上传，也承载关键词 Google Images（udm=2）工作流。
      // Bing visual search 仍只支持图片上传，因此不能把这个约束一并放宽。
      if (task.surface === 'bing_visual_search' && task.imageAssetIds.length === 0) {
        context.addIssue({ code: 'custom', message: 'Bing visual tasks require an attached image', path: ['tasks', index, 'imageAssetIds'] })
      }
      for (const assetId of task.imageAssetIds) {
        if (!attachedImages.has(assetId)) {
          context.addIssue({ code: 'custom', message: 'Visual task references an unattached image', path: ['tasks', index, 'imageAssetIds'] })
        }
      }
    } else if (task.imageAssetIds.length > 0) {
      context.addIssue({ code: 'custom', message: 'Text and map tasks cannot upload images', path: ['tasks', index, 'imageAssetIds'] })
    }
  }
})

export const GuidedChoiceSchema = z.object({
  value: z.string().min(1).max(160),
  label: z.string().min(1).max(160),
  recommended: z.boolean(),
}).strict()

export const ProductImageAnalysisSchema = z.object({
  productNames: z.array(z.string().trim().min(1).max(120)).min(1).max(8),
  visibleAttributes: z.array(z.string().trim().min(1).max(120)).max(12),
  probableCategories: z.array(z.string().trim().min(1).max(120)).max(8),
  applications: z.array(z.string().trim().min(1).max(120)).max(8),
  alternativeInterpretations: z.array(z.string().trim().min(1).max(160)).max(5),
  confidence: z.number().min(0).max(1),
}).strict()

export const SearchImageAnalysisSchema = z.object({
  uploadId: z.string().uuid(),
  image: SearchImageSchema,
  analysis: ProductImageAnalysisSchema,
}).strict()

export const InterpretDraftRequestSchema = z.object({
  message: z.string().trim().min(1).max(2_000),
  draft: TaskDraftSchema.nullable(),
  imageUploadIds: z.array(z.string().uuid()).max(5),
}).strict()

export const InterpretDraftResponseSchema = z.object({
  draft: TaskDraftSchema,
  nextField: GuidedFieldSchema.nullable(),
  question: z.string().min(1).max(500).nullable(),
  choices: z.array(GuidedChoiceSchema).max(6),
  imageAnalyses: z.array(SearchImageAnalysisSchema).max(5).default([]),
}).strict()

export const GenerateSearchPlanRequestSchema = z.object({
  draft: TaskDraftSchema,
  // 桌面端本地模式可选：调用方预生成的计划 id，用于让本地图片资产目录与计划 id 对齐。
  planId: z.string().uuid().optional(),
}).strict()

export function executableDraftIssues(draft: TaskDraft): GuidedField[] {
  const confirmed = new Set(draft.confirmedFields)
  const issues: GuidedField[] = []
  if (draft.companyRoles.length === 0 || !confirmed.has('company_roles')) issues.push('company_roles')
  if (!confirmed.has('market')) issues.push('market')
  if (draft.channels.some(isMapSurface)) {
    if (draft.location.mode !== 'radius') issues.push('map_location')
    else if (!confirmed.has('radius')) issues.push('radius')
  }
  if (!confirmed.has('target_count')) issues.push('target_count')
  if (draft.channels.length === 0 || !confirmed.has('channels')) issues.push('channels')
  if (draft.channels.includes('bing_visual_search')
    && (draft.images.length === 0 || !confirmed.has('image'))) issues.push('image')
  return issues
}

export type SearchSurface = z.infer<typeof SearchSurfaceSchema>
export type CompanyRole = z.infer<typeof CompanyRoleSchema>
export type TaskStatus = z.infer<typeof TaskStatusSchema>
export type GuidedField = z.infer<typeof GuidedFieldSchema>
export type SearchLocation = z.infer<typeof SearchLocationSchema>
export type SearchImage = z.infer<typeof SearchImageSchema>
export type TaskDraft = z.infer<typeof TaskDraftSchema>
export type SearchTask = z.infer<typeof SearchTaskSchema>
export type SearchPlan = z.infer<typeof SearchPlanSchema>
export type InterpretDraftRequest = z.infer<typeof InterpretDraftRequestSchema>
export type InterpretDraftResponse = z.infer<typeof InterpretDraftResponseSchema>
export type GenerateSearchPlanRequest = z.infer<typeof GenerateSearchPlanRequestSchema>
export type ProductImageAnalysis = z.infer<typeof ProductImageAnalysisSchema>
export type SearchImageAnalysis = z.infer<typeof SearchImageAnalysisSchema>
