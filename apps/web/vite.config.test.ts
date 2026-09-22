import type { UserConfig } from "vite"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import createViteConfig, {
  createSearchLeadsRuntimeOptions,
  mediaStorageDirFromEnvironment,
  requiresAuthenticatedSession,
} from "./vite.config"
import { createInMemoryImportYetiCompanyProfileRepositoryFactory } from "./src/server/importyeti-company-profile-repository"
import { createInMemorySearchLeadsRepositoryFactory } from "./src/server/search-leads-api"

describe("production Web Runtime startup", () => {
  beforeEach(() => {
    vi.stubEnv("DATABASE_URL", "postgresql://aivoya:aivoya@127.0.0.1:5432/aivoya")
    vi.stubEnv("EMAIL_CREDENTIAL_KEY", "test-email-credential-key")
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

  it("fails production startup when EMAIL_CREDENTIAL_KEY is absent", () => {
    vi.stubEnv("EMAIL_CREDENTIAL_KEY", "")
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
    })).toThrow("EMAIL_CREDENTIAL_KEY must be configured in production")
  })

  it("builds static assets without EMAIL_CREDENTIAL_KEY (CI runner has no runtime secrets)", () => {
    vi.stubEnv("EMAIL_CREDENTIAL_KEY", "")
    const buildConfig = createViteConfig as unknown as (environment: {
      command: "build"
      mode: string
      isSsrBuild: boolean
      isPreview: boolean
    }) => unknown

    expect(() => buildConfig({
      command: "build",
      mode: "production",
      isSsrBuild: false,
      isPreview: false,
    })).not.toThrow()
  })
  it("passes an injected tenant-scoped ImportYeti profile factory to the search runtime", () => {
    const profileFactory = createInMemoryImportYetiCompanyProfileRepositoryFactory()
    const options = createSearchLeadsRuntimeOptions({}, "test", {
      createInMemoryFactory: () => createInMemorySearchLeadsRepositoryFactory(),
      createInMemoryProfileFactory: () => profileFactory,
    })

    expect(options.importYetiProfileRepositoryFactory?.forTenant("tenant-a")).toBe(profileFactory.forTenant("tenant-a"))
    expect(options.importYetiProfileRepositoryFactory?.forTenant("tenant-b")).not.toBe(profileFactory.forTenant("tenant-a"))
  })

  it("forwards connected contact-provider keys and explicit enrichment options only to the server runtime", () => {
    const env = { PEOPLEDATALABS_API_KEY: 'test-key', PEOPLEDATALABS_MAX_CONTACTS_PER_COMPANY: '2', PEOPLEDATALABS_MAX_COMPANIES_PER_SEARCH: '4', OUTSCRAPER_CONTACTS_ENRICHMENT: 'true' }
    const options = createSearchLeadsRuntimeOptions(env, 'test', {
      createInMemoryFactory: () => createInMemorySearchLeadsRepositoryFactory(),
      createInMemoryProfileFactory: () => createInMemoryImportYetiCompanyProfileRepositoryFactory(),
    })
    expect(options.env).toMatchObject(env)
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

  /**
   * web 运行时没接住的 /api/* 一律转给 canonical API，不再维护前缀白名单。
   *
   * 原先的白名单让「controller 写好了、本地直连 3355 也通了、线上却永远 404」成为常态：
   * /api/v1/content/generate-text 自 07-23 起在线上一直 404，/api/v1/credits/spend 首次部署也 404。
   * 而守那张表的两条测试早已过期（缺 invites、admin），一直红着躺在失败基线里。
   */
  it("把 web 运行时没接住的 /api/* 全部兜底转给 canonical API，dev 与 preview 一致", () => {
    vi.stubEnv("VITE_API_BASE_URL", "")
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

    // preview 就是生产上的 Web 运行时——它和 dev 必须一致，否则本地通过的路由上线后会 404。
    expect(config.server?.proxy).toEqual({ "/api/": { target: "http://127.0.0.1:3355" } })
    expect(config.preview?.proxy).toEqual(config.server?.proxy)
  })

  it.each([
    "/api/v1/credits/spend",       // 首次部署就是因为不在白名单而线上 404
    "/api/v1/content/generate-text", // 自 07-23 起线上一直 404 的那个
    "/api/v1/auth/login",
    "/api/v1/admin/billing",
    "/api/v1/some-future-controller",
  ])("%s 会被转发到 canonical API——新增 controller 不再需要来这里登记", (url) => {
    const buildConfig = createViteConfig as unknown as (environment: {
      command: "serve"; mode: string; isSsrBuild: boolean; isPreview: boolean
    }) => UserConfig
    const proxy = buildConfig({ command: "serve", mode: "test", isSsrBuild: false, isPreview: false }).preview?.proxy ?? {}
    // Vite 的匹配规则：键以 ^ 开头按正则，否则按 startsWith。
    const matched = Object.keys(proxy).some((key) => (key.startsWith("^") ? new RegExp(key).test(url) : url.startsWith(key)))
    expect(matched).toBe(true)
  })

  it("不吞 /api 以外的路径——前缀带结尾斜杠，/apidocs 这类不受影响", () => {
    const buildConfig = createViteConfig as unknown as (environment: {
      command: "serve"; mode: string; isSsrBuild: boolean; isPreview: boolean
    }) => UserConfig
    const proxy = buildConfig({ command: "serve", mode: "test", isSsrBuild: false, isPreview: false }).preview?.proxy ?? {}
    for (const url of ["/apidocs", "/system/", "/"]) {
      expect(Object.keys(proxy).some((key) => url.startsWith(key))).toBe(false)
    }
  })

  it("uses AUTH_API_BASE_URL for the canonical fallback", () => {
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

    expect(config.server?.proxy).toEqual({ "/api/": { target: "http://127.0.0.1:43355" } })
    expect(config.preview?.proxy).toEqual(config.server?.proxy)
  })
})

describe("embedded API session gate", () => {
  it("protects the routes that hardcode the default tenant", () => {
    for (const pathname of [
      "/api/v1/media/jobs",
      "/api/v1/media/assets/asset-1",
      "/api/v1/linkedin/account",
      "/api/v1/linkedin/outreach",
      "/api/v1/product-analysis/jobs",
      "/api/v1/campaign-content/generate",
      "/api/v1/growth-run/jobs",
      // Anonymous + tenantId-from-body + paid Prospeo credits / cross-database
      // lead writes. No frontend caller; the real desktop sync uses the
      // in-process poll, not this HTTP route.
      "/api/v1/website-backfill",
      "/api/v1/website-enrich",
      "/api/v1/companies/social-links",
      "/api/v1/companies/prospeo-enrich",
      "/api/v1/contacts/prospeo-reveal",
      "/api/v1/desktop-leads/sync",
      "/api/v1/dashboard/analytics",
    ]) {
      expect(requiresAuthenticatedSession(pathname), pathname).toBe(true)
    }
  })

  it("leaves legitimately anonymous and already-guarded routes alone", () => {
    for (const pathname of [
      // Inbound webhooks and the open-tracking pixel are hit by mail servers and
      // recipients, who have no session. Gating these breaks mail ingestion.
      "/api/v1/email/inbound",
      "/api/v1/tracking/open/abc",
      // These enforce their own actor checks; double-gating here would only hide
      // where the real authorization lives.
      "/api/v1/workspace-members",
      "/api/v1/leads/lead-1/owner",
      "/api/v1/campaigns",
      "/api/v1/buyer-intelligence/anything",
      "/api/v1/settings/automation",
      // Not an embedded route at all — proxied to the canonical API.
      "/api/v1/me",
    ]) {
      expect(requiresAuthenticatedSession(pathname), pathname).toBe(false)
    }
  })

  it("does not match unrelated paths that merely share a prefix", () => {
    expect(requiresAuthenticatedSession("/api/v1/media-library")).toBe(false)
    expect(requiresAuthenticatedSession("/api/v1/linkedinx")).toBe(false)
    expect(requiresAuthenticatedSession("/api/v1/website-backfill-status")).toBe(false)
    expect(requiresAuthenticatedSession("/api/v1/desktop-leads/sync-log")).toBe(false)
  })
})
