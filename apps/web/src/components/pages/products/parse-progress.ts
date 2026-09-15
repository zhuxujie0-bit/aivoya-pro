/**
 * 上传 → 解析这条链路的进度平滑。
 *
 * ## 为什么需要这一层
 *
 * 后端只在**离散节点**上报进度：`product.prepare-evidence.v2` 这个任务全程只调用
 * `reportProgress(5) / (25) / (75) / (95)` 四次，加上受理时的 0 和成功时的 100。
 * 节点之间界面完全没有信号，于是进度条是死的——用户看到的是跳变，不是流动。
 * 更糟的是那几个数字不是按时间分布的：25 → 75 这一段是逐张图片送视觉模型，画册类
 * 资料能跑十几分钟；95 之后还要落库 + 抽取知识点（又一次模型调用），所以
 * 「一来就停在 95%」——剩下 5% 其实还有几十秒的活。
 *
 * ## 采用的方案：锚点 + trickle（NProgress 的模型，自己实现）
 *
 * NProgress 那套「真实事件设锚点、锚点之间自动小步爬行」是这个问题的通行解法
 * （GitHub / YouTube / Medium 都是这个手感）。这里照它的五条规则实现，但不引它的包：
 * 它 2017 年后就停止维护了，而且我们要的是卡片内嵌的条，不是页面顶部的细线。
 *
 *  1. **锚点用真实事件**，权重按**实测耗时**分配而不是按后端报的数字本身。
 *     所以 server 95 只映射到显示 88——把 12 个点的跑道留给它后面那段没有信号的尾巴。
 *  2. **锚点之间自动爬行**，让条永远不像卡死。
 *  3. **爬行上限永远是「下一个真实事件的值」**，于是真实数据到达时只会向前跳。
 *  4. **越接近上限越慢**：步长正比于剩余距离（指数逼近）。
 *  5. **只有真实完成事件才到 100%**：自动爬行的天花板被钉在 `span.end - 1`。
 *
 * 铁律是**进度条绝不倒退**。所有对外的值都取 `Math.max(上一次, 这一次)`，
 * 并且失败时冻结而不是归零。
 *
 * ## 双峰耗时怎么自适应
 *
 * 这个项目的解析耗时是双峰的：规格单类 15–31 秒，画册类 10–12 分钟，差 30 倍，
 * 而在跑完之前没人知道手上这份是哪一种。固定速率的 trickle 两头都不对——15 秒的
 * 任务爬得像卡住，12 分钟的任务早早顶到天花板然后一动不动。三件事合起来解决它：
 *
 * - **爬行按已用时长的双曲函数算**：`value = base + 跑道 × t/(t+τ)`，见 `crawlTo`。
 *   进度大致随时间的**对数**推进，所以同一组常数在 15 秒和 12 分钟上都成立，
 *   不需要先判断这份资料属于哪一峰。
 * - **闭式解而不是逐拍累加**，于是「严格递增、永远够不到上限」是式子本身的性质，
 *   不会因为浮点累积在几十拍之后塌到上限上、然后彻底不动。
 * - **有真实子进度时就不猜**：图片循环阶段后端会报 `imageProgress {completed,total}`，
 *   那是真数据，直接用它插值，trickle 的上限收窄到「下一张图」而不是整段。
 *   画册那 10–12 分钟正好全落在这一段里，所以最长的那一峰其实有真实信号可用。
 */

/** 解析任务列表/队列行共用的图片子进度形状。 */
export interface ImageProgress {
  readonly completed: number
  readonly total: number
}

/** 显示刻度上的一个区间，进度值就在这个区间里走。 */
export interface ProgressSpan {
  readonly start: number
  readonly end: number
}

export type ProgressMode =
  /** 还在跑：锚点 + 自动爬行。 */
  | 'active'
  /** 真实完成事件到了：精确 100。 */
  | 'complete'
  /** 失败：停在当前值，不再爬也不归零。 */
  | 'frozen'

export interface ProgressTarget {
  /** 真实事件锚定的目标值（显示刻度 0-100）。 */
  readonly target: number
  /** 自动爬行的上限 = 下一个真实事件的值，永远够不到。 */
  readonly ceiling: number
  /** 这一段的名义时间常数（ms），会再按已用时长放大。 */
  readonly tauMs: number
  readonly mode: ProgressMode
}

/** 每 400ms 推进一次：配合等长的 CSS transition 就是连续运动，而 React 每秒只重渲染 2.5 次。 */
export const PROGRESS_TICK_MS = 400

/** 上传阶段占显示刻度的 0 – 20：这一段有真实的字节进度，不需要猜。 */
const UPLOAD_SPAN_END = 20
/** 「正在归属到产品」这一步只有一次 API 往返，给它一个小锚点即可。 */
const ATTACH_ANCHOR = 22
/** 解析占剩下的 24 – 100：它在两种资料上都是耗时的绝对大头。 */
export const UPLOAD_PIPELINE_PARSE_SPAN: ProgressSpan = { start: 24, end: 100 }
/** 产品详情页的资料行里没有上传阶段，整条刻度都是解析。 */
export const PARSE_ONLY_SPAN: ProgressSpan = { start: 0, end: 100 }

/**
 * 上传阶段允许 trickle 走在真实字节进度前面的余量（显示刻度）。
 * 字节进度本身就是密集的真实信号，trickle 在这里只负责盖住「网络卡了一下」
 * 的空窗，所以只给两个点——绝不能让它跑到真实值前面去。
 */
const UPLOAD_TRICKLE_HEADROOM = 2

interface ParseAnchor {
  /** 后端 `reportProgress` 实际调用的那个数字。 */
  readonly server: number
  /** 它在解析跑道上的位置（0-1），**按实测耗时分配**而不是等分。 */
  readonly fraction: number
  /**
   * 从这个锚点出发、到下一个锚点之前的时间常数：过了 τ 就爬完这一段跑道的一半，
   * 10τ 走 91%，50τ 走 98%。取值参照这一段的实测典型耗时。
   */
  readonly tauMs: number
}

/**
 * 锚点表。`fraction` 不等于 `server / 100`——这正是要点。
 *
 * | server | 后端在干什么                      | fraction | 为什么是这个值 |
 * |--------|----------------------------------|----------|---------------|
 * | 0      | 已受理，排在队列里                 | 0.00     | 上传已经做完，起点不该再退回 0 |
 * | 5      | 领到任务，正在取对象存储里的文件    | 0.08     | 通常一两秒 |
 * | 25     | 文件读完，开始抽取正文 / 逐张读图   | 0.18     | **画册的 10–12 分钟全在这一段之后** |
 * | 75     | 多模态读完，开始组装证据           | 0.71     | 给上面那段留了 53 个点的跑道 |
 * | 95     | 证据建好，落库 + 抽取知识点         | 0.84     | 后端到此为止，但还有几十秒的模型调用，所以只给 0.84 |
 * | 100    | SUCCEEDED                        | 1.00     | 只有这个真实事件能到 100 |
 *
 * 后端目前只会报表里这几个值；落在中间的值按线性插值处理，这样将来后端多加一个
 * 上报点也不会让条卡在旧锚点上。
 */
const PARSE_ANCHORS: readonly ParseAnchor[] = [
  { server: 0, fraction: 0, tauMs: 3_000 },
  { server: 5, fraction: 0.08, tauMs: 3_000 },
  // 这一段两头差距最大：规格单十来秒走完，画册要十几分钟。τ 取 25 秒，于是
  // 规格单那十几秒已经明显在动，画册跑到第 12 分钟时还剩 3% 的跑道没走完。
  { server: 25, fraction: 0.18, tauMs: 25_000 },
  { server: 75, fraction: 0.71, tauMs: 8_000 },
  // 后端到 95 就不再上报了，但后面还有落库 + 抽取知识点（又一次模型调用）。
  // τ 取 40 秒，让这最后 11 个点的跑道够它走上好几分钟。
  { server: 95, fraction: 0.84, tauMs: 40_000 },
  { server: 100, fraction: 1, tauMs: 0 },
]

/** 图片循环这一段的起止 fraction，`imageProgress` 就在它们之间插值。 */
const IMAGE_LOOP_START_FRACTION = 0.18
const IMAGE_LOOP_END_FRACTION = 0.71
/**
 * 一张图的名义时间常数。实测画册 69 张图约 11 分钟 ≈ 10s/张，取 12s 略偏保守：
 * 宁可让 trickle 慢一点、被真实事件往前推，也不要它先顶到下一张图的位置再等。
 */
const IMAGE_STEP_TAU_MS = 12_000

/** 自动爬行永远够不到的硬顶：跑道终点前一格。 */
function trickleCeiling(span: ProgressSpan): number {
  return span.end - 1
}

function project(fraction: number, span: ProgressSpan): number {
  return span.start + fraction * (span.end - span.start)
}

function clamp(value: number, low: number, high: number): number {
  return Math.min(Math.max(value, low), high)
}

/** 后端上报值 → 解析跑道上的 fraction + 这一段的时间常数（锚点之间线性插值）。 */
function parseAnchorAt(serverProgress: number): { fraction: number; nextFraction: number; tauMs: number } {
  const value = clamp(serverProgress, 0, 100)
  for (let index = 0; index < PARSE_ANCHORS.length - 1; index += 1) {
    const current = PARSE_ANCHORS[index]!
    const next = PARSE_ANCHORS[index + 1]!
    if (value >= current.server && value < next.server) {
      const ratio = (value - current.server) / (next.server - current.server)
      return {
        fraction: current.fraction + ratio * (next.fraction - current.fraction),
        nextFraction: next.fraction,
        tauMs: current.tauMs,
      }
    }
  }
  const last = PARSE_ANCHORS[PARSE_ANCHORS.length - 1]!
  return { fraction: last.fraction, nextFraction: last.fraction, tauMs: last.tauMs }
}

/**
 * 解析中的目标与上限。
 *
 * `mode` 永远是 `active`：**后端报 100 也不代表完成**——只有任务状态变成 SUCCEEDED
 * 才算，那由调用方判定。所以这里把目标硬性压在 `span.end - 1` 以下。
 */
export function resolveParseTarget(
  serverProgress: number,
  imageProgress: ImageProgress | undefined,
  span: ProgressSpan = UPLOAD_PIPELINE_PARSE_SPAN,
): ProgressTarget {
  const cap = trickleCeiling(span)
  const images = usableImageProgress(serverProgress, imageProgress)
  if (images) {
    // 有真实的逐张进度就不猜：目标钉在「已读完的张数」，上限只放到「下一张」，
    // 于是 trickle 绝不可能跑到下一个真实事件前面去。
    const perImage = (IMAGE_LOOP_END_FRACTION - IMAGE_LOOP_START_FRACTION) / images.total
    const done = IMAGE_LOOP_START_FRACTION + images.completed * perImage
    const next = Math.min(done + perImage, IMAGE_LOOP_END_FRACTION)
    return {
      target: Math.min(project(done, span), cap),
      ceiling: Math.min(project(next, span), cap),
      tauMs: IMAGE_STEP_TAU_MS,
      mode: 'active',
    }
  }
  const anchor = parseAnchorAt(serverProgress)
  return {
    target: Math.min(project(anchor.fraction, span), cap),
    ceiling: Math.min(project(anchor.nextFraction, span), cap),
    tauMs: anchor.tauMs,
    mode: 'active',
  }
}

function usableImageProgress(
  serverProgress: number,
  imageProgress: ImageProgress | undefined,
): ImageProgress | undefined {
  if (!imageProgress) return undefined
  const { completed, total } = imageProgress
  if (!Number.isFinite(completed) || !Number.isFinite(total) || total <= 0) return undefined
  // 后端在 75 / 95 也会带上 imageProgress（此时图已经读完），那两个点交给锚点表，
  // 免得已经走到组装阶段的条又被拉回图片循环那一段。
  if (serverProgress > 25) return undefined
  return { completed: clamp(completed, 0, total), total }
}

/** 上传链路每一行队列的目标：上传 / 归属 / 解析 / 完成 / 失败。 */
export function resolveQueueTarget(item: {
  readonly stage: 'uploading' | 'creating' | 'attaching' | 'parsing' | 'done' | 'failed'
  /** 上传阶段是浏览器侧的字节百分比；解析阶段是后端上报值。都是 0-100。 */
  readonly progress: number
  readonly imageProgress?: ImageProgress
}): ProgressTarget {
  if (item.stage === 'done') return { target: 100, ceiling: 100, tauMs: 0, mode: 'complete' }
  // 失败时冻结在当前值。归零是另一种形式的倒退，而且它抹掉了「已经走到哪一步」
  // 这个唯一有用的信息——诊断信息里没有它，用户也说不清失败发生在哪。
  if (item.stage === 'failed') return { target: 0, ceiling: 0, tauMs: 0, mode: 'frozen' }
  if (item.stage === 'uploading') {
    const bytes = clamp(item.progress, 0, 100) / 100
    const target = bytes * UPLOAD_SPAN_END
    return {
      target,
      ceiling: Math.min(target + UPLOAD_TRICKLE_HEADROOM, ATTACH_ANCHOR),
      tauMs: 6_000,
      mode: 'active',
    }
  }
  if (item.stage === 'creating' || item.stage === 'attaching') {
    return { target: ATTACH_ANCHOR, ceiling: UPLOAD_PIPELINE_PARSE_SPAN.start, tauMs: 3_000, mode: 'active' }
  }
  return resolveParseTarget(item.progress, item.imageProgress, UPLOAD_PIPELINE_PARSE_SPAN)
}

export interface CrawlInput {
  /** 本段开始时的值——上一个真实事件把条推到的位置。 */
  readonly base: number
  /** 本段的上限 = 下一个真实事件的值。 */
  readonly ceiling: number
  /** 本段的时间常数：过了 τ 就走完这一段跑道的一半。 */
  readonly tauMs: number
  /** 本段（上一个真实事件之后）已经过去多久。 */
  readonly elapsedMs: number
}

/**
 * 本段爬行到的位置。**按本段已用时长直接算出来，不是一拍一拍累加的。**
 *
 *     value(t) = base + (ceiling − base) × t / (t + τ)
 *
 * 为什么是这个式子（而不是逐拍的指数步进）：
 *
 * - **闭式解，没有浮点累积。** 逐拍累加的写法只要带一个「单拍最多吃掉剩余距离的
 *   若干成」的封顶，剩余距离就会按几何级数塌缩，几十拍之后和上限浮点相等——
 *   条看起来是「爬了十几秒然后彻底不动」，比不爬还糟。按时间直接算就没有这个问题：
 *   对任意有限的 t，`t/(t+τ) < 1` 恒成立，所以**严格单调递增、且永远够不到上限**
 *   是式子本身的性质，不是靠 clamp 维持的。
 * - **它天然覆盖 1.5 个数量级的时长跨度。** 这正是这个项目的难点：规格单 15–31 秒、
 *   画册 10–12 分钟，差 30 倍，而在解析真正跑完之前没人知道手上这份是哪一种。
 *   `t/(t+τ)` 在 t = τ 时走一半、10τ 时走 91%、50τ 时走 98%——也就是说进度大致按
 *   **时间的对数**推进，这正是「时长在一个很宽的区间里均匀不确定」时该有的形状。
 *   固定速率的爬行做不到：短任务会显得卡，长任务会早早顶到天花板然后一动不动。
 * - **越近越慢是式子的推论。** 剩余距离 = (ceiling−base)·τ/(t+τ)，瞬时速度正比于
 *   剩余距离除以 (t+τ)，两个因子都随时间单调下降。
 *
 * 真正的长任务（画册）另有一条更好的路：后端会报 `imageProgress`，那是真数据，
 * `resolveParseTarget` 会拿它插值，爬行只负责填两张图之间的空窗。
 */
export function crawlTo({ base, ceiling, tauMs, elapsedMs }: CrawlInput): number {
  const span = ceiling - base
  const elapsed = Math.max(elapsedMs, 0)
  if (!(span > 0) || elapsed <= 0) return base
  if (!(tauMs > 0)) return ceiling
  return base + span * (elapsed / (elapsed + tauMs))
}

/**
 * 显示用的整数百分比。用 `floor` 不用 `round`：`round` 会在 99.5 就写出 100%，
 * 而「100% 只能由真实完成事件给出」是这套逻辑的硬约束。
 */
export function displayPercent(value: number): number {
  return Math.floor(clamp(value, 0, 100))
}
