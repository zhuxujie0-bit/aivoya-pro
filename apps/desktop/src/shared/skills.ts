import { z } from 'zod'

/**
 * 采集技能的对外描述。
 *
 * 存在的理由：一个平台的身份此前散落在 10–13 个非测试文件里——五份重复的标签表
 * （TasksPage / PlanEditor / LeadPoolPage / BrowserPane / ipc.ts）、DirectSearch 里
 * 14 处 `mode === 'maps' ? ...` 三元、local-planner 的 IMAGE_UPLOAD_SURFACES 特判、
 * surface-runner 的地图网格分支。加一个平台要改十几处，这就是「后期很难改」的来源。
 *
 * 字段命名对齐 Claude Agent Skills 与 WorkBuddy 的 SKILL.md frontmatter：
 * name / description 是那两家唯一的必填字段，description 决定智能体能否选中这个技能，
 * 所以它必须同时说清「做什么」和「什么时候用」。
 *
 * 当前由 main/skills/registry.ts 的静态数组提供；后续换成从技能目录发现，
 * 本契约不变，渲染层不用改。
 */

export const SkillCapabilitiesSchema = z.object({
  /** 以图搜图：必须先上传图片才能跑（bing_visual_search）。 */
  needsImage: z.boolean().default(false),
  /** 地图类：需要用户先在地图上选中心点与半径。 */
  needsMapCenter: z.boolean().default(false),
  /** 支持网格化搜索：把一个大圆拆成多个格子分别搜（目前只有 google_maps）。 */
  supportsGrid: z.boolean().default(false),
  /** 靠图片而非文字命中，多条检索式没有意义，保持单任务。 */
  singleQueryOnly: z.boolean().default(false),
  /**
   * 靠滚动/翻页就能拿到更多结果。
   * 关键词搜索和图片搜索属于这类——不够时继续往下翻即可，不必换检索式；
   * 地图不属于，同一个关键词在同一片区域的商家是有限的，只能换词或换网格。
   */
  deepensByPaging: z.boolean().default(false),
}).strict()

export const SkillDescriptorSchema = z.object({
  /** 与 SearchSurface 同值；后续外部技能会用 `skill:<name>` 命名空间。 */
  id: z.string().min(1).max(64),
  /** SKILL.md frontmatter：小写字母、数字、连字符。 */
  name: z.string().regex(/^[a-z0-9-]+$/u).max(64),
  /** SKILL.md frontmatter：说清做什么 + 什么时候用，智能体据此选技能。 */
  description: z.string().min(1).max(1_024),
  /** 长标签，用于计划编辑器、任务详情这类有空间的地方。 */
  label: z.string().min(1).max(40),
  /** 短标签，用于表格里的来源角标。此前长短两套文案是分开硬编码的。 */
  shortLabel: z.string().min(1).max(20),
  /** lucide-react 图标名，渲染层按名字查表。 */
  icon: z.string().min(1).max(40),
  /** 技能可停用但不卸载（对齐 WorkBuddy 的「随时关闭」）。 */
  enabled: z.boolean(),
  /** 内置技能随包发布，不可删除；外部技能可以。 */
  builtin: z.boolean(),
  capabilities: SkillCapabilitiesSchema,
  /** 直接采集页把技能归到哪个录入形态下。 */
  plannerMode: z.enum(['keyword', 'maps', 'image']),
}).strict()

export const SkillListSchema = z.object({
  skills: z.array(SkillDescriptorSchema).max(200),
}).strict()

export type SkillCapabilities = z.infer<typeof SkillCapabilitiesSchema>
export type SkillDescriptor = z.infer<typeof SkillDescriptorSchema>
export type SkillList = z.infer<typeof SkillListSchema>
