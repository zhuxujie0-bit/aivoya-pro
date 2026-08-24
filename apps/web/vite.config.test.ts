import type { UserConfig } from "vite"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import createViteConfig, { mediaStorageDirFromEnvironment } from "./vite.config"

describe("production Web Runtime startup", () => {
  beforeEach(() => {
    vi.stubEnv("DATABASE_URL", "postgresql://aivoya:aivoya@127.0.0.1:5432/aivoya")
    vi.stubEnv("WEB_DATABASE_URL", "file:/opt/aivoya/shared/web.db")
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

  it("uses the persistent media asset directory from the Web runtime environment", () => {
    expect(mediaStorageDirFromEnvironment({
      AIVO_MEDIA_STORAGE_DIR: " /opt/aivoya/shared/data/assets ",
    })).toBe("/opt/aivoya/shared/data/assets")
  })

  it("routes only the auth and exact me endpoints to the local auth API in dev and preview", () => {
    const buildConfig = createViteConfig as unknown as (environment: {
      command: "serve"
      mode: string
      isSsrBuild: boolean
      isPreview: boolean
    }) => UserConfig

    const config = buildConfig({
      command: "serve",
      mode: "test",
      isSsrBuild: false,
      isPreview: false,
    })
    const expectedProxy = {
      "/api/v1/auth": { target: "http://127.0.0.1:3355" },
      "/api/v1/me": { target: "http://127.0.0.1:3355" },
    }

    expect(config.server?.proxy).toEqual(expectedProxy)
    expect(config.preview?.proxy).toEqual(expectedProxy)
    expect(Object.keys(config.server?.proxy ?? {})).toEqual(["/api/v1/auth", "/api/v1/me"])
    expect(Object.keys(config.preview?.proxy ?? {})).toEqual(["/api/v1/auth", "/api/v1/me"])
  })

  it("uses AUTH_API_BASE_URL for both auth proxy routes", () => {
    vi.stubEnv("AUTH_API_BASE_URL", "http://127.0.0.1:43355")
    const buildConfig = createViteConfig as unknown as (environment: {
      command: "serve"
      mode: string
      isSsrBuild: boolean
      isPreview: boolean
    }) => UserConfig

    const config = buildConfig({
      command: "serve",
      mode: "test",
      isSsrBuild: false,
      isPreview: false,
    })

    expect(config.server?.proxy).toEqual({
      "/api/v1/auth": { target: "http://127.0.0.1:43355" },
      "/api/v1/me": { target: "http://127.0.0.1:43355" },
    })
    expect(config.preview?.proxy).toEqual(config.server?.proxy)
  })
})
