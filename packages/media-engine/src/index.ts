/**
 * Aivo 视频编排能力的代码级移植。
 *
 * 六层里的每一层都从 00_Engintel/src/lib 逐字复制过来，只改了三类东西：
 *   ① import 路径改成 Aivoya 的 ESM `.js` 形式；
 *   ② `chatCompletionWithFallback` 换成注入式端口（llm-port.ts）——Aivo 的 provider 表与
 *      fallback 链是它自己数据库里的东西，搬不过来，也不该搬；
 *   ③ 环境变量读取改走 Aivoya 的配置入口。
 * 除此之外提示词、题材配置、few-shot、钩子、运镜词、灯光卡、评优逻辑全部保持原样——
 * 这些正是效果所在，改一个字就不再是同一套能力。
 *
 * 本阶段的目标是「先要全，不要好」：本地化与场景化适配不在这一轮。
 */
export * from './llm-port.js'
export * from './image-port.js'
export * from './prompt-spec.js'
export * from './media-provider.js'
export * from './capability-limits.js'
export * from './templates/case-template.js'
export * from './lang.js'
export * from './video/registry.js'
export * from './video/knowledge.js'
export * from './video/realism.js'
export * from './video/seedance-skills.js'
export * from './video/ark-video.js'
export * from './video/storyboard.js'
export * from './factory-tour.js'
export * from './video/stitch.js'
export { VIDEO_GENRES } from './video/genres.js'
// Aivoya 自有资产库（Aivo 没有）：设备真实形态、车间背景、工厂档次。
export * from './assets/equipment.js'
export * from './assets/scenes.js'
export * from './hospitality/types.js'
export * from './hospitality/playbook.js'
