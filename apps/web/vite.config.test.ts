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

  it("routes canonical auth, content, and job endpoints to the local auth API in dev and preview", () => {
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
    const expectedProxy = {
      "/api/v1/auth": { target: "http://127.0.0.1:3355" },
      "/api/v1/me": { target: "http://127.0.0.1:3355" },
      "/api/v1/brand-profile": { target: "http://127.0.0.1:3355" },
      "/api/v1/content-assets": { target: "http://127.0.0.1:3355" },
      "/api/v1/assets": { target: "http://127.0.0.1:3355" },
      "/api/v1/asset-folders": { target: "http://127.0.0.1:3355" },
      "/api/v1/uploads": { target: "http://127.0.0.1:3355" },
      "/api/v1/agent-runs": { target: "http://127.0.0.1:3355" },
      "/api/v1/members": { target: "http://127.0.0.1:3355" },
      "/api/v1/products": { target: "http://127.0.0.1:3355" },
      "/api/v1/jobs": { target: "http://127.0.0.1:3355" },
    }

    expect(config.server?.proxy).toEqual(expectedProxy)
    expect(config.preview?.proxy).toEqual(expectedProxy)
    expect(Object.keys(config.server?.proxy ?? {})).toEqual([
      "/api/v1/auth",
      "/api/v1/me",
      "/api/v1/brand-profile",
      "/api/v1/content-assets",
      "/api/v1/assets",
      "/api/v1/asset-folders",
      "/api/v1/uploads",
      "/api/v1/agent-runs",
      "/api/v1/members",
      "/api/v1/products",
      "/api/v1/jobs",
    ])
    expect(Object.keys(config.preview?.proxy ?? {})).toEqual([
      "/api/v1/auth",
      "/api/v1/me",
      "/api/v1/brand-profile",
      "/api/v1/content-assets",
      "/api/v1/assets",
      "/api/v1/asset-folders",
      "/api/v1/uploads",
      "/api/v1/agent-runs",
      "/api/v1/members",
      "/api/v1/products",
      "/api/v1/jobs",
    ])
  })

  it("uses AUTH_API_BASE_URL for all canonical proxy routes", () => {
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
      "/api/v1/brand-profile": { target: "http://127.0.0.1:43355" },
      "/api/v1/content-assets": { target: "http://127.0.0.1:43355" },
      "/api/v1/assets": { target: "http://127.0.0.1:43355" },
      "/api/v1/asset-folders": { target: "http://127.0.0.1:43355" },
      "/api/v1/uploads": { target: "http://127.0.0.1:43355" },
      "/api/v1/agent-runs": { target: "http://127.0.0.1:43355" },
      "/api/v1/members": { target: "http://127.0.0.1:43355" },
      "/api/v1/products": { target: "http://127.0.0.1:43355" },
      "/api/v1/jobs": { target: "http://127.0.0.1:43355" },
    })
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
