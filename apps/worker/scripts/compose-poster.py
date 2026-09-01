#!/usr/bin/env python3
"""Composes a single-page product poster: the already-generated product photo on top, a solid
footer band with the product title / one-line pitch / a few key-spec bullets underneath.

Invoked as a subprocess from apps/worker/src/content-assets/runtime/poster-compositor.ts (Node has
no working drawtext-equivalent for CJK text on this machine — see that file's header comment). This
script does exactly one thing and fails loudly: any error (bad input, missing font, corrupt image)
is a non-zero exit with a message on stderr, never a placeholder image written to output_path. The
caller is responsible for treating a non-zero exit as a hard pipeline failure, not a fallback.

Usage: compose-poster.py <request.json>

request.json shape:
{
  "imagePath": "<path to the source PNG, RGB or RGBA>",
  "outputPath": "<path to write the composed PNG to>",
  "locale": "zh-CN" | "en-US",
  "title": "<product name / headline, required, non-empty>",
  "summary": "<one-line pitch, required, non-empty>",
  "features": ["<key spec 1>", "<key spec 2>", ...]   // 0-4 used, extras ignored
}
"""
import json
import os
import sys
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont

# One CJK-capable font for both locales avoids a locale-keyed font table and the risk of picking a
# CJK-blind font for zh-CN (which would render every glyph as a tofu box). macOS paths cover dev
# machines; the Noto/WenQuanYi paths cover Debian/Ubuntu production hosts (fonts-noto-cjk package).
FONT_CANDIDATES = [
    "/System/Library/Fonts/STHeiti Medium.ttc",
    "/System/Library/Fonts/PingFang.ttc",
    "/System/Library/Fonts/Hiragino Sans GB.ttc",
    "/usr/share/fonts/opentype/noto/NotoSansCJK-Regular.ttc",
    "/usr/share/fonts/noto-cjk/NotoSansCJK-Regular.ttc",
    "/usr/share/fonts/truetype/wqy/wqy-zenhei.ttc",
]


def resolve_font_path() -> str:
    # Operator escape hatch first: hosts with fonts in nonstandard locations set
    # COMPOSE_POSTER_FONT instead of patching this list.
    override = os.environ.get("COMPOSE_POSTER_FONT", "").strip()
    if override:
        if Path(override).exists():
            return override
        raise RuntimeError(f"COMPOSE_POSTER_FONT_NOT_FOUND: COMPOSE_POSTER_FONT={override} does not exist")
    for candidate in FONT_CANDIDATES:
        if Path(candidate).exists():
            return candidate
    raise RuntimeError(f"COMPOSE_POSTER_FONT_NOT_FOUND: tried {FONT_CANDIDATES}")

BAND_BG = (18, 20, 26)
ACCENT = (216, 170, 83)
TITLE_FG = (255, 255, 255)
SUMMARY_FG = (199, 203, 209)
BULLET_FG = (230, 232, 236)


def load_font(path: str, size: int) -> ImageFont.FreeTypeFont:
    return ImageFont.truetype(path, size)


def wrap_text(draw: ImageDraw.ImageDraw, text: str, font: ImageFont.FreeTypeFont, max_width: int,
              locale: str, max_lines: int) -> list[str]:
    """Greedy wrap. CJK locales wrap per character (no reliable word boundaries); en-US wraps per
    word. Returns at most max_lines lines; the last line is suffixed with an ellipsis if the text
    did not fit."""
    units = list(text) if locale != "en-US" else text.split(" ")
    sep = "" if locale != "en-US" else " "
    lines: list[str] = []
    current = ""
    for unit in units:
        candidate = current + (sep if current else "") + unit
        if draw.textlength(candidate, font=font) <= max_width:
            current = candidate
            continue
        if current:
            lines.append(current)
        current = unit
        if len(lines) >= max_lines:
            break
    if current and len(lines) < max_lines:
        lines.append(current)
    lines = lines[:max_lines]

    truncated = len(lines) > 0 and (
        len(units) > sum(len(list(line) if locale != "en-US" else line.split(" ")) for line in lines)
    )
    if truncated and lines:
        last = lines[-1]
        while last and draw.textlength(last + "…", font=font) > max_width:
            last = last[:-1]
        lines[-1] = last + "…"
    return lines


def compose(request: dict) -> None:
    image_path = request["imagePath"]
    output_path = request["outputPath"]
    locale = request["locale"]
    title = request["title"].strip()
    summary = request["summary"].strip()
    features = [f.strip() for f in request.get("features", []) if isinstance(f, str) and f.strip()][:4]

    if not title or not summary:
        raise RuntimeError("COMPOSE_POSTER_TEXT_MISSING: title and summary are both required")

    product = Image.open(image_path)
    product = product.convert("RGB")
    width, height = product.size
    if width < 64 or height < 64:
        raise RuntimeError(f"COMPOSE_POSTER_IMAGE_TOO_SMALL: {width}x{height}")

    font_path = resolve_font_path()
    margin = round(width * 0.06)
    content_width = width - 2 * margin

    title_size = max(30, min(56, round(width * 0.052)))
    summary_size = max(18, min(30, round(width * 0.030)))
    bullet_size = max(16, min(26, round(width * 0.026)))
    title_font = load_font(font_path, title_size)
    summary_font = load_font(font_path, summary_size)
    bullet_font = load_font(font_path, bullet_size)

    # Measuring pass: PIL can measure text on any draw context, including one bound to a throwaway
    # image, so the band height below is sized to what will actually be drawn — nothing is cropped
    # off the bottom of the band, regardless of how many feature bullets or how long the title is.
    scratch = ImageDraw.Draw(Image.new("RGB", (1, 1)))
    title_lines = wrap_text(scratch, title, title_font, content_width, locale, max_lines=2)
    summary_lines = wrap_text(scratch, summary, summary_font, content_width, locale, max_lines=2)

    top_pad = round(title_size * 0.55)
    title_block_h = len(title_lines) * round(title_size * 1.28)
    accent_gap_h = round(title_size * 0.18) + round(title_size * 0.32)
    summary_block_h = len(summary_lines) * round(summary_size * 1.45)
    summary_bottom_gap = round(summary_size * 0.5)
    bullets_block_h = len(features) * round(bullet_size * 1.5)
    bottom_pad = round(bullet_size * 0.7)

    band_height = (
        top_pad + title_block_h + accent_gap_h + summary_block_h + summary_bottom_gap
        + bullets_block_h + bottom_pad
    )
    band_height = max(band_height, round(width * 0.16))

    canvas = Image.new("RGB", (width, height + band_height), BAND_BG)
    canvas.paste(product, (0, 0))
    draw = ImageDraw.Draw(canvas)

    y = height + top_pad
    for line in title_lines:
        draw.text((margin, y), line, font=title_font, fill=TITLE_FG)
        y += round(title_size * 1.28)

    y += round(title_size * 0.18)
    draw.line([(margin, y), (margin + round(width * 0.14), y)], fill=ACCENT, width=max(2, round(width * 0.004)))
    y += round(title_size * 0.32)

    for line in summary_lines:
        draw.text((margin, y), line, font=summary_font, fill=SUMMARY_FG)
        y += round(summary_size * 1.45)

    y += summary_bottom_gap
    bullet_prefix = "· "
    for feature in features:
        line = wrap_text(draw, feature, bullet_font, content_width - round(width * 0.03), locale, max_lines=1)
        text = bullet_prefix + (line[0] if line else "")
        draw.text((margin, y), text, font=bullet_font, fill=BULLET_FG)
        y += round(bullet_size * 1.5)

    canvas.save(output_path, format="PNG")


def main() -> int:
    if len(sys.argv) != 2:
        print("usage: compose-poster.py <request.json>", file=sys.stderr)
        return 2
    try:
        with open(sys.argv[1], "r", encoding="utf-8") as handle:
            request = json.load(handle)
        compose(request)
    except Exception as error:  # noqa: BLE001 - single top-level boundary, re-reported on stderr
        print(f"COMPOSE_POSTER_FAILED: {error}", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
