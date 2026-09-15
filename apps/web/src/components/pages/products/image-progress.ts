/**
 * 产品视觉素材（头像 / 档案封面）生成的进度表达。
 *
 * ## 先说清楚这里和上传进度条的区别
 *
 * `parse-progress.ts` 那套之所以能给出一个有依据的百分比，是因为解析链路**有真实锚点**：
 * 后端会报 0 / 5 / 25 / 75 / 95，图片循环阶段还会报「第几张 / 共几张」。爬行只负责
 * 填锚点之间的空窗，锚点本身是真的。
 *
 * 出图这条链路**一个锚点都没有**。`generateProductProfileImages` 里就是一次
 * `generator.generate()` 的 await——图片接口不是流式的，服务端自己也不知道模型
 * 画到哪了。数据库里的状态只有 GENERATING / READY / FAILED 三档，没有第四个数。
 *
 * 所以这个环**不表示完成度**，它表示的是「已经等了多久，相对于这类任务的典型耗时」。
 * 这是一个可核验的真实量（起点来自服务端 `startedAt`），不是编出来的完成百分比。
 *
 * ## 环心放什么：第一版错了，被真机验收推翻
 *
 * 第一版让环心显示**已等待秒数**（`6s`），理由是"既然不是完成度，就别写成百分比"。
 * 真机上当场翻车：铭哥把 `6s` 读成了 **6%**，反馈是"快完成了百分比还是 18%，
 * 数值和 graph 不匹配"。
 *
 * 教训很具体：**环心那个位置的视觉约定就是百分比**，`s` 那个单位小到不会被注意到。
 * 放一个别的量进去，用户不会读成"另一个量"，只会读成"一个对不上的百分比"——
 * 于是界面看起来像坏了，**比直接给百分比更糟**。诚实的意图，换来了更严重的误读。
 *
 * 现在环心放的就是环自己的填充度，两者严格同一个数。秒数没有丢，
 * 挪到了下面那行文案里（「生成中 · 6 秒」）——那个位置没有百分比的视觉约定，
 * 带单位的数字在那里能被正确读出来。
 *
 * ## 为什么仍然值得画这个环
 *
 * 一个只转不停的 spinner 和一个卡死的 spinner 长得完全一样，用户无法区分
 * 「还在跑」和「这页面死了」（Nielsen 的系统状态可见性，最经典的那条）。
 * 环的填充度提供了第二个维度：它在动、而且动到了哪里，给出了"还要等多久"的粗略预期。
 *
 * ## 时间常数怎么定的
 *
 * 复用 `crawlTo` 的双曲爬行：`value(t) = ceiling × t/(t+τ)`。
 * 第三轮真机实测出图约 14 秒，失败重试那次是 20–30 秒。取 τ = 6 秒，于是：
 *
 * | 已等待 | 环填充 |
 * |--------|--------|
 * | 6s     | 50%    |
 * | 14s    | 70%    |
 * | 25s    | 81%    |
 * | 60s    | 91%    |
 *
 * 典型完成时环走到七成左右——留得出「最后一段」的余地，又不会让人觉得刚开始就快满了。
 * 和解析条同一条铁律：**环永远够不到满，只有 READY 这个真实事件才让它闭合。**
 *
 * ## 僵尸行
 *
 * GENERATING 的行在进程重启后会永久滞留（服务端还没有 reaper，这条挂在台账上）。
 * 前端救不了那条数据，但可以不跟着一起撒谎：超过 `PROFILE_IMAGE_STALE_MS` 就把
 * 「正在生成」改口为「可能已中断」。环停住而不是继续爬——继续爬等于继续宣称它在跑。
 */

import { crawlTo } from './parse-progress'

/** 时间常数：过了它环就走完一半。依据是实测出图耗时，见文件头的表。 */
export const PROFILE_IMAGE_TAU_MS = 6_000

/** 环的硬顶。满圆只能由 READY 给出，爬行永远够不到。 */
const PROFILE_IMAGE_CEILING = 99

/**
 * 超过这个时长就不再当作「正在生成」。
 *
 * 10 分钟是给得很宽的：实测出图 14 秒，慢的到 30 秒，一分钟已经很不正常了。
 * 但服务端确实可能排队或重试，宁可晚一点改口，也不要在正常生成时误报中断。
 */
export const PROFILE_IMAGE_STALE_MS = 10 * 60_000

/** 环每 400ms 推进一次——和解析条同一节拍，配等长的 CSS transition 就是连续运动。 */
export { PROGRESS_TICK_MS } from './parse-progress'

export interface ProfileImageProgress {
  /** 环的填充度 0–100。没有 startedAt 时为 undefined，由调用方退回不定态（只转不填）。 */
  readonly percent: number | undefined
  /** 本次生成已经跑了多久（ms）。没有 startedAt 时为 undefined。 */
  readonly elapsedMs: number | undefined
  /** 已经超过合理时长：多半是进程重启留下的僵尸行，不能再宣称"正在生成"。 */
  readonly stale: boolean
}

/**
 * 从服务端给的 `startedAt` 算出这一刻的环状态。
 *
 * 刻意做成纯函数而不是 hook 内部状态：**环的位置只由「服务端说的开始时刻」决定**，
 * 与组件什么时候挂载无关。用户在生成跑到第 20 秒时才打开列表页，看到的也是 20 秒
 * 对应的位置，而不是从 0 重新爬一遍。跨页面、跨刷新都一致。
 */
export function resolveProfileImageProgress(
  startedAt: string | undefined,
  now: number = Date.now(),
): ProfileImageProgress {
  if (!startedAt) return { percent: undefined, elapsedMs: undefined, stale: false }
  const started = Date.parse(startedAt)
  if (!Number.isFinite(started)) return { percent: undefined, elapsedMs: undefined, stale: false }

  // 客户端时钟比服务端慢时 elapsed 会是负数，夹到 0：环从起点开始，不会倒着走。
  const elapsedMs = Math.max(now - started, 0)
  if (elapsedMs >= PROFILE_IMAGE_STALE_MS) {
    // 停在硬顶而不是继续爬。这一格差别就是"还在跑"和"卡住了"的区别。
    return { percent: PROFILE_IMAGE_CEILING, elapsedMs, stale: true }
  }
  return {
    percent: crawlTo({ base: 0, ceiling: PROFILE_IMAGE_CEILING, tauMs: PROFILE_IMAGE_TAU_MS, elapsedMs }),
    elapsedMs,
    stale: false,
  }
}

/**
 * 已等待时长切成 i18n 能用的两段。
 *
 * 不在这里拼字符串：中文「18 秒」和英文「18s」的构词不一样，拼接要交给文案层。
 * 一分钟以内只给秒，超过就给分+秒——出图正常是十几秒，分钟档只会在异常时出现。
 */
export function splitElapsed(elapsedMs: number): { minutes: number; seconds: number } {
  const total = Math.max(Math.floor(elapsedMs / 1000), 0)
  return { minutes: Math.floor(total / 60), seconds: total % 60 }
}
