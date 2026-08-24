// ── poster-framework / poster-layouts / product-anchor 单元测试（对抗性）──────
// 覆盖：市场审美命中（7 市场 + 回退）、版式映射（渠道映射 + 显式覆盖 + 回退）、
// 锚点子句只在图生图注入、文字纪律与语言锁、联系方式原样展示、锚点解析优先级与校验。

import { mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { afterEach, describe, expect, it } from "vitest"
import { INDUSTRIAL_PRESERVE_CLAUSE, resolveAnchorImage } from "./product-anchor"
import { buildPosterPrompt, MARKET_AESTHETICS } from "./poster-framework"
import { CHANNEL_LAYOUT, POSTER_LAYOUTS, resolveLayout } from "./poster-layouts"

const BASE = {
  productName: "座椅调角器精冲齿板",
  market: "德国",
  role: "采购负责人",
  channel: "linkedin",
  languageLabel: "德语",
  languageName: "German",
}

describe("buildPosterPrompt — 锚点层", () => {
  it("hasAnchor=true 注入完整工业外观锁定子句（中英双语、锁五项、禁四项）", () => {
    const prompt = buildPosterPrompt({ ...BASE, hasAnchor: true })
    expect(prompt).toContain(INDUSTRIAL_PRESERVE_CLAUSE)
    // 锁：几何轮廓 / 尺寸比例 / 材质与表面处理 / 颜色 / 原有标识文字位置
    for (const locked of ["几何轮廓", "尺寸比例", "材质与表面处理", "颜色", "原有标识"]) {
      expect(prompt).toContain(locked)
    }
    // 禁：编造新零件结构 / 虚构认证标志 / 篡改原有文字 / 换成同类通用件
    for (const forbidden of ["编造", "认证标志", "篡改", "通用"]) {
      expect(prompt).toContain(forbidden)
    }
    expect(prompt).toContain("PRODUCT APPEARANCE LOCK")
  })

  it("hasAnchor=false 绝不出现锁定子句（文生图路径没有参考图可言）", () => {
    const prompt = buildPosterPrompt({ ...BASE, hasAnchor: false })
    expect(prompt).not.toContain("产品外观锁定")
    expect(prompt).not.toContain("PRODUCT APPEARANCE LOCK")
    expect(prompt).not.toContain(INDUSTRIAL_PRESERVE_CLAUSE)
  })
})

describe("buildPosterPrompt — 市场审美层", () => {
  const CASES: Array<[string, string[]]> = [
    ["德国", ["克制", "Germany", "steel-grey"]],
    ["美国", ["自信", "USA", "capacity"]],
    ["墨西哥", ["热情", "Mexico"]],
    ["波兰", ["务实", "Poland", "precision"]],
    ["阿联酋", ["金属光泽", "UAE", "golden"]],
    ["越南", ["明快", "Vietnam"]],
    ["巴西", ["饱满", "Brazil"]],
  ]

  it("7 个市场各自命中专属审美指令", () => {
    expect(Object.keys(MARKET_AESTHETICS)).toHaveLength(7)
    for (const [market, fragments] of CASES) {
      const prompt = buildPosterPrompt({ ...BASE, market, hasAnchor: false })
      for (const fragment of fragments) {
        expect(prompt, `${market} 应包含「${fragment}」`).toContain(fragment)
      }
    }
  })

  it("未知市场回退到通用专业工业审美，绝不省略审美层", () => {
    const prompt = buildPosterPrompt({ ...BASE, market: "火星国", hasAnchor: false })
    expect(prompt).toContain("通用工业审美")
    expect(prompt).not.toContain("克制、理性")
  })
})

describe("poster-layouts — 渠道版式映射", () => {
  it("渠道 → 版式映射命中", () => {
    expect(resolveLayout("linkedin").key).toBe("split-spec")
    expect(resolveLayout("email").key).toBe("banner-cta")
    expect(resolveLayout("whatsapp").key).toBe("hero-center")
    expect(resolveLayout("landing").key).toBe("banner-cta")
    expect(CHANNEL_LAYOUT.linkedin).toBe("split-spec")
  })

  it("未知渠道回退 hero-center", () => {
    expect(resolveLayout("tiktok").key).toBe("hero-center")
    expect(resolveLayout("").key).toBe("hero-center")
    expect(resolveLayout(null).key).toBe("hero-center")
  })

  it("显式 layout 覆盖优先于渠道映射；非法覆盖回退到渠道映射", () => {
    expect(resolveLayout("linkedin", "banner-cta").key).toBe("banner-cta")
    expect(resolveLayout("linkedin", "not-a-layout").key).toBe("split-spec")
  })

  it("每个版式都有构图描述与文字区位置（中英双语），并被注入 prompt", () => {
    for (const layout of Object.values(POSTER_LAYOUTS)) {
      expect(layout.composition.length).toBeGreaterThan(10)
      expect(layout.compositionEn.length).toBeGreaterThan(10)
      expect(layout.compositionEn).toContain("LAYOUT")
    }
    const prompt = buildPosterPrompt({ ...BASE, channel: "linkedin", hasAnchor: false })
    expect(prompt).toContain(POSTER_LAYOUTS["split-spec"]!.composition)
    // 文字区位置：split-spec 的联系方式固定在画面底部居中。
    expect(prompt).toContain("底部居中")
  })
})

describe("buildPosterPrompt — 文字纪律 / 语言锁 / 联系方式", () => {
  it("文字纪律：1 主标题 + ≤3 短卖点 + 1 CTA + 居中构图", () => {
    const prompt = buildPosterPrompt({ ...BASE, hasAnchor: false })
    expect(prompt).toContain("1 句主标题")
    expect(prompt).toContain("最多 3 条短卖点")
    expect(prompt).toContain("行动号召")
    expect(prompt).toContain("居中式构图")
  })

  it("语言锁：可见文字必须使用目标市场语言（中英双重声明）", () => {
    const prompt = buildPosterPrompt({ ...BASE, hasAnchor: false })
    expect(prompt).toContain("必须使用German（德语）")
    expect(prompt).toContain("CRITICAL LANGUAGE REQUIREMENT")
    expect(prompt).toContain("must be in German only")
  })

  it("联系方式：底部居中原样展示、不得改写/翻译/省略；缺省时整层消失", () => {
    const CONTACT = "WhatsApp: +49 151 2345 6789"
    const withContact = buildPosterPrompt({ ...BASE, hasAnchor: true, contactInfo: CONTACT })
    expect(withContact).toContain(`原样展示以下文字，不得改写、翻译或省略：「${CONTACT}」`)
    expect(withContact).toContain("画面底部居中")
    // 联系方式与锁定子句并存。
    expect(withContact).toContain("PRODUCT APPEARANCE LOCK")

    const without = buildPosterPrompt({ ...BASE, hasAnchor: false, contactInfo: null })
    expect(without).not.toContain("联系方式")
  })

  it("userPrompt 作为额外要求原样进入 prompt", () => {
    const prompt = buildPosterPrompt({ ...BASE, hasAnchor: false, userPrompt: "突出 IATF 16949 产线" })
    expect(prompt).toContain("额外要求：突出 IATF 16949 产线")
  })

  it("任务定位保留「面向<市场>市场」与产品名", () => {
    const prompt = buildPosterPrompt({ ...BASE, hasAnchor: false })
    expect(prompt).toContain("「座椅调角器精冲齿板」")
    expect(prompt).toContain("面向德国市场")
    expect(prompt).toContain("采购负责人")
  })
})

// ── resolveAnchorImage 单元层（不经 HTTP）──────────────────────────────────
describe("resolveAnchorImage", () => {
  const cleanups: Array<() => void> = []
  afterEach(() => {
    while (cleanups.length) cleanups.pop()!()
  })

  function createPublicDir(files: Record<string, Buffer>): string {
    const dir = mkdtempSync(path.join(tmpdir(), "aivoya-anchor-test-"))
    cleanups.push(() => rmSync(dir, { recursive: true, force: true }))
    for (const [name, bytes] of Object.entries(files)) {
      writeFileSync(path.join(dir, name), bytes)
    }
    return dir
  }

  const PNG_B64 =
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=="

  it("优先用户参考图（data URL），解出字节与 mimeType", () => {
    const result = resolveAnchorImage({
      referenceImageBase64: `data:image/png;base64,${PNG_B64}`,
      productId: "gear",
      publicDir: createPublicDir({ "product-gear.png": Buffer.from("cover") }),
    })
    expect(result.kind).toBe("image")
    if (result.kind !== "image") return
    expect(result.image.source).toBe("reference")
    expect(result.image.mimeType).toBe("image/png")
    expect(result.image.bytes.equals(Buffer.from(PNG_B64, "base64"))).toBe(true)
  })

  it("裸 base64 通过魔数嗅探识别类型", () => {
    const result = resolveAnchorImage({ referenceImageBase64: PNG_B64, publicDir: "/nonexistent" })
    expect(result.kind).toBe("image")
    if (result.kind !== "image") return
    expect(result.image.mimeType).toBe("image/png")
  })

  it("无参考图时 mock 产品读 public/product-<id>.png；文件缺失 → none", () => {
    const cover = Buffer.from("fake-png-bytes")
    const withFile = resolveAnchorImage({ productId: "busbar", publicDir: createPublicDir({ "product-busbar.png": cover }) })
    expect(withFile.kind).toBe("image")
    if (withFile.kind === "image") {
      expect(withFile.image.source).toBe("mock")
      expect(withFile.image.bytes.equals(cover)).toBe(true)
    }
    const missing = resolveAnchorImage({ productId: "gear", publicDir: createPublicDir({}) })
    expect(missing.kind).toBe("none")
  })

  it("未知产品且无参考图 → none", () => {
    const result = resolveAnchorImage({ productId: "flywheel", publicDir: "/nonexistent" })
    expect(result.kind).toBe("none")
  })

  it("非法参考图返回 error（>4MB / 非 base64 / 非图片类型 / 嗅探失败）", () => {
    const oversized = `data:image/png;base64,${Buffer.alloc(5 * 1024 * 1024).toString("base64")}`
    const cases = [
      oversized,
      "data:image/png;base64,%%%",
      "data:text/plain;base64,aGVsbG8=",
      Buffer.from("no magic here").toString("base64"),
    ]
    for (const value of cases) {
      const result = resolveAnchorImage({ referenceImageBase64: value, publicDir: "/nonexistent" })
      expect(result.kind, `应拒绝：${value.slice(0, 40)}`).toBe("error")
      if (result.kind === "error") expect(result.reason.length).toBeGreaterThan(0)
    }
  })

  it("锁定子句本身是双语的", () => {
    expect(INDUSTRIAL_PRESERVE_CLAUSE).toContain("产品外观锁定")
    expect(INDUSTRIAL_PRESERVE_CLAUSE).toContain("PRODUCT APPEARANCE LOCK")
  })
})
