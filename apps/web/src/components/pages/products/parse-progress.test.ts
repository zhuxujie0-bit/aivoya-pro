import { describe, expect, it } from 'vitest'

import {
  crawlTo,
  displayPercent,
  PARSE_ONLY_SPAN,
  PROGRESS_TICK_MS,
  resolveParseTarget,
  resolveQueueTarget,
  UPLOAD_PIPELINE_PARSE_SPAN,
} from './parse-progress'

describe('进度单调不减：完整链路 + 上传→解析交接不倒退', () => {
  it('drives a full uploading → attaching → parsing → done timeline without any decrease', () => {
    let current = 0
    const values: number[] = [current]

    function arriveAnchor(target: number) {
      current = Math.max(current, target)
      values.push(current)
    }

    function trickle(base: number, ceiling: number, tauMs: number) {
      for (const elapsedMs of [PROGRESS_TICK_MS, PROGRESS_TICK_MS * 2, PROGRESS_TICK_MS * 3]) {
        const crawled = crawlTo({ base, ceiling, tauMs, elapsedMs })
        current = Math.max(current, crawled)
        values.push(current)
      }
    }

    // 上传：字节 0 -> 100
    for (const bytes of [0, 20, 50, 80, 100]) {
      const t = resolveQueueTarget({ stage: 'uploading', progress: bytes })
      arriveAnchor(t.target)
      trickle(t.target, t.ceiling, t.tauMs)
    }

    const afterUpload = current

    // 归属
    const attach = resolveQueueTarget({ stage: 'attaching', progress: 0 })
    arriveAnchor(attach.target)
    trickle(attach.target, attach.ceiling, attach.tauMs)

    // 解析：0 -> 5 -> 25 -> 75 -> 95
    for (const p of [0, 5, 25, 75, 95]) {
      const t = resolveQueueTarget({ stage: 'parsing', progress: p })
      arriveAnchor(t.target)
      trickle(t.target, t.ceiling, t.tauMs)
    }

    // 交接点不倒退的关键断言：这正是原来的 bug——上传结束（约 20%）切到解析开始
    // （server progress = 0）时条会跳回 0。现在解析跑道的起点（24）本身就在
    // 上传结束值之上，所以目标值不会低于上传阶段已经到达的位置。
    const parseStart = resolveQueueTarget({ stage: 'parsing', progress: 0 })
    expect(parseStart.target).toBeGreaterThanOrEqual(afterUpload)
    expect(parseStart.target).toBe(UPLOAD_PIPELINE_PARSE_SPAN.start)

    // 完成
    const done = resolveQueueTarget({ stage: 'done', progress: 100 })
    arriveAnchor(done.target)

    for (let i = 1; i < values.length; i += 1) {
      expect(values[i]).toBeGreaterThanOrEqual(values[i - 1])
    }
    expect(values[values.length - 1]).toBe(100)
  })
})

describe('单调性在服务端回退时也成立', () => {
  it('resolveQueueTarget 的原始 target 可以回退，但 Math.max 守卫下的显示值不能', () => {
    const at75 = resolveQueueTarget({ stage: 'parsing', progress: 75 })
    const at25 = resolveQueueTarget({ stage: 'parsing', progress: 25 })

    // 服务端真的回退了（比如读到了一份过期的任务列表快照）。
    expect(at25.target).toBeLessThan(at75.target)

    // 但调用方显示的是 Math.max(上一次, 这一次)，所以显示值不会跟着回退。
    const displayedAfter75 = at75.target
    const displayedAfter25 = Math.max(displayedAfter75, at25.target)
    expect(displayedAfter25).toBe(displayedAfter75)
  })
})

describe('crawlTo 严格单调、严格够不到上限（闭式解，不再逐拍累加）', () => {
  const servers = [0, 5, 25, 75, 95]
  const elapsedSamples = [1, 1_000, 15_000, 60_000, 720_000, 3_600_000]

  for (const server of servers) {
    it(`server=${server} 段：在 elapsedMs 上严格单调递增，且对任意有限 elapsedMs 严格小于 ceiling`, () => {
      const { target, ceiling, tauMs } = resolveParseTarget(server, undefined)
      let previous = target
      for (const elapsedMs of elapsedSamples) {
        const value = crawlTo({ base: target, ceiling, tauMs, elapsedMs })
        expect(value).toBeGreaterThan(previous)
        expect(value).toBeLessThan(ceiling)
        previous = value
      }
      // 连一个荒谬大的 elapsedMs（约 11.5 天）也严格够不到 ceiling——这是闭式解
      // `t/(t+τ) < 1` 恒成立的解析性质，不再是靠 clamp/封顶维持的近似保证。
      expect(crawlTo({ base: target, ceiling, tauMs, elapsedMs: 1_000_000_000 })).toBeLessThan(ceiling)
    })
  }
})

describe('双峰耗时自适应：闭式解让 12 分钟任务后期仍然可测地在动', () => {
  it('server=25（内容分段，画册 10-12 分钟落在这一段）：700s 到 720s 之间严格前进', () => {
    const { target, ceiling, tauMs } = resolveParseTarget(25, undefined)
    const at700 = crawlTo({ base: target, ceiling, tauMs, elapsedMs: 700_000 })
    const at720 = crawlTo({ base: target, ceiling, tauMs, elapsedMs: 720_000 })
    expect(at720).toBeGreaterThan(at700)
    expect(at720).toBeLessThan(ceiling)
  })

  it('server=95（"一来就停在 95%" 的尾巴段）：700s 到 720s 之间同样严格前进', () => {
    const { target, ceiling, tauMs } = resolveParseTarget(95, undefined)
    const at700 = crawlTo({ base: target, ceiling, tauMs, elapsedMs: 700_000 })
    const at720 = crawlTo({ base: target, ceiling, tauMs, elapsedMs: 720_000 })
    expect(at720).toBeGreaterThan(at700)
    expect(at720).toBeLessThan(ceiling)
  })

  it('15 秒任务：server=25 段在 15s 内已经明显推进（收窄了超过 30% 的初始差距）', () => {
    const { target, ceiling, tauMs } = resolveParseTarget(25, undefined)
    const value = crawlTo({ base: target, ceiling, tauMs, elapsedMs: 15_000 })
    const closedFraction = (value - target) / (ceiling - target)
    expect(closedFraction).toBeGreaterThan(0.3)
  })

  it('15 秒任务和 12 分钟任务用的是同一组常数——没有按时长探测切换公式', () => {
    const { target, ceiling, tauMs } = resolveParseTarget(25, undefined)
    // 同一个 base/ceiling/tauMs，只是 elapsedMs 不同：crawlTo 本身没有任何分支
    // 根据"这是短任务还是长任务"改变行为，短/长两种情形只是同一条曲线上的两个点。
    const short = crawlTo({ base: target, ceiling, tauMs, elapsedMs: 15_000 })
    const long = crawlTo({ base: target, ceiling, tauMs, elapsedMs: 720_000 })
    expect(short).toBeGreaterThan(target)
    expect(short).toBeLessThan(long)
    expect(long).toBeLessThan(ceiling)
  })
})

describe('crawlTo 退化输入', () => {
  it('elapsedMs <= 0 时返回 base（不前进，也不倒退）', () => {
    expect(crawlTo({ base: 10, ceiling: 50, tauMs: 5_000, elapsedMs: 0 })).toBe(10)
    expect(crawlTo({ base: 10, ceiling: 50, tauMs: 5_000, elapsedMs: -100 })).toBe(10)
  })

  it('ceiling <= base 时返回 base', () => {
    expect(crawlTo({ base: 50, ceiling: 50, tauMs: 5_000, elapsedMs: 10_000 })).toBe(50)
    expect(crawlTo({ base: 50, ceiling: 30, tauMs: 5_000, elapsedMs: 10_000 })).toBe(50)
  })

  it('tauMs <= 0 时直接跳到 ceiling', () => {
    expect(crawlTo({ base: 10, ceiling: 50, tauMs: 0, elapsedMs: 1_000 })).toBe(50)
    expect(crawlTo({ base: 10, ceiling: 50, tauMs: -5, elapsedMs: 1_000 })).toBe(50)
  })
})

describe('只有完成事件才到 100%', () => {
  it('resolveQueueTarget({ stage: "done" }) 给出 mode: complete 且 target === 100', () => {
    const done = resolveQueueTarget({ stage: 'done', progress: 100 })
    expect(done.mode).toBe('complete')
    expect(done.target).toBe(100)
  })

  it('非 done 阶段（包括 server progress=100 的 parsing）target/ceiling 都 <= 99', () => {
    const cases = [
      { stage: 'uploading', progress: 100 },
      { stage: 'creating', progress: 0 },
      { stage: 'attaching', progress: 0 },
      { stage: 'parsing', progress: 100 },
    ] as const
    for (const item of cases) {
      const result = resolveQueueTarget(item)
      expect(result.target).toBeLessThanOrEqual(99)
      expect(result.ceiling).toBeLessThanOrEqual(99)
    }
  })

  it('无论 elapsedMs 多大，非完成态都到不了 100', () => {
    const parsingAt100 = resolveQueueTarget({ stage: 'parsing', progress: 100 })
    const value = crawlTo({
      base: parsingAt100.target,
      ceiling: parsingAt100.ceiling,
      tauMs: parsingAt100.tauMs,
      elapsedMs: 1_000_000_000,
    })
    expect(value).toBeLessThan(100)
  })

  describe('displayPercent', () => {
    it('floor 而不是 round：99.99 -> 99', () => {
      expect(displayPercent(99.99)).toBe(99)
    })

    it('只有精确到 100 才显示 100', () => {
      expect(displayPercent(100)).toBe(100)
      expect(displayPercent(99.999999)).toBe(99)
    })
  })
})

describe('失败时停住', () => {
  it('resolveQueueTarget({ stage: "failed" }) 返回 frozen，且 ceiling <= target', () => {
    const result = resolveQueueTarget({ stage: 'failed', progress: 50 })
    expect(result.mode).toBe('frozen')
    expect(result.ceiling).toBeLessThanOrEqual(result.target)
  })

  it('frozen 的 ceiling <= target 让 crawlTo 变成 no-op', () => {
    const frozen = resolveQueueTarget({ stage: 'failed', progress: 50 })
    const value = crawlTo({
      base: frozen.target,
      ceiling: frozen.ceiling,
      tauMs: frozen.tauMs,
      elapsedMs: 5_000,
    })
    expect(value).toBe(frozen.target)
  })

  it('不会把调用方保留的「失败前最后一次显示值」拉回 0', () => {
    const frozen = resolveQueueTarget({ stage: 'failed', progress: 50 })
    const keptCurrent = 45 // 调用方在失败前保留的上一次显示值
    const value = crawlTo({
      base: keptCurrent,
      ceiling: frozen.ceiling,
      tauMs: frozen.tauMs,
      elapsedMs: 5_000,
    })
    expect(value).toBe(keptCurrent)
  })
})

describe('resolveParseTarget: imageProgress 用真实数据插值', () => {
  const total = 69

  it('target 随 completed 单调增长', () => {
    let previous = -Infinity
    for (let completed = 0; completed <= total; completed += 1) {
      const { target } = resolveParseTarget(25, { completed, total })
      expect(target).toBeGreaterThanOrEqual(previous)
      previous = target
    }
  })

  it('completed=n 的 ceiling 约等于 completed=n+1 的 target：爬不过下一张真实图片', () => {
    for (let completed = 0; completed < total; completed += 1) {
      const current = resolveParseTarget(25, { completed, total })
      const next = resolveParseTarget(25, { completed: completed + 1, total })
      expect(current.ceiling).toBeCloseTo(next.target, 6)
    }
  })

  it('completed === total 时到达图片循环段终点，且不超过 server=75 锚点对应的值', () => {
    const atEnd = resolveParseTarget(25, { completed: total, total })
    const anchor75 = resolveParseTarget(75, undefined)
    expect(atEnd.target).toBeCloseTo(anchor75.target, 6)
  })

  it('total: 0 时回退到普通锚点表，不抛异常', () => {
    expect(() => resolveParseTarget(25, { completed: 0, total: 0 })).not.toThrow()
    const fallback = resolveParseTarget(25, { completed: 0, total: 0 })
    expect(fallback).toEqual(resolveParseTarget(25, undefined))
  })

  it('缺少 imageProgress 时落到普通锚点表（server=25 -> target≈37.68, ceiling≈77.96）', () => {
    const result = resolveParseTarget(25, undefined)
    expect(result.target).toBeCloseTo(37.68, 5)
    expect(result.ceiling).toBeCloseTo(77.96, 5)
  })
})

describe('锚点权重不是后端数字本身', () => {
  it('server=95 的显示值明显低于 95（"一来就停在95%"的修复点）', () => {
    const { target } = resolveParseTarget(95, undefined)
    expect(target).toBeLessThan(95)
  })

  it('server=75 的显示值明显高于 server=25 的显示值', () => {
    const at25 = resolveParseTarget(25, undefined)
    const at75 = resolveParseTarget(75, undefined)
    expect(at75.target).toBeGreaterThan(at25.target)
  })

  it('span 端点：server=0 落在跑道起点，server=100 被压在 span.end-1 但仍 active', () => {
    const start = resolveParseTarget(0, undefined, UPLOAD_PIPELINE_PARSE_SPAN)
    expect(start.target).toBe(UPLOAD_PIPELINE_PARSE_SPAN.start)

    const end = resolveParseTarget(100, undefined, UPLOAD_PIPELINE_PARSE_SPAN)
    expect(end.target).toBe(UPLOAD_PIPELINE_PARSE_SPAN.end - 1)
    expect(end.mode).toBe('active')
  })
})

describe('两条刻度互相一致', () => {
  it('PARSE_ONLY_SPAN 从 0 开始', () => {
    expect(PARSE_ONLY_SPAN.start).toBe(0)
  })

  it('PARSE_ONLY_SPAN 与 UPLOAD_PIPELINE_PARSE_SPAN 上锚点的相对顺序一致', () => {
    const servers = [0, 5, 25, 75, 95, 100]
    const uploadValues = servers.map((s) => resolveParseTarget(s, undefined, UPLOAD_PIPELINE_PARSE_SPAN).target)
    const parseOnlyValues = servers.map((s) => resolveParseTarget(s, undefined, PARSE_ONLY_SPAN).target)

    for (let i = 1; i < servers.length; i += 1) {
      expect(uploadValues[i]).toBeGreaterThanOrEqual(uploadValues[i - 1])
      expect(parseOnlyValues[i]).toBeGreaterThanOrEqual(parseOnlyValues[i - 1])
    }
  })
})
