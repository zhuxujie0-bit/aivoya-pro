import { QuotaExceededError, reserveCredit } from "./quota-gate"
import type { ActorResolver } from "./request-actor"

/**
 * 数字人形象训练网关（web 运行时 → canonical 额度库）。
 *
 *   POST /api/v1/digital-humans/train
 *     - 解析会话 actor（tenantId + userId），未登录 → 401；
 *     - reserveCredit('digital_human.avatars', 1)：桶存在且用尽 → 402 QUOTA_EXCEEDED；
 *       未开通该额度或未配置 canonical → 放行（fail-open，见 quota-gate）；
 *     - 记录训练申请（此处无真实 HeyGen 训练流水线，仅服务端日志）后 commit；
 *     - 任意后续失败 → release，退回预留额度。
 *
 * 形状对齐其它受控运行时（media / linkedin / desktop-lead-sync）：construct 时注入 actorResolver，
 * handle(request) 返回 Response。额度库地址由 quota-gate 自行从 CANONICAL_DATABASE_URL 读取。
 */

export function isDigitalHumanApiPath(pathname: string): boolean {
  return pathname === "/api/v1/digital-humans/train"
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8" },
  })
}

export interface DigitalHumanRuntimeOptions {
  actorResolver: ActorResolver
  log?: (message: string) => void
}

export function createDigitalHumanRuntime(options: DigitalHumanRuntimeOptions) {
  const log = options.log ?? ((message: string) => console.info(message))
  return {
    async handle(request: Request): Promise<Response> {
      if (request.method !== "POST") return json({ ok: false, error: "Use POST." }, 405)

      let actor: { tenantId: string; userId: string }
      try {
        actor = await options.actorResolver.resolve(request)
      } catch {
        return json(
          { ok: false, error: { code: "unauthorized", message: "请先登录。" } },
          401,
        )
      }

      let reservation: Awaited<ReturnType<typeof reserveCredit>>
      try {
        reservation = await reserveCredit({
          tenantId: actor.tenantId,
          actorId: actor.userId,
          entitlementKey: "digital_human.avatars",
          amount: 1,
        })
      } catch (error) {
        if (error instanceof QuotaExceededError) {
          return json(
            {
              ok: false,
              error: {
                code: "QUOTA_EXCEEDED",
                message: "数字人形象额度不足，请购买额度或升级套餐",
              },
            },
            402,
          )
        }
        throw error
      }

      try {
        // 无真实 HeyGen 训练流水线：此处仅服务端记录申请，占位后续接入。
        log(`[digital-human] train requested tenant=${actor.tenantId} actor=${actor.userId}`)
        await reservation.commit()
      } catch (error) {
        await reservation.release()
        throw error
      }

      return json({ ok: true }, 201)
    },
  }
}
