# Phase 1B Storage and Uploads Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Deliver secure S3-compatible multipart upload, object verification, tenant-scoped upload persistence, and authenticated upload APIs backed by real MinIO integration evidence.

**Architecture:** API services own upload commands and persist provider handles; `ObjectStorageProvider` hides AWS SDK details. Completion verifies provider metadata, streams the object through bounded MIME/hash inspection, and only then marks the upload consumable.

**Tech Stack:** NestJS 11, Zod 4, AWS SDK v3 S3 client/presigner, MinIO, Prisma 7, PostgreSQL 16, Vitest, Testcontainers, Supertest.

## Global Constraints

- Phase 1A completion evidence must pass first.
- Client input never selects bucket, object key, provider upload ID, tenant prefix, signed URL TTL, or verified MIME/hash.
- Signed URLs expire in at most 15 minutes; incomplete upload records expire in at most 24 hours.
- No upload endpoint returns a storage secret or a permanent object URL.
- RAR, legacy Office binaries, SVG, HTML, executable files, and password-protected archives remain rejected.

---

### Task 1: Validated storage configuration

**Files:**
- Modify: `packages/config/src/node-config.ts`
- Modify: `packages/config/src/node-config.test.ts`
- Modify: `.env.example`

**Interfaces:**
- Produces: `NodeConfig['storage']` with endpoint, region, credentials, bucket, path style, TTLs, max size, and part size.
- Consumes: environment only; secrets do not enter serialization helpers.

- [ ] **Step 1: Write failing configuration tests**

```ts
it('fails closed when phase-one storage is enabled without credentials', () => {
  expect(() => loadNodeConfig({ ...baseEnv, PHASE_ONE_ENABLED: 'true', S3_BUCKET: 'aivoya' }, 'api')).toThrow()
})

it('bounds signed URL and multipart settings', () => {
  expect(() => loadNodeConfig({ ...storageEnv, S3_SIGNED_URL_TTL_SECONDS: '3600' }, 'api')).toThrow()
})
```

- [ ] **Step 2: Run and observe missing configuration**

```bash
npm run test --workspace @aivoya/config -- --run src/node-config.test.ts
```

Expected: FAIL because Phase 1 storage settings are not parsed.

- [ ] **Step 3: Implement strict configuration**

Add `PHASE_ONE_ENABLED`, `S3_REGION`, `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY`, `S3_BUCKET`, `S3_FORCE_PATH_STYLE`, `S3_SIGNED_URL_TTL_SECONDS`, `UPLOAD_TTL_SECONDS`, `UPLOAD_MAX_BYTES`, and `UPLOAD_PART_SIZE_BYTES`. Defaults: local disabled; URL TTL 600; upload TTL 86,400; max file 1 GiB; part size 8 MiB. Enforce S3 multipart minimum 5 MiB and maximum 10,000 parts.

- [ ] **Step 4: Run config regression**

```bash
npm run test --workspace @aivoya/config
npm run typecheck --workspace @aivoya/config
```

Expected: pass without printing credential values.

- [ ] **Step 5: Commit configuration**

```bash
git add packages/config/src .env.example
git commit -m "feat(config): validate phase one storage"
```

---

### Task 2: Object storage contract and S3 adapter

**Files:**
- Create: `packages/provider-sdk/src/storage/object-storage-provider.ts`
- Create: `packages/provider-sdk/src/storage/s3-object-storage-provider.ts`
- Create: `packages/provider-sdk/src/storage/object-key.ts`
- Create: `packages/provider-sdk/src/storage/object-storage-provider.test.ts`
- Modify: `packages/provider-sdk/src/index.ts`
- Modify: `packages/provider-sdk/package.json`
- Modify: `package-lock.json`

**Interfaces:**
- Produces: the exact `ObjectStorageProvider` interface from the master plan and `tenantUploadObjectKey(tenantId,uploadId,name)`.
- Consumes: `ProviderExecutionContext` and injected S3 client/config.

- [ ] **Step 1: Write failing provider contract and key tests**

Test multipart create/sign/complete/abort/head/get/download/delete with a fake command sender. Verify abort signals propagate, signing scopes exact part/key, provider errors map to `StorageProviderError`, and keys reject traversal/control characters.

```ts
expect(tenantUploadObjectKey(TENANT_ID, UPLOAD_ID, '../../secret.pdf')).toBe(
  `tenants/${TENANT_ID}/uploads/${UPLOAD_ID}/secret.pdf`,
)
expect(() => tenantUploadObjectKey(TENANT_ID, UPLOAD_ID, '\u0000bad')).toThrow()
```

- [ ] **Step 2: Run and observe missing provider modules**

```bash
npm run test --workspace @aivoya/provider-sdk -- --run src/storage/object-storage-provider.test.ts
```

Expected: FAIL because modules and AWS dependencies are absent.

- [ ] **Step 3: Add AWS SDK dependencies and implement adapter**

Install only `@aws-sdk/client-s3` and `@aws-sdk/s3-request-presigner`. Use injected `S3Client`, never create clients per request, and map `NoSuchKey`, expired upload, abort, timeout, authentication, throttling, and generic availability errors to stable provider codes.

- [ ] **Step 4: Run provider tests and package checks**

```bash
npm run test --workspace @aivoya/provider-sdk
npm run typecheck --workspace @aivoya/provider-sdk
npm run lint --workspace @aivoya/provider-sdk
```

Expected: all pass.

- [ ] **Step 5: Commit storage provider**

```bash
git add packages/provider-sdk package-lock.json
git commit -m "feat(provider): add s3 object storage adapter"
```

---

### Task 3: File inspection and upload store

**Files:**
- Create: `packages/database/src/uploads/upload-store.ts`
- Create: `packages/database/src/uploads/upload-store.integration.test.ts`
- Create: `apps/api/src/uploads/file-inspection.ts`
- Create: `apps/api/src/uploads/file-inspection.test.ts`
- Modify: `packages/database/src/index.ts`
- Modify: `apps/api/package.json`
- Modify: `package-lock.json`

**Interfaces:**
- Produces: `UploadStore.create/get/markVerifying/complete/abort/expire/consume` and `inspectObject(stream,limits)`.
- Consumes: Phase 1A `FileUpload` model and a Web `ReadableStream<Uint8Array>` from the provider.

- [ ] **Step 1: Write failing store and inspector tests**

Store tests cover legal transitions, one-time consume, expiry, optimistic transition races, and two-tenant isolation. Inspector tests use real byte fixtures for PDF, DOCX ZIP signature, PNG, JPEG, WebP, MP4, and mismatched extension/content; they stop at configured maximum bytes.

```ts
await expect(inspectObject(streamOf(pdfBytes), limits)).resolves.toMatchObject({ mimeType: 'application/pdf' })
await expect(inspectObject(streamOf(executableBytes), limits)).rejects.toMatchObject({ code: 'FILE_TYPE_UNSUPPORTED' })
```

- [ ] **Step 2: Run focused tests and observe missing implementations**

```bash
npm run test --workspace @aivoya/api -- --run src/uploads/file-inspection.test.ts
npm run test:integration --workspace @aivoya/database -- --run src/uploads/upload-store.integration.test.ts
```

Expected: FAIL on missing modules.

- [ ] **Step 3: Implement bounded inspection and transition store**

Use `file-type` for signature detection and Node `createHash('sha256')` through a bounded stream adapter. Never buffer the whole object. Transition updates include current status in `where`; zero updated rows raise `UPLOAD_STATE_CONFLICT`.

- [ ] **Step 4: Run focused and affected tests**

```bash
npm run test --workspace @aivoya/api -- --run src/uploads/file-inspection.test.ts
npm run test:integration --workspace @aivoya/database -- --run src/uploads/upload-store.integration.test.ts
npm run typecheck --workspace @aivoya/api
npm run typecheck --workspace @aivoya/database
```

Expected: all pass.

- [ ] **Step 5: Commit upload persistence and inspection**

```bash
git add packages/database/src apps/api/src/uploads apps/api/package.json packages/database/src/index.ts package-lock.json
git commit -m "feat(upload): verify immutable uploaded objects"
```

---

### Task 4: Authenticated multipart upload API

**Files:**
- Create: `apps/api/src/uploads/uploads.errors.ts`
- Create: `apps/api/src/uploads/uploads.service.ts`
- Create: `apps/api/src/uploads/uploads.controller.ts`
- Create: `apps/api/src/uploads/uploads.module.ts`
- Create: `apps/api/src/uploads/uploads.e2e.test.ts`
- Modify: `apps/api/src/app.module.ts`

**Interfaces:**
- Produces: all upload routes from design section 10.1.
- Consumes: upload contracts, `ObjectStorageProvider`, `UploadStore`, `IdempotentCommandService`, `AuditService`, authenticated context.

- [ ] **Step 1: Write failing E2E tests with injected storage fake**

Cover permissions, missing/reused idempotency key, server-generated key, part bounds, completion verification, abort, expiry, wrong tenant 404, provider error mapping, and audit redaction.

```ts
await request(app.getHttpServer()).post('/api/v1/uploads')
  .set(authCookie).set('Idempotency-Key', 'upload-a')
  .send({ originalName: 'manual.pdf', declaredMimeType: 'application/pdf', size: pdfBytes.length })
  .expect(201)
  .expect(({ body }) => expect(body).not.toHaveProperty('objectKey'))
```

- [ ] **Step 2: Run and observe 404 routes**

```bash
npm run test:integration --workspace @aivoya/api -- --run src/uploads/uploads.e2e.test.ts
```

Expected: FAIL with 404 because `UploadsModule` is absent.

- [ ] **Step 3: Implement controller, service, module, and error mapping**

Use guard order `SessionAuthGuard`, `AuthenticatedRequestContextGuard`, `TenantGuard`, `PermissionGuard`. Require `product.manage`. Instantiate provider once in module factory from validated config; tests override the symbol. Completion uses status `VERIFYING`, provider complete/head/get, inspector, then tenant transaction completion/audit.

- [ ] **Step 4: Run E2E and API checks**

```bash
npm run test:integration --workspace @aivoya/api -- --run src/uploads/uploads.e2e.test.ts
npm run test --workspace @aivoya/api
npm run typecheck --workspace @aivoya/api
npm run lint --workspace @aivoya/api
```

Expected: all pass and logs contain no signed URL or credential.

- [ ] **Step 5: Commit upload API**

```bash
git add apps/api/src/uploads apps/api/src/app.module.ts
git commit -m "feat(api): expose secure multipart uploads"
```

---

### Task 5: Real MinIO multipart integration and orphan safety

**Files:**
- Create: `packages/provider-sdk/src/storage/s3-object-storage-provider.integration.test.ts`
- Create: `apps/api/src/uploads/uploads.minio.e2e.test.ts`
- Create: `apps/worker/src/maintenance/upload-maintenance.ts`
- Create: `apps/worker/src/maintenance/upload-maintenance.integration.test.ts`
- Modify: `packages/provider-sdk/package.json` to add `test:integration`.
- Modify: provider/API/Worker integration Vitest configs when required.

**Interfaces:**
- Produces: real provider evidence and `UploadMaintenance.expireAndAbort(now,limit)`.
- Consumes: MinIO integration fixture, active tenant catalog, upload store, object storage provider.

- [ ] **Step 1: Write failing real-provider integration tests**

Start an isolated MinIO container, create bucket idempotently, upload at least two parts, complete, head, stream/hash, sign download, abort another upload, and delete. Maintenance test proves expired records are aborted/deleted only within their tenant and active uploads remain.

- [ ] **Step 2: Run and observe missing fixture/maintenance**

```bash
npm run test:integration --workspace @aivoya/provider-sdk -- --run src/storage/s3-object-storage-provider.integration.test.ts
npm run test:integration --workspace @aivoya/worker -- --run src/maintenance/upload-maintenance.integration.test.ts
```

Expected: FAIL because integration setup and maintenance class are absent.

- [ ] **Step 3: Implement MinIO fixture and bounded maintenance pass**

Reuse Docker/Testcontainers conventions from the PostgreSQL fixture. Maintenance processes at most configured limit, claims rows with `FOR UPDATE SKIP LOCKED`, aborts provider upload, and records terminal status without leaking object keys in logs.

- [ ] **Step 4: Run Phase 1B completion evidence**

```bash
npm run test --workspace @aivoya/provider-sdk
npm run test --workspace @aivoya/config
npm run test:integration --workspace @aivoya/provider-sdk -- --run src/storage/s3-object-storage-provider.integration.test.ts
npm run test:integration --workspace @aivoya/api -- --run src/uploads/uploads.e2e.test.ts src/uploads/uploads.minio.e2e.test.ts
npm run test:integration --workspace @aivoya/worker -- --run src/maintenance/upload-maintenance.integration.test.ts
npm run verify:phase-one:scope
```

Expected: all pass.

- [ ] **Step 5: Commit real storage evidence**

```bash
git add packages/provider-sdk/src/storage packages/provider-sdk/package.json apps/api/src/uploads apps/worker/src/maintenance packages/provider-sdk apps/api apps/worker
git commit -m "test(storage): verify minio multipart recovery"
```
