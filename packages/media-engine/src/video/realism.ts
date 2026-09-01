// Higgsfield-grade realism layer for SZYQAI video prompts.
//
// Additive module — applied on top of the existing buildVideoCOTSystemPrompt
// in src/lib/prompt-framework.ts via applyRealismLayer(). When creatorRef is
// empty, applyRealismLayer returns the base prompt unchanged (zero regression).

export type CreatorRefId =
  | "小红书测评"
  | "抖音直播切片"
  | "探店博主第一视角"
  | "开箱博主桌面视角"
  | "Reels morning routine"
  | "TikTok haul"
  | "Instagram unboxing";

export interface CreatorReference {
  id: CreatorRefId;
  market: "CN" | "EN";
  label: string;
  injection: string;
}

export const CREATOR_REFERENCES_CN: Record<string, CreatorReference> = {
  "小红书测评": {
    id: "小红书测评",
    market: "CN",
    label: "小红书测评",
    injection:
      "前置摄像头自拍视角，柔和侧窗光（化妆台旁的自然光），微低角度，温暖个人化氛围。镜头里能看到一个用过一半的口红、化妆刷、或开着盖子的化妆水。穿着轻松（家居服或简单T恤），头发自然散落带几根碎发。神情真诚不做作，像跟好朋友推荐。",
  },
  "抖音直播切片": {
    id: "抖音直播切片",
    market: "CN",
    label: "抖音直播切片",
    injection:
      "近距离慢推镜头，主播看向镜头，眼神里有环形灯倒影，垂直9:16构图。背景看起来像直播间一角（货架/补光灯/小摆件隐约可见）。说话节奏快、有手势、有'家人们'的口播感。'3、2、1上链接'的紧迫感和真实直播切片的颗粒质感。",
  },
  "探店博主第一视角": {
    id: "探店博主第一视角",
    market: "CN",
    label: "探店第一视角",
    injection:
      "手持POV第一视角，轻微广角镜头，行走的微微呼吸感（脚步带动的轻晃），环境音清晰可闻（脚步声、餐具碰撞、店内人声）。镜头摇晃自然，像iPhone前置摄像头边走边拍。'家人们看看这家店'的探店博主代入感。",
  },
  "开箱博主桌面视角": {
    id: "开箱博主桌面视角",
    market: "CN",
    label: "开箱桌面视角",
    injection:
      "俯视45°桌面视角，手部从画面下方入画，慢速产品揭示节奏。桌面上有桌垫纹理、其他参考物（手机/水杯/笔），灯光是柔和顶光+侧补光。每个动作慢半拍：拆封→旋转产品→展示标签→对着镜头点头。",
  },
};

export const CREATOR_REFERENCES_EN: Record<string, CreatorReference> = {
  "Reels morning routine": {
    id: "Reels morning routine",
    market: "EN",
    label: "Reels morning routine",
    injection:
      "Instagram aesthetic, warm morning window light from camera-right, vanity or bedside setting, partial outfit reveal (loose t-shirt, hair slightly messy), micro-actions in slow rhythm — twist the cap, smell the product, raise eyebrows. Phone-on-tripod feel, not handheld. Soft pastel color grading. No music — just diegetic sound.",
  },
  "TikTok haul": {
    id: "TikTok haul",
    market: "EN",
    label: "TikTok haul",
    injection:
      "Front-camera selfie, ring light visible in eyes, fast-cut energy (3-4 second action beats), hands actively on the product (rotating, tapping, swatching). Background: messy bedroom edge — unmade bed corner, clothes on chair, open closet. Caption-ready energy: looks at camera, mouth opens to speak, mid-sentence shot.",
  },
  "Instagram unboxing": {
    id: "Instagram unboxing",
    market: "EN",
    label: "Instagram unboxing",
    injection:
      "Overhead 45° desk POV, soft daylight from one window, premium-feel set dressing (linen mat, ceramic mug, single plant leaf), slow reveal cadence (cardboard slide, paper rustle, product lift). No background music — just paper/plastic sounds. Hands enter from below with minimal jewelry, natural skin tone, slight nail-bed shadow.",
  },
};

// ── Realism building blocks ──────────────────────────────────────────────

export const STRICT_PRODUCT_LOCK_ZH =
  "商品的颜色、形状、包装文字、字体粗细、材质质感、品牌Logo、贴纸位置、瓶身比例在每一帧100%锁定。绝对禁止任何漂移、变形、字体重绘、颜色偏移、Logo替换、文字消失或重新生成。除非有人手明确把它拿起来，否则商品保持完全静止。";

export const STRICT_PRODUCT_LOCK_EN =
  "The product's color, shape, packaging text, font weight, material texture, brand logo, sticker position, and bottle proportions are 100% locked in every single frame. ZERO drift, deformation, font redraw, color shift, logo replacement, text disappearance, or regeneration is permitted. The product stays completely stationary unless a human hand explicitly picks it up.";

export const IMPERFECTION_CUES_ZH =
  "自然手持微抖（1-2mm呼吸感，非稳定器平滑感）。手部入画时有轻微动作模糊。主体把产品举近镜头时有1秒的对焦呼吸/对焦微调。环境中有一两件'用过的'物品（半空的水杯、用过的口红、随手放的手机、衣物褶皱）。发丝有自然碎发翘起，可能有一两根头发粘在嘴唇或脸颊上。";

export const IMPERFECTION_CUES_EN =
  "Natural handheld breathing (1-2mm, NOT gimbal-smooth). Slight motion blur on hands as they enter frame. Natural focus hunt at the 1-2 second mark when subject lifts the product closer to camera. Lived-in set dressing: one used product visible (half-empty mug, used lipstick, phone with cracked corner, jacket draped over chair). Single hair strand caught on lip gloss or stuck to cheek. Slight wrinkle on collar.";

export const MICRO_EXPRESSION_BEATS_ZH =
  "微表情节奏（比表演更有说服力）：嘴角轻轻抿了一下…眉毛微挑…眼神聚焦在产品标签上停留0.5秒…轻轻点头…呼吸一下，半笑：'嗯…' / '不错' / '原来是这样'。具体动作 > 抽象描述。";

export const DIEGETIC_AUDIO_MENU_ZH =
  "音效方向（强制拟真，禁止背景音乐BGM除非视频类型为品牌宣传）：优先环境拟真音效——瓶盖咔嗒声、塑料挤压声、纸张/包装纸沙沙声、轻柔呼吸声、桌面轻敲、室内底噪（远处车流/空调声/键盘声）、衣物摩擦声、玻璃轻碰、液体倒出声。绝不使用人群笑声、掌声、节庆音效。";

export const DIEGETIC_AUDIO_MENU_EN =
  "Audio direction (mandatory diegetic, NO music bed unless deliverable is 品牌宣传/brand video): prioritize diegetic micro-sounds — bottle cap click, plastic squeeze/crinkle, paper/wrapping rustle, soft breath, surface tap, ambient room tone (distant traffic, AC hum, keyboard tapping), fabric rustle, glass tap, liquid pour. NEVER include crowd laughter, applause, or party sounds.";

// ── Public helpers ───────────────────────────────────────────────────────

export interface RealismLayerOptions {
  basePrompt: string;
  model: "veo3" | "video";
  creatorRef?: string;
  ecomType?: "domestic" | "international" | string;
  deliverable?: string;
}

// applyRealismLayer wraps a base system prompt with the realism layer.
// Returns base unchanged if creatorRef is empty/undefined — zero regression for
// existing users who haven't selected a preset.
export function applyRealismLayer(opts: RealismLayerOptions): string {
  const { basePrompt, model, creatorRef, ecomType } = opts;
  if (!creatorRef) return basePrompt;

  // SeedDance branch in prompt-framework writes Chinese; Veo3 branch writes English.
  // We mirror that to keep the augmentation language consistent with the base.
  const lang: "ZH" | "EN" = model === "video" ? "ZH" : "EN";

  const refMap = lang === "ZH" ? CREATOR_REFERENCES_CN : CREATOR_REFERENCES_EN;
  const ref = refMap[creatorRef];
  // Fallback: user picked a CN preset but model is Veo3 (or vice-versa).
  // Look up across both maps so the picker stays flexible.
  const refResolved =
    ref ??
    CREATOR_REFERENCES_CN[creatorRef] ??
    CREATOR_REFERENCES_EN[creatorRef];
  if (!refResolved) return basePrompt;

  if (lang === "ZH") {
    return (
      basePrompt +
      `\n\n━━ 真实感强化层 (REALISM LAYER — Higgsfield级) ━━\n\n` +
      `【创作者参考】${refResolved.label}：${refResolved.injection}\n\n` +
      `【商品锁定强化】${STRICT_PRODUCT_LOCK_ZH}\n\n` +
      `【不完美细节】${IMPERFECTION_CUES_ZH}\n\n` +
      `【微表情节奏】${MICRO_EXPRESSION_BEATS_ZH}\n\n` +
      `【拟真音效】${DIEGETIC_AUDIO_MENU_ZH}\n\n` +
      `${ecomType === "international" ? "（注：用户选的是国际电商。如果创作者参考是中文格式，请将场景细节用英文/中文混合方式表达。）\n\n" : ""}` +
      `请将以上真实感层贯穿整个视频提示词输出。`
    );
  }

  return (
    basePrompt +
    `\n\n━━ REALISM LAYER (Higgsfield-grade) ━━\n\n` +
    `[CREATOR REFERENCE] ${refResolved.label}: ${refResolved.injection}\n\n` +
    `[HARDENED PRODUCT LOCK] ${STRICT_PRODUCT_LOCK_EN}\n\n` +
    `[IMPERFECTION CUES] ${IMPERFECTION_CUES_EN}\n\n` +
    `[DIEGETIC AUDIO PRIORITY] ${DIEGETIC_AUDIO_MENU_EN}\n\n` +
    `Ensure the realism layer applies throughout the entire video prompt output.`
  );
}
