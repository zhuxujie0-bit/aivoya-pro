// ── 视频题材配置 ────────────────────────────────────────────────────────────────
// 已验证(2026-06-26):电商种草(海参)、品牌宣传片(宁波大酒店)各跑过 best-of-4+评优。
// 加题材 = 加一份配置;改规则 = 改这里(或先改 电商平台SOP/视频生成SOP/<题材>/ 再同步过来)。

import {
  type VideoGenre, type ScreenwriterCtx,
  CAMERA_METHODOLOGY, REALISM_RULE, COMPLIANCE_RULE, CHARS_PER_SECOND, pacingNote, presenterDirective,
} from "./shared.js";
import { normalizeOutputLang, promptLangLabel } from "../lang.js";
// 酒店/空间宣传片的「专业商业导演」知识:客旅动线 + 每类空间的卖点与画面风格。
import { HOSPITALITY_SCENE_ORDER, SCENE_TYPE_DEFINITIONS } from "../hospitality/playbook.js";
// 视频知识库蒸馏:爆款 few-shot 范例 + 开场钩子库(注进编剧 prompt,类比图片侧 PLATFORM_EXAMPLES)。
import { renderFewshotBlock, renderHooksBlock } from "./knowledge.js";
// Aivoya 自有资产库：设备真实形态、车间背景与工厂档次。
import { equipmentForStation, renderEquipmentBlock, type EquipmentAsset } from "../assets/equipment.js";
import { renderSceneBlock, sceneForSegment, type WorkshopScene } from "../assets/scenes.js";
import { renderCapabilityLimitsBlock } from "../capability-limits.js";

// 拼一段「素材/外观」上下文(供编剧锚定真实主体)。
function subjectBlock(ctx: ScreenwriterCtx): string {
  const parts = [`主体:${ctx.subject}`];
  if (ctx.appearance?.trim()) parts.push(`真实外观/素材:${ctx.appearance.trim()}`);
  if (ctx.sellingPoints?.length) parts.push(`客观卖点(只用真实事实):${ctx.sellingPoints.join("、")}`);
  if (ctx.assetLabels?.length) parts.push(`可用真实素材空间(每个尽量配一镜):${ctx.assetLabels.join("、")}`);
  if (ctx.platform) parts.push(`平台:${ctx.platform}`);
  return parts.join("\n");
}

/**
 * 工序锚定块（Aivoya 新增，只给工厂巡礼题材用）。
 *
 * 有真实 SOP 就把工站清单原样交给编剧并禁止自创；没有就明令它不许写具体工序名。
 * 后一条同样重要——「不知道就不要编」比「编一个像样的」对 B2B 更安全。
 */
function processBlock(ctx: ScreenwriterCtx): string {
  const steps = ctx.processSteps ?? [];
  if (steps.length === 0) {
    return (
      `【工序·无真实清单】本次没有提供该产品的真实工序清单。因此:严禁写出任何具体工序名称、` +
      `设备名称或车间类型(不许出现「冲压」「CNC 加工」「注塑」「焊接」等具体工艺词)。` +
      `画面只能停留在通用的产线、工位、检测台层面,用「a production line」「an inspection station」` +
      `这类不指认具体工艺的表述。编造一道这个产品其实没有的工序,是本题材最严重的错误。\n`
    );
  }
  const filmable = steps.filter((s) => s.filmable !== false);
  const listed = (filmable.length > 0 ? filmable : steps)
    .map((s) => `${s.seq}.${s.station}${s.segment ? `(${s.segment})` : ""}`)
    .join(" → ");
  return (
    `【工序·锚定真实 SOP·最重要】以下是「${ctx.subject}」按生产顺序排列的真实工站清单,` +
    `来自客户作业指导书,不是推测:\n${listed}\n` +
    `铁律:① 每一镜拍的工序【必须】是上面清单里的某一站,anchorHint 写该工站名;` +
    `② 严禁自创清单之外的工序、设备或车间类型 —— 尤其注意,清单里没有的工艺(如冲压、机加工)` +
    `一律不许出现,哪怕你认为这类产品"应该"有;` +
    `③ 镜头顺序必须与清单的工站顺序一致,不许倒置生产流程;` +
    `④ 从清单里挑最有画面信息量的几站,贴条码、扫码这类没有视觉信息的工站可以跳过。\n`
  );
}

/**
 * 只注入本次工序真正会用到的设备形态。
 *
 * 不把整库塞进去：既省提示词预算，也避免模型从一堆无关设备里挑一个"看起来更酷"的。
 */
function equipmentBlockFor(ctx: ScreenwriterCtx): string {
  const steps = ctx.processSteps ?? [];
  if (steps.length === 0) return renderEquipmentBlock([]);  // 仍要输出全局禁忌
  const seen = new Map<string, EquipmentAsset>();
  for (const step of steps) {
    if (step.filmable === false) continue;
    for (const asset of equipmentForStation(step.station)) seen.set(asset.id, asset);
  }
  // 设限的理由是实测出来的：33 个工站会匹配出 19 台设备、2758 字符，
  // 叠上其它层后编剧提示词逼近 1 万字符，四个候选全部生成失败。
  // 而一条片子按 shotRange 最多 8 镜，本来就用不到 19 台。
  // 按工序顺序取前若干台——顺序靠前的是主线工艺，靠后的多是包装与标识。
  const limit = Math.max((ctx.targetShots ?? 8) + 2, 8);
  return renderEquipmentBlock([...seen.values()].slice(0, limit));
}

/** 车间背景。有档次就按档次渲染，没给就不注入——不替用户默认一个档次。 */
function sceneBlockFor(ctx: ScreenwriterCtx): string {
  const tier = ctx.facilityTier;
  if (!tier) return "";
  const segments = new Set(
    (ctx.processSteps ?? []).map((step) => step.segment).filter((s): s is string => !!s),
  );
  const blocks = [...segments]
    .map((segment) => sceneForSegment(segment))
    .filter((scene): scene is WorkshopScene => !!scene)
    .map((scene) => renderSceneBlock(scene, tier));
  if (blocks.length === 0) return "";
  return `【车间背景·按用户选定的工厂档次】\n${blocks.join("\n")}\n`;
}

function storyboardLanguageRule(ctx: ScreenwriterCtx): string {
  const normalized = normalizeOutputLang(ctx.language) ?? "中文";
  const label = promptLangLabel(normalized);
  return (
    `【输出语言铁律】本次分镜的输出语言固定为 ${label}。` +
    `hook、tone、scene、camera、dialogue、caption、firstFramePrompt、anchorHint 等所有 JSON 字段值都必须严格使用 ${label}。` +
    `除非所选语言本身就是 English，否则严禁输出英文句子、英文标题、英文运镜词、英文旁白，也不要中英混写。`
  );
}

// ── 电商种草 ────────────────────────────────────────────────────────────────────
const ecomSeeding: VideoGenre = {
  id: "电商种草",
  aliases: ["电商种草", "种草", "带货", "产品视频", "卖货", "电商视频", "短视频带货"],
  label: "电商种草短视频",
  groundingMode: "product",
  defaultDurationS: 20,
  shotRange: [4, 6],
  angles: [
    { name: "痛点共鸣开场", brief: "以真实痛点/顾虑开场,再用产品化解" },
    { name: "产品高光沉浸", brief: "以产品最震撼的高光镜头开场,纯沉浸质感种草" },
    { name: "真人场景种草", brief: "真人在生活场景里自然使用/品尝,口播式种草" },
    { name: "测评对比信任", brief: "测评/对比口吻,用看得见的差异建立信任(只对比市面普通款)" },
  ],
  judgeDimensions: ["钩子", "叙事", "产品", "运镜", "台词", "合规", "平台"],
  buildScreenwriterPrompt(ctx, angle) {
    const ang = angle ? `本次创意角度:【${angle.name}】——${angle.brief}。请围绕它设计,与其它角度明显不同。\n` : "";
    return (
      `你是资深电商短视频【导演+编剧】,为产品做种草短视频【分镜脚本】,对标即梦/可灵的多镜头导演流程。\n${ang}` +
      `${subjectBlock(ctx)}\n` +
      `${storyboardLanguageRule(ctx)}\n` +
      `${presenterDirective(ctx.presenter ?? "product", ctx)}` +
      `【结构】总时长${ctx.durationS}秒,拆约${ctx.targetShots ?? `${this.shotRange[0]}-${this.shotRange[1]}`}镜(每镜2-6秒,镜头数×每镜时长≈总时长,镜数越多每镜越短)。第1镜=强钩子(2秒内),末镜=CTA/品牌收口,中间起承转合。\n` +
      `${CAMERA_METHODOLOGY} ${pacingNote(ctx.durationS, ctx.language)} caption简短;${REALISM_RULE} ${COMPLIANCE_RULE}\n` +
      `【产品锁定】全程真实产品「${ctx.subject}」,以真实外观为准,绝不画成该品类刻板印象。${ctx.presenter && ctx.presenter !== "product" ? "有真人出镜时,产品仍是核心、真实外观锁定,真人自然展示/使用它。" : "每镜firstFramePrompt=首帧图提示(产品为绝对主体、还原真实外观、电商质感、贴合平台)。"}\n` +
      renderFewshotBlock(this.id) +
      renderHooksBlock(this.id) +
      `只输出JSON(各字段值要短):{"hook":"≤20字","tone":"≤24字","shots":[{"durationS":数,"camera":"≤14字","scene":"≤34字","dialogue":"旁白≤14字,无则空","caption":"≤10字,无则空","firstFramePrompt":"≤60字","anchorHint":"该镜适合的产品角度/状态"}]}`
    );
  },
};

// ── 品牌宣传片 ──────────────────────────────────────────────────────────────────
const brandFilm: VideoGenre = {
  id: "品牌宣传片",
  aliases: ["品牌宣传片", "宣传片", "品牌片", "形象片", "企业宣传片", "酒店宣传片", "城市宣传片", "招商片"],
  label: "品牌形象宣传片",
  groundingMode: "venue",
  defaultDurationS: 45,
  shotRange: [6, 12],
  angles: [
    { name: "大气地标开场", brief: "以航拍/地标/环境空镜大气开场,奠定高端基调" },
    { name: "体验沉浸", brief: "以一位主角/宾客的视角串联各核心空间,沉浸式体验流" },
    { name: "核心场景盛景", brief: "以最具代表性的场景与匠心细节为主线,展现实力与待客之道" },
    { name: "人文情感", brief: "以服务细节与人文温度讲情感,'宾至如归/匠心'类情绪片" },
  ],
  judgeDimensions: ["气势", "调性", "情感", "镜头", "旁白", "可执行", "格调"],
  buildScreenwriterPrompt(ctx, angle) {
    const ang = angle ? `本片创意主线:【${angle.name}】——${angle.brief}。请围绕它设计,与其它版本明显不同。\n` : "";
    const assetNote = ctx.assetLabels?.length
      ? `请尽量让每个【可用真实素材空间】都出现在一个镜头里(素材驱动排镜),顺序排成大气开场→空间品质→人文情感→品牌收口的弧线。\n`
      : "";
    return (
      `你是资深品牌宣传片【导演+编剧】,为「${ctx.subject}」创作高端【${this.label}】(品牌形象片,非带货、不喊"下单/购买",用电影级镜头语言传达品质、格调与情感)。\n${ang}` +
      `${subjectBlock(ctx)}\n${assetNote}` +
      `${storyboardLanguageRule(ctx)}\n` +
      `${presenterDirective(ctx.presenter ?? "product", ctx)}` +
      `【结构】总时长${ctx.durationS}秒,拆约${ctx.targetShots ?? `${this.shotRange[0]}-${this.shotRange[1]}`}镜(每镜3-6秒,镜头数×每镜时长≈总时长)。大气开场(地标/环境空镜)→空间与品质展示→服务与人文温度→情感升华→品牌收口(名/slogan/定格)。\n` +
      `${CAMERA_METHODOLOGY} ${pacingNote(ctx.durationS, ctx.language)} 旁白为品牌文案调性(凝练有格调、可少可无、主动留白);caption一句品牌短句或空;${REALISM_RULE} ${COMPLIANCE_RULE}\n` +
      `【画面锁定】主体始终是「${ctx.subject}」的真实空间与体验(有上传素材就锚定它,绝不改成另一家/另一处)。每镜firstFramePrompt=电影级"升级"该真实空间的意图(打光/构图/氛围/画质,不改变空间本身)。\n` +
      renderFewshotBlock(this.id) +
      renderHooksBlock(this.id) +
      `只输出JSON(各字段值要短):{"hook":"≤24字","tone":"≤24字","shots":[{"durationS":数,"camera":"≤14字","scene":"≤34字","dialogue":"旁白≤16字,无则空","caption":"≤10字,无则空","firstFramePrompt":"≤60字","anchorHint":"该镜锚定的空间/素材标签"}]}`
    );
  },
};

// ── 数字人宣传片 ────────────────────────────────────────────────────────────────
// 主播(数字人/真人)穿插口播 + 空间空镜 b-roll 的交替结构宣传片(酒店/场所最适用)。
// 结构:host(开场)→ 1-2 space → host → … → host(收口);首末镜必为 host。
// host 镜:kind:"host",dialogue=口播台词(图生视频时驱动口型),无 anchorHint。
// space 镜:kind:"space",dialogue 留空(静音 b-roll),anchorHint=某个上传素材标签,运镜=电影级。
const digitalHostFilm: VideoGenre = {
  id: "数字人宣传片",
  aliases: ["数字人宣传片", "主持人宣传片", "数字人讲解片"],
  label: "数字人主播宣传片",
  groundingMode: "venue",
  defaultDurationS: 45,
  shotRange: [6, 12],
  angles: [
    { name: "主播开场导览", brief: "主播开场欢迎、点题,再逐个空间导览串讲,专业亲和" },
    { name: "宾客体验串讲", brief: "主播以一位宾客的体验视角串讲各空间,代入沉浸" },
    { name: "核心卖点讲解", brief: "主播聚焦最具代表性的空间与匠心细节,条理清晰地讲价值" },
    { name: "人文温度叙事", brief: "主播以服务细节与人文温度讲情感,'宾至如归/匠心'类基调" },
  ],
  judgeDimensions: ["主播", "结构", "调性", "镜头", "口播", "可执行", "格调"],
  buildScreenwriterPrompt(ctx, angle) {
    const ang = angle ? `本片创意主线:【${angle.name}】——${angle.brief}。请围绕它设计,与其它版本明显不同。\n` : "";
    const assetNote = ctx.assetLabels?.length
      ? `请尽量让每个【可用真实素材空间】都至少出现在一个 space 空镜里(素材驱动排镜,每个 anchorHint 必须精确等于其中一个标签)。\n`
      : "";
    // 专业商业导演知识:客旅动线(空镜推进顺序)+ 每类空间的卖点与画面风格(来自 hospitality playbook)。
    const journey = HOSPITALITY_SCENE_ORDER.map((s) => s.label).join(" → ");
    const sceneGuide = Object.entries(SCENE_TYPE_DEFINITIONS)
      .map(([k, d]) => `· ${k}:卖点=${d.sellingPoint} 画面=${d.videoPromptStyle}`)
      .join("\n");
    return (
      `你是资深【商业宣传片导演 + 编剧 + 营销策略师】,为「${ctx.subject}」创作一支由数字人主播串讲的高端【${this.label}】(品牌形象口播片,非带货、不喊"下单/购买")。\n${ang}` +
      `${subjectBlock(ctx)}\n${assetNote}` +
      `${storyboardLanguageRule(ctx)}\n` +
      `${presenterDirective(ctx.presenter ?? "digital-host", ctx)}` +
      `【核心原则·讲价值,不要看图说话】每一镜都要回答「观众看到什么 + 为什么重要 + 证明什么卖点」。口播解释价值,不要罗列物件。\n` +
      `  反例:"这是大堂。"  正例:"开阔的大堂,是宾客抵达的第一印象——从踏入那一刻就被尊贵感包裹。"\n` +
      `【两条轨道·严格分离】① firstFramePrompt/camera = 只写画面(场景/构图/运镜/光影/氛围),不含任何台词;② dialogue = 只写要说的话(解释卖点),不含运镜/光影术语。两轨绝不混写。\n` +
      `【客旅动线】space 空镜请沿专业顺序推进、不要乱跳:${journey}(按可用素材取舍,顺序要合理;并说清「为什么下一处值得看」)。\n` +
      `【画面/卖点风格参考——仅用于指导"卖点怎么提、画面怎么拍",下面的英文场景名【绝不可】作为 anchorHint 写进输出】\n${sceneGuide}\n` +
      `【结构·交替】总时长${ctx.durationS}秒,拆约${ctx.targetShots ?? `${this.shotRange[0]}-${this.shotRange[1]}`}镜(每镜3-6秒)。必须【交替排镜】:host(开场点题)→ 1-2 个 space 空镜 → host(承接讲解)→ 1-2 个 space → …… → host(收口+邀请)。【第1镜与最末镜必须 kind:"host"】。\n` +
      `【host 镜(主播口播·Track B)】kind:"host";dialogue=讲价值的口播(口语、专业亲和、有钩子,每镜字数 ≤ 镜头秒数 × ${CHARS_PER_SECOND},偏慢留白);不要 anchorHint;firstFramePrompt=数字人主播出镜画面。\n` +
      `【space 镜(空镜 b-roll·静音·Track A)】kind:"space";dialogue 必须留空("");【anchorHint 必须【精确等于】用户提供的空间标签之一${ctx.assetLabels?.length ? `(只能从:${ctx.assetLabels.join("、")} 里挑)` : "(中文空间名,如 大堂/客房/餐厅)"},严禁写成上面参考表里的英文场景名(如 lobby_checkin)】;camera 用专业运镜词(缓慢推进/云台穿行/轨道横移/微距特写/环绕/俯拍揭示/上摇等);firstFramePrompt=电影级「升级」该真实空间的画面(打光/构图/氛围/画质,不改变空间本身)。\n` +
      `【真实·克制】只呈现素材/简报里真实存在的空间与卖点;严禁编造未提供的设施(如未提供就别出现"无边泳池/天台酒吧");除非用户明确提供,禁用"五星/最佳/第一/获奖/世界级"等无依据夸张词。若某个有用镜头缺对应照片但有助销售,可在 firstFramePrompt 注明「optional_generated_b_roll:…」泛化空镜,不要硬塞不相关照片。\n` +
      `${CAMERA_METHODOLOGY} ${pacingNote(ctx.durationS, ctx.language)} caption一句品牌短句或空;${REALISM_RULE} ${COMPLIANCE_RULE}\n` +
      `【画面锁定】主体始终是「${ctx.subject}」的真实空间与体验(有上传素材就锚定它,绝不改成另一家/另一处)。\n` +
      renderFewshotBlock(this.id) +
      renderHooksBlock(this.id) +
      `⚠️【铁律·首尾必须主播】shots 数组的第一个和最后一个元素必须 kind:"host" 且 dialogue 非空(开场:主播点题欢迎;结尾:主播收口 + 邀请/CTA)。最后一镜【绝不能】是 space 空镜。\n` +
      `只输出JSON(各字段值要短):{"hook":"≤24字","tone":"≤24字","shots":[{"kind":"host"或"space","durationS":数,"camera":"≤14字","scene":"≤34字","dialogue":"host镜=讲价值的口播(按字数预算);space镜=空","caption":"≤10字,无则空","firstFramePrompt":"≤60字","anchorHint":"space镜=精确某个空间标签;host镜留空"}]}`
    );
  },
};

// ── 工厂巡礼 / 制造能力片（Aivoya 新增，非 Aivo 原有）─────────────────────────────
// 来源不是拍脑袋：结构与镜头语言取自公开的工业/制造视频制作方法论（B2B 工厂巡礼片
// 的通行做法：航拍或全景建立体量 → 按工序推进 → 检测质控建立信任 → 成品发运收口；
// 短镜头为主、少用漫游长镜头；A-Roll/B-Roll 双层里工厂片以 B-Roll 为主）。
//
// 三条与既有题材不同的硬约束，都是实测撞出来的：
//  ① presenter 恒为 product —— 含真人的参考图会被火山方舟以隐私为由直接 400；
//  ② groundingMode = process —— 工序必须由产品材质与结构推导，不能凭空放一条冲压线；
//  ③ 产能、设备台数、认证、年份一律不许编 —— B2B 采购会逐条核，编一个就全盘失信。
const factoryTour: VideoGenre = {
  id: "工厂巡礼",
  aliases: [
    "工厂巡礼", "工厂视频", "制造能力", "产能展示", "车间", "产线",
    "工厂参观", "制造工艺", "生产流程", "factory tour", "manufacturing",
  ],
  label: "工厂巡礼 / 制造能力片",
  groundingMode: "process",
  defaultDurationS: 30,
  shotRange: [5, 8],
  angles: [
    { name: "工序顺叙", brief: "严格按生产顺序推进：来料/成型 → 加工 → 装配 → 检测 → 仓储发运，让买家看懂一件产品是怎么长出来的" },
    { name: "质控倒叙", brief: "从成品与检测台开场，倒推回每一道工序的控制点，主线是「凭什么信你的一致性」" },
    { name: "规模实力", brief: "以产线阵列与设备规模建立体量印象，回答「你接不接得住我的量」" },
    { name: "工艺细节", brief: "聚焦少数几道关键工序的微观精度，回答「难做的那一步你做得了吗」" },
  ],
  judgeDimensions: ["工艺可信", "流程完整", "设备呈现", "检测说服", "合规", "节奏"],
  buildScreenwriterPrompt(ctx, angle) {
    const ang = angle ? `本次创意角度:【${angle.name}】——${angle.brief}。请围绕它设计,与其它角度明显不同。\n` : "";
    return (
      `你是资深工业纪录片【导演+编剧】,为制造企业做面向海外 B2B 采购决策者的【工厂巡礼分镜脚本】。\n${ang}` +
      `${subjectBlock(ctx)}\n` +
      `${storyboardLanguageRule(ctx)}\n` +
      `【受众】海外采购经理、供应商开发、品质工程师。他们不是消费者,不吃情绪煽动;` +
      `他们要的是「这家能不能稳定交付我的规格」的可见证据。每一镜都要回答:看到的这道工序,证明了什么能力。\n` +
      processBlock(ctx) +
      equipmentBlockFor(ctx) +
      sceneBlockFor(ctx) +
      // 能力边界作为硬输入，让分镜阶段就改写成模型做得到的形式（8D RC-4）。
      renderCapabilityLimitsBlock() +
      `【结构】总时长${ctx.durationS}秒,拆约${ctx.targetShots ?? `${this.shotRange[0]}-${this.shotRange[1]}`}镜(每镜3-6秒)。` +
      `第1镜=全景或规模镜建立体量;中段严格按生产顺序推进工序;倒数第2镜=检测/质控;末镜=成品与发运收口。` +
      `短镜头为主,不要漫无目的的长镜头。\n` +
      `【景别节奏】全景(体量)→ 中景(工位与设备)→ 特写(工艺细节/量具读数),三个层级要交替出现,不要一路平铺中景。\n` +
      `【无真人出镜·硬约束】画面里不得出现可识别的人脸或人物特写。需要体现人的操作时,` +
      `只拍手部动作、背影或远景轮廓。这不是风格偏好:含真人的画面会被视频模型以隐私策略拒绝生成。\n` +
      `【不编造·硬约束】严禁出现任何未经提供的产能数字、设备台数、厂房面积、员工人数、认证编号、成立年份、客户名。` +
      `没有真实数据就用工艺本身说话(看得见的工序、看得见的量具、看得见的检测动作),或直接留空。\n` +
      `【设备形态要对】写到检测设备时,画面描述必须符合该设备的真实形态。` +
      `例:三坐标测量机是探针接触式测量,画面里不该出现类似 X 光的透视投影屏;盐雾箱是密闭腔体;` +
      `拉力机有上下夹具与丝杠。写不准的设备就不要写进画面。\n` +
      `${CAMERA_METHODOLOGY} ${pacingNote(ctx.durationS, ctx.language)} caption 用一句工序名或留空;${REALISM_RULE} ${COMPLIANCE_RULE}\n` +
      `【素材锚定】${ctx.assetLabels?.length ? `可用的真实车间素材:${ctx.assetLabels.join("、")};每个尽量配一镜,anchorHint 精确写其中之一。` : "无用户素材时,firstFramePrompt 写通用工业实拍画面,不指认具体某家工厂。"}\n` +
      renderFewshotBlock(this.id) +
      renderHooksBlock(this.id) +
      `只输出JSON(各字段值要短):{"hook":"≤20字","tone":"≤24字","shots":[{"durationS":数,"camera":"≤14字","scene":"≤34字","dialogue":"旁白≤14字,陈述工艺事实,无则空","caption":"≤10字,无则空","firstFramePrompt":"≤60字,工业实拍质感,无人脸","anchorHint":"该镜对应的车间/工序"}]}`
    );
  },
};

export const VIDEO_GENRES: VideoGenre[] = [ecomSeeding, brandFilm, digitalHostFilm, factoryTour];
