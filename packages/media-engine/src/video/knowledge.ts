// ── 视频生成知识库 · 蒸馏常量(编进代码,自动生成时真正起作用)──────────────────────
//
// 来源 = 主仓 `电商平台SOP/视频生成SOP/`(未入库、不进部署包),所以**不能运行时读 markdown**,
// 把"最该注入的部分"蒸馏成 TS 常量编进代码 —— 类比图片侧 `knowledge-base.ts` 的 `PLATFORM_EXAMPLES`
// 注进 `/api/expand-prompt`。
//
// 三层来源:
//   ② 爆款层(few-shot/钩子)→ `爆款拆解知识库/0{1,2,3,4}-*.md` 的 §七(引擎 JSON)+ §三(钩子库)。
//   ③ 技法层(运镜/灯光)  → `seedance技法库/01-通用技法.md` 的 §三(运镜词库)+ §四(灯光卡)。
// 喂给谁:
//   · GENRE_FEWSHOT / GENRE_HOOKS → 各题材 `buildScreenwriterPrompt`(configs.ts)。
//   · CAMERA_VOCAB / LIGHTING_CARDS → `buildVideoCOTSystemPrompt`(prompt-framework.ts §2/§5)。
//
// 合规:示例与钩子均为脱敏/合规版(对齐总纲§七)——不编认证/数字/星级/竞品、场所锚真实素材、
// 食品不夸大功效、品牌片不喊下单。注入时保留这些约束,别引入要编数据的范例。
//
// 真人真实感铁律【不在此重复】:已落在 `_shared.ts` 的 `REALISM_RULE`/`presenterDirective`
// 与 `prompt-framework.ts` 的 §4d。复用,不另起一段。

import type { Storyboard } from "./shared.js";

// 题材 id(对齐 configs.ts 的 VideoGenre.id)。
type GenreId = "电商种草" | "品牌宣传片" | "数字人宣传片" | "工厂巡礼";

// 浓缩 few-shot:每题材 2 条,字段对齐 StoryboardShot;totalDurationS 仅作类型完整性(注入时不渲染它)。
// 取各 KB §七 里最精简的范例,数字均氛围化、不编造。
export const GENRE_FEWSHOT: Record<GenreId, Storyboard[]> = {
  电商种草: [
    {
      genre: "电商种草",
      hook: "切开这一刀,糖水都流出来了",
      tone: "新鲜、产地直发、清爽",
      totalDurationS: 14,
      shots: [
        { index: 0, durationS: 3, camera: "微距慢放", scene: "刀切开果肉,果汁流糖瞬间慢镜", caption: "爆汁", firstFramePrompt: "水果切开果肉爆汁特写,慢镜质感,清新自然光,产品为绝对主体,还原真实外观", anchorHint: "产品高光·切面爆汁" },
        { index: 1, durationS: 4, camera: "空镜+推近", scene: "果园枝头挂果空镜,转产地实拍", dialogue: "刚从树上摘下来", caption: "产地直发", firstFramePrompt: "果园枝头挂果空镜,晨光,真实产地感", anchorHint: "信任·产地空镜" },
        { index: 2, durationS: 4, camera: "手持中景", scene: "真人挑果、试吃,满足点头", dialogue: "甜得很扎实", caption: "现摘现发", firstFramePrompt: "真人手持水果试吃,自然光,UGC实拍,不磨皮", anchorHint: "真人·试吃" },
        { index: 3, durationS: 3, camera: "俯拍摆盘", scene: "果肉切块摆盘,手指引导主页", dialogue: "想尝鲜的去主页", caption: "戳主页", firstFramePrompt: "水果切块摆盘俯拍,干净背景,电商质感", anchorHint: "CTA·摆盘定格" },
      ],
    },
    {
      genre: "电商种草",
      hook: "敏感肌换季泛红的姐妹,看这条",
      tone: "真诚、亲和、实测感",
      totalDurationS: 14,
      shots: [
        { index: 0, durationS: 4, camera: "对镜中近景", scene: "真人对镜,手指自己泛红的脸颊", dialogue: "一到换季就泛红", caption: "换季泛红", firstFramePrompt: "真人对镜特写,面部有真实泛红,自然光,皮肤有真实质感不磨皮", anchorHint: "真人·痛点开场" },
        { index: 1, durationS: 3, camera: "微距", scene: "膏体在手背延展特写", dialogue: "质地很水润", caption: "好推开", firstFramePrompt: "面霜膏体手背延展微距特写,柔光,产品质感", anchorHint: "产品·膏体延展" },
        { index: 2, durationS: 4, camera: "半脸对比同框", scene: "左右半脸:涂前 vs 涂后服帖度对比", dialogue: "上脸是真的稳", caption: "前后对比", firstFramePrompt: "真人半脸前后对比同框,自然光,真实皮肤纹理", anchorHint: "信任·前后对比" },
        { index: 3, durationS: 3, camera: "对镜中景", scene: "真人摸脸,手指向左下", dialogue: "同款敏感肌可以试试", caption: "戳左下角", firstFramePrompt: "真人对镜微笑摸脸,产品入镜,自然光", anchorHint: "CTA·艾特人群" },
      ],
    },
  ],
  // Aivoya 新增。两份都刻意做到:无人脸、无编造数字、工序与产品对得上、
  // 景别在全景/中景/特写之间交替。这三点正是 owner 审 v1 时点出的问题。
  工厂巡礼: [
    {
      genre: "工厂巡礼",
      hook: "批次一致性,看得见",
      tone: "克制、工艺导向、可核验",
      totalDurationS: 30,
      shots: [
        { index: 0, durationS: 5, camera: "从单台拉远揭阵列", scene: "加工中心成排布置,主轴运转,地面标线清晰", caption: "机加工", firstFramePrompt: "工业实拍:数控加工中心阵列全景,均匀顶光,无人脸,真实车间质感", anchorHint: "数控加工车间" },
        { index: 1, durationS: 5, camera: "微距缓推", scene: "刀具切入金属件,切屑卷出,冷却液成线", dialogue: "Machined to the finished dimension.", caption: "切削", firstFramePrompt: "微距:刀具切削金属件特写,切屑与冷却液,工业照明,无人物", anchorHint: "数控加工车间" },
        { index: 2, durationS: 5, camera: "轨道横移", scene: "机械臂在传送带上取放零件,工位依次通过", caption: "装配", firstFramePrompt: "工业实拍:自动化装配线机械臂取放零件,传送带,无人脸", anchorHint: "自动化装配线" },
        { index: 3, durationS: 5, camera: "手部特写", scene: "手持卡尺卡住工件,刻度落定", dialogue: "Dimensions checked in process.", caption: "过程检验", firstFramePrompt: "特写:手持卡尺测量金属工件,只见手部不见面孔,冷白检验台光", anchorHint: "品质检测实验室" },
        { index: 4, durationS: 5, camera: "环绕", scene: "三坐标测量机探针接触工件表面,逐点采集", dialogue: "Contact probing on the CMM.", caption: "三坐标", firstFramePrompt: "工业实拍:三坐标测量机探针接触工件,花岗岩平台,无透视投影屏,无人物", anchorHint: "品质检测实验室" },
        { index: 5, durationS: 5, camera: "上摇拉远", scene: "包装完毕的纸箱码放在高位货架,通道延伸", caption: "成品仓储", firstFramePrompt: "工业实拍:成品仓库高位货架与码垛纸箱,通道纵深,无人物", anchorHint: "成品仓储区" },
      ],
    },
    {
      genre: "工厂巡礼",
      hook: "先看检测,再看工序",
      tone: "倒叙、证据先行、冷静",
      totalDurationS: 25,
      shots: [
        { index: 0, durationS: 5, camera: "缓推至读数", scene: "检测台上成品与仪器屏幕并置,数据逐行刷新", dialogue: "Every unit is verified.", caption: "全检", firstFramePrompt: "工业实拍:检测台上的成品与仪表读数特写,冷白光,无人脸", anchorHint: "品质检测实验室" },
        { index: 1, durationS: 5, camera: "微距固定", scene: "密闭腔体内工件表面挂着盐雾水珠", caption: "盐雾", firstFramePrompt: "微距:盐雾试验箱密闭腔体内的金属件,水珠附着,箱体内照明,无人物", anchorHint: "品质检测实验室" },
        { index: 2, durationS: 5, camera: "侧面跟拍", scene: "装配工位依次通过,零件逐个就位", caption: "装配", firstFramePrompt: "工业实拍:装配线工位序列,零件就位,只见手部,无面孔", anchorHint: "自动化装配线" },
        { index: 3, durationS: 5, camera: "俯拍", scene: "成型设备完成一次行程,料件转入下一工位", caption: "成型", firstFramePrompt: "工业实拍:金属成型设备俯拍,料件在工位间流转,无人物", anchorHint: "冲压与钣金车间" },
        { index: 4, durationS: 5, camera: "缓拉揭全景", scene: "整条产线从近及远铺开,照明均匀", firstFramePrompt: "工业实拍:产线全景缓拉,均匀顶光,整洁地面,无人物", anchorHint: "数控加工车间" },
      ],
    },
  ],
  品牌宣传片: [
    {
      genre: "品牌宣传片",
      hook: "这里,值得被看见",
      tone: "大气、人文、邀约",
      totalDurationS: 32,
      shots: [
        { index: 0, durationS: 8, camera: "无人机航拍揭示", scene: "无人机自高空俯冲,云开露出地标全景", dialogue: "这里是这座城", firstFramePrompt: "电影级升级该真实地标航拍,云雾散开揭示全景,单一连贯不拼贴", anchorHint: "锚真实地标航拍素材,不脑补成别处" },
        { index: 1, durationS: 6, camera: "慢动作中景", scene: "街头烟火气,人来人往的生活瞬间", caption: "烟火", firstFramePrompt: "升级该真实人文街景为慢动作温暖质感", anchorHint: "锚真实人文街景素材" },
        { index: 2, durationS: 6, camera: "微距特写", scene: "本地特色美食/手艺细节", firstFramePrompt: "微距升级该真实特色细节,诱人质感", anchorHint: "锚真实特色素材" },
        { index: 3, durationS: 7, camera: "轨道横移", scene: "园区/产业空间匀速扫过,展现实力", caption: "实力", firstFramePrompt: "升级该真实园区空间,从容横移,不编造数字标识", anchorHint: "锚真实园区/产业素材(招商)" },
        { index: 4, durationS: 5, camera: "升降拉远", scene: "地标全景拉远,城市名与邀约浮现", dialogue: "等你来", caption: "城市名 · 邀约", firstFramePrompt: "升级该真实全景为邀约收口,留白置 slogan", anchorHint: "尾镜邀约收口,锚真实地标素材" },
      ],
    },
    {
      genre: "品牌宣传片",
      hook: "时间,有它的答案",
      tone: "大气、克制、留白、电影感",
      totalDurationS: 21,
      shots: [
        { index: 0, durationS: 6, camera: "航拍俯瞰缓推", scene: "建筑外观自高空缓缓推近,晨光铺面", firstFramePrompt: "电影级升级该真实建筑外观,黄金晨光,云雾通透,单一连贯画面不拼贴", anchorHint: "锚用户上传的真实外观素材,不改建筑本身" },
        { index: 1, durationS: 5, camera: "环绕", scene: "大堂空间绕行一周,质感陈设", caption: "匠心", firstFramePrompt: "电影级升级该真实大堂打光与构图,高级氛围,不改空间", anchorHint: "锚真实大堂素材" },
        { index: 2, durationS: 6, camera: "跟拍中景", scene: "一位工作人员的服务瞬间,自然光", dialogue: "把每一刻,做到温度", caption: "温度", firstFramePrompt: "电影级升级该真实人物场景,自然光,真实不磨皮", anchorHint: "锚真实人物/服务素材,锁脸" },
        { index: 3, durationS: 4, camera: "升降拉远", scene: "建筑全貌拉远,logo 与 slogan 浮现", caption: "品牌名 · slogan", firstFramePrompt: "升级该真实全貌为收口定格,留白置 logo,不喊下单", anchorHint: "尾镜品牌收口,锚真实全貌素材" },
      ],
    },
  ],
  数字人宣传片: [
    {
      genre: "数字人宣传片",
      hook: "3步选对,看完省一笔冤枉钱",
      tone: "专业亲和、信息密、口语化",
      totalDurationS: 26,
      shots: [
        { index: 0, durationS: 4, camera: "数字人正面中景", scene: "数字人主播正面点题", dialogue: "选这个总踩坑?3步讲清楚", caption: "3步选对", firstFramePrompt: "数字人主播正面口播,简洁书桌背景,口型自然", anchorHint: "host首镜,数字人正面,spokesperson锚定", kind: "host" },
        { index: 1, durationS: 6, camera: "空镜示意", scene: "示意图/产品空镜承接第一点", dialogue: "", caption: "①核心特征", firstFramePrompt: "产品特写空镜或要点示意图,干净背景", anchorHint: "space空镜,承接口播点1", kind: "space" },
        { index: 2, durationS: 6, camera: "数字人正面中景", scene: "数字人讲第二点,自然手势", dialogue: "再看它适合的使用场景", caption: "②看场景", firstFramePrompt: "数字人正面口播配手势,表情自然", anchorHint: "host口播点2,同一数字人", kind: "host" },
        { index: 3, durationS: 6, camera: "空镜示意", scene: "场景空镜承接第二点", dialogue: "", caption: "③对场景", firstFramePrompt: "使用场景空镜,氛围自然", anchorHint: "space空镜,host/space交替", kind: "space" },
        { index: 4, durationS: 4, camera: "数字人正面定格", scene: "数字人回正面收口邀请", dialogue: "想了解哪点?评论区告诉我", caption: "评论区聊", firstFramePrompt: "数字人正面微笑收口,简洁背景", anchorHint: "host尾镜,数字人正面,首尾呼应", kind: "host" },
      ],
    },
    {
      genre: "数字人宣传片",
      hook: "开阔大堂,是宾客抵达的第一印象",
      tone: "专业、有温度、讲价值不看图说话",
      totalDurationS: 25,
      shots: [
        { index: 0, durationS: 5, camera: "数字人正面中景", scene: "主播开场欢迎、点题", dialogue: "走进这里,先被这份气度打动", caption: "", firstFramePrompt: "数字人主播正面口播,温暖打光,简洁背景,口型自然", anchorHint: "host首镜,数字人正面", kind: "host" },
        { index: 1, durationS: 6, camera: "云台穿行", scene: "大堂空间从容穿行,质感陈设", dialogue: "", caption: "", firstFramePrompt: "电影级升级该真实大堂打光与构图,高级氛围,不改空间本身", anchorHint: "大堂", kind: "space" },
        { index: 2, durationS: 5, camera: "数字人正面中景", scene: "主播承接,讲为什么这处重要", dialogue: "细节里,藏着待客的用心", caption: "用心", firstFramePrompt: "数字人正面口播配自然手势,表情亲和", anchorHint: "host口播,同一数字人", kind: "host" },
        { index: 3, durationS: 5, camera: "微距特写", scene: "客房/器物细节极近特写", dialogue: "", caption: "", firstFramePrompt: "微距升级该真实细节质感,柔光,浅景深,不改空间本身", anchorHint: "客房", kind: "space" },
        { index: 4, durationS: 4, camera: "数字人正面定格", scene: "主播收口邀请", dialogue: "期待与你,在此相见", caption: "期待相见", firstFramePrompt: "数字人正面微笑收口,温暖打光,简洁背景", anchorHint: "host尾镜,首尾呼应", kind: "host" },
      ],
    },
  ],
};

// 每题材精选钩子类型(各 ~6 条),取各 KB §三 钩子库的高频/高价值子集。
// 用法:第 1 镜钩子必须从中挑一类并围绕用户主体【具体化】(不照抄示例措辞)。
export const GENRE_HOOKS: Record<GenreId, string[]> = {
  电商种草: [
    "痛点直击:把目标人群每天的真实困扰一句话点破",
    "效果前置(高光开场):0.5s 拉丝/爆汁/质感特写 + 一句大字结果",
    "反差/正话反说:「劝你别买…不然停不下来」式先抑后扬",
    "人群锚定:「敏感肌/通勤党/带娃的姐妹,看这条」点名身份",
    "对比(只对市面普通款):分屏同一动作两种结果,看得见的差异",
    "真人开场:真人对镜第一人称「我跟你说个事…」UGC 质感",
  ],
  品牌宣传片: [
    "航拍揭示:无人机自高空俯冲,云开露出地标/外观全景(升级真实素材)",
    "空镜定调:一缕晨光/一扇门/一杯茶的微距空镜缓推,先立氛围",
    "细节微距起手:极致微距落在材质/工艺细节,再缓拉揭全貌",
    "第一人称进入:主观镜头推门而入,以宾客视角串联空间",
    "人物瞬间:一个真实的人的动作/表情近景起手,以人带场",
    "黑屏一句话:黑场 + 一句品牌主张,再切宏大空间",
  ],
  // Aivoya 新增。B2B 采购不吃情绪煽动,钩子必须落在「可核验的能力」上,
  // 且一律不许把产能、认证、客户名写进钩子 —— 那是最容易编造的位置。
  工厂巡礼: [
    "工序起手:一道看得见的成型/加工动作直接开场,不寒暄",
    "问题前置:「批次一致性怎么保证」把采购最担心的一句点破",
    "量具开场:卡尺/千分表/探针落到工件上的特写,以测量动作立信",
    "规模揭示:从单台设备拉远,露出整条产线的阵列",
    "材料起手:原材料或半成品的微距,再顺着工序往下走",
    "成品倒叙:从包装完毕的成品开场,再倒回它是怎么做出来的",
  ],
  数字人宣传片: [
    "利益前置:「3步选对/看完省一笔冤枉钱」把收益讲在最前",
    "直接邀请式:「给我3秒,把这处讲明白」点名邀请观众",
    "提问式:「你是不是也分不清…?」用求解心理留人",
    "结果前置:「走进这里,先被这份气度打动」先甩出最强印象",
    "颠覆认知:「很多人以为…其实正好相反」用纠错钩好奇",
    "悬念前置:「这条讲完,有个细节会让你重新看它」留信息缺口",
  ],
};

// 运镜词库(压成一段可读列表,~20 核心词,中文措辞为主,给编剧写 `camera` 用)。
// 蒸馏自 `seedance技法库/01-通用技法.md` §三。铁律:单镜≤2轴运动;主体不动、镜头绕它动;
// 加 1-2mm 自然手持呼吸感(非死板三脚架、非过度顺滑云台)。
export const CAMERA_VOCAB =
  "运镜词库(写进 camera,中文为主,≤14字取关键词;单镜最多2轴、主体不动镜头绕它动、留1-2mm手持呼吸感):" +
  "缓推近特写 / 从细节拉远揭全景 / 水平摇过 / 云台横移 / 上摇揭层高 / 侧面跟拍(藏脚步穿帮) / " +
  "缓慢环绕 / 转盘慢转360°(奢侈品慢、科技快) / 转角缓揭 / 推向窗揭景 / 推门揭室 / 吊臂升起 / " +
  "俯拍平铺 / 航拍俯冲(地标开场) / 稳定器穿行 / 硬切(配sting音) / 多角度快切 / 慢起加速(速度斜坡) / " +
  "慢镜强调(关键瞬间:拉丝/淋酱/面料飘) / 冻帧再爆 / 换焦引导 / 微距特写(纹理/缝线/工艺) / 定后拉远。" +
  "真人优先 侧面跟拍 / 缓推近 / 手持微漂移,避开 静态宽景全身走(最易暴露AI感)。";

// 灯光/氛围方案库(按品类/时段压成一段,给 firstFramePrompt 用)。
// 蒸馏自 `seedance技法库/01-通用技法.md` §四。用具体词,不用空泛的「电影感」。
export const LIGHTING_CARDS =
  "灯光/氛围卡(写进 firstFramePrompt,用具体词不写空泛cinematic)。" +
  "按品类:奢侈品/珠宝/手表=硬边缘光+单一硬光源+纯黑背景+戏剧阴影;科技3C=冷调中性光+深灰/黑背景+极简;" +
  "美妆护肤=柔和漫射暖光+白/浅粉背景;时尚服饰=工作室仿生活光+温暖+自然环境;" +
  "食品饮品=暖调2700-3200K+45°主光+逆光照蒸汽/酱汁/气泡;家居家具=自然暖光+房间环境。" +
  "按时段/情绪:黄金时段(蜂蜜暖光、长投影,用于外立面/开场);蓝调时刻(深蓝天非全黑、室内暖×室外冷,用于夜景);" +
  "明亮日光(高位太阳、阴影少,用于清晰极简);柔和窗光(单侧、干净阴影,用于真人皮肤/生活方式);" +
  "烛光氛围(温暖私密,用于品牌情感/餐饮);戏剧逆光(剪影、神秘高级,用于品牌艺术)。" +
  "画质锚定:手机实拍质感/商业摄影/浅景深/50mm或85mm镜头/自然光向+色温;真人加 手持微抖+自然窗光。";

// ── 渲染器:把蒸馏常量渲染成可注入提示词的小段(供 configs.ts 调用)─────────────────

// 紧凑 JSON(去多余空格)节省 token;只保留有值字段。
function compactShot(s: Storyboard["shots"][number]): Record<string, unknown> {
  const o: Record<string, unknown> = { durationS: s.durationS, camera: s.camera, scene: s.scene };
  if (s.dialogue) o.dialogue = s.dialogue;
  if (s.caption) o.caption = s.caption;
  o.firstFramePrompt = s.firstFramePrompt;
  if (s.anchorHint) o.anchorHint = s.anchorHint;
  if (s.kind) o.kind = s.kind;
  return o;
}

function compactBoard(b: Storyboard): string {
  return JSON.stringify({ hook: b.hook, tone: b.tone, shots: b.shots.map(compactShot) });
}

/** few-shot 块:渲染该题材 2 条爆款范例(紧凑 JSON)+ 学法说明 + 合规约束。 */
export function renderFewshotBlock(genreId: string): string {
  const boards = GENRE_FEWSHOT[genreId as GenreId];
  if (!boards?.length) return "";
  const lines = boards.map(compactBoard).join("\n");
  return (
    `【参考爆款范例(few-shot,仅学钩子/节奏/镜头结构,内容必须围绕用户主体重写,绝不照抄措辞/场景)】\n` +
    `${lines}\n` +
    `↑ 这是该题材爆款分镜「长什么样」:学它的开场钩子、一镜一卖点的节奏、camera/firstFramePrompt 的写法。` +
    `范例里的数字均已氛围化、不编造;你的输出同样不得编造认证/数字/星级/竞品,场所类锚用户真实素材。\n`
  );
}

/** 钩子块:渲染该题材精选钩子类型,要求第 1 镜从中选一类并具体化。 */
export function renderHooksBlock(genreId: string): string {
  const hooks = GENRE_HOOKS[genreId as GenreId];
  if (!hooks?.length) return "";
  return (
    `【开场钩子库(第1镜必须从这些类型里选一个并围绕用户主体具体化,不要照抄示例)】\n` +
    hooks.map((h, i) => `${i + 1}. ${h}`).join("\n") +
    `\n`
  );
}
