import { SkillDescriptorSchema, type SkillDescriptor } from '../../shared/skills.js'

/**
 * 内置采集技能的注册表。
 *
 * 阶段一：静态数组，把此前散落在五份标签表、DirectSearch 的模式三元、
 * local-planner 的 IMAGE_UPLOAD_SURFACES、surface-runner 的地图网格特判里的信息
 * 收到一处。渲染层从现在起只读这里。
 *
 * 阶段三：换成从 src/main/skills/<id>/ 目录发现（SKILL.md frontmatter + 类型化 manifest），
 * 本文件的导出签名不变——所以 UI 不会因为那次重构再改一遍。
 *
 * 标签取自现有实现，未做改动：
 *   label      ← ipc.ts / PlanEditor 的长文案
 *   shortLabel ← LeadPoolPage / TasksPage 的短文案
 */
const BUILTIN: readonly SkillDescriptor[] = [
  {
    id: 'google_search',
    name: 'google-search',
    description: '在网页搜索里按关键词找企业官网。适合大多数产品词与行业词，是找经销商、进口商、制造商的默认通道。',
    label: '网页搜索',
    shortLabel: '搜索',
    icon: 'Search',
    enabled: true,
    builtin: true,
    capabilities: { needsImage: false, needsMapCenter: false, supportsGrid: false, singleQueryOnly: false, deepensByPaging: true },
    plannerMode: 'keyword',
  },
  {
    id: 'bing_search',
    name: 'bing-search',
    description: '在备用网页搜索里按关键词找企业官网。与主搜索结果重合度不高，用来补齐漏掉的长尾企业。',
    label: '网页搜索（备用）',
    shortLabel: '搜索（备用）',
    icon: 'Globe2',
    enabled: true,
    builtin: true,
    capabilities: { needsImage: false, needsMapCenter: false, supportsGrid: false, singleQueryOnly: false, deepensByPaging: true },
    plannerMode: 'keyword',
  },
  {
    id: 'google_maps',
    name: 'google-maps',
    description: '在地图上按地理范围找实体商家，直接拿到电话与地址。适合有门店/工厂的本地生意，需要先在地图上选中心点与半径。',
    label: '地图',
    shortLabel: '地图',
    icon: 'MapPinned',
    enabled: true,
    builtin: true,
    // 大半径会被拆成网格逐格搜索，否则地图只返回视野中心附近的少量结果。
    capabilities: { needsImage: false, needsMapCenter: true, supportsGrid: true, singleQueryOnly: false, deepensByPaging: false },
    plannerMode: 'maps',
  },
  {
    id: 'bing_maps',
    name: 'bing-maps',
    description: '在备用地图上按地理范围找实体商家。用来补齐主地图在部分国家覆盖不全的区域。',
    label: '地图（备用）',
    shortLabel: '地图（备用）',
    icon: 'MapPin',
    enabled: true,
    builtin: true,
    capabilities: { needsImage: false, needsMapCenter: true, supportsGrid: false, singleQueryOnly: false, deepensByPaging: false },
    plannerMode: 'maps',
  },
  {
    id: 'google_lens',
    name: 'google-lens',
    description: '用产品图或关键词在图片里找卖同类产品的企业。适合说不清行业术语、但手里有产品图的场景。',
    label: '以图找客户',
    shortLabel: '以图找客户',
    icon: 'ImagePlus',
    enabled: true,
    builtin: true,
    // 主流程是关键词 Google Images，上传图片只是旧 Lens 的兼容路径；
    // 一旦带了图就靠图片命中，多条检索式没有意义。
    capabilities: { needsImage: false, needsMapCenter: false, supportsGrid: false, singleQueryOnly: true, deepensByPaging: true },
    plannerMode: 'image',
  },
  {
    id: 'bing_visual_search',
    name: 'bing-visual-search',
    description: '把产品图上传到备用识图，找出售同款或相似产品的企业。必须提供图片，不接受纯关键词。',
    label: '以图找客户（备用）',
    shortLabel: '以图找客户（备用）',
    icon: 'ScanSearch',
    enabled: true,
    builtin: true,
    capabilities: { needsImage: true, needsMapCenter: false, supportsGrid: false, singleQueryOnly: true, deepensByPaging: true },
    plannerMode: 'image',
  },
].map((skill) => SkillDescriptorSchema.parse(skill))

export interface SkillRegistry {
  list(): readonly SkillDescriptor[]
  get(id: string): SkillDescriptor | undefined
}

export function createSkillRegistry(): SkillRegistry {
  const byId = new Map(BUILTIN.map((skill) => [skill.id, skill]))
  return {
    list: () => BUILTIN,
    get: (id) => byId.get(id),
  }
}
