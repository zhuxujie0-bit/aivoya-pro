/**
 * 统一回复页面私有数据（inbox.md §1-§3）。
 * 会话围绕 src/data/mock.ts §10 八家目标客户构建；
 * 今日待回总数 23 与侧边栏徽章口径一致（本列表展示其中 8 个会话，未读 6 条）。
 */
import { CUSTOMERS, type ChannelKey, type Customer } from '@/data/mock'
import type { EvidenceItem, TrioScores } from '@/components/shared'

/** 今日待回（= 侧边栏统一回复徽章 23） */
export const TODAY_PENDING = 23

export type Intent = '询盘' | '要资料' | '约会议' | '砍价' | '一般沟通' | '投诉'

export const INTENT_META: Record<Intent, { chip: string }> = {
  '询盘':     { chip: 'bg-amber-100 text-amber-600' },
  '要资料':   { chip: 'bg-pine-100 text-pine-700' },
  '约会议':   { chip: 'bg-info-bg text-info' },
  '砍价':     { chip: 'bg-danger-bg text-danger' },
  '一般沟通': { chip: 'bg-sand-100 text-sand-600' },
  '投诉':     { chip: 'bg-danger text-white' },
}

export const ALL_INTENTS: readonly Intent[] = ['询盘', '要资料', '约会议', '砍价', '一般沟通', '投诉']

export interface ChatMessage {
  id: string
  from: 'customer' | 'me' | 'system'
  /** 展示时间（mono） */
  time: string
  /** 客户消息原文 */
  original?: string
  /** 客户消息中文翻译 */
  translated?: string
  translatedLanguage?: string
  /** 我方 / 系统消息文本 */
  text?: string
  attachment?: { name: string; size: string; mimeType?: string; url?: string }
  attachments?: Array<{ name: string; size: string; mimeType?: string; url?: string }>
  /** 我方消息已读回执 */
  readAt?: string
  /** 渠道已持久化的投递状态 */
  deliveryStatus?: string
}

export interface AiDraft {
  basedOn: string
  paragraphs: readonly string[]
  evidence: readonly EvidenceItem[]
}

export type InboxCustomer = Omit<Customer, 'scores'> & { scores: TrioScores }

export interface Conversation {
  /** 持久化会话 id，用于回复、轮询与本地 UI 状态。 */
  conversationId: string
  /** 同租户 CRM 线索 id；未关联时必须为 null。 */
  leadId: string | null
  /** 渠道原生身份：邮箱、号码或 LinkedIn profile 标识。 */
  customerHandle: string
  /** 已按统一回退规则计算的界面显示名。 */
  displayName: string
  /** CRM/DTO/邮箱域名推断得到的公司名。 */
  companyName: string | null
  customer?: InboxCustomer
  subject?: string
  externalThreadId?: string
  /** 服务端基于当前角色与归属计算的回复权限 */
  canReply?: boolean
  channel: ChannelKey
  intent: Intent
  unread: number
  /** 当前用户私有的会话状态。 */
  starred?: boolean
  read?: boolean
  archived?: boolean
  /** 列表时间 */
  time: string
  /** 客户使用语言 */
  language: string
  /** 列表消息摘要 */
  preview: string
  city: string
  messages: readonly ChatMessage[]
  draft: AiDraft
  /** 右栏 AI 备注 */
  aiNote: string
  /** 右栏历史触达迷你时间线 */
  touchTimeline: readonly { date: string; text: string }[]
  intentProducts: readonly string[]
  dealProbability: number | null
  conversion?: {
    state: 'estimated' | 'calibrated' | 'insufficient_data'
    label: string
    reasons: readonly string[]
    asOf: string | null
    dataCompleteness: number | null
  }
}

export function customerOf(conv: Conversation): InboxCustomer {
  if (conv.customer) return conv.customer
  const c = CUSTOMERS.find((x) => x.id === conv.leadId)
  if (!c) throw new Error(`unknown customer for conversation ${conv.conversationId}`)
  return c
}

/* ---------------- 证据链 ---------------- */

const EVIDENCE_GEAR: readonly EvidenceItem[] = [
  {
    file: '《精冲工艺产品手册.pdf》', type: 'pdf', locator: 'P.12',
    summary: '精冲齿板采用 DC04 钢，齿形精度 IT7 级，冲裁断面光洁度 Ra0.8μm，适配座椅调角器核心工况。',
    confidence: 96, time: '2025-01-14 09:32',
  },
  {
    file: '《2024 产能与交付白皮书.pdf》', type: 'pdf', locator: 'P.6',
    summary: '标准 MOQ 50,000 件，标准交付周期 21 天，样件 7 天交付，PPAP Level 3 文件随附。',
    confidence: 95, time: '2025-01-14 09:33',
  },
  {
    file: '《IATF16949 证书扫描件.pdf》', type: 'pdf',
    summary: 'IATF16949 质量管理体系认证，覆盖精密冲压件与精冲模具的设计、制造全流程。',
    confidence: 94, time: '2025-01-14 09:33',
  },
]

const EVIDENCE_LOGISTICS: readonly EvidenceItem[] = [
  {
    file: '《2024 产能与交付白皮书.pdf》', type: 'pdf', locator: 'P.6',
    summary: '欧盟合作仓（杜伊斯堡）常备齿板/锁扣件库存，欧盟境内 48h 配送。',
    confidence: 93, time: '2025-01-14 10:05',
  },
  {
    file: '海关出口记录 2023-2024', type: 'record',
    summary: '2023-2024 年对波兰出口 19 批次，平均清关时效 1.8 天，零退运记录。',
    confidence: 90, time: '2025-01-14 10:06',
  },
]

/* ---------------- 8 个会话（inbox.md §1） ---------------- */

export const CONVERSATIONS: readonly Conversation[] = [
  {
    conversationId: 'bayern',
    leadId: 'bayern',
    customerHandle: 'stefan.wagner@bayern-sitzsysteme.de',
    displayName: 'Stefan Wagner',
    companyName: 'Bayern Sitzsysteme GmbH',
    channel: 'email',
    intent: '询盘',
    unread: 2,
    time: '10:24',
    language: '德语',
    preview: '…附上图纸 RFQ-2025-014，请报 MOQ 与交期',
    city: '慕尼黑',
    messages: [
      {
        id: 'b1', from: 'customer', time: '10:24',
        original: 'Guten Tag Herr Zhang, wir suchen einen zuverlässigen Lieferanten für Feinschneidteile. Bitte nennen Sie uns MOQ und Lieferzeit für die beigefügte Zeichnung.',
        translated: '张总您好，我们正在寻找可靠的精冲件供应商。请就附件图纸报 MOQ 与交期。',
        attachments: [{ name: 'RFQ-2025-014.pdf', size: '2.4MB', mimeType: 'application/pdf' }],
      },
      {
        id: 'b2', from: 'me', time: '10:31', readAt: '10:31',
        text: 'Guten Tag Herr Wagner, vielen Dank für Ihre Anfrage. Wir prüfen die Zeichnung und senden Ihnen heute ein detailliertes Angebot.',
      },
      {
        id: 'b3', from: 'system', time: '10:33',
        text: '知音 Agent 已更新客户画像 · 意向产品：座椅调角器齿板',
      },
      {
        id: 'b4', from: 'customer', time: '10:42',
        original: 'Zusätzlich wäre ein PPAP-Nachweis für unsere Qualitätsabteilung wichtig. Können Sie diesen mitliefern? Unsere Q2-Ausschreibung läuft mit drei Anbietern.',
        translated: '另外，PPAP 证明对我们质量部门很重要，贵司能否随附？我们的 Q2 招标正在三家比价中。',
      },
    ],
    draft: {
      basedOn: '齿板知识档案',
      paragraphs: [
        'Guten Tag Herr Wagner, vielen Dank für Ihre Anfrage und die Zeichnung RFQ-2025-014. Gerne bestätigen wir, dass wir {产品} als Feinschneidteil in IATF16949-zertifizierter Fertigung herstellen.',
        'Für die beigefügte Zeichnung beträgt unser MOQ 50.000 Stück, die Standardlieferzeit 21 Tage ab Auftragsbestätigung. Muster können wir innerhalb von 7 Tagen bereitstellen.',
        'Die PPAP-Dokumentation (Level 3) sowie eine Kopie unseres IATF16949-Zertifikats fügen wir dem Angebot bei. Das formelle Angebot mit Preisen erhalten Sie bis morgen 12:00 Uhr (MEZ).',
      ],
      evidence: EVIDENCE_GEAR,
    },
    aiNote: '客户在邮件中提到 Q2 招标（3 家比价），建议 24h 内给出含交期的正式报价。',
    touchTimeline: [
      { date: '01-09', text: '首轮 Email（德语）' },
      { date: '01-11', text: '打开邮件 ×3' },
      { date: '01-12', text: '询盘回复' },
      { date: '今天', text: '报价请求' },
    ],
    intentProducts: ['座椅调角器齿板'],
    dealProbability: 34,
  },
  {
    conversationId: 'aurora',
    leadId: 'aurora',
    customerHandle: '+5511999990001',
    displayName: 'Marina Costa',
    companyName: 'Aurora Casa Ltda',
    channel: 'whatsapp',
    intent: '约会议',
    unread: 1,
    time: '09:58',
    language: '葡萄牙语',
    preview: '…周四上午 10 点视频会议可以吗？',
    city: '圣保罗',
    messages: [
      {
        id: 'a1', from: 'customer', time: '09:52',
        original: 'Olá! Recebemos o catálogo de vocês. Gostaríamos de agendar uma videochamada para discutir o fornecimento de peças de reclináveis. Quinta-feira às 10h (horário de São Paulo) seria possível?',
        translated: '您好！我们已收到贵司目录，想约一次视频会议讨论调角器零件供货。周四上午 10 点（圣保罗时间）可以吗？',
      },
      { id: 'a2', from: 'system', time: '09:55', text: '拾节 Agent 检测到会议意图 · 已同步日历空闲时段' },
    ],
    draft: {
      basedOn: '齿板知识档案',
      paragraphs: [
        'Olá Marina, obrigado pelo retorno! Quinta-feira às 10h (horário de São Paulo) está confirmado para nós.',
        'Vou enviar o convite com o link da videochamada e preparar uma apresentação curta sobre nossas placas de reclináveis com precisão IT7 e capacidade mensal de 2 milhões de peças.',
      ],
      evidence: EVIDENCE_GEAR.slice(0, 2),
    },
    aiNote: '客户已明确会议时间窗，建议立即确认并附 5 页迷你版公司介绍（葡语）。',
    touchTimeline: [
      { date: '01-08', text: 'WhatsApp 葡语开场白' },
      { date: '01-10', text: '查看产品目录' },
      { date: '01-13', text: '回复约会议' },
      { date: '今天', text: '提议周四 10:00' },
    ],
    intentProducts: ['座椅调角器齿板'],
    dealProbability: 31,
  },
  {
    conversationId: 'meridian',
    leadId: 'meridian',
    customerHandle: 'https://www.linkedin.com/in/karen-doyle',
    displayName: 'Karen Doyle',
    companyName: 'Meridian Automotive Interiors',
    channel: 'linkedin',
    intent: '要资料',
    unread: 3,
    time: '09:31',
    language: '英语',
    preview: '…could you share the EN datasheet and IATF cert?',
    city: '底特律',
    messages: [
      {
        id: 'm1', from: 'customer', time: '09:18',
        original: 'Hi Rui, thanks for connecting. We are sourcing fineblanked buckle components for a 2026 program. Could you share the EN datasheet and your IATF cert?',
        translated: '你好，张睿，感谢建立联系。我们正在为 2026 年项目采购精冲锁扣组件，能否分享英文版资料与 IATF 证书？',
      },
      {
        id: 'm2', from: 'customer', time: '09:26',
        original: 'Also, do you have PPAP level 3 documentation available for the buckle line?',
        translated: '另外，锁扣产线是否有 PPAP Level 3 文件？',
      },
      {
        id: 'm3', from: 'customer', time: '09:31',
        original: 'A short capability deck would also help for our internal review on Friday.',
        translated: '如果有一份简要的能力介绍，将方便我们周五内部评审。',
      },
    ],
    draft: {
      basedOn: '锁扣知识档案',
      paragraphs: [
        'Hi Karen, thanks for reaching out! Attached are the EN datasheet of our fineblanked buckle components and a copy of our IATF16949 certificate.',
        'PPAP Level 3 documentation is available for the buckle line. I have also included a 6-page capability deck for your Friday review — happy to walk your team through it on a short call.',
      ],
      evidence: [
        EVIDENCE_GEAR[2],
        {
          file: '《精冲工艺产品手册.pdf》', type: 'pdf', locator: 'P.18',
          summary: '安全带锁扣精冲组件，304/DC04 双材质工艺，疲劳寿命 ≥50,000 次循环测试通过。',
          confidence: 95, time: '2025-01-14 10:12',
        },
      ],
    },
    aiNote: '客户周五内部评审，建议今日内发出资料包并主动约 15 分钟电话预演。',
    touchTimeline: [
      { date: '01-07', text: '首轮 Email（英语）' },
      { date: '01-10', text: 'LinkedIn 建立联系' },
      { date: '01-13', text: '回复索要资料' },
      { date: '今天', text: '追加 PPAP 要求' },
    ],
    intentProducts: ['安全带锁扣组件', '座椅调角器齿板'],
    dealProbability: 29,
  },
  {
    conversationId: 'norteno',
    leadId: 'norteno',
    customerHandle: '+5281999990002',
    displayName: 'Diego Fernández',
    companyName: 'Grupo Norteño Autopartes',
    channel: 'whatsapp',
    intent: '砍价',
    unread: 0,
    time: '昨天',
    language: '西班牙语',
    preview: '…el precio está 8% por encima de nuestro objetivo',
    city: '蒙特雷',
    messages: [
      {
        id: 'n1', from: 'customer', time: '昨天 18:40',
        original: 'Diego: Recibimos su cotización. El precio está 8% por encima de nuestro objetivo. ¿Hay margen para 30.000 piezas mensuales?',
        translated: '我们已收到报价，价格比我们的目标高 8%。月采购 30,000 件的话还有空间吗？',
      },
      {
        id: 'n2', from: 'me', time: '昨天 19:02', readAt: '19:15',
        text: 'Estimado Diego, gracias por su pronta respuesta. Revisamos con el equipo de costos y le respondemos mañana con una propuesta escalonada.',
      },
    ],
    draft: {
      basedOn: '锁扣知识档案',
      paragraphs: [
        'Estimado Diego, para un compromiso de 30.000 piezas mensuales podemos ofrecer un precio escalonado con hasta 6% de descuento, manteniendo la calidad IT7 y la entrega en 21 días.',
        'Además, si firman un acuerdo anual, absorbemos el costo del embalaje anticorrosivo para el envío marítimo a Manzanillo.',
      ],
      evidence: EVIDENCE_LOGISTICS.slice(0, 1),
    },
    aiNote: '客户目标价差 8%，建议给出阶梯价（让 6%）+ 年度协议包装权益，守住毛利。',
    touchTimeline: [
      { date: '01-10', text: 'WhatsApp 西语开场白' },
      { date: '01-12', text: '已读首轮报价' },
      { date: '昨天', text: '提出目标价差 8%' },
    ],
    intentProducts: ['安全带锁扣组件'],
    dealProbability: 22,
  },
  {
    conversationId: 'rheinland',
    leadId: 'rheinland',
    customerHandle: 'jonas.weber@rheinland-werkzeugbau.de',
    displayName: 'Jonas Weber',
    companyName: 'Rheinland Werkzeugbau AG',
    channel: 'email',
    intent: '询盘',
    unread: 0,
    time: '昨天',
    language: '德语',
    preview: '…DFM-Analyse für das neue Werkzeugprojekt',
    city: '杜塞尔多夫',
    messages: [
      {
        id: 'r1', from: 'customer', time: '昨天 16:12',
        original: 'Guten Tag Herr Zhang, wir haben die Zeichnungsanforderungen bestätigt. Können Sie uns eine DFM-Analyse und eine Machbarkeitsbewertung für das neue Werkzeugprojekt zusenden?',
        translated: '张总您好，我们已确认图纸需求。能否为新模具项目提供 DFM 分析与可制造性评估？',
      },
      {
        id: 'r2', from: 'me', time: '昨天 17:05', readAt: '17:40',
        text: 'Guten Tag Herr Weber, vielen Dank für die Bestätigung. Unser Werkzeugbau-Team startet die Analyse und meldet sich innerhalb von 48 Stunden mit dem Bericht.',
      },
      { id: 'r3', from: 'system', time: '昨天 17:06', text: '析微 Agent 已开始解析模具图纸 · 预计 2 小时完成初稿' },
    ],
    draft: {
      basedOn: '模具知识档案',
      paragraphs: [
        'Guten Tag Herr Weber, anbei die ersten Ergebnisse unserer DFM-Analyse: Die kritischen Radien sind mit unserem Feinschneid-Verfahren (IT7) prozesssicher darstellbar.',
        'Den vollständigen Machbarkeitsbericht mit Materialempfehlung (DC04) und Werkzeugkonzept senden wir Ihnen bis Donnerstag. Gerne stimmen wir die Details in einem 30-minütigen Techniktermin ab.',
      ],
      evidence: [
        {
          file: '《材料检测报告-DC04 钢.pdf》', type: 'pdf',
          summary: 'DC04 钢屈服强度 140-210 MPa，延伸率 ≥38%，满足精冲模具用户深拉延工况。',
          confidence: 94, time: '2025-01-14 10:20',
        },
        EVIDENCE_GEAR[0],
      ],
    },
    aiNote: '技术对接窗口期，建议 48h 内交付 DFM 报告并主动约技术会议。',
    touchTimeline: [
      { date: '01-06', text: '首轮 Email（德语）' },
      { date: '01-11', text: '回复确认图纸需求' },
      { date: '昨天', text: '请求 DFM 分析' },
    ],
    intentProducts: ['精冲模具定制'],
    dealProbability: 27,
  },
  {
    conversationId: 'gulf',
    leadId: 'gulf',
    customerHandle: 'omar@gulf-crescent.example',
    displayName: 'Omar Al-Rashid',
    companyName: 'Gulf Crescent Auto Parts LLC',
    channel: 'email',
    intent: '要资料',
    unread: 0,
    time: '周一',
    language: '英语',
    preview: '…datasheet for laminated busbars and coating options',
    city: '迪拜',
    messages: [
      {
        id: 'g1', from: 'customer', time: '周一 14:20',
        original: 'Dear Mr. Zhang, we met at Automechanika Dubai. Please send the datasheet for your laminated busbars and available insulation coating options.',
        translated: '张先生您好，我们在迪拜汽配展见过。请发一下叠层连接排的资料与可选绝缘涂层方案。',
      },
      {
        id: 'g2', from: 'me', time: '周一 15:10', readAt: '16:02',
        text: 'Dear Omar, great to hear from you! Our team is preparing the EN datasheet with coating options (epoxy / PET / heat-shrink) and will send it shortly.',
      },
    ],
    draft: {
      basedOn: '连接排知识档案',
      paragraphs: [
        'Dear Omar, as promised, attached is the datasheet of our copper-aluminum laminated busbars with three insulation coating options and ampacity curves.',
        'For the UAE market we support DDP delivery to Jebel Ali with a standard lead time of 21 days. Samples can be arranged within 7 days for your evaluation.',
      ],
      evidence: [
        {
          file: '《精冲工艺产品手册.pdf》', type: 'pdf', locator: 'P.18',
          summary: '铜铝叠层连接排载流能力提升 15%，绝缘涂层耐温 -40℃~125℃，通过 1000h 盐雾测试。',
          confidence: 92, time: '2025-01-14 10:24',
        },
        EVIDENCE_LOGISTICS[0],
      ],
    },
    aiNote: '海关与邮箱验证待补齐，建议先发资料建立信任，同步完成三级验证。',
    touchTimeline: [
      { date: '01-08', text: '首轮 Email（英语）' },
      { date: '周一', text: '回复索要连接排资料' },
    ],
    intentProducts: ['新能源电池连接排'],
    dealProbability: 12,
  },
  {
    conversationId: 'polauto',
    leadId: 'polauto',
    customerHandle: 'https://www.linkedin.com/in/anna-kowalska',
    displayName: 'Anna Kowalska',
    companyName: 'PolAuto Distribution Sp. z o.o.',
    channel: 'linkedin',
    intent: '询盘',
    unread: 0,
    time: '周一',
    language: '波兰语',
    preview: '…czy oferujecie magazyn UE z dostawą 48h?',
    city: '华沙',
    messages: [
      {
        id: 'p1', from: 'customer', time: '周一 11:05',
        original: 'Dzień dobry, jesteśmy dystrybutorem części w Polsce. Czy oferujecie magazyn UE z dostawą 48h? Interesuje nas regularne zaopatrzenie w płytki regulacji fotela.',
        translated: '您好，我们是波兰汽配经销商。贵司是否提供欧盟仓 48h 配送？我们对座椅调角器齿板有持续采购需求。',
      },
    ],
    draft: {
      basedOn: '齿板知识档案',
      paragraphs: [
        'Dzień dobry Pani Kowalska, dziękujemy za zapytanie. Tak — nasz magazyn partnerski w Duisburgu zapewnia dostawę w 48h na terenie całej Polski.',
        'Przy stałym zamówieniu miesięcznym oferujemy rezerwację zapasów oraz ceny framco DDP. Chętnie prześlę listę referencji z rynku UE.',
      ],
      evidence: EVIDENCE_LOGISTICS,
    },
    aiNote: '经销商最关注欧盟仓配送时效，首轮回复直接确认 48h 能力并给 DDP 方案。',
    touchTimeline: [
      { date: '01-06', text: 'LinkedIn 发现' },
      { date: '01-08', text: '验证通过 2/3' },
      { date: '周一', text: '主动询盘' },
    ],
    intentProducts: ['座椅调角器齿板'],
    dealProbability: 15,
  },
  {
    conversationId: 'mekong',
    leadId: 'mekong',
    customerHandle: 'thanh@mekong-precision.example',
    displayName: 'Nguyen Van Thanh',
    companyName: 'Mekong Precision Industries',
    channel: 'email',
    intent: '一般沟通',
    unread: 0,
    time: '周五',
    language: '越南语',
    preview: '…cảm ơn thông tin, chúng tôi sẽ xem xét nội bộ',
    city: '胡志明市',
    messages: [
      {
        id: 'k1', from: 'me', time: '周五 09:30', readAt: '10:02',
        text: 'Chào anh Thanh, cảm ơn anh đã kết nối. Gửi anh video giới thiệu xưởng khuôn và bảng dung sai tham khảo.',
      },
      {
        id: 'k2', from: 'customer', time: '周五 15:44',
        original: 'Chào anh, cảm ơn thông tin. Chúng tôi sẽ xem xét nội bộ và phản hồi sau kỳ nghỉ Tết.',
        translated: '您好，感谢提供的信息。我们会在春节假期后内部评估并回复。',
      },
    ],
    draft: {
      basedOn: '模具知识档案',
      paragraphs: [
        'Chào anh Thanh, cảm ơn anh đã phản hồi. Chúng tôi sẽ gửi lại sau Tết kèm theo một case study khuôn dập tinh cho khách hàng châu Âu.',
        'Nếu anh cần, kỹ sương của chúng tôi có thể hỗ trợ đánh giá bản vẽ hiện tại miễn phí trước Tết.',
      ],
      evidence: EVIDENCE_GEAR.slice(0, 1),
    },
    aiNote: '客户节后再评估，建议 Tết 前保持轻触达，节后第 3 天跟进 case study。',
    touchTimeline: [
      { date: '01-12', text: '新发现' },
      { date: '周五', text: '发送模具车间视频' },
    ],
    intentProducts: ['精冲模具定制'],
    dealProbability: 9,
  },
]

/** 列表未读合计（本页展示部分；全量待回 TODAY_PENDING=23） */
export const LIST_UNREAD = CONVERSATIONS.reduce((sum, c) => sum + c.unread, 0)

/** 「关系」语气追加的收尾句（按客户语言） */
export const WARM_CLOSE: Record<string, string> = {
  '德语': 'Wir freuen uns auf die Zusammenarbeit mit Ihrem Team.',
  '葡萄牙语': 'Será um prazer trabalhar com você!',
  '英语': 'Looking forward to supporting your program.',
  '西班牙语': 'Queremos ser su socio de largo plazo en México.',
  '波兰语': 'Zapraszamy do współpracy!',
  '越南语': 'Chúc anh và gia đình một kỳ nghỉ Tết vui vẻ!',
}
