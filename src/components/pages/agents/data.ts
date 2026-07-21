/**
 * AI Agent 编排中心 —— 页面级 mock 数据（口径遵循 design.md §10 与 agents.md）。
 * 八 Agent 定义/专属色统一来自 src/data/mock.ts，本文件只扩展页面展示所需的指标与文案。
 */
import type { AgentKey } from '@/data/mock'

/* ============================== 八 Agent 运行指标（今日合计 = 1,284，成功率均值 ≈ 99.2%，均耗时 ≈ 3.8s） ============================== */

export interface AgentRuntime {
  key: AgentKey
  /** 今日任务数 */
  today: number
  /** 成功率 % */
  successRate: number
  /** 平均耗时 s */
  avgDuration: number
  /** 当前任务文案（打字机展示，agents.md §Section 2） */
  currentTask: string
  /** 7 天任务量 sparkline */
  spark: readonly number[]
}

export const AGENT_RUNTIME: readonly AgentRuntime[] = [
  { key: 'xiwei',    today: 86,  successRate: 99.4, avgDuration: 4.1, currentTask: '正在解析《产能白皮书.pdf》· 价值提炼 78%', spark: [62, 71, 68, 79, 74, 83, 86] },
  { key: 'guanlan',  today: 64,  successRate: 98.8, avgDuration: 5.2, currentTask: '更新《墨西哥汽配进口月报》',           spark: [48, 52, 57, 53, 60, 58, 64] },
  { key: 'lieying',  today: 142, successRate: 99.1, avgDuration: 2.6, currentTask: 'LinkedIn 扫描波兰经销商',             spark: [104, 118, 112, 126, 131, 138, 142] },
  { key: 'zhiyin',   today: 128, successRate: 99.6, avgDuration: 3.4, currentTask: '计算 Bayern 匹配理由',                spark: [96, 102, 110, 107, 118, 121, 128] },
  { key: 'zhibi',    today: 156, successRate: 98.9, avgDuration: 3.9, currentTask: '生成 WhatsApp 西语开场白',            spark: [112, 124, 119, 133, 141, 149, 156] },
  { key: 'shouheng', today: 96,  successRate: 99.9, avgDuration: 1.8, currentTask: '预检 28 条外发内容',                  spark: [71, 78, 74, 82, 88, 91, 96] },
  { key: 'feishu',   today: 386, successRate: 99.5, avgDuration: 2.2, currentTask: '发送德国活动第 2 批 32 封',           spark: [268, 291, 305, 322, 348, 367, 386] },
  { key: 'fupan',    today: 226, successRate: 99.0, avgDuration: 4.8, currentTask: '归因本周 342 条回复',                 spark: [162, 174, 181, 196, 203, 215, 226] },
] as const

export const AGENT_RUNTIME_MAP = Object.fromEntries(
  AGENT_RUNTIME.map((r) => [r.key, r]),
) as Record<AgentKey, AgentRuntime>

/* ============================== 实时任务日志（agents.md §Section 3） ============================== */

export type LogStatus = 'success' | 'review' | 'failed' | 'rolledback'

export interface TaskLogEntry {
  id: number
  time: string
  agent: AgentKey
  text: string
  /** 输入→输出摘要 */
  io: string
  status: LogStatus
  /** 失败原因（失败行展开） */
  failReason?: string
}

export const INITIAL_LOGS: readonly TaskLogEntry[] = [
  { id: 14, time: '10:42:18', agent: 'feishu',   text: '已向 32 位德国客户发送第 1 封 Email（活动：德国座椅系统 Q1）', io: '输入：授权批次 #B-2041 / 输出：送达回执 ×32', status: 'success' },
  { id: 13, time: '10:41:52', agent: 'shouheng', text: '通过 28 条内容，驳回 2 条（夸大表述风险）',                   io: '输入：外发内容 ×30 / 输出：通过 28 · 驳回 2',   status: 'success' },
  { id: 12, time: '10:41:20', agent: 'zhibi',    text: '生成德国活动第 2 批 32 封 Email（版本 A），等待人工授权',      io: '输入：知识档案 ×12 / 输出：邮件草稿 ×32',       status: 'review' },
  { id: 11, time: '10:40:37', agent: 'lieying',  text: '在 LinkedIn 发现 14 家波兰汽配经销商',                       io: '输入：搜索策略 #S-118 / 输出：候选客户 ×14',    status: 'success' },
  { id: 10, time: '10:39:21', agent: 'zhiyin',   text: '为 Bayern Sitzsysteme 生成匹配理由（置信度 92%）',            io: '输入：知识档案 ×12 / 输出：匹配理由 ×3',        status: 'success' },
  { id: 9,  time: '10:38:44', agent: 'lieying',  text: 'Apollo 接口限流，已自动重试成功',                             io: '输入：联系人补全 ×46 / 输出：补全成功 ×46',     status: 'failed', failReason: 'Apollo API 429 Too Many Requests · 指数退避 2s 后自动重试成功，无数据丢失' },
  { id: 8,  time: '10:38:06', agent: 'zhibi',    text: '生成 WhatsApp 西语版开场白 ×6',                              io: '输入：价值点 ×8 / 输出：开场白 ×6',            status: 'success' },
  { id: 7,  time: '10:37:30', agent: 'zhibi',    text: '德国活动文案 v2 → 已回滚至人工版本',                          io: '输入：回滚指令 / 输出：人工版本 v1.8 已恢复',   status: 'rolledback' },
  { id: 6,  time: '10:36:44', agent: 'fupan',    text: '完成第 2 次模型迭代：回复率预测 +2.1pt',                     io: '输入：本周回复 ×342 / 输出：模型 v2.2',         status: 'success' },
  { id: 5,  time: '10:35:09', agent: 'guanlan',  text: '更新《墨西哥汽配进口月报》',                                  io: '输入：海关数据 ×1,872 / 输出：月报 v2025-01',   status: 'success' },
  { id: 4,  time: '10:34:12', agent: 'xiwei',    text: '解析《2024 产能与交付白皮书.pdf》，新增知识点 12 条',          io: '输入：PDF ×1（P.6） / 输出：知识点 ×12',        status: 'success' },
  { id: 3,  time: '10:33:05', agent: 'shouheng', text: '数据导出申请：412 条德国客户名单 CSV，等待人工授权',           io: '输入：导出申请 / 输出：待授权任务 ×1',          status: 'review' },
  { id: 2,  time: '10:31:58', agent: 'zhiyin',   text: '为 Aurora Casa Ltda 生成匹配理由（置信度 88%）',              io: '输入：知识档案 ×9 / 输出：匹配理由 ×3',         status: 'success' },
  { id: 1,  time: '10:30:41', agent: 'feishu',   text: 'WhatsApp 模板消息发送 ×24（墨西哥经销商活动）',                io: '输入：授权批次 #B-2039 / 输出：送达回执 ×24',   status: 'success' },
] as const

/** 新日志文案池（2.5s 模拟新增时循环取用，文案源自 design.md §10 动态池扩写） */
export const LOG_FEED_POOL: readonly Omit<TaskLogEntry, 'id' | 'time'>[] = [
  { agent: 'feishu',   text: 'LinkedIn 互动任务执行：点赞/浏览 12 位德国采购负责人主页', io: '输入：互动队列 / 输出：完成 ×12', status: 'success' },
  { agent: 'lieying',  text: '在 Google Maps 发现 8 家阿联酋汽配贸易商',                 io: '输入：区域策略 #S-121 / 输出：候选 ×8', status: 'success' },
  { agent: 'zhiyin',   text: '为 Mekong Precision 计算价值匹配（置信度 85%）',           io: '输入：知识档案 ×7 / 输出：匹配理由 ×2', status: 'success' },
  { agent: 'shouheng', text: '预检 Landing Page 阿语版文案：合规通过',                   io: '输入：页面文案 ×1 / 输出：通过 ×1', status: 'success' },
  { agent: 'zhibi',    text: '生成 LinkedIn 私信模板 ×12（美国 Tier1 内饰），等待人工授权', io: '输入：价值点 ×6 / 输出：私信 ×12', status: 'review' },
  { agent: 'xiwei',    text: '提取《材料检测报告-DC04 钢.pdf》关键参数 6 项',            io: '输入：PDF ×1 / 输出：参数 ×6', status: 'success' },
  { agent: 'guanlan',  text: '更新德国汽配售后市场规模估算（2025 版）',                  io: '输入：行业报告 ×3 / 输出：洞察 ×1', status: 'success' },
  { agent: 'fupan',    text: '归因分析：德国活动打开率 54.3%，高于基准 6.2pt',           io: '输入：触达数据 ×1,842 / 输出：归因报告 ×1', status: 'success' },
]

/* ============================== 人工审核队列（agents.md §Section 4，共 12 条） ============================== */

export type ReviewType = 'content' | 'strategy' | 'data'
export type ReviewState = 'pending' | 'approved' | 'rejected' | 'rolledback'

export interface ReviewItem {
  id: string
  type: ReviewType
  title: string
  /** 提交者：Agent 或人 */
  submittedBy: AgentKey | 'human'
  submitterName?: string
  submittedAt: string
  /** 邮件/内容预览 */
  preview?: { subject?: string; body: string }
  /** 守衡预检结论：pass / warn */
  compliance: { level: 'pass' | 'warn'; text: string }
  evidenceCount?: number
  impact: string
  /** 数据操作类需二次确认 + 理由输入 */
  sensitive?: boolean
  /** 详细大卡展示 */
  featured?: boolean
}

export const REVIEW_ITEMS: readonly ReviewItem[] = [
  {
    id: 'r1', type: 'content', featured: true,
    title: '德国活动 · 第 2 批 32 封 Email（版本 A）',
    submittedBy: 'zhibi', submittedAt: '20 分钟前',
    preview: {
      subject: 'IATF16949 精冲齿板 · 21 天稳定交付 — 宁波精成',
      body: 'Wagner 先生您好，注意到 Bayern Sitzsysteme 正在扩展座椅调角器产品线。我们的精冲齿板采用 DC04 钢、齿形精度 IT7 级，2023-2024 年对德出口 48 批次零质量索赔……',
    },
    compliance: { level: 'pass', text: '合规预检通过 · 无夸大表述 · 退订链接已附' },
    evidenceCount: 3,
    impact: '将发送至 32 位德国采购负责人，预计 15:00 送达窗口',
  },
  {
    id: 'r2', type: 'content', featured: true,
    title: '墨西哥 WhatsApp 西语开场白 ×24',
    submittedBy: 'zhibi', submittedAt: '35 分钟前',
    preview: {
      body: 'Estimado Sr. Fernández: somos un fabricante certificado IATF16949 de piezas de estampado fino. Nos gustaría presentar nuestra capacidad de entrega en 21 días para componentes de hebilla……',
    },
    compliance: { level: 'warn', text: '守衡建议：#3 模板「价格承诺」表述需软化后再发' },
    evidenceCount: 2,
    impact: '将发送至 24 位墨西哥经销商联系人，模板 #3 建议修改后授权',
  },
  {
    id: 'r3', type: 'strategy', featured: true,
    title: '将波兰市场触达优先级阈值 80 → 75',
    submittedBy: 'fupan', submittedAt: '1 小时前',
    compliance: { level: 'pass', text: '策略变更预检通过 · 不涉及外发内容' },
    impact: '新增覆盖 46 家波兰汽配经销商，预计月增触达 +120',
  },
  {
    id: 'r4', type: 'data', featured: true, sensitive: true,
    title: '导出 412 条德国客户名单 CSV',
    submittedBy: 'human', submitterName: '陈曦 · 销售', submittedAt: '2 小时前',
    compliance: { level: 'pass', text: '数据出境授权备案已提交 · GDPR 范围内字段' },
    impact: '含联系人姓名、职务、邮箱共 412 行 · 敏感数据操作，需二次确认并填写理由',
  },
  { id: 'r5',  type: 'content', title: '美国 Tier1 内饰 · LinkedIn 私信模板 ×12',     submittedBy: 'zhibi',    submittedAt: '48 分钟前', compliance: { level: 'pass', text: '合规预检通过' }, evidenceCount: 2, impact: '将发送至 12 位美国采购联系人' },
  { id: 'r6',  type: 'content', title: '德国座椅系统 Q1 · 跟进邮件 v2（48 封）',        submittedBy: 'zhibi',    submittedAt: '1 小时前',  compliance: { level: 'pass', text: '合规预检通过' }, evidenceCount: 3, impact: '将发送至 48 位已打开未回复客户' },
  { id: 'r7',  type: 'content', title: '中东新能源推广 · Landing Page 阿语版文案',      submittedBy: 'zhibi',    submittedAt: '1 小时前',  compliance: { level: 'pass', text: '合规预检通过' }, evidenceCount: 2, impact: '发布至中东推广落地页' },
  { id: 'r8',  type: 'content', title: '越南制造商 · Email 开场白 ×18',                submittedBy: 'zhibi',    submittedAt: '2 小时前',  compliance: { level: 'pass', text: '合规预检通过' }, evidenceCount: 2, impact: '将发送至 18 位越南工程主管' },
  { id: 'r9',  type: 'content', title: '波兰经销商 · 产品手册节选邮件 ×22',             submittedBy: 'zhibi',    submittedAt: '2 小时前',  compliance: { level: 'pass', text: '合规预检通过' }, evidenceCount: 3, impact: '将发送至 22 位波兰采购经理' },
  { id: 'r10', type: 'content', title: '巴西家居品牌 · WhatsApp 葡语开场白 ×9',         submittedBy: 'zhibi',    submittedAt: '3 小时前',  compliance: { level: 'warn', text: '守衡建议：#2 模板认证表述补充编号' }, evidenceCount: 2, impact: '将发送至 9 位巴西供应链负责人' },
  { id: 'r11', type: 'strategy', title: '德国活动发送窗口调整 14:00 → 15:00（CET）',    submittedBy: 'fupan',    submittedAt: '3 小时前',  compliance: { level: 'pass', text: '策略变更预检通过' }, impact: '按复盘归因，预计打开率 +1.8pt' },
  { id: 'r12', type: 'strategy', title: 'LinkedIn 每日互动上限 40 → 36',               submittedBy: 'fupan',    submittedAt: '4 小时前',  compliance: { level: 'pass', text: '策略变更预检通过' }, impact: '降低账号风控概率，月互动量 -8%' },
] as const

export const REVIEW_TYPE_LABEL: Record<ReviewType, string> = {
  content: '内容外发',
  strategy: '策略变更',
  data: '数据操作',
}

/* ============================== Agent 详情 Drawer（agents.md §Section 5） ============================== */

export interface AgentProfile {
  dutyDetail: string
  canDo: readonly string[]
  cannotDo: readonly string[]
  stats: readonly { label: string; value: string }[]
  promptVersion: string
  prompt: string
}

export const AGENT_PROFILES: Record<AgentKey, AgentProfile> = {
  xiwei: {
    dutyDetail: '解析产品资料（PDF / 视频 / 检测报告），抽取知识点并构建七维知识档案，为下游匹配与创作提供可信素材。',
    canDo: ['解析 PDF / 视频 / 图片资料并抽取知识点', '构建与更新七维产品知识档案', '标注每条知识点的来源与置信度', '发现资料缺失维度并提醒补充'],
    cannotDo: ['不可修改已确认的人工标注', '不可直接对外输出未溯源结论'],
    stats: [{ label: '今日任务', value: '86' }, { label: '知识点新增', value: '12' }, { label: '解析失败率', value: '0.6%' }],
    promptVersion: 'v4.1',
    prompt: '你是「析微」，Aivoya 产品分析 Agent。\n目标：从产品资料中抽取可信知识点，构建七维知识档案。\n约束：\n1. 每条知识点必须标注来源文件与页码\n2. 置信度 < 80% 的结论标记为「待确认」\n3. 不修改人工已确认标注',
  },
  guanlan: {
    dutyDetail: '跟踪目标行业与区域市场动态，输出市场月报、规模估算与竞争格局洞察，为搜索与触达策略提供输入。',
    canDo: ['聚合行业报告与海关数据生成月报', '估算区域市场规模与增速', '监测竞争对手公开动态', '为猎影提供搜索策略建议'],
    cannotDo: ['不可访问未授权付费数据源', '不可直接修改触达活动参数'],
    stats: [{ label: '今日任务', value: '64' }, { label: '月报更新', value: '3 份' }, { label: '数据缺失率', value: '1.2%' }],
    promptVersion: 'v2.8',
    prompt: '你是「观澜」，Aivoya 市场研究 Agent。\n目标：输出目标市场的结构化洞察。\n约束：\n1. 数据须标注来源与统计区间\n2. 估算值须给出区间而非单点\n3. 不使用未授权数据源',
  },
  lieying: {
    dutyDetail: '基于市场洞察与 ICP 画像，在 Google / LinkedIn / Apollo / 海关数据等多源发现目标客户，并进行去重与初筛。',
    canDo: ['按策略在多源平台发现候选客户', '自动去重与 ICP 初筛打分', '调用 Apollo 补全联系人信息', '触发三级可信验证流程'],
    cannotDo: ['不可绕过接口限流策略', '不可抓取经守衡标记的受限站点'],
    stats: [{ label: '今日任务', value: '142' }, { label: '新发现客户', value: '68' }, { label: '接口失败率', value: '0.9%' }],
    promptVersion: 'v3.5',
    prompt: '你是「猎影」，Aivoya 客户搜索 Agent。\n目标：多源发现符合 ICP 的目标客户。\n约束：\n1. 遵守各平台接口频率限制\n2. 候选客户须先经过去重\n3. 联系人数据仅来自已授权数据源',
  },
  zhiyin: {
    dutyDetail: '将客户画像与产品价值点逐一匹配，生成可溯源的匹配理由与触达优先级，回答「为什么是这个客户」。',
    canDo: ['计算客户 × 价值点匹配矩阵', '生成带证据链的匹配理由', '输出触达优先级评分', '识别匹配度不足的维度'],
    cannotDo: ['不可生成无证据来源的理由', '不可调整客户验证结果'],
    stats: [{ label: '今日任务', value: '128' }, { label: '匹配理由', value: '312 条' }, { label: '低置信占比', value: '2.1%' }],
    promptVersion: 'v3.0',
    prompt: '你是「知音」，Aivoya 价值匹配 Agent。\n目标：为每个客户生成可溯源的匹配理由。\n约束：\n1. 每条理由必须挂接证据链\n2. 置信度 < 75% 不进入触达队列\n3. 不修改三级验证结论',
  },
  zhibi: {
    dutyDetail: '基于知识档案与匹配理由，生成 Email / LinkedIn / WhatsApp / Landing Page 各渠道原生内容，版本化管理。',
    canDo: ['生成多语言渠道原生内容', '按品牌签名与模板规范排版', '输出 A/B 两个版本', '自动附加退订链接与签名'],
    cannotDo: ['不可绕过人工授权直接外发', '不可使用未经核验的认证表述'],
    stats: [{ label: '今日任务', value: '156' }, { label: '内容产出', value: '96 份' }, { label: '驳回率', value: '1.1%' }],
    promptVersion: 'v5.2',
    prompt: '你是「执笔」，Aivoya 内容创作 Agent。\n目标：生成渠道原生、可溯源的外发内容。\n约束：\n1. 禁用夸大表述（最好/第一/保证）\n2. 认证表述须引用有效证书编号\n3. 所有外发内容须经人工授权',
  },
  shouheng: {
    dutyDetail: '校验全部外发内容与数据操作的合规性：夸大表述、认证引用、退订条款、数据出境授权。',
    canDo: ['预检外发内容的合规风险', '核验认证引用与证书有效性', '拦截敏感数据操作并转人工', '对违规内容执行自动回滚'],
    cannotDo: ['不可绕过人工授权直接外发', '不可删除审计日志记录'],
    stats: [{ label: '今日任务', value: '96' }, { label: '拦截', value: '4' }, { label: '误报率', value: '0.8%' }],
    promptVersion: 'v3.2',
    prompt: '你是「守衡」，Aivoya 合规检查 Agent。\n目标：确保所有外发内容与数据操作合规。\n检查项：\n1. 夸大 / 绝对化表述\n2. 认证引用有效性（IATF16949 等）\n3. 退订链接与签名完整性\n4. 数据出境授权备案状态\n约束：高风险项一律转人工，不得自行放行。',
  },
  feishu: {
    dutyDetail: '在授权窗口内执行多渠道发送，控制发送频率与节奏（Email / LinkedIn / WhatsApp），保护账号与域名信誉。',
    canDo: ['按授权批次执行多渠道发送', '自动控制每日互动与发送上限', '监测退信与送达回执', '异常时自动暂停并告警'],
    cannotDo: ['不可发送未经授权的内容', '不可突破设定的频率上限'],
    stats: [{ label: '今日任务', value: '386' }, { label: '已发送', value: '342' }, { label: '退信率', value: '0.4%' }],
    promptVersion: 'v2.4',
    prompt: '你是「飞书」，Aivoya 触达执行 Agent。\n目标：在授权窗口内可靠完成多渠道发送。\n约束：\n1. 仅执行已授权批次\n2. LinkedIn 日互动 ≤ 40，Email 送达率优先\n3. 退信率 > 2% 自动暂停并通知人工',
  },
  fupan: {
    dutyDetail: '归因分析各渠道触达效果，迭代回复率预测模型，并将结论回流给搜索、匹配与内容策略。',
    canDo: ['归因分析打开 / 回复 / 询盘数据', '迭代回复率预测模型', '生成策略调优建议', '将结论回流至编排中枢'],
    cannotDo: ['不可直接应用策略变更（需人工授权）', '不可修改原始触达数据'],
    stats: [{ label: '今日任务', value: '226' }, { label: '归因报告', value: '7 份' }, { label: '预测偏差', value: '±1.4pt' }],
    promptVersion: 'v2.2',
    prompt: '你是「复盘」，Aivoya 效果优化 Agent。\n目标：从触达数据中归因并迭代策略。\n约束：\n1. 策略变更仅生成建议，授权后生效\n2. 模型迭代须记录版本与指标变化\n3. 不修改原始数据，只读分析',
  },
}

/** 30 天任务量柱状图（确定性伪随机，按 Agent key 播种） */
export function buildDailySeries(seedKey: string, base: number): readonly { day: string; tasks: number }[] {
  let seed = 0
  for (const ch of seedKey) seed = (seed * 31 + ch.charCodeAt(0)) % 9973
  const out: { day: string; tasks: number }[] = []
  for (let i = 29; i >= 0; i--) {
    seed = (seed * 110 + 37) % 9973
    const wave = 0.72 + (seed % 100) / 180 + (i < 7 ? 0.12 : 0)
    out.push({ day: `${30 - i}`, tasks: Math.round(base * wave) })
  }
  return out
}
