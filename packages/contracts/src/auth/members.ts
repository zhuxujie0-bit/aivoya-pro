import { z } from 'zod'
import { PERMISSION_KEYS, type PermissionKey } from './permissions.js'

/**
 * 团队与权限：按「功能」授权的共享契约。
 *
 * 「功能」是产品对外暴露的可勾选模块（线索池 / 客户发现 / 触达活动 …），与底层
 * canonical 权限键（lead.read / campaign.manage …）解耦。管理员在团队与权限里给成员
 * 勾选功能，apps/api 据本文件的映射把功能翻译成权限键，落成一个每成员自定义角色。
 *
 * 这是唯一真源：apps/web 的功能目录（labels/adminOnly）复用这里的 id 与 adminOnly 集合，
 * apps/api 的 provisioning 复用这里的映射，避免两端漂移。
 */

export const WORKSPACE_FUNCTION_IDS = [
  'leads',
  'discovery',
  'campaigns',
  'inbox',
  'products',
  'content',
  'analytics',
  'integrations',
  'billing',
  'compliance',
  'team',
] as const

export type WorkspaceFunctionId = (typeof WORKSPACE_FUNCTION_IDS)[number]

/** 管理专属功能：只有管理员持有，永不授予普通销售账号。 */
export const ADMIN_ONLY_FUNCTION_IDS = [
  'integrations',
  'billing',
  'compliance',
  'team',
] as const satisfies readonly WorkspaceFunctionId[]

export function isAdminOnlyFunction(id: WorkspaceFunctionId): boolean {
  return (ADMIN_ONLY_FUNCTION_IDS as readonly WorkspaceFunctionId[]).includes(id)
}

/** 功能 → canonical 权限键。所有成员隐含 tenant.read（见 permissionsForFunctions）。 */
export const FUNCTION_PERMISSIONS: Record<WorkspaceFunctionId, readonly PermissionKey[]> = {
  leads: ['lead.read', 'lead.manage'],
  discovery: ['job.create', 'job.read', 'lead.manage'],
  campaigns: ['campaign.read', 'campaign.manage'],
  inbox: ['inbox.read', 'inbox.manage'],
  // 产品资料库：上传资料、建产品档案、触发解析、改知识点，全部要 product.manage。
  // 它必须是独立的可勾选功能——在此之前十个功能的权限并集里根本没有 product.manage，
  // 管理员无论怎么勾，成员进了产品资料库也只能看不能传（真机现象：上传 0% 报「资料没有
  // 读取成功」，实为 403 PERMISSION_DENIED）。content 只给 product.read，那是生成内容时
  // 读产品档案用的，不含写入。
  products: ['product.read', 'product.manage'],
  content: ['product.read', 'content.read', 'content.manage'],
  analytics: ['usage.read', 'campaign.read'],
  integrations: ['integration.read', 'integration.manage'],
  billing: ['usage.read'],
  compliance: ['audit.read'],
  team: ['member.read', 'member.manage', 'role.read', 'role.manage'],
}

/**
 * 把一组已勾选功能翻译成去重后的权限键集合（含隐含的 tenant.read）。
 * 供 apps/api 为「按功能自定义」的成员重建自定义角色的 rolePermission 用。管理员账号
 * 不走这里——它直接挂系统角色 tenant_admin（拥有全部权限）。
 */
export function permissionsForFunctions(
  functions: readonly WorkspaceFunctionId[],
): PermissionKey[] {
  const keys = new Set<PermissionKey>(['tenant.read'])
  for (const fn of functions) {
    for (const key of FUNCTION_PERMISSIONS[fn] ?? []) keys.add(key)
  }
  // 保持与 PERMISSION_KEYS 一致的稳定顺序，便于比较/测试。
  return PERMISSION_KEYS.filter((key) => keys.has(key))
}

/** 把一组权限键反解回功能集合（用于列表回显成员当前勾选了哪些功能）。 */
export function functionsForPermissions(
  permissions: readonly string[],
): WorkspaceFunctionId[] {
  const held = new Set(permissions)
  return WORKSPACE_FUNCTION_IDS.filter((fn) =>
    (FUNCTION_PERMISSIONS[fn] ?? []).every((key) => held.has(key)),
  )
}

/* ============================== 成员管理 API 契约 ============================== */

const workspaceFunctionIdSchema = z.enum(WORKSPACE_FUNCTION_IDS)

export const MEMBER_STATUSES = ['ACTIVE', 'SUSPENDED'] as const
export type MemberStatus = (typeof MEMBER_STATUSES)[number]

export const createMemberRequestSchema = z
  .object({
    email: z.string().trim().toLowerCase().email().max(320),
    displayName: z.string().trim().min(1).max(160),
    password: z.string().min(12).max(256),
    functions: z.array(workspaceFunctionIdSchema).default([]),
    isAdmin: z.boolean().default(false),
  })
  .strict()
export type CreateMemberRequest = z.infer<typeof createMemberRequestSchema>

export const updateMemberRequestSchema = z
  .object({
    functions: z.array(workspaceFunctionIdSchema).optional(),
    isAdmin: z.boolean().optional(),
    status: z.enum(MEMBER_STATUSES).optional(),
  })
  .strict()
  .refine(
    (value) => value.functions !== undefined || value.isAdmin !== undefined || value.status !== undefined,
    { message: 'At least one of functions, isAdmin, or status must be provided' },
  )
export type UpdateMemberRequest = z.infer<typeof updateMemberRequestSchema>

export const memberViewSchema = z.object({
  membershipId: z.string().uuid(),
  userId: z.string().uuid(),
  email: z.string().email(),
  displayName: z.string().min(1),
  status: z.enum(MEMBER_STATUSES),
  isAdmin: z.boolean(),
  functions: z.array(workspaceFunctionIdSchema),
  isSelf: z.boolean(),
  joinedAt: z.string().datetime(),
})
export type MemberView = z.infer<typeof memberViewSchema>

export const memberListSchema = z.object({
  members: z.array(memberViewSchema),
})
export type MemberList = z.infer<typeof memberListSchema>
