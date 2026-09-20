/**
 * growth-run 的共享类型与上下文构造。
 *
 * 从 growth-run-api.ts 纯搬迁而来：不改变任何类型定义或逻辑，
 * 只是把类型与 createGrowthRunContext 集中到这里，供其余 growth-run/* 模块引用。
 */

import type { ActorResolver } from "../request-actor"
import type { PrismaClient } from "@prisma/client"
import { prisma as defaultPrisma } from "../db"
import type { GrowthRunQuota } from "../growth-run-quota"

/* ============================== 类型 ============================== */

export interface GrowthKnowledge {
  facts: string[]
  advantages: string[]
  benefits: string[]
  roles: string[]
  scenarios: string[]
  limits: string[]
  credibility: string[]
}

export interface GrowthProduct {
  productId?: string
  productName: string
  confidence: number
  summary: string
  knowledge: GrowthKnowledge
}

export type AgentRunStatus = "pending" | "running" | "done" | "failed" | "unavailable"

export type GrowthAgentKey =
  | "xiwei"
  | "guanlan"
  | "lieying"
  | "zhiyin"
  | "zhibi"
  | "shouheng"
  | "feishu"
  | "fupan"

export interface AgentRunState {
  key: GrowthAgentKey
  /** 英文角色 */
  name: string
  /** 中文代号 */
  cnName: string
  status: AgentRunStatus
  /** 该 Agent 产出的结构化 JSON（object） */
  output?: unknown
  /** 1-2 句中文摘要 */
  summary?: string
  error?: string
}

export type RunStatus = "running" | "done" | "failed"

export type AutonomyStopReason =
  | "manual"
  | "max_rounds"
  | "max_budget"
  | "max_contacts"
  | "time_window"
  | "system_error"

export interface AutonomyConfig {
  intervalSeconds: number
  maxRounds: number
  maxBudgetMicros: bigint
  roundBudgetMicros: bigint
  maxContacts: number
  maxDurationSeconds: number
}

export interface GrowthRun {
  id: string
  tenantId: string
  actorId: string
  status: RunStatus
  agents: AgentRunState[]
  startedAt: string
  product: GrowthProduct
  autonomy?: {
    realDataOnly: true
    contactLimit: number
  }
}

export interface GrowthRunEnv {
  OPENAI_API_KEY?: string
  OPENAI_MODEL?: string
  OPENAI_BASE_URL?: string
  /** 真值时把 观澜/猎影/知音 委托给 canonical worker 链（见 growth-run-worker-bridge）。 */
  WORKER_FIND_CUSTOMERS?: string
  /** canonical API 基址，默认 http://127.0.0.1:3355。worker 桥接入队/轮询用。 */
  AIVO_API_BASE_URL?: string
  /** 自主运行每轮的保守预算占用（美元）；用于在供应商账单尚未统一前 fail closed。 */
  GROWTH_RUN_ROUND_BUDGET_USD?: string
}

export interface GrowthRunContext {
  env: GrowthRunEnv
  fetch?: typeof fetch
  now: () => string
  actorResolver: ActorResolver
  quota: GrowthRunQuota
  prisma: PrismaClient
  runs: Map<string, GrowthRun>
  autonomyTimers: Map<string, ReturnType<typeof setTimeout>>
  autonomyCookies: Map<string, string>
  autonomyOperations: Map<string, Promise<void>>
  autonomyInitialization?: Promise<void>
}

export function createGrowthRunContext(input: {
  env?: GrowthRunEnv
  fetch?: typeof fetch
  now?: () => string
  actorResolver: ActorResolver
  quota: GrowthRunQuota
  prisma?: PrismaClient
}): GrowthRunContext {
  return {
    env: input.env ?? {},
    ...(input.fetch ? { fetch: input.fetch } : {}),
    now: input.now ?? (() => new Date().toISOString()),
    actorResolver: input.actorResolver,
    quota: input.quota,
    prisma: input.prisma ?? defaultPrisma,
    runs: new Map<string, GrowthRun>(),
    autonomyTimers: new Map(),
    autonomyCookies: new Map(),
    autonomyOperations: new Map(),
  }
}
