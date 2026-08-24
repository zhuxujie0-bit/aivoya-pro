// ── B2B 工业海报版式库 ────────────────────────────────────────────────────────
// 每个版式给出构图描述 + 文字区位置（中英双语），供 poster-framework 注入图像
// prompt。版式按投放渠道映射选择，也允许调用方显式覆盖。

export interface PosterLayout {
  key: string
  /** 中文构图描述。 */
  composition: string
  /** 英文构图描述（图像模型对英文排版指令服从度更高）。 */
  compositionEn: string
}

export const POSTER_LAYOUTS: Record<string, PosterLayout> = {
  // 中心聚焦：产品本体占画面视觉中心，文字带位于下方，适合需要一眼认出零件的场景。
  "hero-center": {
    key: "hero-center",
    composition:
      "中心聚焦构图：产品本体居中放大，占据画面视觉重心（约 60% 高度），低机位微仰角突出工业体量感；" +
      "背景为简洁的工业场景或纯色渐变，四周大量留白；主标题置于产品下方居中，卖点与 CTA 依次排在标题之下，全部水平居中。",
    compositionEn:
      "LAYOUT (hero-center): the product dominates the visual center, slightly low camera angle for industrial presence; " +
      "clean industrial backdrop or solid gradient with generous whitespace; headline centered below the product, " +
      "short benefits and one CTA stacked beneath it, all horizontally centered.",
  },
  // 左图右参数带：左侧产品大图，右侧竖向参数/卖点栏，适合 LinkedIn 这类专业采购场景。
  "split-spec": {
    key: "split-spec",
    composition:
      "左右分栏构图：左侧约 55% 为产品大图（产品本体完整可见），右侧约 45% 为竖向信息栏；" +
      "信息栏自上而下依次为主标题、最多 3 条短卖点（可带细线分隔）、1 条 CTA；联系条固定在整幅画面底部居中。",
    compositionEn:
      "LAYOUT (split-spec): left ~55% holds the full product hero shot; right ~45% is a vertical spec column — " +
      "headline on top, at most 3 short benefits (thin divider lines), one CTA at the column bottom; " +
      "contact line stays centered at the very bottom of the whole canvas.",
  },
  // 顶部横幅 + CTA：上窄横幅放主标题，中部产品，底部醒目 CTA 条，适合邮件头图 / landing 首屏。
  "banner-cta": {
    key: "banner-cta",
    composition:
      "横幅构图：顶部一条窄色带承载主标题（居中），中部为产品主体（居中偏上），底部一条对比色 CTA 横条；" +
      "卖点精简到 1-2 条，放在产品与 CTA 条之间；整体上下三段式，层级分明。",
    compositionEn:
      "LAYOUT (banner-cta): a slim top banner band carries the centered headline; the product sits center-upper; " +
      "a contrasting full-width CTA bar anchors the bottom; at most 1-2 short benefits between product and CTA bar; " +
      "clear three-band vertical hierarchy.",
  },
  // 应用场景拼合：产品图 + 一个真实工况场景（如冲压车间、电池包内部），文字区压在下方深色渐变上。
  "application-scene": {
    key: "application-scene",
    composition:
      "应用场景构图：画面上半部为产品的真实工况场景（如冲压产线、电池包内部、模具分型面），产品本体以前景特写叠加；" +
      "下半部压一条深色渐变遮罩，主标题、卖点、CTA 全部落在遮罩上居中排布，保证文字可读性。",
    compositionEn:
      "LAYOUT (application-scene): upper half shows the part in its real working context (stamping line, battery pack, mould parting plane) " +
      "with the product composited as a foreground close-up; a dark gradient scrim covers the lower third — " +
      "headline, benefits and CTA all sit centered on the scrim for legibility.",
  },
}

/** 渠道 → 默认版式。未知渠道回退到 hero-center（最稳的通用版式）。 */
export const CHANNEL_LAYOUT: Record<string, string> = {
  linkedin: "split-spec",
  email: "banner-cta",
  whatsapp: "hero-center",
  landing: "banner-cta",
}

export const FALLBACK_LAYOUT_KEY = "hero-center"

/**
 * 解析版式：显式 layout 覆盖（必须是已知 key）→ 渠道映射 → hero-center 回退。
 * 永不抛异常。
 */
export function resolveLayout(channel: string | null | undefined, layoutOverride?: string | null): PosterLayout {
  if (layoutOverride && POSTER_LAYOUTS[layoutOverride]) return POSTER_LAYOUTS[layoutOverride]
  const channelKey = typeof channel === "string" ? channel.trim() : ""
  const mapped = CHANNEL_LAYOUT[channelKey]
  if (mapped && POSTER_LAYOUTS[mapped]) return POSTER_LAYOUTS[mapped]
  return POSTER_LAYOUTS[FALLBACK_LAYOUT_KEY]!
}
