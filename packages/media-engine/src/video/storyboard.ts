// ── 分镜脚本引擎(best-of-N + 评优)──────────────────────────────────────────────
//
// 对标即梦/可灵的"AI编剧 → 结构化分镜"。流程:题材分流 → 按题材的多个创意角度【并发】生成
// N 份候选分镜 → 评委按题材维度打分、挑出【策略互补】的前 K 份 → 返回供用户审改确认。
// 实测验证(2026-06-26):海参(电商种草)/宁波大酒店(品牌宣传片)各 best-of-4 → 评优 top2,
// 评委会自动换维度、挑互补的两份、并避开有合规风险的候选。
//
// 产出是结构化【人能看懂、能逐镜改】的分镜(StoryboardShot[]),不是一坨模型提示词。

// 迁移改动：Aivo 原文是 `import { chatCompletionWithFallback } from "@/lib/llm"`。
// Aivoya 没有 Aivo 的 provider 表与 fallback 链，改成由调用方注入一个只有 chat 一个方法的
// 端口（见 ../llm-port.ts）。除此之外本文件逐字保持 Aivo 原样。
import type { StoryboardLlm } from "../llm-port.js";
import {
  detectGenre, getVideoGenre, buildJudgePrompt, defaultPresenter, shotsForDuration,
  type VideoGenre, type ScreenwriterCtx, type Storyboard, type StoryboardShot, type JudgeResult, type PresenterMode,
} from "./registry.js";

function stripJson(text: string): string {
  return (text || "").replace(/^```(?:json)?\s*/i, "").replace(/\s*```\s*$/i, "").trim();
}
function parseObj(text: string): Record<string, unknown> | null {
  const t = stripJson(text);
  const m = t.match(/\{[\s\S]*\}/);
  if (!m) return null;
  try { return JSON.parse(m[0]) as Record<string, unknown>; } catch { return null; }
}

function normalizeShots(raw: unknown, genre: VideoGenre, maxShots: number): StoryboardShot[] {
  const arr = Array.isArray(raw) ? raw : [];
  const [minN] = genre.shotRange;
  const shots: StoryboardShot[] = arr.slice(0, maxShots).map((s, i) => {
    const o = (s ?? {}) as Record<string, unknown>;
    const dur = Math.max(2, Math.min(6, Number(o.durationS) || 4));
    const str = (v: unknown) => (typeof v === "string" ? v.trim() : "");
    return {
      index: i,
      durationS: dur,
      scene: str(o.scene),
      camera: str(o.camera),
      dialogue: str(o.dialogue) || undefined,
      caption: str(o.caption) || undefined,
      firstFramePrompt: str(o.firstFramePrompt) || str(o.scene),
      anchorHint: str(o.anchorHint) || undefined,
      kind: (o.kind === "host" || o.kind === "space") ? (o.kind as "host" | "space") : undefined,
    };
  }).filter((s) => s.scene || s.firstFramePrompt);
  void minN; // 下限仅作参考;不足也返回(候选筛选/重试由 generateStoryboards 决定)
  return shots;
}

/** 生成单份候选分镜(一个创意角度)。失败返回 null。 */
async function genOneCandidate(
  llm: StoryboardLlm, genre: VideoGenre, ctx: ScreenwriterCtx, angle: { name: string; brief: string },
): Promise<Storyboard | null> {
  try {
    const text = await llm.chat({
      messages: [
        { role: "system", content: genre.buildScreenwriterPrompt(ctx, angle) },
        { role: "user", content: `主体:${ctx.subject}\n时长:${ctx.durationS}秒\n语言:${ctx.language}\n简报:${ctx.brief}` },
      ],
      // 迁移改动：Aivo 原文是 2600。Aivoya 的工厂巡礼题材多注入了工序清单、设备形态与
      // 能力边界三层，分镜也要写更长的 firstFramePrompt，2600 会让输出中途截断 ——
      // 表现为「候选全部为空」，而不是任何形式的报错，极难定位。
      maxOutputTokens: 5000,
    });
    const obj = parseObj(text);
    if (!obj) return null;
    const shots = normalizeShots(obj.shots, genre, ctx.targetShots ?? genre.shotRange[1]);
    if (!shots.length) return null;
    return {
      genre: genre.id,
      hook: typeof obj.hook === "string" ? obj.hook : "",
      tone: typeof obj.tone === "string" ? obj.tone : "",
      totalDurationS: shots.reduce((a, s) => a + s.durationS, 0),
      shots,
    };
  } catch {
    return null;
  }
}

function compactForJudge(idx: number, angleName: string, sb: Storyboard): string {
  const lines = [`候选${idx + 1}「${angleName}」 钩子:${sb.hook} 调性:${sb.tone}`];
  sb.shots.forEach((s, j) => {
    lines.push(`  镜${j + 1}(${s.durationS}s,${s.camera.slice(0, 16)}): ${s.scene.slice(0, 50)} | 旁白:${s.dialogue || "无"} | 字幕:${s.caption || "无"}`);
  });
  return lines.join("\n");
}

export interface StoryboardBatch {
  genre: string;
  /** 本批用的出镜方式(用户指定 或 平台/题材默认)。 */
  presenter: PresenterMode;
  candidates: { angle: string; storyboard: Storyboard }[];
  judge: JudgeResult | null;
  /** 评优挑出的前 K 份(已按评分排序);评优失败时退化为前 K 个有效候选。 */
  top: Storyboard[];
}

/** 进度事件(供 SSE 路由把「编剧中 / 评优中」实时推给前端 loading 条)。 */
export type StoryboardEvent =
  | { phase: "start"; genre: string; candidates: number }
  | { phase: "candidate"; index: number; angle: string; ok: boolean; done: number; total: number }
  | { phase: "judging" }
  | { phase: "done"; picked: number };

/**
 * 生成一批分镜:best-of-N 候选 → 评优 → 挑互补的前 K。
 * - genreId 显式题材(可空,则从 brief 推断)。
 * - candidates 候选数(默认=题材角度数);pick 挑几份(默认2)。
 * - onEvent 进度回调(可空),候选逐个完成 / 进入评优 / 完成时各发一次。
 */
export async function generateStoryboards(input: {
  /** 迁移改动：Aivo 在模块内直接调 chatCompletionWithFallback，这里改为显式注入。 */
  llm: StoryboardLlm;
  ctx: ScreenwriterCtx;
  genreId?: string | null;
  candidates?: number;
  pick?: number;
  onEvent?: (ev: StoryboardEvent) => void;
}): Promise<StoryboardBatch> {
  const genre = getVideoGenre(input.genreId) ?? detectGenre(input.ctx.brief, input.genreId);
  // 出镜方式:用户没指定就按平台/题材默认(小红书/抖音种草→真人口播,货架电商→纯产品…)。
  const presenter: PresenterMode = input.ctx.presenter ?? defaultPresenter(input.ctx.platform, genre.id);
  // 目标总时长 → 推算镜头数(总时长 ÷ ~5s/镜),让成片长度真正跟随用户选的时长。
  const totalDurationS = input.ctx.durationS || genre.defaultDurationS;
  const ctx: ScreenwriterCtx = {
    ...input.ctx,
    durationS: totalDurationS,
    language: input.ctx.language || "中文",
    presenter,
    targetShots: shotsForDuration(totalDurationS, genre),
  };
  const n = Math.max(2, Math.min(input.candidates ?? genre.angles.length, 6));
  const pick = Math.max(1, Math.min(input.pick ?? 2, n));
  const angles = Array.from({ length: n }, (_, i) => genre.angles[i % genre.angles.length]);
  const emit = input.onEvent;
  emit?.({ phase: "start", genre: genre.id, candidates: n });

  // ① 并发生成 N 份候选(各创意角度),逐个完成时上报进度
  let doneCount = 0;
  const settled = await Promise.all(
    angles.map((a, i) =>
      genOneCandidate(input.llm, genre, ctx, a).then((sb) => {
        doneCount += 1;
        emit?.({ phase: "candidate", index: i, angle: a.name, ok: !!sb, done: doneCount, total: n });
        return sb;
      }),
    ),
  );
  const candidates = settled
    .map((sb, i) => (sb ? { angle: angles[i].name, storyboard: sb } : null))
    .filter((x): x is { angle: string; storyboard: Storyboard } => !!x);

  if (candidates.length === 0) {
    emit?.({ phase: "done", picked: 0 });
    return { genre: genre.id, presenter, candidates: [], judge: null, top: [] };
  }
  if (candidates.length <= pick) {
    emit?.({ phase: "done", picked: candidates.length });
    return { genre: genre.id, presenter, candidates, judge: null, top: candidates.map((c) => c.storyboard) };
  }

  // ② 评优:一次调用打分 + 挑互补的前 K
  emit?.({ phase: "judging" });
  let judge: JudgeResult | null = null;
  try {
    const text = await input.llm.chat({
      messages: [
        { role: "system", content: buildJudgePrompt(genre, ctx.subject, candidates.length, pick) },
        { role: "user", content: candidates.map((c, i) => compactForJudge(i, c.angle, c.storyboard)).join("\n\n") },
      ],
      maxOutputTokens: 1600,
    });
    const obj = parseObj(text);
    if (obj && Array.isArray(obj.top)) {
      judge = {
        reviews: Array.isArray(obj.reviews) ? (obj.reviews as JudgeResult["reviews"]) : [],
        top: (obj.top as unknown[]).map((x) => Number(x)).filter((x) => x >= 1 && x <= candidates.length),
        why: typeof obj.why === "string" ? obj.why : "",
      };
    }
  } catch { /* 评优失败 → 退化取前 K */ }

  const topIdx = judge?.top?.length
    ? judge.top.slice(0, pick).map((n1) => n1 - 1)
    : candidates.map((_, i) => i).slice(0, pick);
  const top = topIdx.map((i) => candidates[i]?.storyboard).filter((x): x is Storyboard => !!x);

  const finalTop = top.length ? top : candidates.slice(0, pick).map((c) => c.storyboard);
  emit?.({ phase: "done", picked: finalTop.length });
  return { genre: genre.id, presenter, candidates, judge, top: finalTop };
}
