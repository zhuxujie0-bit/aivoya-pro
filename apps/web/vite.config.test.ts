import type { UserConfig } from "vite"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import createViteConfig from "./vite.config"

describe("production Web Runtime startup", () => {
  beforeEach(() => {
    vi.stubEnv("DATABASE_URL", "postgresql://aivoya:aivoya@127.0.0.1:5432/aivoya")
  })
  afterEach(() => vi.unstubAllEnvs())

  it("does not require WhatsApp configuration to create the search runtime", () => {
    vi.stubEnv("WHATSAPP_API_AUTH_MODE", "")
    vi.stubEnv("WHATSAPP_PROVIDER", "")
    const buildConfig = createViteConfig as unknown as (environment: {
      command: "serve"
      mode: string
      isSsrBuild: boolean
      isPreview: boolean
    }) => unknown

    expect(() => buildConfig({
      command: "serve",
      mode: "production",
      isSsrBuild: false,
      isPreview: true,
    })).not.toThrow()
  })

  it("accepts the production hostname when serving the preview runtime", () => {
    const buildConfig = createViteConfig as unknown as (environment: {
      command: "serve"
      mode: string
      isSsrBuild: boolean
      isPreview: boolean
    }) => UserConfig

    const config = buildConfig({
      command: "serve",
      mode: "production",
      isSsrBuild: false,
      isPreview: true,
    })

    expect(config.preview?.allowedHosts).toContain("aivoya.szyqai.com")
  })
})
