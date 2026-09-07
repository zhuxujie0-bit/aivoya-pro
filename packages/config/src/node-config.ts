import type { ServiceName } from '@aivoya/contracts'
import { z } from 'zod'

const EnvironmentSchema = z.enum(['development', 'test', 'production'])
export type AppEnvironment = z.infer<typeof EnvironmentSchema>

/**
 * SMTP_HOST defaults to loopback on purpose: an unconfigured deployment can only reach a
 * mail server on its own machine, never a real recipient.
 */
const SmtpInputShape = {
  SMTP_HOST: z.string().trim().min(1).default('127.0.0.1'),
  SMTP_PORT: z.coerce.number().int().min(1).max(65_535).default(1025),
  SMTP_SECURE: z.stringbool().default(false),
}
const SmtpInputSchema = z.object(SmtpInputShape)

export interface SmtpSettings {
  readonly host: string
  readonly port: number
  readonly secure: boolean
}

export interface AuthLoginAbuseConfig {
  readonly keyPrefix: string
  readonly hmacSecret: string | undefined
  readonly globalMaxAttempts: number
  readonly globalWindowSeconds: number
  readonly ipShortMaxAttempts: number
  readonly ipShortWindowSeconds: number
  readonly ipLongMaxAttempts: number
  readonly ipLongWindowSeconds: number
  readonly identityMaxFailures: number
  readonly identityWindowSeconds: number
  readonly identityChallengeFailures: number
  readonly ipChallengeFailures: number
  readonly ipFailureWindowSeconds: number
  readonly localArgon2MaxActive: number
  readonly localArgon2MaxWaiting: number
  readonly localArgon2MaxWaitMs: number
  readonly globalArgon2MaxActive: number
  readonly globalArgon2LeaseSeconds: number
}

export type DigitalHumanNodeConfig = Readonly<{ enabled: false }> | Readonly<{
  enabled: true
  llm: Readonly<{
    baseUrl: string
    apiKey: string
    model: 'gpt-5.6-luna'
    profileVersion: 'digital-human-script/en-grounded/2'
  }>
  heyGen: Readonly<{
    baseUrl: string
    apiKey: string
    voiceId: string
    avatarImageUrl: string
    cdnAllowedHosts: readonly string[]
  }>
  budgets: Readonly<{
    llmTimeoutMs: number
    requestTimeoutMs: number
    downloadTimeoutMs: number
    downloadMaxBytes: number
    downloadMaxRedirects: number
    maxPollAttempts: number
    pollIntervalMs: number
  }>
}>

export type DigitalHumanAvailabilityErrorCode =
  | 'DIGITAL_HUMAN_LLM_NOT_CONFIGURED'
  | 'DIGITAL_HUMAN_LLM_PROFILE_NOT_CONFIGURED'
  | 'DIGITAL_HUMAN_HEYGEN_NOT_CONFIGURED'
  | 'DIGITAL_HUMAN_VOICE_NOT_CONFIGURED'
  | 'DIGITAL_HUMAN_AVATAR_NOT_CONFIGURED'
  | 'DIGITAL_HUMAN_CDN_HOST_ALLOWLIST_NOT_CONFIGURED'
  | 'DIGITAL_HUMAN_CONFIG_INVALID'
  | 'DIGITAL_HUMAN_AVATAR_NOT_ALLOWED'
  | 'DIGITAL_HUMAN_LUNA_NOT_ALLOWED'

export type DigitalHumanAvailability = Readonly<{ ready: true }> | Readonly<{
  ready: false
  errorCode: DigitalHumanAvailabilityErrorCode
}>

export function loadSmtpSettings(env: NodeJS.ProcessEnv): SmtpSettings {
  const parsed = SmtpInputSchema.parse(env)
  return { host: parsed.SMTP_HOST, port: parsed.SMTP_PORT, secure: parsed.SMTP_SECURE }
}

export interface NodeConfig {
  readonly nodeEnv: AppEnvironment
  readonly appEnv: AppEnvironment
  readonly serviceName: ServiceName
  readonly port: number | undefined
  readonly appVersion: string
  readonly databaseUrl: string
  readonly redisUrl: string
  readonly webOrigin: string
  readonly devLoginEnabled: boolean
  readonly trustProxy: boolean
  readonly logLevel: string
  readonly readinessRedisRequired: boolean
  readonly s3HealthUrl: string | undefined
  readonly mailpitHealthUrl: string | undefined
  readonly smtp: SmtpSettings
  readonly authLoginAbuse: AuthLoginAbuseConfig
  readonly storage: Readonly<{
    enabled: boolean
    endpoint: string | undefined
    publicEndpoint: string | undefined
    region: string | undefined
    accessKeyId: string | undefined
    secretAccessKey: string | undefined
    bucket: string | undefined
    forcePathStyle: boolean
    signedUrlTtlSeconds: number
    uploadTtlSeconds: number
    maxBytes: number
    partSizeBytes: number
    maintenanceIntervalMs: number
    maintenanceBatchSize: number
    parseQueueStalledAfterMs: number
  }>
  readonly aivoMedia: Readonly<{
    provider: 'mock' | 'live'
    baseUrl: string | undefined
    serviceToken: string | undefined
    publicInputHosts: readonly string[]
    publicOutputHosts: readonly string[]
    pollIntervalMs: number
    maxPollAttempts: number
    maxDownloadBytes: number
  }>
  readonly llm: Readonly<{
    enabled: boolean
    baseUrl: string | undefined
    apiKey: string | undefined
    model: string | undefined
    timeoutMs: number
    maxInputCharacters: number
    maxOutputTokens: number
  }>
  readonly productVision: Readonly<{
    enabled: boolean
    baseUrl: string | undefined
    apiKey: string | undefined
    model: string | undefined
    profileVersion: string
    maxTransportBytes: number
    maxDimension: number
    jpegQuality: number
    timeoutMs: number
    maxOutputTokens: number
  }>
  readonly memory: Readonly<{
    enabled: boolean
    hindsightBaseUrl: string | undefined
    hindsightApiToken: string | undefined
    timeoutMs: number
    consolidatorEnabled: boolean
    consolidationIntervalMs: number
    globalBankSeed: string
  }>
  readonly contentAssets: Readonly<{
    /**
     * When true, the content-asset vision/image/copy ports must refuse to run instead of
     * falling back to the local placeholder output whenever no real provider key is configured.
     * Production Phase 1 processor workers always force this on; other runtimes respect the
     * CONTENT_ASSET_REQUIRE_PROVIDER setting, which defaults to false for unpaid/offline flows.
     */
    requireProvider: boolean
  }>
  readonly digitalHuman: DigitalHumanNodeConfig
  readonly digitalHumanAvailability: DigitalHumanAvailability
  readonly sentry: Readonly<{
    dsn: string | undefined
    environment: string
    release: string
    tracesSampleRate: number
  }>
  readonly reliability: Readonly<{
    bullmqPrefix: string; workerRoles: readonly ('processors' | 'outbox' | 'reconciler')[];
    workerConcurrency: number; workerGlobalConcurrency: number; jobAttempts: number;
    jobTimeoutMs: number; productParseJobTimeoutMs: number; contentAssetWorkflowJobTimeoutMs: number;
    contentAssetFixedGenerationJobTimeoutMs: number;
    jobHeartbeatMs: number;
    outboxBatchSize: number; outboxPollMs: number; outboxLeaseMs: number;
    outboxMaxAttempts: number; outboxMaxAgeHours: number; outboxMaxDelayMs: number;
    reconcileIntervalMs: number; jobStaleAfterMs: number; idempotencyTtlHours: number;
    idempotencyResponseMaxBytes: number; idempotencyWaitMs: number; eventRetentionDays: number;
    eventBatchSize: number; eventMaxReplay: number; sseHeartbeatMs: number;
    sseMaxLifetimeMs: number; sseUserLimit: number; sseTenantLimit: number;
    sseInstanceLimit: number; sseSessionRevalidateMs: number; sseSlowClientMs: number;
    sseMaxBufferedFrames: number; sseMaxBufferedBytes: number; sseIdlePollMs: number;
    faultPoint: string | undefined;
  }>
}

const EnvironmentInputSchema = z.object({
  NODE_ENV: EnvironmentSchema.default('development'),
  APP_ENV: EnvironmentSchema.default('development'),
  PORT: z.coerce.number().int().positive().optional(),
  APP_VERSION: z.string().min(1).default('0.0.0'),
  DATABASE_URL: z.string().url(),
  REDIS_URL: z.string().url(),
  WEB_ORIGIN: z.string().url(),
  DEV_LOGIN_ENABLED: z.stringbool().default(false),
  TRUST_PROXY: z.stringbool().default(false),
  AUTH_LOGIN_HMAC_SECRET: z.string().min(32).optional(),
  AUTH_LOGIN_GLOBAL_MAX_ATTEMPTS: z.coerce.number().int().min(1).max(100_000).default(600),
  AUTH_LOGIN_GLOBAL_WINDOW_SECONDS: z.coerce.number().int().min(1).max(86_400).default(300),
  AUTH_LOGIN_IP_SHORT_MAX_ATTEMPTS: z.coerce.number().int().min(1).max(10_000).default(20),
  AUTH_LOGIN_IP_SHORT_WINDOW_SECONDS: z.coerce.number().int().min(1).max(86_400).default(60),
  AUTH_LOGIN_IP_LONG_MAX_ATTEMPTS: z.coerce.number().int().min(1).max(100_000).default(100),
  AUTH_LOGIN_IP_LONG_WINDOW_SECONDS: z.coerce.number().int().min(1).max(604_800).default(900),
  AUTH_LOGIN_IDENTITY_MAX_FAILURES: z.coerce.number().int().min(1).max(10_000).default(8),
  AUTH_LOGIN_IDENTITY_WINDOW_SECONDS: z.coerce.number().int().min(1).max(604_800).default(900),
  // 人机验证的触发阈值。与上面的硬限流分开：硬限流决定「拒绝」，这里决定「要不要先证明是人」。
  // 此前这两个阈值硬编码在服务里（identity >= 2、IP 取硬限流的一半），演示或展会撞上时只能改代码。
  AUTH_LOGIN_IDENTITY_CHALLENGE_FAILURES: z.coerce.number().int().min(1).max(10_000).default(2),
  // 按 IP 统计的「失败」次数，不是尝试次数。计尝试会让同一出口 IP 下正常登录的人互相拖累。
  AUTH_LOGIN_IP_CHALLENGE_FAILURES: z.coerce.number().int().min(1).max(10_000).default(5),
  AUTH_LOGIN_IP_FAILURE_WINDOW_SECONDS: z.coerce.number().int().min(1).max(604_800).default(900),
  AUTH_LOGIN_LOCAL_ARGON2_MAX_ACTIVE: z.coerce.number().int().min(1).max(64).default(2),
  AUTH_LOGIN_LOCAL_ARGON2_MAX_WAITING: z.coerce.number().int().min(1).max(256).default(8),
  AUTH_LOGIN_LOCAL_ARGON2_MAX_WAIT_MS: z.coerce.number().int().min(1).max(60_000).default(1_000),
  AUTH_LOGIN_GLOBAL_ARGON2_MAX_ACTIVE: z.coerce.number().int().min(1).max(128).default(4),
  AUTH_LOGIN_GLOBAL_ARGON2_LEASE_SECONDS: z.coerce.number().int().min(1).max(300).default(30),
  LOG_LEVEL: z.enum(['trace', 'debug', 'info', 'warn', 'error', 'fatal']).default('info'),
  SENTRY_DSN: z.string().url().optional(),
  SENTRY_ENVIRONMENT: z.string().min(1).optional(),
  SENTRY_RELEASE: z.string().min(1).optional(),
  SENTRY_TRACES_SAMPLE_RATE: z.coerce.number().min(0).max(1).optional(),
  READINESS_REDIS_REQUIRED: z.stringbool().default(false),
  PHASE_ONE_ENABLED: z.stringbool().default(false),
  S3_ENDPOINT: z.string().url().optional(),
  // Public/browser-facing S3 endpoint used ONLY for presigned URLs (upload PUT / download GET).
  // Server-side ops keep using S3_ENDPOINT (internal). Needed when MinIO is fronted by a reverse
  // proxy: the internal endpoint (e.g. http://127.0.0.1:9100) is unreachable + mixed-content-blocked
  // from an https browser, so presigned URLs must carry the public host instead.
  S3_PUBLIC_ENDPOINT: z.string().url().optional(),
  S3_REGION: z.string().min(1).optional(),
  S3_ACCESS_KEY_ID: z.string().min(1).optional(),
  S3_SECRET_ACCESS_KEY: z.string().min(1).optional(),
  S3_BUCKET: z.string().min(3).max(63).optional(),
  S3_FORCE_PATH_STYLE: z.stringbool().default(false),
  S3_SIGNED_URL_TTL_SECONDS: z.coerce.number().int().positive().max(900).default(600),
  UPLOAD_TTL_SECONDS: z.coerce.number().int().positive().max(86_400).default(86_400),
  UPLOAD_MAX_BYTES: z.coerce.number().int().positive().max(5_497_558_138_880).default(1_073_741_824),
  UPLOAD_PART_SIZE_BYTES: z.coerce.number().int().min(5_242_880).max(5_368_709_120).default(8_388_608),
  UPLOAD_MAINTENANCE_INTERVAL_MS: z.coerce.number().int().min(1_000).max(86_400_000).default(60_000),
  UPLOAD_MAINTENANCE_BATCH_SIZE: z.coerce.number().int().positive().max(1_000).default(100),
  PRODUCT_PARSE_QUEUE_STALLED_MS: z.coerce.number().int().min(1_000).max(3_600_000).default(90_000),
  AIVO_API_BASE_URL: z.string().url().optional(),
  AIVO_MEDIA_PROVIDER: z.enum(['mock', 'live']).default('mock'),
  AIVO_SERVICE_TOKEN: z.string().trim().min(1).optional(),
  AIVO_PUBLIC_MEDIA_INPUT_HOSTS: z.string().trim().max(4_096).optional(),
  AIVO_PUBLIC_MEDIA_OUTPUT_HOSTS: z.string().trim().max(4_096).optional(),
  AIVO_MEDIA_POLL_INTERVAL_MS: z.coerce.number().int().min(100).max(60_000).default(3_000),
  AIVO_MEDIA_MAX_POLL_ATTEMPTS: z.coerce.number().int().min(1).max(1_200).default(600),
  AIVO_MEDIA_MAX_DOWNLOAD_BYTES: z.coerce.number().int().min(24).max(1_073_741_824).default(262_144_000),
  LLM_BASE_URL: z.string().url().optional(),
  LLM_API_KEY: z.string().min(1).optional(),
  LLM_MODEL: z.string().min(1).optional(),
  // Content-asset providers resolve this server-only key directly at worker runtime. Keep it out
  // of NodeConfig's returned shape; parsing it here only lets the production startup gate verify
  // that a real provider credential is present without ever exposing its value to API consumers.
  OPENAI_API_KEY: z.string().trim().min(1).optional(),
  // Shared by every OpenAiCompatibleLlmProvider caller (apps/api's lead-search-plans module and
  // apps/worker's single worker-wide provider — see createLlmProvider in apps/worker/src/main.ts
  // — which covers every worker LLM call: understandBrochurePages's per-page vision calls,
  // extractImageEvidence, the main product-knowledge completeStructured call, and
  // extractXiweiObservations). Raising this raises the wall-clock budget for ALL of them, not
  // just brochure pages — for lead-search-plans and the worker's non-vision calls (small text
  // completions) that only means tolerating a slower response before failing, not a behavior
  // change. Default raised from 30s to 60s specifically for understandBrochurePages
  // (brochure-page-understanding.ts): measured mean per page is ~15s at the shipped concurrency
  // of 4, but a page carrying several products' worth of specs, callouts and diagrams runs far
  // longer than that (the densest observed page carries 6 — see MAX_PRODUCTS_PER_PAGE), and 30s
  // was tight enough that a real run against the customer's actual catalogue hit LLM_TIMEOUT.
  // 60s (4x the measured mean) gives real headroom for those pages without approaching the 120s
  // ceiling below — deliberately not raised further, because this value is multiplied by wave
  // count in PRODUCT_PARSE_JOB_TIMEOUT_MS's arithmetic (see its comment): a larger per-call
  // ceiling here requires a proportionally larger job budget there, and pushing this toward 120s
  // "for safety margin" would have converted a page-level timeout into a whole-job timeout — the
  // exact failure this default is sized to avoid, not reintroduce. The 120s cap itself is
  // unchanged: a real run against a different (slower) vision model hit LLM_TIMEOUT even at 120s,
  // which is a reason not to raise the cap further, not a reason to raise this default that high.
  LLM_TIMEOUT_MS: z.coerce.number().int().positive().max(120_000).default(60_000),
  LLM_MAX_INPUT_CHARACTERS: z.coerce.number().int().positive().max(1_000_000).default(200_000),
  LLM_MAX_OUTPUT_TOKENS: z.coerce.number().int().positive().max(32_768).default(4_096),
  PRODUCT_VISION_BASE_URL: z.string().url().optional(),
  PRODUCT_VISION_API_KEY: z.string().min(1).optional(),
  PRODUCT_VISION_MODEL: z.string().min(1).regex(/luna/iu).optional(),
  PRODUCT_VISION_PROFILE_VERSION: z.string().min(1).max(160).default('product-image-evidence/1'),
  PRODUCT_VISION_MAX_TRANSPORT_BYTES: z.coerce.number().int().min(4_096).max(4_194_304).default(1_048_576),
  PRODUCT_VISION_MAX_DIMENSION: z.coerce.number().int().min(256).max(4_096).default(1_600),
  PRODUCT_VISION_JPEG_QUALITY: z.coerce.number().int().min(40).max(90).default(82),
  DIGITAL_HUMAN_LLM_BASE_URL: z.string().url().optional(),
  DIGITAL_HUMAN_LLM_API_KEY: z.string().min(1).max(4_096).optional(),
  DIGITAL_HUMAN_LLM_MODEL: z.string().min(1).max(256).optional(),
  DIGITAL_HUMAN_LLM_PROFILE_VERSION: z.string().min(1).max(128).optional(),
  DIGITAL_HUMAN_LLM_TIMEOUT_MS: z.coerce.number().int().min(1_000).max(120_000).default(60_000),
  HEYGEN_BASE_URL: z.string().url().default('https://api.heygen.com'),
  HEYGEN_API_KEY: z.string().min(1).max(4_096).optional(),
  HEYGEN_VOICE_ID: z.string().min(1).max(256).optional(),
  HEYGEN_AVATAR_IMAGE_URL: z.string().url().max(2_048).optional(),
  HEYGEN_CDN_HOST_ALLOWLIST: z.string().max(4_096).optional(),
  HEYGEN_REQUEST_TIMEOUT_MS: z.coerce.number().int().min(1_000).max(120_000).default(15_000),
  DIGITAL_HUMAN_DOWNLOAD_TIMEOUT_MS: z.coerce.number().int().min(1_000).max(300_000).default(30_000),
  DIGITAL_HUMAN_DOWNLOAD_MAX_BYTES: z.coerce.number().int().min(102_401).max(1_073_741_824).default(536_870_912),
  DIGITAL_HUMAN_DOWNLOAD_MAX_REDIRECTS: z.coerce.number().int().min(0).max(8).default(3),
  DIGITAL_HUMAN_MAX_POLL_ATTEMPTS: z.coerce.number().int().min(1).max(1_000).default(60),
  DIGITAL_HUMAN_POLL_INTERVAL_MS: z.coerce.number().int().min(0).max(120_000).default(15_000),
  DIGITAL_HUMAN_ALLOW_LOOPBACK_HTTP: z.stringbool().default(false),
  MEMORY_ENABLED: z.stringbool().default(false),
  HINDSIGHT_BASE_URL: z.string().url().optional(),
  HINDSIGHT_API_TOKEN: z.string().min(1).optional(),
  HINDSIGHT_TIMEOUT_MS: z.coerce.number().int().min(100).max(120_000).default(30_000),
  MEMORY_CONSOLIDATOR_ENABLED: z.stringbool().default(false),
  MEMORY_CONSOLIDATION_INTERVAL_MS: z.coerce.number().int().min(10_000).max(86_400_000).default(300_000),
  MEMORY_GLOBAL_BANK_SEED: z.string().min(8).max(160).default('aivoya-platform-global-v1'),
  MAILPIT_HEALTH_URL: z.string().url().optional(),
  // Fails content-asset generation closed instead of silently producing local-placeholder output
  // when no real provider key is configured. Production Phase 1 processor workers force this on;
  // other runtimes default to false so unpaid/offline flows and tests keep working unchanged.
  CONTENT_ASSET_REQUIRE_PROVIDER: z.stringbool().default(false),
  ...SmtpInputShape,
  BULLMQ_PREFIX: z.string().min(1).optional(),
  WORKER_ROLES: z.string().default('processors,outbox,reconciler'),
  WORKER_CONCURRENCY: z.coerce.number().int().positive().default(4),
  WORKER_GLOBAL_CONCURRENCY: z.coerce.number().int().positive().default(16),
  JOB_ATTEMPTS: z.coerce.number().int().positive().default(5),
  // Wraps the *entire* processor.execute() call (see executeProcessorWithTimeout in
  // job-runner.ts), not any single provider call. 30s is deliberately tight: most job types
  // (echo, text-generation, the fixed content-asset fixtures) make at most one bounded call and
  // a short ceiling catches a genuinely hung processor fast. It is NOT a fit for product.parse.v1
  // — see PRODUCT_PARSE_JOB_TIMEOUT_MS below for why that job type needs its own budget.
  JOB_TIMEOUT_MS: z.coerce.number().int().positive().default(30_000),
  // product.parse.v1's raster-brochure path (see understandBrochurePages in
  // brochure-page-understanding.ts) issues one LLM_TIMEOUT_MS-bounded vision call per page,
  // DEFAULT_BROCHURE_PAGE_CONCURRENCY (4) pages at a time, for a real catalogue that measures to
  // exactly 136 pages (both constants and the exact page count live in
  // brochure-page-understanding.ts / its handoff doc). Concurrency, per-call timeout and this job
  // budget are chosen together, not independently — raising LLM_TIMEOUT_MS alone (below, 30s to
  // 60s, to stop dense pages losing a race against the per-call ceiling) would silently convert a
  // page-level timeout into a whole-job timeout unless this budget is recomputed for the new
  // ceiling, so it is:
  //   page loop worst case   ceil(136/4)=34 waves x LLM_TIMEOUT_MS's new 60s default =  2_040s
  //   post-loop LLM calls    2 sequential LLM_TIMEOUT_MS-bounded calls after the page loop
  //                          (the main completeStructured extraction call and one
  //                          extractXiweiObservations call), 2 x 60s                  =    120s
  //   -----------------------------------------------------------------------------------------
  //   LLM-bound floor                                                                  2_160s (36min)
  //   non-LLM margin (object storage download, page rasterization, DB commits —
  //     unchanged by this change; ~150s was enough headroom for the previous,
  //     tighter budget, so keep comparable headroom here)                                180s
  //   -----------------------------------------------------------------------------------------
  //   total                                                                            2_340s (39min)
  // 2_400_000ms (40min) rounds that up with a few seconds of margin. This worst case assumes
  // every one of the 34 waves takes the full per-call ceiling; a run that is actually failing
  // that consistently is caught far earlier by understandBrochurePages's widespread-page-failure
  // guard (see WIDESPREAD_PAGE_FAILURE_RATE), so this budget is the backstop for a run that is
  // genuinely succeeding but slow throughout, not the primary defense against a systemic failure.
  // Still a hard ceiling, not a removal of the timeout, just sized to the work instead of the
  // shared JOB_TIMEOUT_MS default that starves this job type. See job-runner.ts's timeoutMsFor.
  PRODUCT_PARSE_JOB_TIMEOUT_MS: z.coerce.number().int().positive().default(2_400_000),
  // content.asset.workflow.v1 (ContentAssetToPdfProcessor, apps/worker/src/content-assets/
  // orchestration/pipeline.ts) is the other job type JOB_TIMEOUT_MS's 30s default starves: with
  // placeholder ports this finishes in seconds, which is why it hasn't surfaced, but with a real
  // key configured (createContentAssetVisionProvider/createContentAssetImageGenerationPort/
  // createContentAssetRegionalCopyPort in apps/worker/src/content-assets/runtime/providers.ts)
  // one run makes 4 sequential paid-provider calls plus 2 sequential PDF renders, each individually
  // bounded but together far exceeding 30s:
  //   EVIDENCE (vision, requestOpenAiChatJson)              30s
  //   IMAGE_GENERATION (requestOpenAiImagePng)               90s
  //     + worst-case URL-fetch fallback when no b64 body     30s
  //   REGIONAL_COPY_ZH_CN (requestOpenAiChatJson)            30s
  //   REGIONAL_COPY_EN_US (requestOpenAiChatJson)            30s
  //   -------------------------------------------------------------
  //   paid-provider floor                                   210s
  //   PDF_ZH_CN + PDF_EN_US (createPuppeteerPdfRenderer in
  //     apps/worker/src/content-assets/runtime/pdf-renderer.ts, each page.setContent bounded
  //     at its own 60s Puppeteer timeout, run sequentially, not owned/changed by this file)
  //                                                          120s
  //   -------------------------------------------------------------
  //   bounded worst-case floor                              330s (5.5min)
  // The rest is margin for the ~15 object-storage puts/gets and ~15 checkpoint/DB transactions the
  // same run makes (evidence, product-profile, generated-image, 2x regional-copy, 2x brochure-spec,
  // 2x HTML, 2x PDF and the manifest artifacts, each with its own checkpoint row) plus one-time
  // headless-browser launch — roughly another 100s — bringing the floor to ~430s. 480_000ms (8min)
  // rounds that up with real headroom. Still a hard ceiling, not a removal of the timeout, just
  // sized to the work instead of the shared JOB_TIMEOUT_MS default that starves this job type. See
  // job-runner.ts's timeoutMsFor.
  CONTENT_ASSET_WORKFLOW_JOB_TIMEOUT_MS: z.coerce.number().int().positive().default(480_000),
  // content.asset.fixed-generation.v1 (FACTORY_TOUR / DIGITAL_HUMAN — see apps/worker/src/
  // content-assets/modules/) needs its own budget rather than sharing either of the two above.
  // DIGITAL_HUMAN now performs real remote video generation and FACTORY_TOUR may do so in its own
  // module slice. Both need a budget an order of magnitude longer than the brochure pipeline's:
  //   factory tour, measured end-to-end on a real paid 720p 5-shot run   22min 46s
  //     first frame per shot   ~2min x 5      (image model)
  //     clip render per shot   ~2.5-3min x 5  (video model)
  //     + stitch and verification
  //   digital human, reported range                                      1-10min
  // 2_700_000ms (45min) clears the measured factory-tour figure with headroom for a slower run or a
  // sixth shot. Deliberately NOT folded into CONTENT_ASSET_WORKFLOW_JOB_TIMEOUT_MS: raising that to
  // 45min would also blind the brochure pipeline, whose own worst case is ~7min, to a genuinely
  // stuck run for the other 38. Two job types with an order-of-magnitude difference in honest
  // duration need two ceilings. See job-runner.ts's timeoutMsFor.
  CONTENT_ASSET_FIXED_GENERATION_JOB_TIMEOUT_MS: z.coerce.number().int().positive().default(2_700_000),
  JOB_HEARTBEAT_MS: z.coerce.number().int().positive().default(10_000),
  OUTBOX_BATCH_SIZE: z.coerce.number().int().positive().default(100),
  OUTBOX_POLL_MS: z.coerce.number().int().positive().default(500),
  OUTBOX_LEASE_MS: z.coerce.number().int().positive().default(30_000),
  OUTBOX_MAX_ATTEMPTS: z.coerce.number().int().positive().default(20),
  OUTBOX_MAX_AGE_HOURS: z.coerce.number().int().positive().default(24),
  OUTBOX_MAX_DELAY_MS: z.coerce.number().int().positive().default(300_000),
  RECONCILE_INTERVAL_MS: z.coerce.number().int().positive().default(60_000),
  JOB_STALE_AFTER_MS: z.coerce.number().int().positive().default(120_000),
  IDEMPOTENCY_TTL_HOURS: z.coerce.number().int().positive().default(168),
  IDEMPOTENCY_RESPONSE_MAX_BYTES: z.coerce.number().int().positive().max(65_536).default(65_536),
  IDEMPOTENCY_WAIT_MS: z.coerce.number().int().positive().default(5_000),
  EVENT_RETENTION_DAYS: z.coerce.number().int().positive().default(7),
  EVENT_BATCH_SIZE: z.coerce.number().int().positive().default(100),
  EVENT_MAX_REPLAY: z.coerce.number().int().positive().default(10_000),
  SSE_HEARTBEAT_MS: z.coerce.number().int().positive().default(15_000),
  SSE_MAX_LIFETIME_MS: z.coerce.number().int().positive().default(3_300_000),
  SSE_USER_LIMIT: z.coerce.number().int().positive().default(5),
  SSE_TENANT_LIMIT: z.coerce.number().int().positive().default(100),
  SSE_INSTANCE_LIMIT: z.coerce.number().int().positive().default(500),
  SSE_SESSION_REVALIDATE_MS: z.coerce.number().int().positive().default(60_000),
  SSE_SLOW_CLIENT_MS: z.coerce.number().int().positive().default(10_000),
  SSE_MAX_BUFFERED_FRAMES: z.coerce.number().int().positive().default(256),
  SSE_MAX_BUFFERED_BYTES: z.coerce.number().int().positive().default(1_048_576),
  SSE_IDLE_POLL_MS: z.coerce.number().int().positive().default(1_000),
  AIVOYA_FAULT_POINT: z.string().min(1).optional(),
}).passthrough()

function parsePublicInputHosts(value: string | undefined): readonly string[] {
  if (!value) return []
  const hosts = value.split(',').map((host) => host.trim().toLowerCase()).filter(Boolean)
  const unique = [...new Set(hosts)]
  for (const host of unique) {
    let parsed: URL
    try {
      parsed = new URL(`https://${host}`)
    } catch {
      throw new Error('AIVO_PUBLIC_MEDIA_INPUT_HOSTS contains an invalid hostname')
    }
    if (parsed.hostname !== host || parsed.port || parsed.pathname !== '/'
      || host === 'localhost' || !host.includes('.') || /\s/u.test(host)
      || host.split('.').some((label) => !/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/u.test(label))) {
      throw new Error('AIVO_PUBLIC_MEDIA_INPUT_HOSTS contains an invalid hostname')
    }
  }
  return unique
}

export function loadNodeConfig(env: NodeJS.ProcessEnv, serviceName: ServiceName): NodeConfig {
  const parsed = EnvironmentInputSchema.parse(env)
  const port = serviceName === 'api' ? (parsed.PORT ?? 3355) : undefined
  if (serviceName === 'api' && port !== 3355) throw new Error('Aivoya API PORT must be 3355')
  if (parsed.APP_ENV === 'production' && parsed.DEV_LOGIN_ENABLED) {
    throw new Error('DEV_LOGIN_ENABLED must be false in production')
  }
  if (parsed.S3_PUBLIC_ENDPOINT) {
    validateS3PublicEndpoint(
      parsed.S3_PUBLIC_ENDPOINT,
      parsed.NODE_ENV === 'production' || parsed.APP_ENV === 'production',
    )
  }
  const allowedRoles = new Set(['processors', 'outbox', 'reconciler'] as const)
  const workerRoles = parsed.WORKER_ROLES.split(',').map((role) => role.trim()).filter(Boolean)
  if (workerRoles.some((role) => !allowedRoles.has(role as never))) throw new Error('WORKER_ROLES contains an unsupported role')
  if (parsed.APP_ENV === 'production' && parsed.AIVOYA_FAULT_POINT) throw new Error('AIVOYA_FAULT_POINT is forbidden in production')
  if (parsed.PHASE_ONE_ENABLED) {
    const requiredStorageSettings = [
      ['S3_ENDPOINT', parsed.S3_ENDPOINT],
      ['S3_REGION', parsed.S3_REGION],
      ['S3_ACCESS_KEY_ID', parsed.S3_ACCESS_KEY_ID],
      ['S3_SECRET_ACCESS_KEY', parsed.S3_SECRET_ACCESS_KEY],
      ['S3_BUCKET', parsed.S3_BUCKET],
    ] as const
    const missing = requiredStorageSettings
      .filter(([, value]) => !value)
      .map(([name]) => name)
    if (missing.length > 0) throw new Error(`${missing.join(', ')} required when PHASE_ONE_ENABLED=true`)
  }
  const requiredLlmSettings = [
    ['LLM_BASE_URL', parsed.LLM_BASE_URL],
    ['LLM_API_KEY', parsed.LLM_API_KEY],
    ['LLM_MODEL', parsed.LLM_MODEL],
  ] as const
  const missingLlmSettings = requiredLlmSettings.filter(([, value]) => !value).map(([name]) => name)
  const hasAnyLlmSetting = requiredLlmSettings.some(([, value]) => Boolean(value))
  if ((hasAnyLlmSetting || (parsed.APP_ENV === 'production' && parsed.PHASE_ONE_ENABLED))
    && missingLlmSettings.length > 0) {
    throw new Error(`${missingLlmSettings.join(', ')} required for LLM configuration`)
  }
  const requiredVisionSettings = [
    ['PRODUCT_VISION_BASE_URL', parsed.PRODUCT_VISION_BASE_URL],
    ['PRODUCT_VISION_API_KEY', parsed.PRODUCT_VISION_API_KEY],
    ['PRODUCT_VISION_MODEL', parsed.PRODUCT_VISION_MODEL],
  ] as const
  const hasAnyVisionSetting = requiredVisionSettings.some(([, value]) => Boolean(value))
  const missingVisionSettings = requiredVisionSettings.filter(([, value]) => !value).map(([name]) => name)
  if (hasAnyVisionSetting && missingVisionSettings.length > 0) {
    throw new Error(`${missingVisionSettings.join(', ')} required for PRODUCT_VISION configuration`)
  }
  const productionProcessorRequiresProvider = serviceName === 'worker'
    && parsed.APP_ENV === 'production'
    && parsed.PHASE_ONE_ENABLED
    && workerRoles.includes('processors')
  const reusesLunaLlmForProductVision = !hasAnyVisionSetting
    && missingLlmSettings.length === 0
    && serviceName === 'worker'
    && workerRoles.includes('processors')
    && /luna/iu.test(parsed.LLM_MODEL!)
  const productVisionEnabled = (hasAnyVisionSetting && missingVisionSettings.length === 0)
    || reusesLunaLlmForProductVision
  if (productionProcessorRequiresProvider && !productVisionEnabled) {
    throw new Error('PRODUCT_VISION configuration requires a complete dedicated provider or a Luna LLM fallback')
  }
  if (Math.ceil(parsed.UPLOAD_MAX_BYTES / parsed.UPLOAD_PART_SIZE_BYTES) > 10_000) {
    throw new Error('UPLOAD_MAX_BYTES requires more than 10,000 multipart parts')
  }
  if (parsed.MEMORY_ENABLED && !parsed.HINDSIGHT_BASE_URL) {
    throw new Error('HINDSIGHT_BASE_URL required when MEMORY_ENABLED=true')
  }
  if (parsed.MEMORY_CONSOLIDATOR_ENABLED && !parsed.MEMORY_ENABLED) {
    throw new Error('MEMORY_ENABLED must be true when MEMORY_CONSOLIDATOR_ENABLED=true')
  }
  if (parsed.APP_ENV === 'production' && parsed.MEMORY_ENABLED && !parsed.HINDSIGHT_API_TOKEN) {
    throw new Error('HINDSIGHT_API_TOKEN required for production memory')
  }
  if (parsed.NODE_ENV === 'production' && parsed.APP_ENV === 'production' && !parsed.AUTH_LOGIN_HMAC_SECRET) {
    throw new Error('AUTH_LOGIN_HMAC_SECRET required in production')
  }
  const digitalHumanAvailability = loadDigitalHumanAvailability(parsed)
  const digitalHuman = loadDigitalHumanConfig(parsed, serviceName, digitalHumanAvailability)
  if (productionProcessorRequiresProvider) {
    if (!parsed.OPENAI_API_KEY) {
      throw new Error('OPENAI_API_KEY required for production content-asset providers')
    }
  }

  const reliability: NodeConfig['reliability'] = {
    bullmqPrefix: parsed.BULLMQ_PREFIX ?? `aivoya:${parsed.APP_ENV}`,
    workerRoles: workerRoles as NodeConfig['reliability']['workerRoles'],
    workerConcurrency: parsed.WORKER_CONCURRENCY,
    workerGlobalConcurrency: parsed.WORKER_GLOBAL_CONCURRENCY,
    jobAttempts: parsed.JOB_ATTEMPTS,
    jobTimeoutMs: parsed.JOB_TIMEOUT_MS,
    productParseJobTimeoutMs: parsed.PRODUCT_PARSE_JOB_TIMEOUT_MS,
    contentAssetWorkflowJobTimeoutMs: parsed.CONTENT_ASSET_WORKFLOW_JOB_TIMEOUT_MS,
    contentAssetFixedGenerationJobTimeoutMs: parsed.CONTENT_ASSET_FIXED_GENERATION_JOB_TIMEOUT_MS,
    jobHeartbeatMs: parsed.JOB_HEARTBEAT_MS,
    outboxBatchSize: parsed.OUTBOX_BATCH_SIZE,
    outboxPollMs: parsed.OUTBOX_POLL_MS,
    outboxLeaseMs: parsed.OUTBOX_LEASE_MS,
    outboxMaxAttempts: parsed.OUTBOX_MAX_ATTEMPTS,
    outboxMaxAgeHours: parsed.OUTBOX_MAX_AGE_HOURS,
    outboxMaxDelayMs: parsed.OUTBOX_MAX_DELAY_MS,
    reconcileIntervalMs: parsed.RECONCILE_INTERVAL_MS,
    jobStaleAfterMs: parsed.JOB_STALE_AFTER_MS,
    idempotencyTtlHours: parsed.IDEMPOTENCY_TTL_HOURS,
    idempotencyResponseMaxBytes: parsed.IDEMPOTENCY_RESPONSE_MAX_BYTES,
    idempotencyWaitMs: parsed.IDEMPOTENCY_WAIT_MS,
    eventRetentionDays: parsed.EVENT_RETENTION_DAYS,
    eventBatchSize: parsed.EVENT_BATCH_SIZE,
    eventMaxReplay: parsed.EVENT_MAX_REPLAY,
    sseHeartbeatMs: parsed.SSE_HEARTBEAT_MS,
    sseMaxLifetimeMs: parsed.SSE_MAX_LIFETIME_MS,
    sseUserLimit: parsed.SSE_USER_LIMIT,
    sseTenantLimit: parsed.SSE_TENANT_LIMIT,
    sseInstanceLimit: parsed.SSE_INSTANCE_LIMIT,
    sseSessionRevalidateMs: parsed.SSE_SESSION_REVALIDATE_MS,
    sseSlowClientMs: parsed.SSE_SLOW_CLIENT_MS,
    sseMaxBufferedFrames: parsed.SSE_MAX_BUFFERED_FRAMES,
    sseMaxBufferedBytes: parsed.SSE_MAX_BUFFERED_BYTES,
    sseIdlePollMs: parsed.SSE_IDLE_POLL_MS,
    faultPoint: parsed.AIVOYA_FAULT_POINT,
  }
  return {
    nodeEnv: parsed.NODE_ENV,
    appEnv: parsed.APP_ENV,
    serviceName,
    port,
    appVersion: parsed.APP_VERSION,
    databaseUrl: parsed.DATABASE_URL,
    redisUrl: parsed.REDIS_URL,
    webOrigin: parsed.WEB_ORIGIN,
    devLoginEnabled: parsed.DEV_LOGIN_ENABLED,
    trustProxy: parsed.TRUST_PROXY,
    logLevel: parsed.LOG_LEVEL,
    readinessRedisRequired: parsed.READINESS_REDIS_REQUIRED,
    s3HealthUrl: parsed.S3_ENDPOINT ? new URL('/minio/health/live', parsed.S3_ENDPOINT).toString() : undefined,
    mailpitHealthUrl: parsed.MAILPIT_HEALTH_URL,
    smtp: { host: parsed.SMTP_HOST, port: parsed.SMTP_PORT, secure: parsed.SMTP_SECURE },
    authLoginAbuse: {
      keyPrefix: `aivoya:${parsed.APP_ENV}:auth-login:v1`,
      hmacSecret: parsed.AUTH_LOGIN_HMAC_SECRET,
      globalMaxAttempts: parsed.AUTH_LOGIN_GLOBAL_MAX_ATTEMPTS,
      globalWindowSeconds: parsed.AUTH_LOGIN_GLOBAL_WINDOW_SECONDS,
      ipShortMaxAttempts: parsed.AUTH_LOGIN_IP_SHORT_MAX_ATTEMPTS,
      ipShortWindowSeconds: parsed.AUTH_LOGIN_IP_SHORT_WINDOW_SECONDS,
      ipLongMaxAttempts: parsed.AUTH_LOGIN_IP_LONG_MAX_ATTEMPTS,
      ipLongWindowSeconds: parsed.AUTH_LOGIN_IP_LONG_WINDOW_SECONDS,
      identityMaxFailures: parsed.AUTH_LOGIN_IDENTITY_MAX_FAILURES,
      identityChallengeFailures: parsed.AUTH_LOGIN_IDENTITY_CHALLENGE_FAILURES,
      ipChallengeFailures: parsed.AUTH_LOGIN_IP_CHALLENGE_FAILURES,
      ipFailureWindowSeconds: parsed.AUTH_LOGIN_IP_FAILURE_WINDOW_SECONDS,
      identityWindowSeconds: parsed.AUTH_LOGIN_IDENTITY_WINDOW_SECONDS,
      localArgon2MaxActive: parsed.AUTH_LOGIN_LOCAL_ARGON2_MAX_ACTIVE,
      localArgon2MaxWaiting: parsed.AUTH_LOGIN_LOCAL_ARGON2_MAX_WAITING,
      localArgon2MaxWaitMs: parsed.AUTH_LOGIN_LOCAL_ARGON2_MAX_WAIT_MS,
      globalArgon2MaxActive: parsed.AUTH_LOGIN_GLOBAL_ARGON2_MAX_ACTIVE,
      globalArgon2LeaseSeconds: parsed.AUTH_LOGIN_GLOBAL_ARGON2_LEASE_SECONDS,
    },
    storage: {
      enabled: parsed.PHASE_ONE_ENABLED,
      endpoint: parsed.S3_ENDPOINT,
      publicEndpoint: parsed.S3_PUBLIC_ENDPOINT,
      region: parsed.S3_REGION,
      accessKeyId: parsed.S3_ACCESS_KEY_ID,
      secretAccessKey: parsed.S3_SECRET_ACCESS_KEY,
      bucket: parsed.S3_BUCKET,
      forcePathStyle: parsed.S3_FORCE_PATH_STYLE,
      signedUrlTtlSeconds: parsed.S3_SIGNED_URL_TTL_SECONDS,
      uploadTtlSeconds: parsed.UPLOAD_TTL_SECONDS,
      maxBytes: parsed.UPLOAD_MAX_BYTES,
      partSizeBytes: parsed.UPLOAD_PART_SIZE_BYTES,
      maintenanceIntervalMs: parsed.UPLOAD_MAINTENANCE_INTERVAL_MS,
      maintenanceBatchSize: parsed.UPLOAD_MAINTENANCE_BATCH_SIZE,
      parseQueueStalledAfterMs: parsed.PRODUCT_PARSE_QUEUE_STALLED_MS,
    },
    aivoMedia: {
      provider: parsed.AIVO_MEDIA_PROVIDER,
      baseUrl: parsed.AIVO_API_BASE_URL,
      serviceToken: parsed.AIVO_SERVICE_TOKEN,
      publicInputHosts: parsePublicInputHosts(parsed.AIVO_PUBLIC_MEDIA_INPUT_HOSTS),
      publicOutputHosts: parsePublicInputHosts(parsed.AIVO_PUBLIC_MEDIA_OUTPUT_HOSTS),
      pollIntervalMs: parsed.AIVO_MEDIA_POLL_INTERVAL_MS,
      maxPollAttempts: parsed.AIVO_MEDIA_MAX_POLL_ATTEMPTS,
      maxDownloadBytes: parsed.AIVO_MEDIA_MAX_DOWNLOAD_BYTES,
    },
    llm: {
      enabled: missingLlmSettings.length === 0,
      baseUrl: parsed.LLM_BASE_URL,
      apiKey: parsed.LLM_API_KEY,
      model: parsed.LLM_MODEL,
      timeoutMs: parsed.LLM_TIMEOUT_MS,
      maxInputCharacters: parsed.LLM_MAX_INPUT_CHARACTERS,
      maxOutputTokens: parsed.LLM_MAX_OUTPUT_TOKENS,
    },
    productVision: {
      enabled: productVisionEnabled,
      baseUrl: hasAnyVisionSetting ? parsed.PRODUCT_VISION_BASE_URL : (reusesLunaLlmForProductVision ? parsed.LLM_BASE_URL : undefined),
      apiKey: hasAnyVisionSetting ? parsed.PRODUCT_VISION_API_KEY : (reusesLunaLlmForProductVision ? parsed.LLM_API_KEY : undefined),
      model: hasAnyVisionSetting ? parsed.PRODUCT_VISION_MODEL : (reusesLunaLlmForProductVision ? parsed.LLM_MODEL : undefined),
      profileVersion: parsed.PRODUCT_VISION_PROFILE_VERSION,
      maxTransportBytes: parsed.PRODUCT_VISION_MAX_TRANSPORT_BYTES,
      maxDimension: parsed.PRODUCT_VISION_MAX_DIMENSION,
      jpegQuality: parsed.PRODUCT_VISION_JPEG_QUALITY,
      timeoutMs: parsed.LLM_TIMEOUT_MS,
      maxOutputTokens: parsed.LLM_MAX_OUTPUT_TOKENS,
    },
    memory: {
      enabled: parsed.MEMORY_ENABLED,
      hindsightBaseUrl: parsed.HINDSIGHT_BASE_URL,
      hindsightApiToken: parsed.HINDSIGHT_API_TOKEN,
      timeoutMs: parsed.HINDSIGHT_TIMEOUT_MS,
      consolidatorEnabled: parsed.MEMORY_CONSOLIDATOR_ENABLED,
      consolidationIntervalMs: parsed.MEMORY_CONSOLIDATION_INTERVAL_MS,
      globalBankSeed: parsed.MEMORY_GLOBAL_BANK_SEED,
    },
    contentAssets: {
      requireProvider: productionProcessorRequiresProvider || parsed.CONTENT_ASSET_REQUIRE_PROVIDER,
    },
    digitalHuman,
    digitalHumanAvailability,
    sentry: {
      dsn: parsed.SENTRY_DSN,
      environment: parsed.SENTRY_ENVIRONMENT ?? parsed.APP_ENV,
      release: parsed.SENTRY_RELEASE ?? parsed.APP_VERSION,
      tracesSampleRate: parsed.SENTRY_TRACES_SAMPLE_RATE ?? (parsed.APP_ENV === 'production' ? 0.05 : 0),
    },
    reliability,
  }
}

export type S3PublicEndpointCategory = 'configured-https' | 'configured-http-loopback' | 'not-configured'

export function classifyS3PublicEndpoint(value: string | undefined): S3PublicEndpointCategory {
  if (!value) return 'not-configured'
  return new URL(value).protocol === 'https:' ? 'configured-https' : 'configured-http-loopback'
}

export function validateS3PublicEndpoint(value: string, production: boolean): void {
  let url: URL
  try {
    url = new URL(value)
  } catch {
    throw new Error('S3_PUBLIC_ENDPOINT must be a valid HTTP(S) URL')
  }
  const loopback = isLoopbackHostname(url.hostname)
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && loopback && !production)) {
    throw new Error(production
      ? 'S3_PUBLIC_ENDPOINT must use HTTPS and a public hostname in production'
      : 'S3_PUBLIC_ENDPOINT must use HTTPS or HTTP with a loopback hostname')
  }
  if (production && (loopback || isNonPublicHostname(url.hostname))) {
    throw new Error('S3_PUBLIC_ENDPOINT must use HTTPS and a public hostname in production')
  }
}

function isLoopbackHostname(hostname: string): boolean {
  const normalized = hostname.toLowerCase().replace(/^\[|\]$/gu, '').replace(/\.$/u, '')
  return normalized === 'localhost' || normalized === '::1' || normalized === '0:0:0:0:0:0:0:1'
    || /^127(?:\.\d{1,3}){3}$/u.test(normalized)
}

function isNonPublicHostname(hostname: string): boolean {
  const normalized = hostname.toLowerCase().replace(/\.$/u, '')
  return normalized.endsWith('.invalid') || normalized.endsWith('.local')
    || normalized.endsWith('.localhost') || normalized === 'invalid' || normalized === 'local'
}

const DIGITAL_HUMAN_AVATAR_ALLOWLIST = new Set([
  'https://engintel-assets.oss-cn-beijing.aliyuncs.com/avatars/preset-01.png',
  'https://engintel-assets.oss-cn-beijing.aliyuncs.com/avatars/preset-02.png',
  'https://engintel-assets.oss-cn-beijing.aliyuncs.com/avatars/preset-03.png',
  'https://engintel-assets.oss-cn-beijing.aliyuncs.com/avatars/preset-04.png',
  'https://engintel-assets.oss-cn-beijing.aliyuncs.com/avatars/preset-05.png',
  'https://engintel-assets.oss-cn-beijing.aliyuncs.com/avatars/preset-06.png',
  'https://engintel-assets.oss-cn-beijing.aliyuncs.com/avatars/preset-07.png',
  'https://engintel-assets.oss-cn-beijing.aliyuncs.com/avatars/preset-08.png',
  // Frontal presenter portraits (the preset-*.png set are faceless mascots HeyGen rejects).
  'https://engintel-assets.oss-cn-beijing.aliyuncs.com/avatars/avatar-1.jpg',
  'https://engintel-assets.oss-cn-beijing.aliyuncs.com/avatars/avatar-2.jpg',
  'https://engintel-assets.oss-cn-beijing.aliyuncs.com/avatars/avatar-3.jpg',
  'https://engintel-assets.oss-cn-beijing.aliyuncs.com/avatars/avatar-4.jpg',
  'https://engintel-assets.oss-cn-beijing.aliyuncs.com/avatars/avatar-5.jpg',
  'https://engintel-assets.oss-cn-beijing.aliyuncs.com/avatars/avatar-6.jpg',
])

function loadDigitalHumanConfig(
  parsed: z.infer<typeof EnvironmentInputSchema>,
  serviceName: ServiceName,
  availability: DigitalHumanAvailability,
): DigitalHumanNodeConfig {
  if (serviceName !== 'worker') return { enabled: false }
  const processorsEnabled = parsed.WORKER_ROLES.split(',')
    .map((role) => role.trim())
    .includes('processors')
  if (!processorsEnabled) return { enabled: false }
  const explicitlyConfigured = [
    parsed.DIGITAL_HUMAN_LLM_BASE_URL,
    parsed.DIGITAL_HUMAN_LLM_API_KEY,
    parsed.DIGITAL_HUMAN_LLM_MODEL,
    parsed.DIGITAL_HUMAN_LLM_PROFILE_VERSION,
    parsed.HEYGEN_API_KEY,
    parsed.HEYGEN_VOICE_ID,
    parsed.HEYGEN_AVATAR_IMAGE_URL,
    parsed.HEYGEN_CDN_HOST_ALLOWLIST,
  ].some(Boolean)
  if (!explicitlyConfigured) return { enabled: false }
  const llmBaseUrl = parsed.DIGITAL_HUMAN_LLM_BASE_URL ?? parsed.LLM_BASE_URL!
  const llmApiKey = parsed.DIGITAL_HUMAN_LLM_API_KEY ?? parsed.LLM_API_KEY!
  const llmModel = parsed.DIGITAL_HUMAN_LLM_MODEL ?? parsed.LLM_MODEL!
  if (!availability.ready) {
    if (availability.errorCode === 'DIGITAL_HUMAN_LUNA_NOT_ALLOWED') {
      throw new Error('DIGITAL_HUMAN requires DIGITAL_HUMAN_LLM_MODEL=gpt-5.6-luna and the reviewed script profile')
    }
    if (availability.errorCode === 'DIGITAL_HUMAN_AVATAR_NOT_ALLOWED') {
      throw new Error('HEYGEN_AVATAR_IMAGE_URL is not in the reviewed preset allowlist')
    }
    if (availability.errorCode === 'DIGITAL_HUMAN_CONFIG_INVALID') {
      if (parsed.HEYGEN_VOICE_ID && !isDigitalHumanIdentifier(parsed.HEYGEN_VOICE_ID)) {
        throw new Error('HEYGEN_VOICE_ID contains unsupported characters')
      }
      const allowLoopbackHttp = parsed.NODE_ENV !== 'production' && parsed.APP_ENV !== 'production'
        && parsed.DIGITAL_HUMAN_ALLOW_LOOPBACK_HTTP
      validateDigitalHumanBaseUrl(llmBaseUrl, 'DIGITAL_HUMAN_LLM_BASE_URL', allowLoopbackHttp)
      validateDigitalHumanBaseUrl(parsed.HEYGEN_BASE_URL, 'HEYGEN_BASE_URL', allowLoopbackHttp)
      parseDigitalHumanCdnHosts(parsed.HEYGEN_CDN_HOST_ALLOWLIST!)
    }
    throw new Error(availability.errorCode)
  }
  if (llmModel !== 'gpt-5.6-luna'
    || parsed.DIGITAL_HUMAN_LLM_PROFILE_VERSION !== 'digital-human-script/en-grounded/2') {
    throw new Error('DIGITAL_HUMAN_LUNA_NOT_ALLOWED')
  }
  const allowLoopbackHttp = parsed.NODE_ENV !== 'production' && parsed.APP_ENV !== 'production'
    && parsed.DIGITAL_HUMAN_ALLOW_LOOPBACK_HTTP
  validateDigitalHumanBaseUrl(llmBaseUrl, 'DIGITAL_HUMAN_LLM_BASE_URL', allowLoopbackHttp)
  validateDigitalHumanBaseUrl(parsed.HEYGEN_BASE_URL, 'HEYGEN_BASE_URL', allowLoopbackHttp)
  const cdnAllowedHosts = parseDigitalHumanCdnHosts(parsed.HEYGEN_CDN_HOST_ALLOWLIST!)

  return {
    enabled: true,
    llm: {
      baseUrl: llmBaseUrl, apiKey: llmApiKey, model: llmModel,
      profileVersion: parsed.DIGITAL_HUMAN_LLM_PROFILE_VERSION,
    },
    heyGen: {
      baseUrl: parsed.HEYGEN_BASE_URL.replace(/\/+$/u, ''), apiKey: parsed.HEYGEN_API_KEY!,
      voiceId: parsed.HEYGEN_VOICE_ID!, avatarImageUrl: parsed.HEYGEN_AVATAR_IMAGE_URL!,
      cdnAllowedHosts,
    },
    budgets: {
      llmTimeoutMs: parsed.DIGITAL_HUMAN_LLM_TIMEOUT_MS,
      requestTimeoutMs: parsed.HEYGEN_REQUEST_TIMEOUT_MS,
      downloadTimeoutMs: parsed.DIGITAL_HUMAN_DOWNLOAD_TIMEOUT_MS,
      downloadMaxBytes: parsed.DIGITAL_HUMAN_DOWNLOAD_MAX_BYTES,
      downloadMaxRedirects: parsed.DIGITAL_HUMAN_DOWNLOAD_MAX_REDIRECTS,
      maxPollAttempts: parsed.DIGITAL_HUMAN_MAX_POLL_ATTEMPTS,
      pollIntervalMs: parsed.DIGITAL_HUMAN_POLL_INTERVAL_MS,
    },
  }
}

function loadDigitalHumanAvailability(
  parsed: z.infer<typeof EnvironmentInputSchema>,
): DigitalHumanAvailability {
  const llmBaseUrl = parsed.DIGITAL_HUMAN_LLM_BASE_URL ?? parsed.LLM_BASE_URL
  const llmApiKey = parsed.DIGITAL_HUMAN_LLM_API_KEY ?? parsed.LLM_API_KEY
  const llmModel = parsed.DIGITAL_HUMAN_LLM_MODEL ?? parsed.LLM_MODEL
  if (!llmBaseUrl || !llmApiKey || !llmModel) {
    return { ready: false, errorCode: 'DIGITAL_HUMAN_LLM_NOT_CONFIGURED' }
  }
  if (!parsed.DIGITAL_HUMAN_LLM_PROFILE_VERSION) {
    return { ready: false, errorCode: 'DIGITAL_HUMAN_LLM_PROFILE_NOT_CONFIGURED' }
  }
  if (!parsed.HEYGEN_API_KEY) {
    return { ready: false, errorCode: 'DIGITAL_HUMAN_HEYGEN_NOT_CONFIGURED' }
  }
  if (!parsed.HEYGEN_VOICE_ID) {
    return { ready: false, errorCode: 'DIGITAL_HUMAN_VOICE_NOT_CONFIGURED' }
  }
  if (!parsed.HEYGEN_AVATAR_IMAGE_URL) {
    return { ready: false, errorCode: 'DIGITAL_HUMAN_AVATAR_NOT_CONFIGURED' }
  }
  if (!parsed.HEYGEN_CDN_HOST_ALLOWLIST?.trim()) {
    return { ready: false, errorCode: 'DIGITAL_HUMAN_CDN_HOST_ALLOWLIST_NOT_CONFIGURED' }
  }
  if (llmModel !== 'gpt-5.6-luna'
    || parsed.DIGITAL_HUMAN_LLM_PROFILE_VERSION !== 'digital-human-script/en-grounded/2') {
    return { ready: false, errorCode: 'DIGITAL_HUMAN_LUNA_NOT_ALLOWED' }
  }
  if (!DIGITAL_HUMAN_AVATAR_ALLOWLIST.has(parsed.HEYGEN_AVATAR_IMAGE_URL)) {
    return { ready: false, errorCode: 'DIGITAL_HUMAN_AVATAR_NOT_ALLOWED' }
  }
  if (!isDigitalHumanIdentifier(parsed.HEYGEN_VOICE_ID)) {
    return { ready: false, errorCode: 'DIGITAL_HUMAN_CONFIG_INVALID' }
  }
  const allowLoopbackHttp = parsed.NODE_ENV !== 'production' && parsed.APP_ENV !== 'production'
    && parsed.DIGITAL_HUMAN_ALLOW_LOOPBACK_HTTP
  try {
    validateDigitalHumanBaseUrl(llmBaseUrl, 'DIGITAL_HUMAN_LLM_BASE_URL', allowLoopbackHttp)
    validateDigitalHumanBaseUrl(parsed.HEYGEN_BASE_URL, 'HEYGEN_BASE_URL', allowLoopbackHttp)
    parseDigitalHumanCdnHosts(parsed.HEYGEN_CDN_HOST_ALLOWLIST)
  } catch {
    return { ready: false, errorCode: 'DIGITAL_HUMAN_CONFIG_INVALID' }
  }
  return { ready: true }
}

function validateDigitalHumanBaseUrl(value: string, field: string, allowLoopbackHttp: boolean): void {
  const url = new URL(value)
  const loopback = url.hostname === 'localhost' || url.hostname === '[::1]' || url.hostname === '::1'
    || url.hostname.startsWith('127.')
  if ((url.protocol !== 'https:' && !(url.protocol === 'http:' && allowLoopbackHttp && loopback))
    || url.username || url.password || url.search || url.hash) {
    throw new Error(`${field} must be a safe HTTPS URL`)
  }
}

function parseDigitalHumanCdnHosts(value: string): readonly string[] {
  const hosts = [...new Set(value.split(',').map((host) => host.trim().toLowerCase()).filter(Boolean))]
  if (hosts.length === 0 || hosts.length > 32 || hosts.some((host) => {
    try {
      const parsed = new URL(`https://${host}`)
      return parsed.hostname !== host || parsed.port !== '' || parsed.pathname !== '/'
        || parsed.search !== '' || parsed.hash !== '' || host.includes('*')
    } catch {
      return true
    }
  })) throw new Error('HEYGEN_CDN_HOST_ALLOWLIST must contain exact reviewed hostnames')
  return hosts
}

function isDigitalHumanIdentifier(value: string): boolean {
  return value.length <= 256 && ![...value].some((character) => {
    const codePoint = character.codePointAt(0) ?? 0
    return codePoint <= 0x1f || codePoint === 0x7f
  })
}
