// ── 视频「题材」引擎 · 共享类型 & 方法论 ──────────────────────────────────────────
//
// 配置驱动:一套分镜引擎 + 每个题材一份配置(电商种草 / 品牌宣传片 / …)。题材决定:
//   ① 编剧框架(叙事弧线、口吻)② best-of-N 的创意角度 ③ 评优维度 ④ grounding 策略
//      (产品类→网搜真实外观;场所/品牌类→必须用上传真实素材)⑤ 默认时长/镜头数。
//
// 实测验证(2026-06-26,海参=电商种草、宁波大酒店=品牌宣传片各跑过 best-of-4+评优):同一引擎、
// 不同题材配置 → 产出各题材里地道、高质量、合规的分镜脚本。加题材 = 加一份配置。
// 加/改题材规则的 SOP 放在 电商平台SOP/视频生成SOP/<题材>/。

// ── 分镜脚本结构 ────────────────────────────────────────────────────────────────
export interface StoryboardShot {
  index: number;
  durationS: number;          // 单镜 2-6 秒
  scene: string;              // 画面:主体/场景/动作/氛围
  camera: string;             // 运镜:推/拉/摇/移/环绕/升降/特写/固定
  dialogue?: string;          // 旁白/台词(口播题材必有;品牌片可少可无)
  caption?: string;           // 屏幕字幕(简短或空)
  /** 首帧图意图:有真实素材→电影级"升级"该空间/产品(不改其本身);无→电影级构图描述。 */
  firstFramePrompt: string;
  /** 该镜首帧应锚定的上传素材线索(场所题材:空间标签;产品题材:角度/状态)。 */
  anchorHint?: string;
  /** 数字人宣传片:host=主播出镜口播镜;space=空镜b-roll(静音)。空=按 space 处理(向后兼容)。 */
  kind?: "host" | "space";
}

export interface Storyboard {
  genre: string;
  hook: string;
  tone: string;
  totalDurationS: number;
  shots: StoryboardShot[];
}

// ── 编剧上下文 ──────────────────────────────────────────────────────────────────
export interface ScreenwriterCtx {
  /** 产品名 或 主体(如「宁波大酒店」)。 */
  subject: string;
  /** grounding 提炼的真实外观(产品)/素材描述;空=无。 */
  appearance?: string;
  /** 客观卖点(结构/工艺/形态类事实,不含功效与数字)。 */
  sellingPoints?: string[];
  /** 场所题材:用户上传的空间标签(大堂/客房/餐厅…),用于素材驱动排镜。 */
  assetLabels?: string[];
  platform?: string;          // 抖音/小红书/Amazon…(影响比例/调性 + 默认出镜方式)
  durationS: number;          // 目标【成片总时长】(秒);多镜成片据此规划镜头数
  language: string;           // 中文/English…
  brief: string;              // 用户原始简报
  /** 目标镜头数(由总时长推算,generateStoryboards 计算后注入);空=用题材 shotRange。 */
  targetShots?: number;
  /** 出镜方式:决定有没有真人/数字人出镜、是否口播。空=按平台默认。 */
  presenter?: PresenterMode;
  /** 出镜真人/数字人的描述(预置模特/上传锚定提炼/AI生成设定);空=AI按真实感生成。 */
  presenterDesc?: string;
  /**
   * Aivoya 新增：该产品的【真实工序清单】,按生产顺序排列,来自客户 SOP 而非模型推断。
   *
   * 为什么必须是真实数据而不是让模型自己想:2026-08-26 实测,只给产品名与卖点时,
   * 模型为一款一体式水冷编出了「钣金冲压成型冷排」「CNC 加工冷板」两道工序 ——
   * 而该产品的真实 SOP 共 41 站,全部是超声焊接、叶轮组装、水路装配、测漏注水、
   * 老化与热阻测试、包装,一道冲压和一道机加工都没有。它是组装厂不是零件厂。
   *
   * 这类错误对 B2B 采购是致命的:对方一眼看出工序对不上,整片可信度归零。
   * 所以工厂巡礼题材下,工序只允许从这个清单里挑,不给清单就不许写具体工序名。
   */
  processSteps?: ProcessStep[];
  /**
   * Aivoya 新增：用户选定的工厂档次（老旧/中等/新厂/智能/转型中）。
   * 只影响车间的视觉质感，不影响工序、设备形态与检测项 ——
   * 老厂和智能厂做同一道超声焊接，动作是一样的。
   * 不给就不注入背景描述，不替用户默认一档。
   */
  facilityTier?: import("../assets/scenes.js").FacilityTier;
}

/** 一道真实工序。station 是 SOP 里的工站名,原样保留,不做美化改写。 */
export interface ProcessStep {
  /** SOP 中的工站序号,用于保持生产顺序。 */
  seq: number;
  /** 工站名称,如「超声焊接」「测漏称重」。 */
  station: string;
  /** 该工序属于哪一段(泵头组装/水路装配/测试/包装…),可空。 */
  segment?: string;
  /** 这道工序适不适合入镜。有些工站(如贴条码)画面上没有信息量。 */
  filmable?: boolean;
}

// 产品类→网搜真实外观可行;场所/品牌(专有名词)→网搜不可靠,必须引导上传真实素材。
//
// Aivoya 新增 process:锚的既不是产品外观也不是某个具体场所,而是【这个产品要经过哪些工序】。
// 工厂巡礼片里画面主体是工序本身(冲压/加工/装配/检测/仓储),它必须由产品的材质与结构推导
// 出来 —— 否则就会出现「一个水冷散热器的片子里放了一段冲压线,而没人说得清冲的是什么」。
// 这正是 owner 2026-08-26 审片时点出的第一个问题。
export type GroundingMode = "product" | "venue" | "process";

// ── 出镜方式(人物维度)──────────────────────────────────────────────────────────
// 同一题材,出镜方式不同 → 脚本完全不同(纯产品沉浸 vs 真人对镜口播带货)。
// product=纯产品无真人; real-host=真人出镜对镜口播(测评/带货); real-scene=真人场景
// 自然使用(不一定对镜); digital-host=数字人主播口播。
export type PresenterMode = "product" | "real-host" | "real-scene" | "digital-host";

export const PRESENTER_LABELS: Record<PresenterMode, string> = {
  product: "纯产品(无真人)",
  "real-host": "真人口播带货",
  "real-scene": "真人场景使用",
  "digital-host": "数字人口播",
};

/** UI 选择器用的有序列表(短标签 + 一句说明)。 */
export const PRESENTER_MODES_UI: { mode: PresenterMode; label: string; hint: string }[] = [
  { mode: "product", label: "纯产品", hint: "无真人,产品沉浸" },
  { mode: "real-host", label: "真人口播", hint: "真人出镜对镜带货" },
  { mode: "real-scene", label: "真人场景", hint: "真人场景自然使用" },
  { mode: "digital-host", label: "数字人", hint: "数字人主播口播" },
];

/**
 * 按平台 + 题材给默认出镜方式(用户可手动覆盖)。
 * 小红书/抖音/快手种草 → 真人口播测评;货架电商主图视频(淘宝/天猫/京东/拼多多/Amazon…)
 * → 纯产品/场景为主;品牌宣传片 → 真人场景代入。
 */
export function defaultPresenter(platform?: string, genreId?: string): PresenterMode {
  const p = (platform || "").toLowerCase();
  if (/小红书|xiaohongshu|red|抖音|douyin|tiktok|快手|kuaishou|视频号/.test(p)) return "real-host";
  if (/淘宝|天猫|taobao|tmall|京东|jd|拼多多|pdd|1688|amazon|temu|shopee|ebay/.test(p)) return "product";
  if (genreId === "品牌宣传片") return "real-scene";
  // 工厂巡礼必须是纯产品/纯工序。两个理由,后一个是硬的:
  //  ① B2B 采购看的是工艺证明,不是有人对着镜头讲话;
  //  ② 火山方舟对含真人的参考图直接 400 InputImageSensitiveContentDetected.PrivacyInformation
  //     —— 2026-08-26 实测,题材落到种草带出真人首帧,整条链路当场断在这里。
  if (genreId === "工厂巡礼") return "product";
  return "real-host"; // 种草默认带真人,更贴近即梦/竞品的口播带货形态
}

/**
 * 出镜方式给编剧的指令块(纯产品返回空串)。真人/数字人模式注入「出镜+口播+真实感」要点,
 * 真实感要点对齐 seedance-skills 的 16-human-realism 与 video-realism 的不完美/微表情层。
 * 逐镜首帧/图生视频阶段会把完整的 human-realism skill 注进画面提示词;这里只管脚本写对。
 */
export function presenterDirective(mode: PresenterMode, ctx: ScreenwriterCtx): string {
  if (mode === "product") return "";
  const who = ctx.presenterDesc?.trim()
    ? `出镜人物(全程同一人,逐镜保持一致):${ctx.presenterDesc.trim()}`
    : `出镜人物:一位贴合主体调性、长相自然可信的真人(由AI按真实感生成,全程同一人、逐镜保持一致)`;
  const realism =
    "真实感铁律:真人皮肤有毛孔/细纹、不完美不磨皮(完美光滑=AI感);手持轻微呼吸晃动、自然微表情" +
    "(抿嘴/微挑眉/点头/眼神聚焦产品0.5秒);UGC实拍质感、自然光、像达人随手拍;人物自然不变形。";
  const consistency =
    "★一致性:每镜首帧都要重新锚定这位人物(单镜≤6秒,长镜及时切镜),避免长镜人脸漂移。";
  if (mode === "real-host") {
    return (
      `\n【出镜方式·真人口播带货】全程一位真人出镜、对镜口播(像小红书/抖音达人测评带货),每镜都有人物在画面里讲。\n` +
      `${who}\n` +
      `dialogue=该镜的口播话术(第一人称、口语、像真人种草讲解,不是旁白);每镜firstFramePrompt=这位真人 + 产品同框、对镜或看产品的真实画面。\n` +
      `${realism}\n${consistency}\n`
    );
  }
  if (mode === "real-scene") {
    return (
      `\n【出镜方式·真人场景使用】一位真人在真实生活场景里自然使用/体验主体,重代入感,可少量口播或不直接对镜。\n` +
      `${who}\n` +
      `dialogue=自然的内心独白/轻口播(可少可无);每镜firstFramePrompt=这位真人在真实场景中与主体自然互动。\n` +
      `${realism}\n${consistency}\n`
    );
  }
  // digital-host
  return (
    `\n【出镜方式·数字人口播】一位数字人主播口播讲解(知识清晰、专业亲和),适合知识型/品牌型口播带货。\n` +
    `${who}\n` +
    `dialogue=主播口播讲解词(清晰、有条理、带钩子);每镜firstFramePrompt=数字人主播出镜 + 产品/卖点可视化。\n` +
    `人物与口型自然可信,正式但不僵硬。${consistency}\n`
  );
}

export interface VideoGenre {
  id: string;
  aliases: string[];
  label: string;
  groundingMode: GroundingMode;
  defaultDurationS: number;
  shotRange: [number, number]; // [最少, 最多] 镜头
  /** 该题材的创意角度(用于 best-of-N 多样化候选)。 */
  angles: { name: string; brief: string }[];
  /** 评优维度(由题材决定:种草看钩子/卖点,宣传片看气势/格调/情感)。 */
  judgeDimensions: string[];
  /** 该题材的编剧 system prompt(创意框架)。 */
  buildScreenwriterPrompt(ctx: ScreenwriterCtx, angle?: { name: string; brief: string }): string;
}

// ── 共享方法论(所有题材拼用)────────────────────────────────────────────────────
export const CHARS_PER_SECOND = 3.5; // 每秒口播字数预算(留呼吸/停顿),与旧 video-script-pipeline 一致
export const SECONDS_PER_SHOT = 5;   // 平均每镜秒数,用总时长 ÷ 它推算镜头数
export const MAX_SHOTS = 12;         // 多镜成片硬上限(与 storyboard-frames/video 路由一致)

/** 由目标总时长推算镜头数:总时长 ÷ 每镜秒数,夹在题材下限与硬上限之间。 */
export function shotsForDuration(durationS: number, genre: VideoGenre): number {
  const lo = genre.shotRange[0];
  return Math.max(lo, Math.min(MAX_SHOTS, Math.round(durationS / SECONDS_PER_SHOT)));
}

/** 电影级运镜词库提示。 */
export const CAMERA_METHODOLOGY =
  "运镜像导演:推/拉/摇/移/环绕/升降/跟拍/特写/固定,镜头间有节奏与呼吸,大气克制不炫技。";

/** 真实质感(反 AI 感)。 */
export const REALISM_RULE =
  "实拍原生质感、自然光影、真实非AI感,人物与主体自然不变形,细节经得起放大。";

/** 合规铁律(食品功效/编造数字/认证/竞品)。 */
export const COMPLIANCE_RULE =
  "★合规:不编造认证编号/检测报告/品牌授权/销量/好评率/星级/奖项;价格、含量、面积、星级等任何具体" +
  "数字无真实数据就用氛围表达或留空,绝不编造;对比只用「市面普通款」不出现真实竞品名;食品不夸大功效。";

/** 给定镜头数/时长,生成台词预算说明。 */
export function pacingNote(durationS: number, language: string): string {
  const lang = !language || language === "中文" ? "中文" : language;
  return `台词/旁白语言${lang};每镜台词字数 ≤ 镜头秒数 × ${CHARS_PER_SECOND},口语偏慢有留白,不是每镜都说话。`;
}

// ── 评优(best-of-N → 挑互补的前 K)──────────────────────────────────────────────
export interface JudgeReview {
  cand: number;       // 1-based 候选编号
  total: number;
  dims: Record<string, number>;
  comment: string;
}
export interface JudgeResult {
  reviews: JudgeReview[];
  top: number[];      // 1-based,挑出的若干候选编号(策略互补)
  why: string;
}

/** 评委 system prompt:按题材维度打分,挑出互补的前 K 个。 */
export function buildJudgePrompt(genre: VideoGenre, subject: string, candCount: number, pick: number): string {
  return (
    `你是资深创意总监,评审 ${candCount} 份同一主体(${subject})的【${genre.label}】分镜脚本,挑出最优且【策略互补】的 ${pick} 份给客户选。\n` +
    `评分维度(各1-10):${genre.judgeDimensions.join("、")}。同时把关合规(有编造数字/功效/星级/竞品的扣分)。\n` +
    `挑选时优先选「整体完成度高 + 彼此策略不同」的组合,给客户最大选择空间,并避开有合规风险的候选。\n` +
    `只输出JSON:{"reviews":[{"cand":编号,"total":总分,"dims":{${genre.judgeDimensions.map((d) => `"${d}":分`).join(",")}},"comment":"一句点评"}],"top":[${Array.from({ length: pick }, () => "编号").join(",")}],"why":"为什么这几份最优且互补"}`
  );
}
