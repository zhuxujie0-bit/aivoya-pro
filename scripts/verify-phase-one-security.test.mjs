import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { chmod, lstat, mkdir, mkdtemp, readFile, readdir, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

import {
  changedPhaseOneWebFiles,
  formatSecurityViolations,
  resolvePhaseOneBaseRef,
  scanSecuritySnapshot,
  trackedSecurityFiles,
  verifyPhaseOneSecurity,
} from './verify-phase-one-security.mjs'

const repositoryRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const tempRoots = new Set()

test.afterEach(async () => {
  await Promise.all([...tempRoots].map((root) => rm(root, { recursive: true, force: true })))
  tempRoots.clear()
})

const controllerPaths = [
  'apps/api/src/uploads/uploads.controller.ts',
  'apps/api/src/products/products.controller.ts',
  'apps/api/src/knowledge/knowledge.controller.ts',
  'apps/api/src/assets/assets.controller.ts',
  'apps/api/src/assets/asset-folders.controller.ts',
  'apps/api/src/content-generation/content-generation.controller.ts',
  'apps/api/src/jobs/jobs.controller.ts',
]
const controllerNames = [
  'UploadsController',
  'ProductsController',
  'KnowledgeController',
  'AssetsController',
  'AssetFoldersController',
  'ContentGenerationController',
  'JobsController',
]
const IMMUTABLE_TABLE_NAMES_FOR_TEST = [
  'knowledge_versions',
  'knowledge_evidence',
  'brand_profile_versions',
  'content_asset_versions',
  'generation_inputs',
]

const classPermissionController = `
  @Controller()
  @UseGuards(SessionAuthGuard, AuthenticatedRequestContextGuard, TenantGuard, PermissionGuard)
  @requirePermission('read')
  export class SafeController {
    @Get() list() {}
  }
`
const methodPermissionController = `
  @Controller()
  @UseGuards(SessionAuthGuard, AuthenticatedRequestContextGuard, TenantGuard, PermissionGuard)
  export class SafeController {
    @Get() @requirePermission('read') list() {}
    @Post() @requirePermission('write') create() {}
  }
`

function safeFiles() {
  return [
    ...controllerPaths.map((filePath, index) => ({
      path: filePath,
      content: (index === 2 ? methodPermissionController : classPermissionController)
        .replace('SafeController', controllerNames[index]),
    })),
    {
      path: 'apps/worker/src/outbox/outbox-dispatcher.ts',
      content: `export class Dispatcher { async run() { await this.queue.add('job', {}) } }`,
    },
    {
      path: 'apps/api/src/products/service.ts',
      content: `
        const promptTemplateVersion = 1
        const responseHash = 'hash'
        const contentType = 'text/plain'
        logger.info({ promptTemplateVersion, responseHash, contentType })
        await tx.generationRecord.update({})
        await tx.productFile.updateMany({})
        await tx.knowledgeVersion.create({})
        const envName = 'LLM_API_KEY'
      `,
    },
    {
      path: 'packages/database/prisma/schema.prisma',
      content: `
        model KnowledgeVersion { id String @id @@map("knowledge_versions") }
        model KnowledgeEvidence { id String @id @@map("knowledge_evidence") }
        model BrandProfileVersion { id String @id @@map("brand_profile_versions") }
        model ContentAssetVersion { id String @id @@map("content_asset_versions") }
        model GenerationInput { id String @id @@map("generation_inputs") }
      `,
    },
    {
      path: 'packages/database/prisma/migrations/20260722110000_phase_one_domain/migration.sql',
      content: `
        CREATE FUNCTION app_private.reject_immutable_row_change() RETURNS trigger AS $$ BEGIN RETURN NULL; END $$ LANGUAGE plpgsql;
        DO $$ DECLARE immutable_table text; BEGIN
          FOREACH immutable_table IN ARRAY ARRAY[
            'knowledge_versions', 'knowledge_evidence', 'brand_profile_versions',
            'content_asset_versions', 'generation_inputs'
          ] LOOP
            EXECUTE format(
              'CREATE TRIGGER %I BEFORE UPDATE OR DELETE ON %I FOR EACH ROW EXECUTE FUNCTION app_private.reject_immutable_row_change()',
              immutable_table || '_append_only', immutable_table
            );
          END LOOP;
        END $$;
      `,
    },
  ]
}

function scan(extraFiles = [], options = {}) {
  return scanSecuritySnapshot({
    files: [...safeFiles(), ...extraFiles],
    changedWebFiles: [],
    ...options,
  })
}

function rules(violations) {
  return violations.map((violation) => violation.rule)
}

test('complete safe snapshot passes', () => {
  assert.deepEqual(scan(), [])
})

test('queue publication recognizes direct, suffixed, bracket, optional, and binding syntax', async (t) => {
  const cases = [
    `queue.add('x', {})`,
    `jobQueue.add('x', {})`,
    `this.outboxQueue?.['add']('x', {})`,
    `(jobQueue!)['add']('x', {})`,
    `const { add } = jobQueue; add('x', {})`,
    `const add = jobQueue.add; add('x', {})`,
    `const publish = jobQueue.add; publish('x', {})`,
    `const { add: publish } = jobQueue; publish('x', {})`,
  ]
  for (const source of cases) {
    await t.test(source, () => {
      const violations = scan([{ path: 'apps/api/src/products/direct.ts', content: source }])
      assert.ok(rules(violations).includes('API_DIRECT_QUEUE_ADD'))
    })
  }
  const worker = scan([{ path: 'apps/worker/src/other.ts', content: `workerQueue.add('x', {})` }])
  assert.ok(rules(worker).includes('UNEXPECTED_QUEUE_ADD'))
  const packageSet = scan([{ path: 'packages/contracts/src/set.ts', content: `const queue = new Set(); queue.add('safe')` }])
  assert.equal(rules(packageSet).includes('UNEXPECTED_QUEUE_ADD'), false)
})

test('queue provenance follows typed, inferred, aliased, and allowlisted origins without Set false positives', () => {
  for (const content of [
    `import { Queue } from 'bullmq'; function send(publisher: Queue<JobEnvelope>) { publisher.add('x', {}) }`,
    `function send(queue) { const publisher = queue; publisher.add('x', {}) }`,
    `function send(queue) { const publish = queue.add; publish('x', {}) }`,
  ]) {
    assert.ok(rules(scan([{ path: 'apps/api/src/products/direct.ts', content }])).includes('API_DIRECT_QUEUE_ADD'))
  }
  const files = safeFiles()
  const dispatcher = files.find((file) => file.path.endsWith('outbox-dispatcher.ts'))
  dispatcher.content = `export class Dispatcher { async run() { const publisher = this.queue; await publisher.add('job', {}) } }`
  assert.equal(rules(scanSecuritySnapshot({ files, changedWebFiles: [] })).includes('QUEUE_ALLOWLIST_DRIFT'), false)
  const setAlias = scan([{
    path: 'apps/api/src/products/collections.ts',
    content: `const items = new Set(); const queue = items; const publisher = queue; publisher.add('safe')`,
  }])
  assert.equal(rules(setAlias).includes('API_DIRECT_QUEUE_ADD'), false)
})

test('API queue add capabilities cannot escape through bindings, exports, arguments, or nested queue receivers', () => {
  for (const content of [
    `const publish = jobQueue.add; export { publish }`,
    `const { add: publish } = jobQueue; export { publish }`,
    `registerPublisher(jobQueue.add)`,
    `service.jobQueue.add('x', {})`,
  ]) {
    assert.ok(rules(scan([{
      path: 'apps/api/src/products/direct.ts',
      content,
    }])).includes('API_DIRECT_QUEUE_ADD'))
  }
  for (const content of [
    `const items = new Set(); const add = items.add; export { add }`,
    `registerHandler(service.publisher.add)`,
  ]) {
    assert.equal(rules(scan([{
      path: 'apps/api/src/products/collections.ts',
      content,
    }])).includes('API_DIRECT_QUEUE_ADD'), false)
  }
})

test('dispatcher allowlist requires exactly one this.queue.add call', () => {
  const files = safeFiles()
  const dispatcher = files.find((file) => file.path.endsWith('outbox-dispatcher.ts'))
  dispatcher.content += `\nthis.queue.add('second', {})`
  assert.ok(rules(scanSecuritySnapshot({ files, changedWebFiles: [] })).includes('QUEUE_ALLOWLIST_DRIFT'))
  const withoutDispatcher = files.filter((file) => !file.path.endsWith('outbox-dispatcher.ts'))
  assert.ok(rules(scanSecuritySnapshot({ files: withoutDispatcher, changedWebFiles: [] })).includes('QUEUE_ALLOWLIST_DRIFT'))
})

test('credential signatures and named literals fail across backend/tooling scope without disclosure', async (t) => {
  const credential = ['ghp_', 'abcdefghijklmnopqrstuvwxyz', '0123456789AB'].join('')
  const scopedPaths = [
    'apps/api/src/a.ts',
    'apps/worker/src/a.ts',
    'packages/contracts/src/a.ts',
    'packages/api-client/src/a.ts',
    'packages/future/src/a.ts',
    'prisma.config.ts',
  ]
  for (const filePath of scopedPaths) {
    await t.test(filePath, () => {
      const violations = scan([{ path: filePath, content: `export const value = ${JSON.stringify(credential)}` }])
      assert.ok(rules(violations).includes('CREDENTIAL_SIGNATURE'))
      const output = formatSecurityViolations(violations)
      assert.doesNotMatch(output, new RegExp(credential, 'u'))
      assert.doesNotMatch(output, /export const/u)
    })
  }
  assert.ok(rules(scan([{ path: 'apps/api/src/a.ts', content: `const apiKey = 'not-a-real-looking-but-still-literal'` }])).includes('CREDENTIAL_LIKE_LITERAL'))
  assert.ok(rules(scan([{ path: 'apps/api/src/a.ts', content: `const LLM_API_KEY = 'still-forbidden-in-runtime'` }])).includes('CREDENTIAL_LIKE_LITERAL'))
  assert.ok(rules(scan([{ path: 'apps/api/src/a.ts', content: `class Client { private clientSecret = 'literal-client-secret'; constructor(private password = 'literal-password') {} }` }])).includes('CREDENTIAL_LIKE_LITERAL'))
  assert.equal(rules(scan([{ path: 'packages/contracts/src/parser.ts', content: `const token = '+'` }])).includes('CREDENTIAL_LIKE_LITERAL'), false)
  assert.ok(rules(scan([{ path: 'packages/contracts/src/parser.ts', content: `const token = 'long-token-shaped-secret-value'` }])).includes('CREDENTIAL_LIKE_LITERAL'))
  assert.equal(rules(scan([{ path: 'packages/contracts/src/parser.ts', content: `const continuationToken = 'long-pagination-cursor-value'` }])).includes('CREDENTIAL_LIKE_LITERAL'), false)
  for (const name of ['apiToken', 'refresh_token', 'serviceToken']) {
    assert.ok(rules(scan([{ path: 'packages/contracts/src/parser.ts', content: `const ${name} = 'credential-shaped-value-1234'` }])).includes('CREDENTIAL_LIKE_LITERAL'))
  }
  assert.ok(rules(scan([{ path: 'packages/contracts/src/parser.ts', content: `const auth = { token: 'credential-shaped-value-1234' }` }])).includes('CREDENTIAL_LIKE_LITERAL'))
  for (const content of [
    `const token = 'draft'`,
    `const tokenCount = '1000000000000000'`,
    `const tokenUsage = '1000000000000000'`,
    `const promptTokens = '1000000000000000'`,
    `const tokenizer = 'wordpiece-token-value'`,
    `const label = 'the word token is harmless here'`,
  ]) {
    assert.equal(rules(scan([{ path: 'packages/contracts/src/parser.ts', content }])).includes('CREDENTIAL_LIKE_LITERAL'), false)
  }
})

test('environment and Compose placeholder exceptions are exact and confined', () => {
  assert.equal(rules(scan([{ path: '.env.example', content: `LLM_API_KEY=replace-me\n` }])).includes('CREDENTIAL_LIKE_LITERAL'), false)
  for (const key of [
    'IMPORTYETI_API_KEY',
    'APOLLO_API_KEY',
    'OUTSCRAPER_API_KEY',
    'EMAIL_VERIFIER_API_KEY',
    'ZEROBOUNCE_API_KEY',
    'OPENAI_API_KEY',
  ]) {
    assert.equal(
      rules(scan([{ path: '.env.example', content: `${key}=replace-with-provider-api-key\n` }]))
        .includes('CREDENTIAL_LIKE_LITERAL'),
      false,
      `${key} should allow an explicit example placeholder`,
    )
  }
  for (const [key, placeholder] of [
    ['GOOGLE_CLIENT_SECRET', 'replace-with-google-client-secret'],
    ['AIVO_SERVICE_TOKEN', 'replace-with-aivo-service-token'],
  ]) {
    assert.equal(
      rules(scan([{ path: '.env.example', content: `${key}=${placeholder}\n` }]))
        .includes('CREDENTIAL_LIKE_LITERAL'),
      false,
      `${key} should allow only its exact example placeholder`,
    )
    for (const value of [
      '',
      'ordinary-real-looking-credential-1234',
      'replace-with-provider-api-key',
      'dev-placeholder',
      `\${${key}}`,
    ]) {
      assert.ok(
        rules(scan([{ path: '.env.example', content: `${key}=${value}\n` }]))
          .includes('CREDENTIAL_LIKE_LITERAL'),
        `${key} should reject ${JSON.stringify(value)}`,
      )
    }
    assert.ok(
      rules(scan([{ path: 'infra/example.yml', content: `environment:\n  ${key}: ${placeholder}\n` }]))
        .includes('CREDENTIAL_LIKE_LITERAL'),
      `${key} exact placeholder should be confined to .env.example`,
    )
    assert.ok(
      rules(scan([{
        path: '.env.example',
        content: `${key}=replace-with-${['ghp_', 'abcdefghijklmnopqrstuvwxyz', '0123456789AB'].join('')}\n`,
      }])).includes('CREDENTIAL_SIGNATURE'),
      `${key} should reject placeholder-prefixed credential signatures`,
    )
  }
  assert.equal(rules(scan([{ path: 'docker-compose.yml', content: `environment:\n  POSTGRES_PASSWORD: \${AIVOYA_APP_PASSWORD:-change-local}\n` }])).includes('CREDENTIAL_LIKE_LITERAL'), false)
  assert.equal(rules(scan([{ path: 'docker-compose.yml', content: `environment:\n  - POSTGRES_PASSWORD=\${AIVOYA_APP_PASSWORD:-change-local}\n` }])).includes('CREDENTIAL_LIKE_LITERAL'), false)
  assert.equal(rules(scan([{ path: 'docker-compose.yml', content: `environment:\n  POSTGRES_PASSWORD: \${AIVOYA_APP_PASSWORD}\n` }])).includes('CREDENTIAL_LIKE_LITERAL'), false)
  assert.equal(rules(scan([{ path: 'docker-compose.yml', content: `environment:\n  - POSTGRES_PASSWORD=\${AIVOYA_APP_PASSWORD:?required}\n` }])).includes('CREDENTIAL_LIKE_LITERAL'), false)
  assert.equal(rules(scan([{ path: 'docker-compose.yml', content: `command:\n  - POSTGRES_PASSWORD=literal-outside-environment\n` }])).includes('CREDENTIAL_LIKE_LITERAL'), false)
  assert.ok(rules(scan([{ path: 'docker-compose.yml', content: `environment:\n  - POSTGRES_PASSWORD=literal-production-password\n` }])).includes('CREDENTIAL_LIKE_LITERAL'))
  assert.ok(rules(scan([{ path: 'docker-compose.yml', content: `environment:\n  - POSTGRES_PASSWORD=\${UNLISTED_PASSWORD:-change-local}\n` }])).includes('CREDENTIAL_LIKE_LITERAL'))
  assert.ok(rules(scan([{ path: 'docker-compose.yml', content: `POSTGRES_PASSWORD: \${UNLISTED_PASSWORD:-change-local}\n` }])).includes('CREDENTIAL_LIKE_LITERAL'))
  assert.ok(rules(scan([{ path: 'docker-compose.yml', content: `POSTGRES_PASSWORD: \${AIVOYA_APP_PASSWORD:-realishvalue}\n` }])).includes('CREDENTIAL_LIKE_LITERAL'))
  assert.ok(rules(scan([{ path: 'apps/api/src/a.ts', content: `const password = 'change-local'` }])).includes('CREDENTIAL_LIKE_LITERAL'))
})

test('Compose list-form environment assignments support whole-entry quoting', () => {
  for (const quote of [`"`, `'`]) {
    assert.ok(rules(scan([{
      path: 'docker-compose.yml',
      content: `services:\n  api:\n    environment:\n      - ${quote}POSTGRES_PASSWORD=literal-production-password${quote}\n`,
    }])).includes('CREDENTIAL_LIKE_LITERAL'))
    assert.equal(rules(scan([{
      path: 'docker-compose.yml',
      content: `services:\n  api:\n    environment:\n      - ${quote}POSTGRES_PASSWORD=\${AIVOYA_APP_PASSWORD:-change-local}${quote}\n`,
    }])).includes('CREDENTIAL_LIKE_LITERAL'), false)
  }
})

test('sensitive sink arguments resolve nested local aliases and sink aliases', async (t) => {
  const cases = [
    `logger.info({ signedUrl })`,
    `logger.info({ prompt })`,
    `logger.info({ content })`,
    `audit.record({ responseSnapshot })`,
    `reporter.capture(error, { nested: { providerResponse } })`,
    `logger.info({ url: signDownload() })`,
    `const payload = { prompt }; logger.info(payload)`,
    `const inner = { content }; const payload = { ...inner }; this.log.warn(payload)`,
    `domainEvents.append({ prompt })`,
    `tenantAuditService.record({ content })`,
    `productEventStore.append({ responseSnapshot })`,
  ]
  for (const source of cases) {
    await t.test(source, () => {
      assert.ok(rules(scan([{ path: 'apps/api/src/products/logging.ts', content: source }])).includes('SENSITIVE_SINK_ARGUMENT'))
    })
  }
  const safe = scan([{
    path: 'apps/api/src/products/logging.ts',
    content: `const payload = { contentType, contentLength, promptTemplateKey, promptTemplateVersion, responseHash, inputTokens, outputTokens }; this.log.info(payload)`,
  }])
  assert.equal(rules(safe).includes('SENSITIVE_SINK_ARGUMENT'), false)
  for (const content of [
    `inventory.append({ content })`,
    `generationEvents.append({ status: 'ok', responseHash, itemCount: 2 })`,
    `assetAudit.record({ assetId, status: 'ok' })`,
    `prevent.append({ signedUrl })`,
  ]) {
    assert.equal(rules(scan([{ path: 'apps/api/src/products/logging.ts', content }])).includes('SENSITIVE_SINK_ARGUMENT'), false)
  }
})

test('console calls are independently rejected in runtime files', () => {
  assert.ok(rules(scan([{ path: 'apps/worker/src/runtime.ts', content: `console.log({ statusCode: 200 })` }])).includes('PRODUCTION_CONSOLE_CALL'))
})

test('controller guard chain and permission metadata are structural', async (t) => {
  const replaceController = (pathToReplace, content) => {
    const files = safeFiles().filter((file) => file.path !== pathToReplace)
    files.push({ path: pathToReplace, content })
    return scanSecuritySnapshot({ files, changedWebFiles: [] })
  }
  for (const guard of ['SessionAuthGuard', 'AuthenticatedRequestContextGuard', 'TenantGuard', 'PermissionGuard']) {
    await t.test(`missing ${guard}`, () => {
      const content = classPermissionController.replace(`${guard}, `, '').replace(`, ${guard}`, '').replace(guard, '')
      assert.ok(rules(replaceController(controllerPaths[0], content)).includes('PHASE_ONE_CONTROLLER_GUARDS'))
    })
  }
  assert.ok(rules(replaceController(
    controllerPaths[0],
    classPermissionController.replace('TenantGuard, PermissionGuard', 'PermissionGuard, TenantGuard'),
  )).includes('PHASE_ONE_CONTROLLER_GUARDS'))
  assert.ok(rules(replaceController(
    controllerPaths[0],
    `import { PermissionGuard } from './guard'; @Controller() @requirePermission('read') export class C { @Get() list() {} }`,
  )).includes('PHASE_ONE_CONTROLLER_GUARDS'))
  assert.ok(rules(replaceController(
    controllerPaths[0],
    methodPermissionController.replace(`@Post() @requirePermission('write')`, '@Post()'),
  )).includes('PHASE_ONE_ROUTE_PERMISSION'))
  assert.equal(rules(replaceController(controllerPaths[0], classPermissionController)).includes('PHASE_ONE_ROUTE_PERMISSION'), false)
})

test('controller manifest fails closed for missing files and scans newly discovered controllers', () => {
  const missing = safeFiles().filter((file) => file.path !== controllerPaths[0])
  assert.ok(rules(scanSecuritySnapshot({ files: missing, changedWebFiles: [] })).includes('PHASE_ONE_CONTROLLER_MISSING'))
  const extra = scan([{ path: 'apps/api/src/assets/new.controller.ts', content: `@Controller() export class NewController { @Get() list() {} }` }])
  assert.ok(rules(extra).includes('PHASE_ONE_CONTROLLER_GUARDS'))
})

test('controller manifest requires and scans the jobs controller', () => {
  const jobsPath = 'apps/api/src/jobs/jobs.controller.ts'
  const missing = safeFiles().filter((file) => file.path !== jobsPath)
  assert.ok(rules(scanSecuritySnapshot({ files: missing, changedWebFiles: [] })).includes('PHASE_ONE_CONTROLLER_MISSING'))

  const unsafe = safeFiles().filter((file) => file.path !== jobsPath)
  unsafe.push({
    path: jobsPath,
    content: `@Controller() export class JobsController { @Get() list() {} }`,
  })
  assert.ok(rules(scanSecuritySnapshot({ files: unsafe, changedWebFiles: [] })).includes('PHASE_ONE_CONTROLLER_GUARDS'))
})

test('controller scanning ignores exported helper classes without Controller metadata', () => {
  const withHelper = `${classPermissionController.replace('SafeController', 'UploadsController')}\nexport class ControllerTestHelper {}`
  const files = safeFiles().filter((file) => file.path !== controllerPaths[0])
  files.push({ path: controllerPaths[0], content: withHelper })
  const violations = scanSecuritySnapshot({ files, changedWebFiles: [] })
  assert.equal(rules(violations).includes('PHASE_ONE_CONTROLLER_GUARDS'), false)
})

test('controller manifest binds the expected decorated class and scans every decorated class', () => {
  const files = safeFiles().filter((file) => file.path !== controllerPaths[0])
  files.push({
    path: controllerPaths[0],
    content: `
      export class UploadsController {}
      ${classPermissionController.replace('SafeController', 'GuardedDecoyController')}
    `,
  })
  assert.ok(rules(scanSecuritySnapshot({ files, changedWebFiles: [] })).includes('PHASE_ONE_CONTROLLER_MISSING'))

  const extraFiles = safeFiles().filter((file) => file.path !== controllerPaths[0])
  extraFiles.push({
    path: controllerPaths[0],
    content: `
      ${classPermissionController.replace('SafeController', 'UploadsController')}
      @Controller() export class AdditionalController { @Get() list() {} }
    `,
  })
  assert.ok(rules(scanSecuritySnapshot({ files: extraFiles, changedWebFiles: [] })).includes('PHASE_ONE_CONTROLLER_GUARDS'))
})

test('immutable delegate writes detect every method, bracket access, and local aliases', async (t) => {
  for (const delegate of ['knowledgeVersion', 'knowledgeEvidence', 'brandProfileVersion', 'contentAssetVersion', 'generationInput']) {
    for (const method of ['update', 'updateMany', 'upsert', 'delete', 'deleteMany']) {
      await t.test(`${delegate}.${method}`, () => {
        const violations = scan([{
          path: 'apps/api/src/products/history.ts',
          content: `async function mutate(tx: Prisma.TransactionClient) { await tx.${delegate}.${method}({}) }`,
        }])
        assert.ok(rules(violations).includes('IMMUTABLE_HISTORY_MUTATION'))
      })
    }
  }
  assert.ok(rules(scan([{
    path: 'apps/api/src/products/history.ts',
    content: `async function mutate(tx: Prisma.TransactionClient) { const versions = tx.knowledgeVersion; await versions.update({}) }`,
  }])).includes('IMMUTABLE_HISTORY_MUTATION'))
  assert.ok(rules(scan([{
    path: 'apps/api/src/products/history.ts',
    content: `async function mutate(tx: Prisma.TransactionClient) { await tx['generationInput']['delete']({}) }`,
  }])).includes('IMMUTABLE_HISTORY_MUTATION'))
  const ordinaryObjects = scan([{
    path: 'apps/api/src/products/history.ts',
    content: `
      const catalog = { knowledgeVersion: new Map() }
      catalog.knowledgeVersion.delete('cache-key')
      const versions = catalog.knowledgeVersion
      versions.update({})
    `,
  }])
  assert.equal(rules(ordinaryObjects).includes('IMMUTABLE_HISTORY_MUTATION'), false)
  const typed = scan([{
    path: 'packages/database/src/history.ts',
    content: `async function mutate(tx: Prisma.TransactionClient) { await tx.knowledgeVersion.update({}) }`,
  }])
  assert.ok(rules(typed).includes('IMMUTABLE_HISTORY_MUTATION'))
  const inferred = scan([{
    path: 'packages/database/src/history.ts',
    content: `await withTenantTransaction(client, async (tenantTx) => { await tenantTx.generationInput.deleteMany({}) })`,
  }])
  assert.ok(rules(inferred).includes('IMMUTABLE_HISTORY_MUTATION'))
  const rootAlias = scan([{
    path: 'packages/database/src/history.ts',
    content: `async function mutate(tx: Prisma.TransactionClient) { const db = tx; await db.contentAssetVersion.upsert({}) }`,
  }])
  assert.ok(rules(rootAlias).includes('IMMUTABLE_HISTORY_MUTATION'))
  const fakeTx = scan([{
    path: 'apps/api/src/products/history.ts',
    content: `const tx = { knowledgeVersion: { update() {} } }; tx.knowledgeVersion.update({})`,
  }])
  assert.equal(rules(fakeTx).includes('IMMUTABLE_HISTORY_MUTATION'), false)
  const allowed = scan([{ path: 'apps/api/src/products/history.ts', content: `await tx.generationRecord.update({}); await tx.productFile.updateMany({}); await tx.generationInput.create({})` }])
  assert.equal(rules(allowed).includes('IMMUTABLE_HISTORY_MUTATION'), false)
  const negativeTest = scan([{ path: 'apps/api/src/products/history.integration.test.ts', content: `await tx.generationInput.delete({})` }])
  assert.equal(rules(negativeTest).includes('IMMUTABLE_HISTORY_MUTATION'), false)
})

test('raw SQL immutable writes scan literal values but ignore quoted prose', async (t) => {
  for (const sql of [
    'UPDATE knowledge_versions SET x = 1',
    'DELETE FROM generation_inputs',
    'TRUNCATE TABLE content_asset_versions',
  ]) {
    await t.test(sql, () => {
      const violations = scan([{ path: 'packages/database/src/history.ts', content: `await tx.$executeRawUnsafe(${JSON.stringify(sql)})` }])
      assert.ok(rules(violations).includes('IMMUTABLE_HISTORY_SQL'))
    })
  }
  const template = scan([{
    path: 'packages/database/src/history.ts',
    content: 'await tx.$executeRaw`UPDATE knowledge_versions SET value = ${value}`',
  }])
  assert.ok(rules(template).includes('IMMUTABLE_HISTORY_SQL'))
  const prose = scan([{ path: 'packages/database/src/history.ts', content: `const note = "the words UPDATE knowledge_versions are documentation"` }])
  assert.equal(rules(prose).includes('IMMUTABLE_HISTORY_SQL'), false)
})

test('immutable schema/trigger protections and later migrations fail closed', () => {
  const files = safeFiles()
  const migration = files.find((file) => file.path.endsWith('phase_one_domain/migration.sql'))
  migration.content = migration.content.replace('generation_inputs', 'generation_inputz')
  assert.ok(rules(scanSecuritySnapshot({ files, changedWebFiles: [] })).includes('IMMUTABLE_TRIGGER_MISSING'))
  assert.ok(rules(scan([{
    path: 'packages/database/prisma/migrations/20260724000000_bad/migration.sql',
    content: `DROP TRIGGER reject_immutable_change ON knowledge_versions;`,
  }])).includes('IMMUTABLE_TRIGGER_REMOVED'))
})

test('immutable trigger proof ignores comments and unrelated triggers', () => {
  const files = safeFiles()
  const migration = files.find((file) => file.path.endsWith('phase_one_domain/migration.sql'))
  migration.content = `
    -- CREATE OR REPLACE FUNCTION app_private.reject_immutable_row_change() RETURNS trigger
    /* knowledge_versions knowledge_evidence brand_profile_versions
       content_asset_versions generation_inputs */
    CREATE FUNCTION app_private.unrelated() RETURNS trigger AS $$ BEGIN RETURN NEW; END $$ LANGUAGE plpgsql;
    CREATE TRIGGER unrelated BEFORE UPDATE OR DELETE ON knowledge_versions
      FOR EACH ROW EXECUTE FUNCTION app_private.unrelated();
  `
  const violations = scanSecuritySnapshot({ files, changedWebFiles: [] })
  assert.ok(rules(violations).includes('IMMUTABLE_TRIGGER_MISSING'))
})

test('immutable trigger proof removes comments inside dollar-quoted PL/pgSQL bodies', () => {
  for (const commentedLoop of [
    `-- FOREACH table_name IN ARRAY ARRAY['${IMMUTABLE_TABLE_NAMES_FOR_TEST.join(`', '`)}'] LOOP
     -- EXECUTE format('CREATE TRIGGER %I BEFORE UPDATE OR DELETE ON %I FOR EACH ROW EXECUTE FUNCTION app_private.reject_immutable_row_change()', table_name, table_name);
     -- END LOOP`,
    `/* FOREACH table_name IN ARRAY ARRAY['${IMMUTABLE_TABLE_NAMES_FOR_TEST.join(`', '`)}'] LOOP
        EXECUTE format('CREATE TRIGGER %I BEFORE UPDATE OR DELETE ON %I FOR EACH ROW EXECUTE FUNCTION app_private.reject_immutable_row_change()', table_name, table_name);
        END LOOP */`,
  ]) {
    const files = safeFiles()
    const migration = files.find((file) => file.path.endsWith('phase_one_domain/migration.sql'))
    migration.content = `
      CREATE FUNCTION app_private.reject_immutable_row_change() RETURNS trigger
      AS $$ BEGIN RAISE EXCEPTION 'append-only'; END $$ LANGUAGE plpgsql;
      DO $$ BEGIN
        ${commentedLoop}
      END $$;
    `
    assert.ok(rules(scanSecuritySnapshot({ files, changedWebFiles: [] })).includes('IMMUTABLE_TRIGGER_MISSING'))
  }
})

test('immutable trigger structure is bound within one executable statement and tracks later state', () => {
  const replaceMigration = (content, later = []) => {
    const files = safeFiles().filter((file) => !file.path.endsWith('phase_one_domain/migration.sql'))
    files.push({
      path: 'packages/database/prisma/migrations/20260722110000_phase_one_domain/migration.sql',
      content,
    }, ...later)
    return scanSecuritySnapshot({ files, changedWebFiles: [] })
  }
  const functionSql = `
    CREATE FUNCTION app_private.reject_immutable_row_change() RETURNS trigger
    AS $$ BEGIN RAISE EXCEPTION 'append-only'; END $$ LANGUAGE plpgsql;
  `
  const tableList = IMMUTABLE_TABLE_NAMES_FOR_TEST.join(`', '`)
  const unrelated = `${functionSql}
    GRANT SELECT ON knowledge_versions, knowledge_evidence, brand_profile_versions,
      content_asset_versions, generation_inputs TO app;
    CREATE TRIGGER unrelated BEFORE UPDATE OR DELETE ON unrelated_table
      EXECUTE FUNCTION app_private.reject_immutable_row_change();
  `
  assert.ok(rules(replaceMigration(unrelated)).includes('IMMUTABLE_TRIGGER_MISSING'))

  const splitBlocks = `${functionSql}
    DO $$ BEGIN FOREACH table_name IN ARRAY ARRAY['${tableList}'] LOOP NULL; END LOOP; END $$;
    DO $$ BEGIN EXECUTE format('CREATE TRIGGER %I BEFORE UPDATE OR DELETE ON %I FOR EACH ROW EXECUTE FUNCTION app_private.reject_immutable_row_change()', table_name, table_name); END $$;
  `
  assert.ok(rules(replaceMigration(splitBlocks)).includes('IMMUTABLE_TRIGGER_MISSING'))

  const explicit = `${functionSql}\n${IMMUTABLE_TABLE_NAMES_FOR_TEST.map((table) =>
    `CREATE TRIGGER ${table}_append_only BEFORE UPDATE OR DELETE ON ${table} FOR EACH ROW EXECUTE FUNCTION app_private.reject_immutable_row_change();`).join('\n')}`
  assert.equal(rules(replaceMigration(explicit)).includes('IMMUTABLE_TRIGGER_MISSING'), false)

  const misleadingComment = `${safeFiles().find((file) => file.path.endsWith('phase_one_domain/migration.sql')).content}
    -- DROP TRIGGER knowledge_versions_append_only ON knowledge_versions;
    /* outer /* DROP FUNCTION app_private.reject_immutable_row_change(); */ still comment */
  `
  assert.equal(rules(replaceMigration(misleadingComment)).includes('IMMUTABLE_TRIGGER_REMOVED'), false)

  const recreated = [{
    path: 'packages/database/prisma/migrations/20260724000000_recreate/migration.sql',
    content: `
      DROP TRIGGER knowledge_versions_append_only ON knowledge_versions;
      CREATE TRIGGER knowledge_versions_append_only BEFORE UPDATE OR DELETE ON knowledge_versions
        FOR EACH ROW EXECUTE FUNCTION app_private.reject_immutable_row_change();
    `,
  }]
  assert.equal(rules(replaceMigration(explicit, recreated)).includes('IMMUTABLE_TRIGGER_REMOVED'), false)

  const replacedNonRejecting = [{
    path: 'packages/database/prisma/migrations/20260724000001_replace/migration.sql',
    content: `CREATE OR REPLACE FUNCTION app_private.reject_immutable_row_change() RETURNS trigger AS $$ BEGIN RETURN NEW; END $$ LANGUAGE plpgsql;`,
  }]
  assert.ok(rules(replaceMigration(explicit, replacedNonRejecting)).includes('IMMUTABLE_TRIGGER_REMOVED'))
})

test('SQL comment lexer preserves line numbers and ignores nested comment decoys', () => {
  const files = safeFiles()
  files.push({
    path: 'packages/database/prisma/migrations/20260724000000_bad/migration.sql',
    content: `/* first line\n nested /* DROP TRIGGER x ON knowledge_versions; */\n final */\n-- line four\nUPDATE knowledge_versions SET title = 'bad';`,
  })
  const violation = scanSecuritySnapshot({ files, changedWebFiles: [] })
    .find((item) => item.rule === 'IMMUTABLE_HISTORY_SQL' && item.path.includes('20260724000000_bad'))
  assert.equal(violation?.line, 5)
})

test('Web diff union rejects changed, renamed, deleted, Windows-normalized, and untracked source paths', () => {
  const changedWebFiles = [
    'apps/web/src/changed.ts',
    'apps/web/src/deleted.ts',
    'apps\\web\\src\\windows.ts',
    'apps/web/src/untracked.ts',
  ]
  const violations = scanSecuritySnapshot({ files: safeFiles(), changedWebFiles })
  assert.equal(rules(violations).filter((rule) => rule === 'WEB_SOURCE_CHANGE').length, 4)
  assert.equal(rules(scanSecuritySnapshot({ files: safeFiles(), changedWebFiles: ['apps/web/public/a.png', 'packages/api-client/src/a.ts'] })).includes('WEB_SOURCE_CHANGE'), false)
})

async function initGitRepo() {
  const root = await mkdtemp(path.join(tmpdir(), 'aivoya-security-gate-'))
  tempRoots.add(root)
  execFileSync('git', ['init', '-q'], { cwd: root })
  execFileSync('git', ['config', 'user.email', 'gate@example.invalid'], { cwd: root })
  execFileSync('git', ['config', 'user.name', 'Gate Fixture'], { cwd: root })
  return root
}

async function put(root, relativePath, content) {
  const absolute = path.join(root, relativePath)
  await mkdir(path.dirname(absolute), { recursive: true })
  await writeFile(absolute, content)
}

test('Git adapter validates base ref and unions tracked/staged/unstaged/deleted/renamed/untracked Web paths', async () => {
  const root = await initGitRepo()
  await put(root, 'apps/web/src/base.ts', 'base\n')
  await put(root, 'apps/web/src/delete.ts', 'delete\n')
  execFileSync('git', ['add', '.'], { cwd: root })
  execFileSync('git', ['commit', '-qm', 'base'], { cwd: root })
  execFileSync('git', ['branch', 'phase-base'], { cwd: root })
  await put(root, 'apps/web/src/base.ts', 'changed\n')
  await rm(path.join(root, 'apps/web/src/delete.ts'))
  await put(root, 'apps/web/src/untracked.ts', 'new\n')
  const changed = changedPhaseOneWebFiles('phase-base', root)
  assert.deepEqual(changed.sort(), [
    'apps/web/src/base.ts',
    'apps/web/src/delete.ts',
    'apps/web/src/untracked.ts',
  ])
  assert.throws(() => changedPhaseOneWebFiles('missing-ref', root), /SECURITY_BASE_REF_INVALID/u)
})

test('tracked file adapter rejects escaping symlinks, control paths, binary, and oversized mandatory files', async (t) => {
  await t.test('external symlink', async () => {
    const root = await initGitRepo()
    const outside = path.join(await makeExternalTemp(), 'outside.ts')
    await writeFile(outside, `const password = 'outside-secret'`)
    await mkdir(path.join(root, 'apps/api/src'), { recursive: true })
    await symlink(outside, path.join(root, 'apps/api/src/link.ts'))
    execFileSync('git', ['add', '.'], { cwd: root })
    assert.throws(() => trackedSecurityFiles(root), /SECURITY_TRACKED_SYMLINK/u)
  })
  await t.test('control character diagnostic path', () => {
    const output = formatSecurityViolations([{ rule: 'WEB_SOURCE_CHANGE', path: 'apps/web/src/a\nforged.ts', line: 1 }])
    assert.doesNotMatch(output, /\nforged/u)
    assert.match(output, /a\\x0aforged/u)
  })
  await t.test('oversized mandatory file', async () => {
    const root = await initGitRepo()
    await put(root, 'apps/api/src/products/large.ts', 'x'.repeat(2 * 1024 * 1024 + 1))
    execFileSync('git', ['add', '.'], { cwd: root })
    assert.throws(() => trackedSecurityFiles(root), /SECURITY_FILE_TOO_LARGE/u)
  })
  await t.test('binary mandatory file', async () => {
    const root = await initGitRepo()
    await put(root, 'apps/api/src/products/binary.ts', Buffer.from([0, 1, 2]))
    execFileSync('git', ['add', '.'], { cwd: root })
    assert.throws(() => trackedSecurityFiles(root), /SECURITY_BINARY_FILE/u)
  })
})

async function makeExternalTemp() {
  const root = await mkdtemp(path.join(tmpdir(), 'aivoya-security-outside-'))
  tempRoots.add(root)
  return root
}

async function inventory(root) {
  const output = {}
  async function walk(directory) {
    for (const entry of await readdir(directory, { withFileTypes: true })) {
      if (entry.name === '.git') continue
      const absolute = path.join(directory, entry.name)
      const relative = path.relative(root, absolute)
      if (entry.isDirectory()) await walk(absolute)
      else {
        const stat = await lstat(absolute)
        output[relative] = { bytes: await readFile(absolute, 'base64'), mode: stat.mode, mtimeMs: stat.mtimeMs }
      }
    }
  }
  await walk(root)
  return output
}

test('repository adapter is read-only on a synthetic repository', async () => {
  const root = await initGitRepo()
  for (const file of safeFiles()) await put(root, file.path, file.content)
  await put(root, 'package.json', '{"type":"module"}\n')
  execFileSync('git', ['add', '.'], { cwd: root })
  execFileSync('git', ['commit', '-qm', 'base'], { cwd: root })
  execFileSync('git', ['branch', 'phase-base'], { cwd: root })
  await chmod(root, 0o555)
  const before = await inventory(root)
  try {
    const result = await verifyPhaseOneSecurity({ cwd: root, baseRef: 'phase-base' })
    assert.equal(result.violationCount, 0)
  } finally {
    await chmod(root, 0o755)
  }
  assert.deepEqual(await inventory(root), before)
})

test('current repository security smoke and exact package script', async () => {
  const result = await verifyPhaseOneSecurity({ cwd: repositoryRoot })
  assert.equal(result.violationCount, 0)
  const packageJson = JSON.parse(await readFile(path.join(repositoryRoot, 'package.json'), 'utf8'))
  assert.equal(packageJson.scripts['verify:phase-one:security'], 'node scripts/verify-phase-one-security.mjs')
})

test('base ref resolution prefers env var, then the main fork point, then the legacy branch', async () => {
  const root = await initGitRepo()
  await put(root, 'apps/web/src/base.ts', 'base\n')
  execFileSync('git', ['add', '.'], { cwd: root })
  execFileSync('git', ['commit', '-qm', 'base'], { cwd: root })
  execFileSync('git', ['branch', '-M', 'main'], { cwd: root })
  execFileSync('git', ['checkout', '-qb', 'feature'], { cwd: root })
  await put(root, 'apps/web/src/feature.ts', 'feature\n')
  execFileSync('git', ['add', '.'], { cwd: root })
  execFileSync('git', ['commit', '-qm', 'feature work'], { cwd: root })

  const forkPoint = execFileSync('git', ['merge-base', 'HEAD', 'main'], { cwd: root, encoding: 'utf8' }).trim()
  assert.equal(resolvePhaseOneBaseRef(root, ''), forkPoint)
  assert.equal(resolvePhaseOneBaseRef(root, 'custom/explicit-ref'), 'custom/explicit-ref')

  execFileSync('git', ['branch', 'feat/phase-0-core-foundation', 'main'], { cwd: root })
  assert.equal(resolvePhaseOneBaseRef(root, ''), forkPoint)

  execFileSync('git', ['branch', '-D', 'main'], { cwd: root })
  assert.equal(resolvePhaseOneBaseRef(root, ''), 'feat/phase-0-core-foundation')
})

test('base ref resolution prefers origin/main when the local main branch is stale', async () => {
  const root = await initGitRepo()
  await put(root, 'apps/web/src/base.ts', 'base\n')
  execFileSync('git', ['add', '.'], { cwd: root })
  execFileSync('git', ['commit', '-qm', 'base'], { cwd: root })
  execFileSync('git', ['branch', '-M', 'main'], { cwd: root })
  const staleMain = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim()

  await put(root, 'trunk.ts', 'landed\n')
  execFileSync('git', ['add', '.'], { cwd: root })
  execFileSync('git', ['commit', '-qm', 'landed'], { cwd: root })
  const remoteMain = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim()
  execFileSync('git', ['update-ref', 'refs/remotes/origin/main', remoteMain], { cwd: root })

  execFileSync('git', ['checkout', '-qb', 'feature'], { cwd: root })
  await put(root, 'feature.ts', 'feature\n')
  execFileSync('git', ['add', '.'], { cwd: root })
  execFileSync('git', ['commit', '-qm', 'feature'], { cwd: root })
  execFileSync('git', ['branch', '-f', 'main', staleMain], { cwd: root })

  assert.equal(resolvePhaseOneBaseRef(root, ''), remoteMain)
})

test('base ref resolution fails closed when env, legacy branch, main, and origin/main all miss', async () => {
  const root = await initGitRepo()
  await put(root, 'a.ts', 'x\n')
  execFileSync('git', ['add', '.'], { cwd: root })
  execFileSync('git', ['commit', '-qm', 'base'], { cwd: root })
  execFileSync('git', ['branch', '-M', 'trunkless'], { cwd: root })
  assert.throws(() => resolvePhaseOneBaseRef(root, ''), /SECURITY_BASE_REF_INVALID/u)
})
