// ── 视频题材引擎 · 注册表入口 ─────────────────────────────────────────────────────
// 题材名/别名 → 配置;detectGenre 从用户简报/选择推断题材。加题材 = 在 configs.ts 加一份。

import { VIDEO_GENRES } from "./genres.js";
import type { VideoGenre } from "./shared.js";

export * from "./shared.js";
export { VIDEO_GENRES };

const REGISTRY = new Map<string, VideoGenre>();
for (const g of VIDEO_GENRES) {
  REGISTRY.set(g.id, g);
  for (const a of g.aliases) REGISTRY.set(a.trim(), g);
}

/** 取题材配置(精确名/别名);取不到返回 null。 */
export function getVideoGenre(idOrAlias?: string | null): VideoGenre | null {
  if (!idOrAlias) return null;
  return REGISTRY.get(idOrAlias.trim()) ?? null;
}

/**
 * 从用户简报 + 可选的显式题材选择推断题材。
 * 显式选择优先;否则按关键词;宣传片/品牌片/形象片 → 品牌宣传片;默认电商种草。
 */
export function detectGenre(brief: string, explicit?: string | null): VideoGenre {
  const byExplicit = getVideoGenre(explicit);
  if (byExplicit) return byExplicit;
  const t = (brief || "").toLowerCase();
  // 任一题材的别名命中即用它(品牌宣传片别名含 宣传片/形象片/招商片… 故"酒店宣传片"等会命中)。
  for (const g of VIDEO_GENRES) {
    if (g.aliases.some((a) => t.includes(a.toLowerCase()))) return g;
  }
  if (/宣传片|形象片|品牌片|招商|城市|景区|文旅|企业宣传/.test(brief)) {
    return getVideoGenre("品牌宣传片") ?? VIDEO_GENRES[0];
  }
  return getVideoGenre("电商种草") ?? VIDEO_GENRES[0];
}

export function isSupportedGenre(idOrAlias?: string | null): boolean {
  return !!getVideoGenre(idOrAlias);
}
