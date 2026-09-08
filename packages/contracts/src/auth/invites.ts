import { z } from 'zod'
import { WORKSPACE_FUNCTION_IDS } from './members.js'

/**
 * 团队邀请（invite）：公司/团队邀请成员加入的共享契约。
 *
 * 安全约定：acceptUrl（含原始邀请 token）只在「创建邀请」的那一次响应里返回一次。
 * 原始 token 从不落库（只存其哈希）、也从不在列表接口里回显 —— 列表只返回
 * invitePendingSchema（不含 acceptUrl）。这样即使列表泄露也拿不到可用的接受链接。
 *
 * 与 members.ts 保持一致：email / displayName / functions 复用同一套 zod 规则，
 * functions 复用同一个 WorkspaceFunctionId 校验（z.enum(WORKSPACE_FUNCTION_IDS)）。
 */

const workspaceFunctionIdSchema = z.enum(WORKSPACE_FUNCTION_IDS)

export const createInviteRequestSchema = z
  .object({
    email: z.string().trim().toLowerCase().email().max(320),
    displayName: z.string().trim().min(1).max(160),
    functions: z.array(workspaceFunctionIdSchema).default([]),
    isAdmin: z.boolean().default(false),
  })
  .strict()
export type CreateInviteRequest = z.infer<typeof createInviteRequestSchema>

export const acceptInviteRequestSchema = z
  .object({
    token: z.string().min(1).max(512),
    password: z.string().min(12).max(256),
  })
  .strict()
export type AcceptInviteRequest = z.infer<typeof acceptInviteRequestSchema>

export const invitePreviewSchema = z.object({
  tenantName: z.string(),
  email: z.string(),
  displayName: z.string(),
  isAdmin: z.boolean(),
  valid: z.boolean(),
})
export type InvitePreview = z.infer<typeof invitePreviewSchema>

export const inviteViewSchema = z.object({
  id: z.string().uuid(),
  email: z.string().email(),
  displayName: z.string().min(1),
  isAdmin: z.boolean(),
  functions: z.array(workspaceFunctionIdSchema),
  expiresAt: z.string().datetime(),
  acceptUrl: z.string(),
})
export type InviteView = z.infer<typeof inviteViewSchema>

/**
 * 列表回显用的待接受邀请：等于 inviteView 去掉 acceptUrl。
 * acceptUrl 只在创建时返回一次，列表里永不返回（见文件顶部安全约定）。
 */
export const invitePendingSchema = z.object({
  id: z.string().uuid(),
  email: z.string().email(),
  displayName: z.string().min(1),
  isAdmin: z.boolean(),
  functions: z.array(workspaceFunctionIdSchema),
  expiresAt: z.string().datetime(),
})
export type InvitePending = z.infer<typeof invitePendingSchema>

export const inviteListSchema = z.object({
  invites: z.array(invitePendingSchema),
})
export type InviteList = z.infer<typeof inviteListSchema>
