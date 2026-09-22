import { describe, expect, it } from 'vitest'
import {
  SIGNING_WINDOW_SECONDS,
  signingWindowStart,
  windowCompensatedExpiry,
} from './signing-window.js'

/**
 * 这组用例守的是"列表页每次切回来都把所有图重下一遍"那个问题的根治手段。
 *
 * SigV4 把签发时刻写进 X-Amz-Date 并据此推导签名，所以每签一次就是一个新 URL；
 * 而浏览器按完整 URL 做缓存键，URL 一变就是全新资源。把签发时刻对齐到固定窗口之后，
 * 同一窗口内为同一对象签出的地址逐字节相同，浏览器才可能命中自己的缓存。
 */
describe('预签名地址的签发时刻对齐', () => {
  const windowMs = SIGNING_WINDOW_SECONDS * 1000

  it('同一窗口内的任意时刻都取整到同一个起点', () => {
    const start = new Date('2026-09-22T10:00:00.000Z')
    const middle = new Date('2026-09-22T10:04:59.999Z')
    const end = new Date(start.getTime() + windowMs - 1)

    // 三个不同的调用时刻 → 同一个 signingDate → 同一个 X-Amz-Date → 同一个 URL。
    expect(signingWindowStart(start).toISOString()).toBe(start.toISOString())
    expect(signingWindowStart(middle).toISOString()).toBe(start.toISOString())
    expect(signingWindowStart(end).toISOString()).toBe(start.toISOString())
  })

  it('跨过窗口边界才换一个起点', () => {
    const start = new Date('2026-09-22T10:00:00.000Z')
    const nextWindow = new Date(start.getTime() + windowMs)
    expect(signingWindowStart(nextWindow).toISOString()).not.toBe(signingWindowStart(start).toISOString())
  })

  it('按 UTC 绝对时间取整，多实例各自计算也落在同一窗口', () => {
    // 若按"进程启动以来的相对时间"取整，负载均衡到不同实例就会签出不同的地址，
    // 缓存命中率直接退回原点。
    const instanceA = signingWindowStart(new Date('2026-09-22T10:03:11.123Z'))
    const instanceB = signingWindowStart(new Date('2026-09-22T10:07:52.987Z'))
    expect(instanceB.toISOString()).toBe(instanceA.toISOString())
    expect(instanceA.getTime() % windowMs).toBe(0)
  })

  it('有效期补偿一个窗口——窗口末尾签发也不会拿到快过期的地址', () => {
    // 这是对齐带来的真实风险：取整把签发时刻往前挪了最多一个窗口，
    // 若沿用原有效期，在窗口末尾签出的地址可能只剩几秒可用。
    const requested = 600
    const compensated = windowCompensatedExpiry(requested)

    // 最坏情况：在窗口的最后一刻签发。
    const now = new Date('2026-09-22T10:09:59.000Z')
    const signedAt = signingWindowStart(now)
    const expiresAt = signedAt.getTime() + compensated * 1000
    const remainingSeconds = (expiresAt - now.getTime()) / 1000

    // 无论在窗口哪个位置签发，到手的地址都不短于调用方要求的时长。
    expect(remainingSeconds).toBeGreaterThanOrEqual(requested)
  })

  it('补偿后的最长寿命是"原值 + 一个窗口"，不会无限拉长', () => {
    // 可缓存性是有代价的，但这个代价必须是有界且可预期的。
    expect(windowCompensatedExpiry(600)).toBe(600 + SIGNING_WINDOW_SECONDS)
  })
})
