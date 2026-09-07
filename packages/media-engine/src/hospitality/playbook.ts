// ── Hospitality playbook · 酒旅宣传片可复用编剧逻辑 ──────────────────────────────
//
// 这是该垂类的「方法论中枢」:核心客旅动线(10 段)+ 8 个物业类型的侧重 + 16 个场景类型
// 的定义(用途/视觉线索/卖点/口播风格/视频提示词风格/转场逻辑)。剧本生成器与校验器都从这里
// 取知识,新增垂类 = 在此加配置,无需改其它文件。
//
// 配套类型见 hospitality-types.ts;一切「形状」在那边,这里只放「逻辑/内容」。

import type { HospitalityPropertyType, HospitalitySceneType } from "./types.js";

// ── ① 核心客旅动线(10 段)——宣传片默认推进顺序 ──────────────────────────────
export interface HospitalityStage {
  stage: number;
  key: string;
  label: string;
  /** 该段可承载的场景类型(按相关性排序)。 */
  sceneTypes: HospitalitySceneType[];
}

export const HOSPITALITY_SCENE_ORDER: HospitalityStage[] = [
  { stage: 1, key: "destination", label: "目的地 / 地段背景", sceneTypes: ["destination_context", "local_experience"] },
  { stage: 2, key: "arrival", label: "外观 / 抵达", sceneTypes: ["exterior_arrival"] },
  { stage: 3, key: "entrance", label: "入口 / 大堂 / 入住", sceneTypes: ["lobby_checkin"] },
  { stage: 4, key: "room_reveal", label: "客房 / 套房 / 别墅揭幕", sceneTypes: ["room_reveal"] },
  { stage: 5, key: "room_comfort", label: "房内细节:床品/卫浴/书桌/景观/阳台/灯光", sceneTypes: ["room_details", "view_balcony"] },
  { stage: 6, key: "amenities", label: "设施:泳池/海滩/SPA/健身/休息厅/花园/天台/儿童区", sceneTypes: ["pool_beach", "spa_wellness", "lounge"] },
  { stage: 7, key: "dining", label: "餐饮 / 餐厅 / 酒吧 / 包厢", sceneTypes: ["dining", "private_dining"] },
  { stage: 8, key: "lifestyle", label: "生活方式 / 康养 / 在地体验", sceneTypes: ["local_experience", "spa_wellness"] },
  { stage: 9, key: "business_events", label: "商务 / 婚礼 / 会议 / 宴会", sceneTypes: ["meeting_room", "banquet_hall", "wedding_event"] },
  { stage: 10, key: "closing", label: "收尾英雄镜 / 行动号召", sceneTypes: ["closing_hero"] },
];

// 场景类型 → 所在客旅段位(用于校验「场景顺序是否遵循客旅动线」)。
export const SCENE_TYPE_TO_STAGE: Record<HospitalitySceneType, number> = (() => {
  const map = {} as Record<HospitalitySceneType, number>;
  for (const s of HOSPITALITY_SCENE_ORDER) {
    for (const t of s.sceneTypes) {
      if (map[t] == null) map[t] = s.stage; // 取首次出现的段位
    }
  }
  return map;
})();

// ── ② 物业类型逻辑(8 个垂类的侧重)─────────────────────────────────────────────
export interface PropertyPlaybook {
  label: string;
  description: string;
  /** 该类物业最该突出的场景类型(按优先级排序)——用于排镜侧重。 */
  priorityScenes: HospitalitySceneType[];
  /** 卖点关键词(喂给 LLM 做侧重,不是硬性清单)。 */
  emphasis: string[];
  defaultAvatarRole: string;
  defaultAvatarTone: string;
  defaultMusicDirection: string;
}

export const PROPERTY_TYPE_LOGIC: Record<HospitalityPropertyType, PropertyPlaybook> = {
  city_hotel: {
    label: "城市酒店",
    description: "地段、抵达、大堂、客房、餐饮、会议室、宴会厅、商务便利。",
    priorityScenes: ["destination_context", "exterior_arrival", "lobby_checkin", "room_reveal", "room_details", "dining", "meeting_room", "banquet_hall", "closing_hero"],
    emphasis: ["地段/交通便利", "商务接待", "高效入住", "城市景观", "会议宴会承接能力"],
    defaultAvatarRole: "城市酒店礼宾主播",
    defaultAvatarTone: "专业、稳重、利落",
    defaultMusicDirection: "现代都市感,克制有质感的器乐",
  },
  resort: {
    label: "度假村",
    description: "目的地、自然、泳池、海滩、SPA、餐饮、日落、亲子/情侣休闲。",
    priorityScenes: ["destination_context", "exterior_arrival", "room_reveal", "view_balcony", "pool_beach", "spa_wellness", "dining", "local_experience", "closing_hero"],
    emphasis: ["目的地氛围", "自然景观", "泳池海滩", "放松疗愈", "亲子/情侣度假"],
    defaultAvatarRole: "度假村体验主播",
    defaultAvatarTone: "舒缓、温暖、向往感",
    defaultMusicDirection: "明亮治愈,海风/自然氛围的轻器乐",
  },
  boutique_hotel: {
    label: "精品酒店",
    description: "设计、氛围、在地文化、私密贴心的待客之道。",
    priorityScenes: ["exterior_arrival", "lobby_checkin", "room_reveal", "room_details", "dining", "local_experience", "closing_hero"],
    emphasis: ["设计美学", "独特氛围", "在地文化", "私密小而美", "细节用心"],
    defaultAvatarRole: "精品酒店主理人主播",
    defaultAvatarTone: "细腻、有品味、亲切",
    defaultMusicDirection: "文艺质感,温润的氛围音乐",
  },
  villa: {
    label: "别墅",
    description: "私密、空间、景观、泳池、专属感、家庭/情侣入住。",
    priorityScenes: ["exterior_arrival", "room_reveal", "room_details", "view_balcony", "pool_beach", "dining", "closing_hero"],
    emphasis: ["整栋私密", "宽阔空间", "私属泳池", "景观视野", "家庭/情侣专属"],
    defaultAvatarRole: "私属别墅管家主播",
    defaultAvatarTone: "从容、专属感、尊享",
    defaultMusicDirection: "宽广舒展,优雅的弦乐氛围",
  },
  serviced_apartment: {
    label: "服务式公寓",
    description: "长住舒适、厨房/起居空间、实用性、地段。",
    priorityScenes: ["destination_context", "exterior_arrival", "room_reveal", "room_details", "lounge", "closing_hero"],
    emphasis: ["长住舒适", "独立厨房/起居", "拎包入住", "性价比", "地段便利"],
    defaultAvatarRole: "服务式公寓生活主播",
    defaultAvatarTone: "实在、亲和、生活化",
    defaultMusicDirection: "轻松日常,温暖的生活感节奏",
  },
  restaurant: {
    label: "餐厅",
    description: "氛围、招牌菜、包厢、宴请承接。",
    priorityScenes: ["exterior_arrival", "lobby_checkin", "dining", "private_dining", "local_experience", "closing_hero"],
    emphasis: ["用餐氛围", "招牌菜品", "私密包厢", "宴请商务", "出品质感"],
    defaultAvatarRole: "餐厅体验主播",
    defaultAvatarTone: "热情、有食欲感、专业",
    defaultMusicDirection: "温暖食欲感,精致的氛围音乐",
  },
  spa_wellness: {
    label: "SPA / 康养",
    description: "宁静抵达、理疗室、仪式感、放松。",
    priorityScenes: ["exterior_arrival", "lobby_checkin", "spa_wellness", "view_balcony", "local_experience", "closing_hero"],
    emphasis: ["宁静氛围", "理疗空间", "疗愈仪式", "身心放松", "私密专注"],
    defaultAvatarRole: "康养理疗主播",
    defaultAvatarTone: "轻柔、平和、疗愈",
    defaultMusicDirection: "极简舒缓,冥想感的氛围乐",
  },
  wedding_event_venue: {
    label: "婚礼 / 活动会场",
    description: "抵达、宴会厅、桌花布置、灯光、仪式、庆典。",
    priorityScenes: ["exterior_arrival", "lobby_checkin", "banquet_hall", "wedding_event", "dining", "closing_hero"],
    emphasis: ["仪式感抵达", "宴会厅气场", "桌花/布置", "灯光氛围", "庆典承接"],
    defaultAvatarRole: "婚礼会场策划主播",
    defaultAvatarTone: "盛大、温情、有仪式感",
    defaultMusicDirection: "盛大温情,渐进的庆典弦乐",
  },
};

// ── ③ 场景类型定义(16 个)──────────────────────────────────────────────────────
export interface SceneTypeDefinition {
  /** 该镜的目的(为什么放这一场)。 */
  purpose: string;
  /** 典型视觉线索(画面里通常有什么)。 */
  visualCues: string;
  /** 该镜默认要证明的卖点。 */
  sellingPoint: string;
  /** 数字人口播风格(怎么说)。 */
  avatarDialogueStyle: string;
  /** 视频生成提示词风格(画面/运镜怎么写)。 */
  videoPromptStyle: string;
  /** 转场逻辑(如何引向下一场)。 */
  transitionLogic: string;
}

export const SCENE_TYPE_DEFINITIONS: Record<HospitalitySceneType, SceneTypeDefinition> = {
  destination_context: {
    purpose: "建立地段/目的地认知,回答「这里在哪、为什么值得来」。",
    visualCues: "城市天际线、江/海/山景、地标、航拍俯瞰、白天或黄金时刻光线。",
    sellingPoint: "地段价值与目的地吸引力。",
    avatarDialogueStyle: "开场点题,一句话锚定地段优势,营造向往感,不堆形容词。",
    videoPromptStyle: "电影感航拍/大远景,缓慢推进或横移,黄金时刻光线,开阔氛围。",
    transitionLogic: "从宏观目的地收拢到物业本身,引出外观抵达。",
  },
  exterior_arrival: {
    purpose: "展示外观与抵达体验,建立第一印象。",
    visualCues: "建筑外立面、车道入口、门头、迎宾、夜景灯光。",
    sellingPoint: "气派/格调的第一印象与抵达仪式感。",
    avatarDialogueStyle: "强调「抵达即被款待」,把外观转化为体验承诺。",
    videoPromptStyle: "稳定器推进或上升镜,聚焦门头与入口,精致光影。",
    transitionLogic: "穿过入口,自然过渡到大堂内部。",
  },
  lobby_checkin: {
    purpose: "呈现大堂与入住,传达从容、专业、宾至如归。",
    visualCues: "挑高大堂、前台、洽谈区、艺术陈设、暖光、宾客入住。",
    sellingPoint: "顺畅高效的入住与有温度的服务。",
    avatarDialogueStyle: "把空间感与服务力连接成「安心开启行程」。",
    videoPromptStyle: "gimbal 推进,展现层高与材质质感,暖色光线、宽阔从容。",
    transitionLogic: "由公共区域引向私密客房揭幕。",
  },
  room_reveal: {
    purpose: "揭幕客房/套房/别墅,制造「这就是我要住的地方」的高光。",
    visualCues: "推开门的视角、整体房型、床、采光、空间纵深。",
    sellingPoint: "房型空间感与即视舒适度。",
    avatarDialogueStyle: "用一句把空间转化为休憩承诺,带入住者第一视角。",
    videoPromptStyle: "开门揭幕式推镜或横摇,展现房型全貌,柔和自然光。",
    transitionLogic: "由房型整体收近到具体舒适细节。",
  },
  room_details: {
    purpose: "用细节证明舒适:床品、卫浴、书桌、灯光、用料。",
    visualCues: "床品织物特写、卫浴台面、淋浴/浴缸、书桌、布草、灯光层次。",
    sellingPoint: "可感知的睡眠与生活舒适度。",
    avatarDialogueStyle: "把材质细节翻译成体感价值(更好睡、更省心)。",
    videoPromptStyle: "微距/近景缓移,浅景深,质感光线,聚焦织物与材质。",
    transitionLogic: "由房内细节抬眼到窗外景观/阳台。",
  },
  view_balcony: {
    purpose: "展示景观与阳台,放大「住进风景里」的情绪价值。",
    visualCues: "落地窗、阳台、城市/海/山景、晨昏光线、室内外通透。",
    sellingPoint: "景观视野与户外延展空间。",
    avatarDialogueStyle: "把景观与放松/灵感联系,克制而有画面感。",
    videoPromptStyle: "由室内向窗外推或拉,逆光通透,展现视野纵深。",
    transitionLogic: "由私密景观过渡到公共设施体验。",
  },
  lounge: {
    purpose: "呈现行政/休息厅等公共休憩与社交空间。",
    visualCues: "休息厅、行政酒廊、下午茶、阅读区、社交角落、暖光。",
    sellingPoint: "专属休憩与社交的从容空间。",
    avatarDialogueStyle: "强调「随时可放松、可洽谈」的弹性场景价值。",
    videoPromptStyle: "横移或环绕,展现空间分区与氛围,柔和暖光。",
    transitionLogic: "由休憩过渡到餐饮体验。",
  },
  pool_beach: {
    purpose: "展示泳池/海滩等度假高光设施。",
    visualCues: "泳池水面、躺椅、海滩、棕榈、阳光、戏水/休憩人物。",
    sellingPoint: "度假放松与户外休闲体验。",
    avatarDialogueStyle: "营造度假氛围,把设施转成「慢下来」的体验。",
    videoPromptStyle: "低角度贴水推进或航拍,明亮通透,水光与阳光。",
    transitionLogic: "由户外活力过渡到康养/餐饮的舒缓段落。",
  },
  spa_wellness: {
    purpose: "呈现 SPA/康养空间与疗愈仪式。",
    visualCues: "理疗室、按摩床、香薰、烛光、温泉/泡池、自然材质。",
    sellingPoint: "身心疗愈与私密放松。",
    avatarDialogueStyle: "轻柔语气,强调放松与被照顾的感受。",
    videoPromptStyle: "极缓推进,暖低光,浅景深,宁静氛围。",
    transitionLogic: "由疗愈宁静过渡到餐饮或收尾。",
  },
  dining: {
    purpose: "展示餐厅/酒吧与出品,激发食欲与品质感。",
    visualCues: "餐厅环境、摆盘、招牌菜、酒吧、开放厨房、暖光。",
    sellingPoint: "餐饮氛围与出品质感。",
    avatarDialogueStyle: "把菜品/环境转成「值得专程一试」的体验承诺。",
    videoPromptStyle: "近景摆盘缓移 + 环境横移,暖色食欲光,质感特写。",
    transitionLogic: "由公共餐饮过渡到私密包厢/宴会承接。",
  },
  private_dining: {
    purpose: "呈现包厢/私宴,突出宴请与私密承接力。",
    visualCues: "独立包厢、圆桌/长桌布置、餐瓷、私密软装、暖光。",
    sellingPoint: "私密宴请与商务/家庭聚会承接。",
    avatarDialogueStyle: "强调私密、体面、可定制的宴请价值。",
    videoPromptStyle: "推进入包厢,展现布置与私密感,暖光质感。",
    transitionLogic: "由私宴过渡到宴会厅/会议等大型承接。",
  },
  meeting_room: {
    purpose: "展示会议室与商务承接能力。",
    visualCues: "会议桌、投影/屏幕、商务座椅、自然采光、白板/会议布置。",
    sellingPoint: "高效专业的会议与商务承接。",
    avatarDialogueStyle: "强调规模、设备与服务对会议成功的支撑。",
    videoPromptStyle: "横移展现会议布局,明亮专业光线,整洁构图。",
    transitionLogic: "由会议过渡到宴会厅的大型活动承接。",
  },
  banquet_hall: {
    purpose: "呈现宴会厅气场与大型活动承接。",
    visualCues: "宴会厅挑高、圆桌阵列、水晶灯、舞台、灯光布置。",
    sellingPoint: "大型宴会/年会的气场与承接规模。",
    avatarDialogueStyle: "强调气场、容纳与一站式活动承接。",
    videoPromptStyle: "大场面横移/升降镜,展现规模与灯光气场。",
    transitionLogic: "由宴会规模过渡到婚礼仪式或收尾英雄镜。",
  },
  wedding_event: {
    purpose: "呈现婚礼/庆典的仪式感与情绪高光。",
    visualCues: "仪式区、花艺、灯光、走道、桌花布置、庆典氛围。",
    sellingPoint: "一生一次的仪式感与庆典承接。",
    avatarDialogueStyle: "温情、有仪式感,把空间转成「重要时刻的舞台」。",
    videoPromptStyle: "唯美缓推/环绕,浪漫灯光,花艺与仪式细节。",
    transitionLogic: "由情绪高光收束到收尾英雄镜。",
  },
  local_experience: {
    purpose: "展示在地体验/生活方式,放大独特记忆点。",
    visualCues: "在地文化、周边体验、特色活动、生活方式片段。",
    sellingPoint: "独一无二的在地记忆与生活方式。",
    avatarDialogueStyle: "把在地元素转成「只有这里才有」的体验价值。",
    videoPromptStyle: "纪实质感跟拍或横移,自然光,真实生活气息。",
    transitionLogic: "由体验记忆过渡到收尾与行动号召。",
  },
  closing_hero: {
    purpose: "收尾英雄镜 + 行动号召,留下记忆点并促成预订/咨询。",
    visualCues: "外观/标志性景观的英雄镜、夜景灯光、品牌名/口号上字。",
    sellingPoint: "整体品牌印象与即刻预订/咨询的号召。",
    avatarDialogueStyle: "一句收束 + 明确的行动号召(预订/咨询),不夸张承诺。",
    videoPromptStyle: "宏观英雄镜缓拉/上升,品牌氛围光,留白给字幕。",
    transitionLogic: "结束(无下一场)。",
  },
};

// ── 取数辅助 ─────────────────────────────────────────────────────────────────────
export function getPropertyPlaybook(type: string): PropertyPlaybook | undefined {
  return PROPERTY_TYPE_LOGIC[type as HospitalityPropertyType];
}

export function getSceneDefinition(type: string): SceneTypeDefinition | undefined {
  return SCENE_TYPE_DEFINITIONS[type as HospitalitySceneType];
}

/** 某物业类型的推荐排镜顺序(优先场景 → 补全到核心动线)。 */
export function recommendedSceneOrder(type: string): HospitalitySceneType[] {
  const pb = getPropertyPlaybook(type);
  if (pb) return pb.priorityScenes;
  // 未知类型 → 退回核心动线每段第一个场景。
  return HOSPITALITY_SCENE_ORDER.map((s) => s.sceneTypes[0]);
}

export const ALL_PROPERTY_TYPES = Object.keys(PROPERTY_TYPE_LOGIC) as HospitalityPropertyType[];
export const ALL_SCENE_TYPES = Object.keys(SCENE_TYPE_DEFINITIONS) as HospitalitySceneType[];

// 不被允许的「无依据奢侈/夸大宣称」—— 除非用户在输入里显式提供,否则校验器会标红。
export const UNSUPPORTED_CLAIM_TERMS = [
  "five-star", "5-star", "五星", "五星级",
  "award-winning", "获奖", "屡获殊荣",
  "best", "最好", "第一", "no.1", "no. 1", "#1", "number one",
  "world-class", "世界级", "顶级",
  "luxury", "奢华", "奢侈", // 仅在用户未声明定位时才算夸大
];
