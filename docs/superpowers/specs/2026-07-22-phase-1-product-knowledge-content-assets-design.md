# Aivoya Phase 1: Product Knowledge and Content Assets Backend Design

> 运行时更新（2026-09-08）：项目现用 Node 26，执行以根 AGENTS.md、.nvmrc 和 docs/node-runtime.md 为准。下文 Node24 为历史记录；旧 use-node24 入口已于 2026-09-19 移除，不要按旧 PATH 强制切回24。

> Status: approved direction; implementation authorized on 2026-07-22
>
> Date: 2026-07-22
>
> Branch: `feat/phase-1-product-knowledge-content-assets`
>
> Parent plan: `docs/backend/implementation-plan.md`
>
> Foundation dependency: `docs/superpowers/specs/2026-07-21-phase-0-core-foundation-design.md`

## 1. Goal and Scope

Phase 1 turns the product library, seven-dimension knowledge archive, evidence chain, text generation, and content asset library into a durable multi-tenant backend. PostgreSQL remains the source of truth, MinIO/S3 stores immutable file objects, and all parsing or generation work uses the Phase 0 durable job, Outbox, BullMQ, and SSE path.

This phase delivers:

- tenant-scoped product creation, listing, detail, update, and archive operations;
- resumable S3 multipart uploads with server-validated file metadata and tenant-prefixed object keys;
- attachment of completed uploads to products as immutable product-file versions;
- asynchronous file inspection, text extraction, seven-dimension knowledge extraction, evidence binding, and progress events;
- human knowledge revision, doubt marking, soft deletion, restoration, immutable history, and rollback;
- asset folders, logical content assets, immutable asset versions, review state, archive state, and product association;
- asynchronous value proposition and channel-native text generation through an OpenAI-compatible provider;
- immutable generation records containing provider/model metadata, prompt-template version, input knowledge versions, output, usage, and final asset reference;
- browser-safe Zod contracts and typed API-client methods without integrating them into the existing pages;
- RLS, permission, audit, idempotency, quota, failure-recovery, provider-contract, and cross-tenant tests.

This phase explicitly does not deliver:

- any modification under `apps/web/src`, including pages, components, routing, state, layout, styles, copy, or Mock data;
- actual image, poster, video, TTS, or digital-human generation; Phase 1 only provides the common binary asset container used by Phase 2;
- campaign templates, approval scopes, outbound sending, inbox sync, or performance attribution;
- general-purpose vector search, RAG chat, or an external search engine;
- cloud-vendor-specific storage, queue, identity, or AI services;
- silent Mock fallback when storage or LLM configuration is absent.

Because Web integration is intentionally excluded, the parent plan's acceptance item “product pages no longer read Mock data” is deferred to a separate frontend-integration branch. Phase 1 backend acceptance proves that every API required for that later wiring is complete and typed.

## 2. Compared Approaches

### 2.1 Delivery boundary

#### A. Backend packages only

This keeps the smallest diff, but a later frontend task would have to rediscover response shapes and hand-write request code.

#### B. Backend plus contracts and API client, no page changes (adopted)

The API, Worker, database, provider adapters, Zod contracts, and typed client ship together. `apps/web/src` remains byte-for-byte unchanged while the later UI integration receives stable, tested interfaces.

#### C. Vertical slice through existing pages

This would prove the user journey earlier, but it changes page code and violates the explicit scope boundary.

### 2.2 Knowledge history

#### A. Mutable knowledge rows plus an audit log

Simple reads, but historical reconstruction depends on interpreting audit JSON and cannot provide stable generation inputs.

#### B. Logical entries plus immutable versions (adopted)

`knowledge_entries` owns identity and lifecycle; `knowledge_versions` stores immutable content and provenance. Every generation references exact version IDs, so later edits never change the evidence behind existing content.

#### C. Full product snapshot per extraction

Rollback is easy, but every small human correction duplicates the entire knowledge graph and produces unnecessary storage and merge complexity.

### 2.3 Parsing orchestration

#### A. A second parsing queue and status model

It mirrors the parent-plan table names but duplicates Phase 0 retries, attempts, progress, DLQ, and recovery semantics.

#### B. Domain parse request linked to the shared durable job (adopted)

`parse_jobs` records the product-file/pipeline business request; `background_jobs` remains the only execution state machine. Progress and terminal events continue through the shared SSE stream.

#### C. Parse synchronously in the API

This cannot survive timeouts or process restarts and would block API workers on untrusted files and LLM calls.

### 2.4 Generated content storage

#### A. Store generated text directly on `content_assets`

Simple for the first result but loses immutable versions and makes edits overwrite provenance.

#### B. Logical asset plus immutable asset versions (adopted)

`content_assets` owns lifecycle, folder, product, and current-version pointer. `content_asset_versions` stores exact text or object metadata, and each AI-produced version points to one immutable generation record.

## 3. Architecture

```text
Typed API Client (not wired to pages in Phase 1)
        |
        v
NestJS API :3355
  |-- product/knowledge/asset commands -- PostgreSQL 16 + RLS
  |-- multipart orchestration ---------- ObjectStorageProvider -- MinIO/S3
  |-- durable job acceptance ----------- BackgroundJob + Outbox
                                                   |
                                                   v
                                           Redis/BullMQ projection
                                                   |
                                                   v
Worker
  |-- product.parse.v1 ----------------- safe file inspection/extraction
  |                                      + LlmProvider knowledge extraction
  |-- content.generate-text.v1 --------- LlmProvider text generation
  |-- commits results ------------------ PostgreSQL + audit + events
  `-- stores immutable objects --------- ObjectStorageProvider

Browser/API consumers <----------------- /api/v1/events SSE
```

Core rules:

- API request bodies never contain trusted tenant, actor, object key, provider, model, quota cost, or job status values.
- Every tenant business operation runs through `withTenantTransaction` and all new business tables use `ENABLE/FORCE ROW LEVEL SECURITY`.
- API code never calls `queue.add`; job rows and Outbox rows commit in the same transaction as the domain request.
- BullMQ payloads contain only `jobId`, `tenantId`, `generation`, `type`, and `schemaVersion`.
- Workers reload all inputs from PostgreSQL after claiming the durable job.
- Product files and binary asset versions refer to immutable object keys. Replacing a file creates another row and object; it never overwrites an existing key.
- Generated content references immutable knowledge-version IDs, not mutable knowledge-entry IDs alone.
- Provider failures produce explicit stable error codes. Production cannot return fabricated extraction or generation results.

## 4. Module and File Boundaries

### 4.1 `packages/contracts`

Browser-safe Zod schemas live by domain:

- `products.ts`: product, product-file, parse-job, knowledge, evidence, and version DTOs;
- `uploads.ts`: multipart initiation, part signing, completion, and abort DTOs;
- `assets.ts`: folders, assets, versions, generation request/result, and list filters;
- `jobs.ts`: expands the job-type and job-result discriminated unions for `product.parse.v1` and `content.generate-text.v1` while preserving the development echo contract;
- `events.ts`: expands allowed event names and aggregate types without exposing internal payloads.

Contracts define ISO UTC strings, cursor pagination, strict objects, bounded strings, supported enums, and public error shapes. They do not import Prisma, Node built-ins, provider SDKs, or secrets.

### 4.2 `packages/provider-sdk`

Provider interfaces and concrete infrastructure adapters are kept independent of product business rules:

- `ObjectStorageProvider`: multipart create, sign-part, complete, abort, head, get stream, put, signed download, and delete;
- `LlmProvider`: structured JSON completion with a schema name, JSON Schema, prompt messages, timeout signal, and token usage;
- `S3ObjectStorageProvider`: AWS S3-compatible implementation configured for MinIO path-style access locally;
- `OpenAiCompatibleLlmProvider`: `/chat/completions` compatible implementation that requires JSON-schema output support.

The API uses storage methods only for upload orchestration and signed downloads. The Worker uses storage reads and LLM completion. Provider adapters receive explicit execution context and never infer tenant identity from mutable global state.

### 4.3 `packages/database`

Prisma contains schema and relations; focused stores implement domain persistence:

- `ProductStore`: product lifecycle, file attachment, cursor lists, and optimistic version checks;
- `UploadStore`: upload lifecycle and one-time attachment guarantees;
- `KnowledgeStore`: current views, immutable revisions, evidence links, review flags, delete/restore, and rollback;
- `AssetStore`: folders, assets, immutable versions, review lifecycle, archive, and provenance reads;
- `ProductJobStore`: creates product-parse and text-generation durable jobs using the shared Outbox/Event stores;
- existing `AuditService`, `QuotaService`, `IdempotentCommandService`, `EventStore`, and `OutboxStore` remain the cross-domain primitives.

Database stores accept a `Prisma.TransactionClient`; they never open their own transaction and never accept caller-provided tenant IDs when the trusted transaction context already supplies one.

### 4.4 `apps/api`

NestJS modules are separated by use case:

- `UploadsModule`: multipart lifecycle and completed-upload lookup;
- `ProductsModule`: product/file/parse endpoints;
- `KnowledgeModule`: knowledge review and history endpoints;
- `AssetsModule`: folder, asset, version, and signed-download endpoints;
- `ContentGenerationModule`: accepts asynchronous text-generation commands;
- `JobsModule`: tenant-scoped `GET /jobs/:id` shared by parse and generation consumers.

Controllers parse Zod input, apply the existing authentication/tenant/permission guard chain, and translate domain errors to stable HTTP errors. Services own idempotent transactions, quota reservation, audit events, and job acceptance.

### 4.5 `apps/worker`

- `ProductParseProcessor`: validates the job input, reads the product file, runs safe extraction, asks the LLM for seven-dimension output, validates the response, and commits knowledge/evidence atomically;
- `TextGenerationProcessor`: loads approved/non-doubted current knowledge versions, records the exact input snapshot, invokes the LLM, and creates a draft asset version;
- `DocumentExtractorRegistry`: selects a bounded extractor by detected MIME type rather than filename extension;
- `ProcessorRegistry`: registers both Phase 1 processors in all environments when their required provider configuration is valid.

The generic JobRunner remains responsible for claim fencing, attempts, heartbeat, timeouts, progress, quota settlement, events, and terminal state. Domain processors return typed results and do not mutate the durable job state directly.

### 4.6 `packages/api-client`

The generic client gains `PATCH`, `PUT`, and `DELETE`. Domain clients expose methods matching the contracts, including multipart orchestration. No imports or calls are added under `apps/web/src`.

## 5. Data Model

Every table below except provider-independent lookup data contains `tenant_id`. All tenant foreign keys use composite `(tenant_id, id)` references where Prisma supports them, preventing cross-tenant relationships even for privileged connections.

### 5.1 Products and uploads

`products`

- `id`, `tenant_id`, `name`, `description`, `status` (`ACTIVE`, `ARCHIVED`)
- `cover_asset_id` nullable and tenant constrained
- `created_by_id`, `updated_by_id`, `created_at`, `updated_at`, `version`
- unique active name is not required; customers may have products with the same commercial name

`file_uploads`

- `id`, `tenant_id`, `provider_key`, `provider_upload_id`, `object_key`
- client metadata: `original_name`, `declared_mime_type`, `declared_size`
- verified metadata: `detected_mime_type`, `verified_size`, `sha256`
- `status` (`INITIATED`, `UPLOADING`, `VERIFYING`, `COMPLETED`, `ABORTED`, `EXPIRED`, `FAILED`)
- `part_size`, `part_count`, `expires_at`, `completed_at`, `created_by_id`, timestamps
- unique `(tenant_id, object_key)` and unique `(tenant_id, provider_upload_id)`
- a completed upload may be consumed once by either a product file or an asset version

`product_files`

- `id`, `tenant_id`, `product_id`, `upload_id`, `object_key`
- immutable `original_name`, `mime_type`, `size`, `sha256`
- `kind` (`DOCUMENT`, `IMAGE`, `VIDEO`, `ARCHIVE`, `OTHER`)
- `status` (`READY`, `PROCESSING`, `PARSED`, `FAILED`, `DELETED`)
- `supersedes_file_id` nullable, `created_by_id`, timestamps, `deleted_at`
- unique `(tenant_id, upload_id)`; immutable metadata columns cannot be updated

`parse_jobs`

- `id`, `tenant_id`, `product_id`, `product_file_id`, `background_job_id`
- `pipeline_version`, `requested_by_id`, `created_at`
- unique `(tenant_id, background_job_id)` and business uniqueness for an active file/pipeline request
- no duplicated execution status; consumers join the shared background job

### 5.2 Knowledge and evidence

`knowledge_entries`

- `id`, `tenant_id`, `product_id`, `dimension`
- `status` (`ACTIVE`, `DOUBTED`, `DELETED`)
- `current_version_number`, `created_by_id`, `updated_by_id`, timestamps, `deleted_at`, `version`

`knowledge_versions`

- `id`, `tenant_id`, `entry_id`, `version_number`
- `title`, `body`, `confidence` integer 0..100
- `origin` (`AI_EXTRACTED`, `HUMAN_REVISED`, `ROLLBACK`)
- `source_parse_job_id` nullable, `restored_from_version_id` nullable
- `created_by_id`, `created_at`
- unique `(tenant_id, entry_id, version_number)`; update/delete rejected by database trigger

`knowledge_evidence`

- `id`, `tenant_id`, `knowledge_version_id`, `product_file_id`
- `locator_type` (`PAGE`, `TEXT_RANGE`, `TIME_RANGE`, `SHEET_CELL`, `SLIDE`, `WHOLE_FILE`)
- nullable `page_number`, `slide_number`, `sheet_name`, `cell_range`, `start_offset`, `end_offset`, `start_ms`, `end_ms`
- bounded `excerpt`, `excerpt_sha256`, `confidence`, `created_at`
- check constraints ensure locator-specific fields are internally valid
- update/delete rejected; a corrected citation is a new knowledge version

Knowledge completion scores are calculated from current non-deleted entries. Doubt-marked entries remain visible but are excluded from generation inputs by default.

### 5.3 Brand, generation, and assets

`brand_profiles`

- one logical profile per tenant: `id`, `tenant_id`, `name`, `current_version_number`, timestamps, `version`

`brand_profile_versions`

- immutable `voice`, `forbidden_claims`, `required_disclaimers`, `company_facts`, `created_by_id`, `created_at`

`asset_folders`

- `id`, `tenant_id`, `parent_id` nullable, `name`, `status` (`ACTIVE`, `ARCHIVED`), timestamps, `version`
- maximum depth 5 enforced by service; cycles rejected in the same transaction
- unique normalized name within one parent, including the root level

`content_assets`

- `id`, `tenant_id`, `folder_id` nullable, `product_id` nullable
- `kind` (`COPY`, `IMAGE`, `POSTER`, `VIDEO`, `DIGITAL_HUMAN`, `DOCUMENT`)
- `status` (`DRAFT`, `PENDING_REVIEW`, `APPROVED`, `ARCHIVED`)
- `current_version_number`, `created_by_id`, `updated_by_id`, timestamps, `version`

`content_asset_versions`

- `id`, `tenant_id`, `asset_id`, `version_number`, `title`
- text fields: `body`, `language`, `channel`, `market`, `target_role`
- binary fields: `object_key`, `mime_type`, `size`, `sha256`, `duration_ms`, `width`, `height`
- `generation_record_id` nullable, `change_note`, `created_by_id`, `created_at`
- a check constraint requires text body, binary object, or both; immutable after insert

`generation_records`

- `id`, `tenant_id`, `background_job_id`, `purpose`, `status`
- `provider_key`, `model`, `prompt_template_key`, `prompt_template_version`
- `request_hash`, sanitized `request_snapshot`, `response_hash`, sanitized `response_snapshot`
- `input_tokens`, `output_tokens`, `reserved_units`, `settled_units`, `started_at`, `completed_at`, `error_code`
- secrets and provider authorization headers are forbidden in snapshots

`generation_inputs`

- `tenant_id`, `generation_record_id`, `knowledge_version_id`, `ordinal`
- unique knowledge version per generation and stable ordinal ordering

The generated asset version points to one generation record; that record points to every knowledge version used. This is the authoritative provenance path.

## 6. Upload and Object Storage Flow

1. Client calls `POST /api/v1/uploads` with filename, declared MIME type, size, and SHA-256 when available.
2. API validates allowlisted type, 1-byte minimum, configured maximum size, quota/entitlement, and a printable filename.
3. API creates a tenant-prefixed object key: `tenants/{tenantId}/uploads/{uploadId}/{sanitizedName}`. The client cannot select the key.
4. API calls the storage provider to create multipart upload and persists `file_uploads` before returning upload ID, part size, count, and expiry.
5. Client requests signed URLs in batches of at most 100 parts. Requested part numbers must be within the persisted count.
6. Completion requires every part number exactly once and a valid provider ETag. API completes provider multipart upload, then performs `HEAD` and streams the object once to calculate or verify SHA-256 and MIME signature.
7. Mismatch aborts or quarantines the object, marks upload failed/aborted, and returns a stable error. Filename extension never determines trusted MIME type.
8. `POST /products/:productId/files` consumes a completed upload exactly once and creates the immutable product-file row.
9. Downloads are authorized through RLS first, then return a short-lived signed URL. API responses never expose raw storage credentials or an unsigned internal endpoint.
10. Expired incomplete uploads are aborted by a scheduled Worker maintenance role; orphan reconciliation deletes objects that have no committed database owner after the safety window.

Initial allowlist:

- PDF, DOCX, PPTX, XLSX, TXT, CSV;
- PNG, JPEG, WebP;
- MP4, MOV;
- ZIP.

RAR, legacy Office binary formats, executable content, HTML, SVG, and password-protected archives are rejected in Phase 1. ZIP extraction applies entry-count, total-uncompressed-size, compression-ratio, path traversal, nesting-depth, and symlink limits.

## 7. Parsing and Knowledge Extraction Flow

1. `POST /products/:productId/files/:fileId/parse` requires `Idempotency-Key` and `product.manage`.
2. One transaction verifies the product/file relation, reserves parse quota, creates `parse_jobs`, creates `background_jobs` with type `product.parse.v1`, appends Outbox/event/audit rows, and returns HTTP 202.
3. Worker claims the durable job and loads the parse request and product file under the Worker tenant role.
4. The extractor detects MIME again, enforces bounded reads, and returns normalized segments. Each segment carries a stable locator and source excerpt.
5. Supported extraction in Phase 1:
   - PDF: page-numbered text;
   - DOCX: paragraph and table text;
   - PPTX: slide-numbered text;
   - XLSX/CSV: bounded sheet/cell text;
   - TXT: bounded UTF-8 text;
   - images/video: verified metadata only; no OCR or transcription claim;
   - ZIP: safe recursive extraction of supported entries to depth 1.
6. Worker reports progress at inspection, extraction, structuring, LLM analysis, evidence validation, and commit milestones.
7. LLM receives product metadata plus normalized source segments identified by opaque segment IDs. It must return strict JSON containing dimension, title, body, confidence, and cited segment IDs.
8. The response is parsed by Zod. Unknown segment IDs, missing evidence, invalid dimensions, and out-of-range confidence fail the attempt and do not write partial knowledge.
9. One final tenant transaction creates/updates logical entries, inserts immutable versions and evidence, marks the product file parsed, records audit, and emits product/knowledge events.
10. Retry uses the same parse request and job generation. Deduplication prevents a retry from creating another equivalent current version.

AI extraction never overwrites a current human-revised version. A later parse may create new AI entries or propose a new version for review, but human content remains current until explicitly replaced or rolled back.

## 8. Knowledge Review and Version Semantics

- `PATCH /knowledge/:id` requires the expected logical-entry `version`; conflict returns HTTP 409 `KNOWLEDGE_VERSION_CONFLICT`.
- Human edit creates a new immutable knowledge version, copies or replaces evidence as explicitly supplied, advances the current pointer, and audits before/after version IDs.
- Marking doubt changes only logical lifecycle status. It does not mutate the current version.
- Soft deletion records `deleted_at`; restore returns to `ACTIVE` or `DOUBTED` according to the last non-deleted status stored in audit metadata.
- Rollback never repoints directly to an old row. It creates a new immutable `ROLLBACK` version copied from the selected historical version, preserving a monotonic version history.
- Knowledge history reads are ordered newest first and include origin, actor, timestamp, evidence count, and rollback source.
- Database triggers reject update/delete on knowledge versions and evidence even for application roles.

## 9. Text Generation and Asset Flow

1. `POST /api/v1/content/generate-text` requires `Idempotency-Key`, `content.manage`, product ID, purpose, channel, market, language, target role, tone, and optional folder ID.
2. Supported purposes are value proposition, email, LinkedIn, WhatsApp, and product introduction.
3. API verifies the product and folder, selects no content itself, reserves AI quota, creates a pending generation record and `content.generate-text.v1` job, and commits Outbox/event/audit rows atomically.
4. Worker selects current `ACTIVE` knowledge versions. `DOUBTED` and `DELETED` entries are excluded. At least one evidence-backed fact and one evidence-backed advantage or benefit are required.
5. Worker records ordered `generation_inputs` before provider execution, creating the immutable input snapshot.
6. LLM output must match a purpose-specific schema, include evidence citations using supplied knowledge-version IDs, and avoid brand-profile forbidden claims.
7. The Worker validates every citation and runs deterministic checks for unsupported numeric claims, missing disclaimers, empty output, channel length, and locale.
8. Success creates a logical `DRAFT` content asset and immutable version linked to the generation record, settles quota, emits events, and returns asset ID/version in the shared job result.
9. Provider, validation, or policy failure records a stable error, releases reserved quota through the generic job path, and creates no asset.
10. Re-running generation creates a new generation record and a new asset unless the caller explicitly requests a new version of an existing asset and has its expected version.

Phase 1 does not automatically approve generated content. Approval is an explicit `POST /assets/:id/approve` command requiring `content.manage`, expected version, and an audit record.

## 10. REST API

All routes use `/api/v1`, session cookies, trusted request context, Tenant Guard, Permission Guard, Zod contracts, UTC time, cursor pagination, and stable JSON errors.

### 10.1 Uploads

- `POST /uploads` — initiate multipart upload; idempotent
- `POST /uploads/:id/parts` — sign a bounded set of parts
- `POST /uploads/:id/complete` — complete and verify; idempotent
- `DELETE /uploads/:id` — abort incomplete upload; idempotent
- `GET /uploads/:id` — tenant-scoped status

### 10.2 Products and files

- `GET /products`
- `POST /products` — idempotent
- `GET /products/:id`
- `PATCH /products/:id` — optimistic version required
- `DELETE /products/:id` — archive, not physical delete
- `GET /products/:id/files`
- `POST /products/:id/files` — consume completed upload; idempotent
- `POST /products/:id/files/:fileId/parse` — accept durable parse job; idempotent
- `GET /products/:id/parse-jobs`

### 10.3 Knowledge

- `GET /products/:id/knowledge`
- `GET /knowledge/:id`
- `PATCH /knowledge/:id` — human revision; idempotent and optimistic
- `POST /knowledge/:id/doubt` — idempotent
- `DELETE /knowledge/:id` — soft delete; idempotent
- `POST /knowledge/:id/restore` — idempotent
- `GET /knowledge/:id/versions`
- `POST /knowledge/:id/rollback` — creates a new version; idempotent and optimistic

### 10.4 Assets and folders

- `GET /asset-folders`
- `POST /asset-folders` — idempotent
- `PATCH /asset-folders/:id` — optimistic
- `DELETE /asset-folders/:id` — archive only when empty
- `GET /assets`
- `POST /assets` — create manual text or completed-upload asset; idempotent
- `GET /assets/:id`
- `PATCH /assets/:id` — creates immutable version when content changes
- `DELETE /assets/:id` — archive
- `GET /assets/:id/versions`
- `POST /assets/:id/approve` — idempotent and optimistic
- `GET /assets/:id/download` — authorized short-lived URL for binary current version

### 10.5 Generation and jobs

- `POST /content/generate-text` — accept durable generation job; idempotent
- `GET /jobs/:id` — shared tenant job view for parse and generation
- existing `POST /system/jobs/:id/retry` remains the audited manual recovery route
- existing `GET /events` provides job and domain progress with `Last-Event-ID`

Cursor responses have `{ items, nextCursor }`; cursors are opaque base64url encodings of stable `(createdAt,id)` or `(updatedAt,id)` tuples and are validated against route sort order.

## 11. Public Error Model

Expected stable codes include:

- `PRODUCT_NOT_FOUND`, `PRODUCT_VERSION_CONFLICT`, `PRODUCT_ARCHIVED`
- `UPLOAD_NOT_FOUND`, `UPLOAD_EXPIRED`, `UPLOAD_STATE_CONFLICT`, `UPLOAD_PARTS_INVALID`
- `FILE_TYPE_UNSUPPORTED`, `FILE_TOO_LARGE`, `FILE_HASH_MISMATCH`, `FILE_SIGNATURE_MISMATCH`
- `PRODUCT_FILE_NOT_FOUND`, `PRODUCT_FILE_ALREADY_CONSUMED`
- `PARSE_ALREADY_ACTIVE`, `PARSE_INPUT_INVALID`, `EXTRACTION_LIMIT_EXCEEDED`
- `KNOWLEDGE_NOT_FOUND`, `KNOWLEDGE_VERSION_CONFLICT`, `KNOWLEDGE_EVIDENCE_INVALID`
- `ASSET_NOT_FOUND`, `ASSET_VERSION_CONFLICT`, `ASSET_NOT_APPROVABLE`
- `FOLDER_NOT_FOUND`, `FOLDER_NOT_EMPTY`, `FOLDER_DEPTH_EXCEEDED`, `FOLDER_CYCLE`
- `GENERATION_INPUT_INSUFFICIENT`, `GENERATION_OUTPUT_INVALID`, `GENERATION_POLICY_REJECTED`
- `STORAGE_NOT_CONFIGURED`, `STORAGE_UNAVAILABLE`, `LLM_NOT_CONFIGURED`, `LLM_UNAVAILABLE`
- existing idempotency, quota, authentication, authorization, and job error codes

Malformed requests return 400, missing resources return 404 without revealing cross-tenant existence, optimistic conflicts return 409, quota conflicts return 409, oversized payloads return 413, unsupported media return 415, provider availability returns 503, and unexpected failures return the existing redacted 500 response.

## 12. Configuration and Security

New validated configuration:

- storage: endpoint, region, access key, secret key, bucket, path-style flag, signed URL TTL, upload TTL, maximum file size, multipart part size;
- LLM: base URL, API key, model, timeout, maximum input characters, maximum output tokens;
- extraction: maximum pages, sheets, slides, archive entries, uncompressed bytes, compression ratio, and normalized text characters;
- generation quota entitlement keys and deterministic unit calculation.

Production startup fails if a registered Phase 1 module lacks required storage or LLM configuration. Tests may inject in-memory fakes explicitly; runtime code has no automatic fake selection.

Security requirements:

- no secret, signed URL, provider request header, raw prompt containing private file content, or full provider response enters audit, logs, events, or error reporting;
- signed upload/download URLs have bounded TTL and exact method/key/part scope;
- object keys are generated server-side and canonicalized; no `..`, backslash, control character, absolute path, or alternate tenant prefix is accepted;
- storage endpoint and LLM base URL come only from server configuration, preventing user-controlled SSRF;
- file type is verified by signature; ZIP entries are streamed with limits and cannot escape a temporary extraction root;
- RLS policies cover rows, relations, counts, aggregates, raw SQL used by the feature, and signed URL authorization;
- application and Worker runtime roles remain non-owner, non-superuser, and non-`BYPASSRLS`;
- immutable-version triggers also apply to privileged application connections, with migration owner reserved for schema maintenance.

## 13. Audit and Events

Audited commands include product create/update/archive, upload complete/abort, product-file attach, parse request, knowledge revise/doubt/delete/restore/rollback, folder changes, asset create/edit/approve/archive, generation request, and signed download creation.

Audit metadata stores IDs, versions, statuses, counts, hashes, and stable error codes—never file content, generated body, prompt, signed URL, or provider secrets.

System events add:

- `product.created`, `product.updated`, `product.archived`
- `upload.completed`, `product_file.attached`
- `knowledge.updated`, `knowledge.review_required`
- `asset.created`, `asset.updated`, `asset.approved`, `asset.archived`

Job progress remains `job.*`. Public job payloads may include progress stage, product/file/asset IDs, counts, and error codes, but not extracted text or generated content.

## 14. Testing Strategy

### 14.1 Contract and unit tests

- strict Zod acceptance/rejection, cursor bounds, discriminated job contracts, and public response schemas;
- object-key generation, MIME allowlist, multipart part math, checksum validation, cursor encoding, folder graph rules, completion scoring, and generation policy checks;
- provider adapter contract tests for success, timeout, abort, authentication failure, rate limit, malformed JSON, missing ETag, partial completion, and unavailable dependency;
- API-client method, cookie, idempotency header, abort, timeout, PATCH/DELETE, and response-schema behavior.

### 14.2 PostgreSQL integration tests

- empty migration and prior Phase 0 snapshot upgrade under PostgreSQL 16;
- table ownership, grants, RLS enabled/forced, two-tenant reads/writes/relations/counts/raw SQL, and pool context leak;
- composite tenant foreign keys reject cross-tenant product/file/evidence/asset/generation links;
- immutable knowledge, evidence, generation input, brand version, and asset-version rows reject update/delete;
- 20-way idempotent product, attach, parse, revision, rollback, asset, and generation commands produce one business effect;
- optimistic versions reject stale writes;
- completed upload is consumed once; generation references exact immutable knowledge versions.

### 14.3 API E2E tests

- authenticated permission matrix for read/manage roles;
- multipart lifecycle using an S3-compatible Testcontainer or MinIO from the integration fixture;
- full product → attach → parse acceptance → knowledge read/revise/history path;
- folder → manual asset → new version → approve → archive path;
- generation acceptance and job read with provider fakes injected at module boundaries;
- malformed bodies, missing idempotency keys, wrong-tenant IDs, archived resources, size/type failures, and provider configuration failures;
- production has no test providers or hidden Phase 1 development success route.

### 14.4 Worker recovery tests

- duplicate BullMQ delivery produces one knowledge commit or one asset version;
- Worker kill after provider response but before database commit safely retries;
- Worker kill after database commit but before BullMQ acknowledgement produces no duplicate effect;
- Redis loss does not lose the committed parse/generation request;
- malformed provider output does not write partial knowledge or assets and releases quota;
- progress resumes through `Last-Event-ID` without cross-tenant leakage.

### 14.5 Static scope guard

A verification script fails if Phase 1 commits modify anything under `apps/web/src`. It also scans for storage keys, API keys, signed URLs, Mock fallback, direct `queue.add` in API code, and unguarded Phase 1 controllers.

## 15. Implementation Decomposition

The implementation is split into independently reviewable plans in dependency order:

1. **1A Domain schema and contracts** — enums, Zod DTOs, Prisma models, migration, RLS, immutability, permissions, and database acceptance tests.
2. **1B Storage and uploads** — validated configuration, storage provider contract/S3 adapter, multipart APIs, checksum/type verification, and product-file attachment.
3. **1C Product and knowledge services** — product CRUD, parse-job acceptance, extractors, LLM knowledge processor, evidence binding, review operations, and version history.
4. **1D Content assets and generation** — folders, assets/versions, brand profile, LLM text processor, generation provenance, approval, signed downloads, and typed API client.
5. **1E Recovery and acceptance** — kill/retry scenarios, cross-tenant/full-flow E2E, production configuration gates, scope guard, and `verify:phase-one`.

No plan starts before its predecessor's completion evidence passes. Phase 1 plans may be authored together, but implementation follows 1A → 1B → 1C → 1D → 1E.

## 16. Acceptance Criteria

Phase 1 backend is complete only with fresh evidence that:

- no file under `apps/web/src` differs from the Phase 1 branch base;
- product, upload, product-file, knowledge, folder, asset, generation, job, and event contracts build and are browser safe;
- a real MinIO multipart upload can be completed, verified, attached, authorized, and downloaded through a short-lived URL;
- unsupported, mismatched, oversized, expired, cross-tenant, and already-consumed uploads fail with defined codes;
- a product file can create a durable parse job, survive Redis/Worker interruption, and yield evidence-backed seven-dimension knowledge without duplicate versions;
- every current AI knowledge version has at least one valid immutable evidence row;
- human revision remains current after later parsing; doubt-marked knowledge is excluded from generation;
- delete, restore, history, and rollback preserve immutable monotonically increasing versions;
- generated text records exact knowledge-version inputs, provider/model/prompt metadata, output hash, usage, and resulting immutable asset version;
- a provider failure or malformed response creates no partial asset/knowledge and does not leak or double-charge quota;
- two runtime-role tenants cannot cross-read or cross-link any Phase 1 row or obtain another tenant's signed URL;
- 20 concurrent identical commands produce one business result and one quota effect;
- API performs no direct BullMQ enqueue and committed jobs survive Redis loss;
- lint, typecheck, unit, PostgreSQL integration, MinIO integration, API E2E, Worker recovery, migration upgrade, production-route/configuration, full build, and scope guard all pass under Node 24;
- `npm run verify:phase-one` exits 0 with a clean Phase 1 worktree.

## 17. Forbidden Implementations

- modifying `apps/web/src` in this branch;
- trusting filename extensions, client object keys, client tenant IDs, or client-provided provider/model/cost values;
- storing mutable knowledge content or generated body only on logical identity rows;
- using audit JSON as the source of knowledge or asset history;
- sending file contents or full prompts through BullMQ payloads;
- API-side `queue.add`, in-memory-only parse progress, or Redis-only job truth;
- calling AWS/OpenAI SDKs directly from product, knowledge, or content business services;
- exposing raw MinIO/S3 credentials, permanent object URLs, provider keys, or prompts in responses/events/logs;
- auto-approving generated content;
- using doubted/deleted knowledge in generation by default;
- OCR/transcription claims for image/video in Phase 1;
- production success with missing providers, injected fakes, or silent Mock results.
