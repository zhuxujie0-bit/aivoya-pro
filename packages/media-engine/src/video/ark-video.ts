// Volcengine Ark (direct) video provider for the SeedDance engine.
//
// Single source of truth for talking to ark.cn-beijing.volces.com. Used ONLY
// when Ark is enabled (`ARK_VIDEO_ENABLED === 'true'` AND `ARK_API_KEY` set).
// When disabled, /api/generate-ark falls back to the fal SeedDance flow, so
// nothing that works today breaks. Veo3 + all other fal video models are
// untouched.
//
// API schema verified by live test 2026-06-16 (model doubao-seedance-2-0-260128):
//   Create: POST {base}/contents/generations/tasks
//     body { model, content[], generate_audio, ratio, duration, watermark }
//     → { "id": "cgt-..." }  (task id is top-level `id`)
//   Poll:   GET {base}/contents/generations/tasks/{id}
//     running   → { "status": "running" }
//     succeeded → { "status": "succeeded", "content": { "video_url": "<signed mp4>" }, "usage": {...} }
//     error     → { "status": "failed" | "cancelled" }
//   Secret is read only from process.env.ARK_API_KEY — never hard-coded.

const DEFAULT_BASE_URL = "https://ark.cn-beijing.volces.com/api/v3";
const DEFAULT_MODEL_ID = "doubao-seedance-2-0-260128";
const ARK_FETCH_TIMEOUT_MS = Number(process.env.ARK_FETCH_TIMEOUT_MS) || 60_000;

async function fetchArk(url: string, init: RequestInit, label: string): Promise<Response> {
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), ARK_FETCH_TIMEOUT_MS);
  try {
    return await fetch(url, { ...init, signal: ac.signal });
  } catch (err) {
    if (err instanceof Error && err.name === "AbortError") {
      throw new Error(`${label} timed out after ${ARK_FETCH_TIMEOUT_MS}ms`);
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

/** Base URL (trailing slashes trimmed). Override with ARK_BASE_URL. */
export function arkBaseUrl(): string {
  return (process.env.ARK_BASE_URL || DEFAULT_BASE_URL).replace(/\/+$/, "");
}

/** Model id. Override with ARK_MODEL_ID. */
export function arkModelId(): string {
  return process.env.ARK_MODEL_ID || DEFAULT_MODEL_ID;
}

/**
 * Ark is enabled only when explicitly flagged on AND a key is present.
 * This is the single revert switch: flip ARK_VIDEO_ENABLED in env, no rebuild.
 */
export function isArkEnabled(): boolean {
  return process.env.ARK_VIDEO_ENABLED === "true" && !!process.env.ARK_API_KEY;
}

// ── content[] builder ───────────────────────────────────────────────────────

export interface ArkContentArgs {
  prompt: string;
  images?: string[];
  videoUrl?: string;
  audioUrl?: string;
}

export type ArkContentItem =
  | { type: "text"; text: string }
  | { type: "image_url"; image_url: { url: string }; role: "reference_image" }
  | { type: "video_url"; video_url: { url: string }; role: "reference_video" }
  | { type: "audio_url"; audio_url: { url: string }; role: "reference_audio" };

/**
 * Assemble Ark's multimodal content[] array:
 *   1 text, N reference images, ≤1 reference video, ≤1 reference audio.
 */
export function buildArkContent({ prompt, images = [], videoUrl, audioUrl }: ArkContentArgs): ArkContentItem[] {
  const content: ArkContentItem[] = [];
  const text = (prompt || "").trim();
  if (text) content.push({ type: "text", text });
  for (const url of images.filter(Boolean)) {
    content.push({ type: "image_url", image_url: { url }, role: "reference_image" });
  }
  if (videoUrl) content.push({ type: "video_url", video_url: { url: videoUrl }, role: "reference_video" });
  if (audioUrl) content.push({ type: "audio_url", audio_url: { url: audioUrl }, role: "reference_audio" });
  return content;
}

// ── defensive duration / ratio clamping ──────────────────────────────────────
// Full allowed set is still TBD from Volcengine; verified-accepted: ratio 16:9,
// duration 11 → 720p. We clamp to a conservative known-safe set and default
// unknown/智能比例 to the verified 16:9. Ark validation errors (if any) surface
// via submitArkTask's thrown body so we can widen this later.

const ARK_RATIOS = new Set(["1:1", "4:3", "3:4", "16:9", "9:16", "21:9"]);

export function clampArkRatio(ratio?: string): string {
  if (ratio && ARK_RATIOS.has(ratio)) return ratio;
  return "16:9";
}

// Ark/doubao-seedance-2.0 accepts a top-level `resolution` (sibling to ratio/
// duration). Verified-supported values are lowercase "480p" | "720p" | "1080p"
// (2K exists but we don't expose it). The UI sends these via RESOLUTION_MAP;
// normalize case defensively and default to the cost-safe 720p on anything
// unknown — without this the ARK path dropped the user's resolution choice.
const ARK_RESOLUTIONS = new Set(["480p", "720p", "1080p"]);

export function clampArkResolution(resolution?: string): string {
  const r = (resolution || "").toLowerCase();
  if (ARK_RESOLUTIONS.has(r)) return r;
  return "720p";
}

export function clampArkDuration(seconds?: number): number {
  const n = typeof seconds === "number" && Number.isFinite(seconds) ? Math.round(seconds) : 5;
  // Ark/doubao-seedance-2.0 accepts any integer 4–15s (live-verified: 11 and 15
  // both accepted). The old 3–12 clamp silently truncated the UI's 15s pick to
  // 12s (while the cost path still billed for 15s) AND admitted an illegal 3.
  return Math.min(15, Math.max(4, n));
}

// ── submit (create task) ──────────────────────────────────────────────────────

export interface SubmitArkArgs extends ArkContentArgs {
  ratio?: string;
  duration?: number;
  resolution?: string;
  generateAudio?: boolean;
}

/** POST the create endpoint; returns the Ark task id (`cgt-...`). */
export async function submitArkTask(args: SubmitArkArgs): Promise<string> {
  const key = process.env.ARK_API_KEY;
  if (!key) throw new Error("ARK_API_KEY not configured");

  const body = {
    model: arkModelId(),
    content: buildArkContent(args),
    generate_audio: args.generateAudio !== false,
    ratio: clampArkRatio(args.ratio),
    duration: clampArkDuration(args.duration),
    resolution: clampArkResolution(args.resolution),
    watermark: false,
  };

  const res = await fetchArk(`${arkBaseUrl()}/contents/generations/tasks`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${key}` },
    body: JSON.stringify(body),
  }, "Ark create");
  const text = await res.text();
  if (!res.ok) throw new Error(`Ark create failed (${res.status}): ${text.slice(0, 500)}`);

  let json: { id?: string };
  try {
    json = JSON.parse(text);
  } catch {
    throw new Error(`Ark create: invalid JSON response: ${text.slice(0, 200)}`);
  }
  if (!json.id) throw new Error(`Ark create: no task id in response: ${text.slice(0, 200)}`);
  return json.id;
}

// ── poll (get task) ───────────────────────────────────────────────────────────

export type NormalizedStatus = "IN_PROGRESS" | "COMPLETED" | "FAILED";

export interface ArkTaskResult {
  status: NormalizedStatus;
  videoUrl?: string;
  error?: string;
}

/**
 * GET the task; normalize Ark's status vocabulary to the same one /api/video-status
 * already emits: running → IN_PROGRESS, succeeded → COMPLETED (+videoUrl),
 * failed/cancelled → FAILED.
 */
export async function getArkTask(id: string): Promise<ArkTaskResult> {
  const key = process.env.ARK_API_KEY;
  if (!key) throw new Error("ARK_API_KEY not configured");

  const res = await fetchArk(`${arkBaseUrl()}/contents/generations/tasks/${encodeURIComponent(id)}`, {
    method: "GET",
    headers: { Authorization: `Bearer ${key}` },
  }, "Ark poll");
  const text = await res.text();
  if (!res.ok) throw new Error(`Ark poll failed (${res.status}): ${text.slice(0, 500)}`);

  let json: { status?: string; content?: { video_url?: string }; error?: unknown };
  try {
    json = JSON.parse(text);
  } catch {
    throw new Error(`Ark poll: invalid JSON response: ${text.slice(0, 200)}`);
  }

  const status = (json.status || "").toLowerCase();
  if (status === "succeeded") {
    const videoUrl = json.content?.video_url;
    if (!videoUrl) return { status: "COMPLETED", error: "Ark task succeeded but no video_url" };
    return { status: "COMPLETED", videoUrl };
  }
  if (status === "failed" || status === "cancelled" || status === "canceled") {
    const msg =
      typeof json.error === "string"
        ? json.error
        : json.error
          ? JSON.stringify(json.error)
          : `Ark task ${status}`;
    return { status: "FAILED", error: msg };
  }
  // queued / running / unknown → still going
  return { status: "IN_PROGRESS" };
}
