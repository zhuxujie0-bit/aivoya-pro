// ── Input-language detection (single source of truth) ───────────────────────
//
// Product decision (Winston): generated OUTPUT — chat replies, in-image text, the
// prompt the user reads/edits, and spoken video 台词 — ALWAYS matches the user's
// INPUT language. Chinese in → Chinese out; English in → English out. Language is
// NEVER driven by the market / ecomType toggle (that drives aesthetics only).
// When the signal is ambiguous or empty we default to 简体中文, because the user
// base is Chinese sellers.
//
// This centralizes the detection that used to live inline as `/[一-鿿]/.test(...)`
// in /api/expand-prompt, so every server entry point shares one rule.

export type InputLang = "中文" | "English" | "한국어" | "日本語" | "العربية" | "Português";

// CJK Unified Ideographs (U+4E00–U+9FFF) — covers 简体/繁体 Han. Identical to the
// `[一-鿿]` class the expand-prompt route used inline (一 = U+4E00, 鿿 = U+9FFF).
const HAN = /[一-鿿]/;
const HANGUL = /[\uAC00-\uD7AF]/;
const KANA = /[\u3040-\u30FF]/;
const ARABIC = /[\u0600-\u06FF]/;
const PORTUGUESE_HINT = /[áàâãéêíóôõúçÁÀÂÃÉÊÍÓÔÕÚÇ]|\b(o|a|os|as|um|uma|para|com|sem|produto|benef[ií]cio|cen[aá]rio)\b/i;
const ASCII_LETTER = /[A-Za-z]/;

/**
 * Detect the language the user typed in.
 * - Any Han character anywhere → "中文" (Han presence wins even in mixed text).
 * - Hangul / Kana / Arabic script → their matching output language.
 * - Portuguese is detected from diacritics or common short words before English.
 * - Otherwise, if there is at least one ASCII letter → "English".
 * - Otherwise (empty / digits / punctuation only) → "中文" (default for our base).
 */
export function detectLang(text?: string | null): InputLang {
  if (text && HAN.test(text)) return "中文";
  if (text && HANGUL.test(text)) return "한국어";
  if (text && KANA.test(text)) return "日本語";
  if (text && ARABIC.test(text)) return "العربية";
  if (text && PORTUGUESE_HINT.test(text)) return "Português";
  if (text && ASCII_LETTER.test(text)) return "English";
  return "中文";
}

/** Human-readable label used INSIDE prompt instructions ("Write … in ${X}"). */
export function promptLangLabel(lang: InputLang): string {
  const labels: Record<InputLang, string> = {
    "中文": "Simplified Chinese (中文简体)",
    English: "English",
    "한국어": "Korean (한국어)",
    "日本語": "Japanese (日本語)",
    "العربية": "Arabic (العربية)",
    Português: "Portuguese (Português)",
  };
  return labels[lang];
}

/** Normalize an explicit UI language picker value into our prompt language set. */
export function normalizeOutputLang(value?: string | null): InputLang | null {
  const v = (value ?? "").trim();
  if (!v) return null;
  if (v === "中文" || v === "Chinese" || v === "简体中文") return "中文";
  if (v === "English" || v === "英文") return "English";
  if (v === "한국어" || v === "韩文" || v === "Korean") return "한국어";
  if (v === "日本語" || v === "日文" || v === "Japanese") return "日本語";
  if (v === "العربية" || v === "Arabic" || v === "阿拉伯语") return "العربية";
  if (v === "Português" || v === "Portuguese" || v === "葡萄牙语") return "Português";
  return null;
}

/** Convenience: detect + label in one call (used by /api/expand-prompt). */
export function detectPromptLangLabel(text?: string | null): string {
  return promptLangLabel(detectLang(text));
}

/** TemplateLang code ('zh' | 'en') for the orchestration fallback template. */
export function detectTemplateLang(text?: string | null): "zh" | "en" {
  return detectLang(text) === "中文" ? "zh" : "en";
}
