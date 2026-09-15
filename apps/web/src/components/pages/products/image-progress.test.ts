import { describe, expect, it } from 'vitest'

import {
  PROFILE_IMAGE_STALE_MS, PROFILE_IMAGE_TAU_MS,
  resolveProfileImageProgress, splitElapsed,
} from './image-progress'

const START = '2026-09-15T03:00:00.000Z'
const START_MS = Date.parse(START)

/** 把「开始之后过了 n 毫秒」写得像话一点。 */
function at(elapsedMs: number): number {
  return START_MS + elapsedMs
}

describe('resolveProfileImageProgress', () => {
  it('没有 startedAt 时不给百分比——不定态好过编一个起点', () => {
    const result = resolveProfileImageProgress(undefined, at(10_000))
    expect(result.percent).toBeUndefined()
    expect(result.elapsedMs).toBeUndefined()
    expect(result.stale).toBe(false)
  })

  it('startedAt 解析不出时间时同样退回不定态，而不是当成 1970 年', () => {
    const result = resolveProfileImageProgress('不是时间', at(10_000))
    expect(result.percent).toBeUndefined()
    // 关键在于不能算出一个巨大的 elapsed，那会直接判成 stale。
    expect(result.stale).toBe(false)
  })

  it('刚开始时环是空的', () => {
    expect(resolveProfileImageProgress(START, at(0)).percent).toBe(0)
  })

  it('过了一个时间常数正好走一半跑道', () => {
    const { percent } = resolveProfileImageProgress(START, at(PROFILE_IMAGE_TAU_MS))
    // 跑道是 0 → 99，t = τ 时 t/(t+τ) = 0.5。
    expect(percent).toBeCloseTo(49.5, 5)
  })

  it('严格单调递增：连续两百拍里每一拍都比上一拍大', () => {
    let previous = -1
    for (let tick = 0; tick <= 200; tick += 1) {
      const { percent } = resolveProfileImageProgress(START, at(tick * 400))
      expect(percent).toBeDefined()
      expect(percent!).toBeGreaterThan(previous)
      previous = percent!
    }
  })

  it('永远够不到满环——满环只能由 READY 这个真实事件给出', () => {
    // 一小时还在生成已经极不正常，但即便如此环也不能宣称完成。
    // 注意这里必须绕开 stale（它会直接钉在硬顶），所以取刚好差一毫秒的时刻。
    const { percent } = resolveProfileImageProgress(START, at(PROFILE_IMAGE_STALE_MS - 1))
    expect(percent).toBeLessThan(99)
    expect(percent).toBeGreaterThan(95)
  })

  it('实测耗时区间里环走到七八成——留得出「最后一段」的余地', () => {
    // 第三轮真机实测出图约 14 秒，重试那次 20–30 秒。
    expect(resolveProfileImageProgress(START, at(14_000)).percent).toBeCloseTo(69.3, 1)
    expect(resolveProfileImageProgress(START, at(25_000)).percent).toBeCloseTo(79.8, 1)
  })

  it('超过合理时长后判为 stale 并停在硬顶，不再继续爬', () => {
    const justStale = resolveProfileImageProgress(START, at(PROFILE_IMAGE_STALE_MS))
    const muchLater = resolveProfileImageProgress(START, at(PROFILE_IMAGE_STALE_MS * 10))
    expect(justStale.stale).toBe(true)
    expect(muchLater.stale).toBe(true)
    // 继续爬等于继续宣称它在跑。GENERATING 行在进程重启后会永久滞留，
    // 服务端还没有 reaper——前端至少不该跟着一起撒谎。
    expect(justStale.percent).toBe(muchLater.percent)
  })

  it('客户端时钟比服务端快时环不会倒着走', () => {
    // startedAt 在「现在」之后：elapsed 是负数，夹到 0 而不是让环退到负值。
    const { percent, elapsedMs } = resolveProfileImageProgress(START, at(-30_000))
    expect(elapsedMs).toBe(0)
    expect(percent).toBe(0)
  })

  it('elapsedMs 报的是真实已等待时长——它才是界面上那个数字的来源', () => {
    expect(resolveProfileImageProgress(START, at(18_400)).elapsedMs).toBe(18_400)
  })
})

describe('splitElapsed', () => {
  it('一分钟以内只有秒', () => {
    expect(splitElapsed(18_400)).toEqual({ minutes: 0, seconds: 18 })
  })

  it('超过一分钟拆成分和秒', () => {
    expect(splitElapsed(150_000)).toEqual({ minutes: 2, seconds: 30 })
  })

  it('向下取整而不是四舍五入：写着 18 秒时至少已经等了 18 秒', () => {
    expect(splitElapsed(18_999)).toEqual({ minutes: 0, seconds: 18 })
  })

  it('负数夹到 0，不会显示「已等待 -1 秒」', () => {
    expect(splitElapsed(-5_000)).toEqual({ minutes: 0, seconds: 0 })
  })
})
