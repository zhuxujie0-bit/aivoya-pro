import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { parse } from 'yaml'
import { z } from 'zod'

const source = readFileSync(new URL('../.github/workflows/deploy-production.yml', import.meta.url), 'utf8')
const workflow = parse(source)
const deploy = workflow.jobs.deploy
const packageJson = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'))

test('deployment contract tests run through the deploy gate', () => {
  assert.match(packageJson.scripts['test:deploy'], /deploy-workflow\.test\.mjs/u)
  assert.match(packageJson.scripts['test:deploy'], /deploy-production\.test\.mjs/u)
  assert.match(packageJson.scripts['test:deploy'], /deploy-prebuilt\.test\.mjs/u)
  assert.match(packageJson.scripts['test:deploy'], /worker-runtime-contract\.test\.mjs/u)
  assert.match(packageJson.scripts['test:deploy'], /diagnose-worker-runtime\.test\.mjs/u)
  assert.match(packageJson.scripts['test:deploy'], /diagnose-web-runtime\.test\.mjs/u)
})

test('production workflow deploys main through the protected VPS environment', () => {
  assert.deepEqual(workflow.on.push.branches, ['main'])
  assert.deepEqual(workflow.on.workflow_dispatch.inputs, {
    provision_integration_content_quota: {
      description: 'Provision the integration content quota on the exact integration branch',
      required: true,
      type: 'boolean',
      default: false,
    },
    diagnose_worker_runtime: {
      description: 'Run redacted worker runtime diagnostics on the exact integration branch',
      required: true,
      type: 'boolean',
      default: false,
    },
    diagnose_web_database: {
      description: 'Run redacted Web database diagnostics on the exact integration branch',
      required: true,
      type: 'boolean',
      default: false,
    },
    diagnose_tenant_id: {
      description: 'Tenant UUID for exact production job diagnostics',
      required: false,
      type: 'string',
      default: '',
    },
    diagnose_job_id: {
      description: 'Background job UUID for exact production job diagnostics',
      required: false,
      type: 'string',
      default: '',
    },
    content_quota_tenant_id: {
      description: 'Tenant UUID for integration content quota provisioning',
      required: false,
      type: 'string',
      default: '',
    },
    content_quota_tenant_slug: {
      description: 'Tenant slug for integration content quota provisioning',
      required: false,
      type: 'string',
      default: '',
    },
    content_quota_request_id: {
      description: 'Request UUID for integration content quota provisioning',
      required: false,
      type: 'string',
      default: '',
    },
    bypass_integration_worker_health: {
      description: 'Bypass only the worker runtime health check on the exact integration branch',
      required: true,
      type: 'boolean',
      default: false,
    },
    use_integration_source_deploy: {
      description: 'Upload a small source archive and build on the VPS for the exact integration branch',
      required: true,
      type: 'boolean',
      default: false,
    },
  })
  assert.deepEqual(workflow.permissions, { contents: 'read' })
  assert.equal(workflow.concurrency.group, 'aivoya-production')
  assert.equal(workflow.concurrency['cancel-in-progress'], false)
  assert.equal(deploy.environment, 'VPS_HOST')
  assert.equal(deploy.env.PUPPETEER_SKIP_DOWNLOAD, '1')
  assert.equal(deploy.env.ELECTRON_SKIP_BINARY_DOWNLOAD, '1')
  assert.equal(deploy.env.PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD, '1')
})

test('validation completes before the exact commit is uploaded and deployed', () => {
  const commands = deploy.steps.filter((step) => step.run).map((step) => step.run).join('\n')
  const validationCommands = deploy.steps
    .filter((step) => step.run && step.name !== 'Deploy exact commit')
    .map((step) => step.run.trim())
  assert.deepEqual(validationCommands, [
    'npm install --global npm@11.17.0',
    'npm ci --include=dev',
    'npm run verify:runtime',
    'npm run verify:web',
    'npm run verify:memory-boundary',
    'npm run build --workspace @aivoya/contracts',
    'npm run build --workspace @aivoya/agent-portable-runtime',
    'npm run build --workspace @aivoya/outreach-execution-core',
    'npm run build --workspace @aivoya/buyer-qualification',
    'npm run db:validate',
    'npm run build',
    'npm run verify:phase-one:production',
    'npm --prefix website ci --include=dev',
    'npm --prefix website run build',
    'npm run test:deploy',
    'node scripts/strip-desktop-deps.mjs',
  ])
  const required = [
    'npm --prefix website run build',
    'tar --create --gzip',
    'scp',
    'deploy-prebuilt.sh',
  ]

  let previous = -1
  for (const marker of required) {
    const index = commands.indexOf(marker)
    assert.ok(index > previous, `${marker} must appear in deployment order`)
    previous = index
  }

  const checkout = deploy.steps.find((step) => step.uses === 'actions/checkout@v4')
  assert.equal(checkout.with['persist-credentials'], false)

  const deployment = deploy.steps.find((step) => step.name === 'Deploy exact commit')
  assert.deepEqual(deployment.env, {
    VPS_HOST: '${{ secrets.VPS_HOST }}',
    VPS_USER: '${{ secrets.VPS_USER }}',
    VPS_SSH_KEY: '${{ secrets.VPS_SSH_KEY }}',
    PROVISION_INTEGRATION_CONTENT_QUOTA: '${{ inputs.provision_integration_content_quota }}',
    CONTENT_QUOTA_TENANT_ID: '${{ inputs.content_quota_tenant_id }}',
    CONTENT_QUOTA_TENANT_SLUG: '${{ inputs.content_quota_tenant_slug }}',
    CONTENT_QUOTA_REQUEST_ID: '${{ inputs.content_quota_request_id }}',
    DIAGNOSE_TENANT_ID: '${{ inputs.diagnose_tenant_id }}',
    DIAGNOSE_JOB_ID: '${{ inputs.diagnose_job_id }}',
    AIVOYA_INTEGRATION_WORKER_HEALTH_BYPASS: '${{ inputs.bypass_integration_worker_health }}',
    AIVOYA_INTEGRATION_SOURCE_DEPLOY: '${{ inputs.use_integration_source_deploy }}',
  })
  assert.doesNotMatch(deployment.run, /git archive/u)
  assert.doesNotMatch(commands, /set -x/u)
})

test('quota provisioning has an explicit event, ref, and input guard before SSH material', () => {
  const deployment = deploy.steps.find((step) => step.name === 'Deploy exact commit')
  const run = deployment.run
  const matrix = run.indexOf('GITHUB_EVENT_NAME')
  const tempMaterial = run.indexOf('TEMP_DIR=')
  assert.ok(matrix >= 0)
  assert.ok(tempMaterial > matrix)
  assert.match(run, /GITHUB_EVENT_NAME.*workflow_dispatch/su)
  assert.match(run, /GITHUB_REF.*refs\/heads\/integration\/content-pipeline-test-20260901/su)
  assert.match(run, /PROVISION_INTEGRATION_CONTENT_QUOTA.*true/su)
  assert.match(run, /PROVISION_INTEGRATION_CONTENT_QUOTA.*false/su)
  assert.match(run, /CONTENT_QUOTA_TENANT_ID.*UUID|UUID.*CONTENT_QUOTA_TENANT_ID/su)
  assert.match(run, /CONTENT_QUOTA_TENANT_SLUG.*[a-z0-9]/su)
  assert.match(run, /CONTENT_QUOTA_REQUEST_ID.*UUID|UUID.*CONTENT_QUOTA_REQUEST_ID/su)
  assert.match(run, /push/su)
})

test('worker health bypass has an explicit dispatch and exact integration ref guard', () => {
  const deployment = deploy.steps.find((step) => step.name === 'Deploy exact commit')
  const run = deployment.run
  const matrix = run.indexOf('GITHUB_EVENT_NAME')
  const tempMaterial = run.indexOf('TEMP_DIR=')
  assert.ok(matrix >= 0)
  assert.ok(tempMaterial > matrix)
  assert.match(run, /AIVOYA_INTEGRATION_WORKER_HEALTH_BYPASS/u)
  assert.equal(workflow.on.workflow_dispatch.inputs.bypass_integration_worker_health.type, 'boolean')
  assert.match(run, /worker health bypass requires the integration branch/u)
  assert.match(run, /refs\/heads\/integration\/content-pipeline-test-20260901/u)
  assert.match(run, /worker health bypass is disabled for push/u)
})

test('quota UUID guard matches the database CLI UUID contract', () => {
  const deployment = deploy.steps.find((step) => step.name === 'Deploy exact commit')
  const uuidSource = deployment.run.match(/UUID_RE='([^']+)'/u)?.[1]
  assert.ok(uuidSource)
  const workflowUuid = new RegExp(uuidSource)
  const cases = [
    ['00000000-0000-4000-8000-000000000000', true],
    ['00000000-0000-9000-8000-000000000000', false],
    ['00000000-0000-4000-7000-000000000000', false],
    ['00000000-0000-0000-0000-000000000000', true],
    ['ffffffff-ffff-ffff-ffff-ffffffffffff', true],
    ['FFFFFFFF-FFFF-FFFF-FFFF-FFFFFFFFFFFF', false],
  ]
  for (const [value, expected] of cases) {
    assert.equal(workflowUuid.test(value), expected, `workflow UUID result for ${value}`)
    assert.equal(z.string().uuid().safeParse(value).success, expected, `Zod UUID result for ${value}`)
  }
})

test('quota inputs stay in Deploy step env and never interpolate directly into a run expression', () => {
  const deployment = deploy.steps.find((step) => step.name === 'Deploy exact commit')
  const inputExpressions = /\$\{\{\s*inputs\.[^}]+\}\}/gu
  assert.equal((deployment.run.match(inputExpressions) ?? []).length, 0)
  for (const step of deploy.steps) {
    if (step === deployment) continue
    assert.equal((JSON.stringify(step).match(inputExpressions) ?? []).length, 0)
  }
  assert.match(deployment.env.PROVISION_INTEGRATION_CONTENT_QUOTA, /\$\{\{\s*inputs\.[^}]+\}\}/u)
  assert.match(deployment.env.CONTENT_QUOTA_TENANT_ID, /\$\{\{\s*inputs\.[^}]+\}\}/u)
  assert.match(deployment.env.CONTENT_QUOTA_TENANT_SLUG, /\$\{\{\s*inputs\.[^}]+\}\}/u)
  assert.match(deployment.env.CONTENT_QUOTA_REQUEST_ID, /\$\{\{\s*inputs\.[^}]+\}\}/u)
})

test('quota payload is compact JSON on the second SSH and preserves only DATABASE_DIRECT_URL', () => {
  const deployment = deploy.steps.find((step) => step.name === 'Deploy exact commit')
  const run = deployment.run
  const deployCall = run.indexOf("deploy-prebuilt.sh")
  const quotaCall = run.indexOf('db:provision-integration-content-quota')
  assert.ok(deployCall >= 0)
  assert.ok(quotaCall > deployCall)
  assert.match(run, /printf.*tenantId.*tenantSlug.*requestId.*productParseLimit.*1000.*contentAssetLimit.*1000.*now/su)
  assert.match(run, /\|\s*ssh[\s\S]*db:provision-integration-content-quota/u)
  assert.match(run, /source \/opt\/aivoya\/shared\/\.env/su)
  assert.match(run, /cd \/opt\/aivoya\/current/su)
  assert.match(run, /sudo -n -u aivoya[^\n]*preserve-env=DATABASE_DIRECT_URL/su)
  assert.doesNotMatch(run.slice(quotaCall), /DATABASE_URL(?!_DIRECT_URL)|VPS_SSH_KEY|CONTENT_QUOTA_/u)
  assert.doesNotMatch(run, /set -x/u)
  assert.doesNotMatch(run.slice(quotaCall), /\|\|\s*true/u)
})

test('quota failure is not masked or rolled back after a successful exact-SHA deploy', () => {
  const deployment = deploy.steps.find((step) => step.name === 'Deploy exact commit')
  const run = deployment.run
  const deployCall = run.indexOf("deploy-prebuilt.sh")
  const quotaCall = run.indexOf('db:provision-integration-content-quota')
  assert.ok(quotaCall > deployCall)
  assert.doesNotMatch(run.slice(quotaCall), /\|\|\s*true|rollback|deploy-prebuilt\.sh/u)
  assert.doesNotMatch(run.slice(quotaCall), /healthy|release rollback|rolled back/u)
})

test('remote deployment uses a clean fixed-path environment and cannot activate test mode', () => {
  const deployment = deploy.steps.find((step) => step.name === 'Deploy exact commit')
  assert.match(deployment.run, /env -i PATH=\/usr\/local\/sbin:\/usr\/local\/bin:\/usr\/sbin:\/usr\/bin:\/sbin:\/bin AIVOYA_INTEGRATION_WORKER_HEALTH_BYPASS=/u)
  assert.equal((deployment.run.match(/AIVOYA_INTEGRATION_WORKER_HEALTH_BYPASS=/gu) ?? []).length, 1)
  assert.doesNotMatch(deployment.run, /AIVOYA_DEPLOY_TEST_MODE/u)
})

test('the desktop client never reaches the production server', () => {
  const deployment = deploy.steps.find((step) => step.name === 'Deploy exact commit')
  assert.match(deployment.run, /--exclude='\.\/apps\/desktop'/u)

  // 排除源码目录并不排除依赖：npm workspaces 把 apps/desktop 的依赖提升到根
  // node_modules，electron/playwright 等会照样随产物上传。发布前必须显式剥离。
  const strip = deploy.steps.find((step) => step.run?.includes('strip-desktop-deps.mjs'))
  assert.ok(strip, 'desktop-only dependencies must be stripped from the release payload')
  const order = deploy.steps.map((step) => step.name)
  assert.ok(
    order.indexOf(strip.name) < order.indexOf('Deploy exact commit'),
    'dependency stripping must run before the archive is built',
  )

  // The desktop app is distributed as signed mac/windows installers by
  // desktop-release.yml. It must stay out of the root build fanout so an
  // Electron build failure can never block a backend deployment.
  const desktop = JSON.parse(
    readFileSync(new URL('../apps/desktop/package.json', import.meta.url), 'utf8'),
  )
  assert.equal(desktop.scripts.build, undefined)
  assert.equal(typeof desktop.scripts['build:app'], 'string')
})

test('the release archive excludes local environment files', () => {
  const deployment = deploy.steps.find((step) => step.name === 'Deploy exact commit')
  assert.match(deployment.run, /--exclude='\.\/\.env'/u)
  assert.match(deployment.run, /--exclude='\.\/\.env\.\*'/u)
})

test('worker diagnostics are a workflow-dispatch-only exact-integration job', () => {
  assert.equal(deploy.if, "github.event_name == 'push' || (inputs.diagnose_worker_runtime != true && inputs.diagnose_web_database != true)")
  const diagnose = workflow.jobs.diagnose_worker_runtime
  assert.equal(diagnose.if, "github.event_name == 'workflow_dispatch' && inputs.diagnose_worker_runtime == true")
  assert.equal(diagnose.environment, 'VPS_HOST')
  assert.deepEqual(diagnose.permissions, { contents: 'read' })
  const checkout = diagnose.steps.find((step) => step.uses === 'actions/checkout@v4')
  assert.equal(checkout.with.ref, '${{ github.ref }}')
  assert.equal(checkout.with['persist-credentials'], false)
  const guards = diagnose.steps.find((step) => step.name === 'Validate diagnostic request')
  assert.ok(guards)
  assert.match(guards.run, /workflow_dispatch/u)
  assert.match(guards.run, /DIAGNOSE_WORKER_RUNTIME/u)
  assert.match(guards.run, /refs\/heads\/integration\/content-pipeline-test-20260901/u)
  assert.match(guards.run, /PROVISION_INTEGRATION_CONTENT_QUOTA.*false/u)
  assert.match(guards.run, /CONTENT_QUOTA_TENANT_ID.*empty|empty.*CONTENT_QUOTA_TENANT_ID/su)
  assert.match(guards.run, /CONTENT_QUOTA_TENANT_SLUG.*empty|empty.*CONTENT_QUOTA_TENANT_SLUG/su)
  assert.match(guards.run, /CONTENT_QUOTA_REQUEST_ID.*empty|empty.*CONTENT_QUOTA_REQUEST_ID/su)
  assert.match(guards.run, /DIAGNOSE_TENANT_ID/u)
  assert.match(guards.run, /DIAGNOSE_JOB_ID/u)
  assert.match(guards.run, /both UUIDs or neither/u)
  assert.match(guards.run, /GITHUB_RUN_ID/u)
  assert.match(guards.run, /VPS_SSH_KEY/u)
})

test('worker diagnostics use one cleanup-safe remote step and never dangerous worker operations', () => {
  const diagnose = workflow.jobs.diagnose_worker_runtime
  const run = diagnose.steps.filter((step) => step.run).map((step) => step.run).join('\n')
  assert.match(run, /diagnose-worker-runtime/u)
  assert.equal(diagnose.steps.filter((step) => step.name === 'Upload and run redacted diagnostic script').length, 1)
  assert.match(run, /source\s+\/opt\/aivoya\/shared\/\.env/u)
  assert.match(run, /export\s+DATABASE_URL/u)
  assert.doesNotMatch(run, /export\s+(WORKER_ROLES|BULLMQ_PREFIX|AIVOYA_WORKER_PASSWORD)/u)
  assert.match(run, /DIAGNOSE_TENANT_ID/u)
  assert.match(run, /DIAGNOSE_JOB_ID/u)
  assert.match(run, /diagnose-production-job/u)
  assert.match(run, /preserve-env=DATABASE_URL/u)
  assert.match(run, /env -i PATH=.*node/u)
  const runtimeMode = run.indexOf("node '$REMOTE_RUNTIME_PATH'")
  const sharedMode = run.indexOf("--shared-provider-config")
  assert.ok(runtimeMode >= 0)
  assert.ok(sharedMode > runtimeMode)
  const sharedInvocation = run.slice(runtimeMode, sharedMode + '--shared-provider-config'.length)
  assert.match(sharedInvocation, /env -i PATH=[^\n]*node '\$REMOTE_RUNTIME_PATH' --shared-provider-config/u)
  assert.doesNotMatch(sharedInvocation, /source\s+\/opt\/aivoya\/shared\/\.env/u)
  assert.doesNotMatch(sharedInvocation, /CONTENT_ASSET_REQUIRE_PROVIDER=|OPENAI_API_KEY=|PRODUCT_VISION_API_KEY=|PRODUCT_VISION_MODEL=/u)
  assert.doesNotMatch(run, /CONTENT_ASSET_REQUIRE_PROVIDER=|OPENAI_API_KEY=|PRODUCT_VISION_API_KEY=|PRODUCT_VISION_MODEL=/u)
  const jobEnvSource = run.indexOf('source /opt/aivoya/shared/.env')
  assert.ok(jobEnvSource > sharedMode)
  assert.match(run, /rm -f/u)
  assert.doesNotMatch(run, /systemctl\s+(restart|stop|start)/u)
  assert.doesNotMatch(run, /journalctl|psql|prisma|npm\s+run\s+db/u)
  assert.doesNotMatch(run, /set -x|printenv|env\s*$/mu)
  for (const step of diagnose.steps) {
    if (!step.run) continue
    assert.equal((JSON.stringify(step.run).match(/\$\{\{\s*inputs\.[^}]+\}\}/gu) ?? []).length, 0)
  }
  const envJson = JSON.stringify(diagnose.steps)
  assert.match(envJson, /secrets\.VPS_HOST/u)
  assert.match(envJson, /secrets\.VPS_USER/u)
  assert.match(envJson, /secrets\.VPS_SSH_KEY/u)
  assert.doesNotMatch(run, /secrets\.VPS_/u)
})

test('Web database diagnostics skip deployment and use one cleanup-safe read-only remote step', () => {
  assert.equal(deploy.if, "github.event_name == 'push' || (inputs.diagnose_worker_runtime != true && inputs.diagnose_web_database != true)")
  const diagnose = workflow.jobs.diagnose_web_database
  assert.equal(diagnose.if, "github.event_name == 'workflow_dispatch' && inputs.diagnose_web_database == true")
  assert.equal(diagnose.environment, 'VPS_HOST')
  assert.deepEqual(diagnose.permissions, { contents: 'read' })
  const checkout = diagnose.steps.find((step) => step.uses === 'actions/checkout@v4')
  assert.equal(checkout.with.ref, '${{ github.ref }}')
  assert.equal(checkout.with['persist-credentials'], false)

  const guards = diagnose.steps.find((step) => step.name === 'Validate diagnostic request')
  assert.ok(guards)
  assert.match(guards.run, /workflow_dispatch/u)
  assert.match(guards.run, /DIAGNOSE_WEB_DATABASE/u)
  assert.match(guards.run, /refs\/heads\/integration\/content-pipeline-test-20260901/u)
  assert.match(guards.run, /PROVISION_INTEGRATION_CONTENT_QUOTA.*false/u)
  assert.match(guards.run, /DIAGNOSE_WORKER_RUNTIME.*false/u)
  assert.match(guards.run, /quota inputs must be empty/u)
  assert.match(guards.run, /production job IDs must be empty/u)

  const run = diagnose.steps.filter((step) => step.run).map((step) => step.run).join('\n')
  assert.equal(diagnose.steps.filter((step) => step.name === 'Upload and run redacted Web database diagnostic script').length, 1)
  assert.match(run, /diagnose-web-runtime\.mjs/u)
  assert.match(run, /env -i PATH=.*sudo -n node/u)
  assert.match(run, /rm -f/u)
  assert.doesNotMatch(run, /source\s+\/opt\/aivoya\/shared\/\.env/u)
  assert.doesNotMatch(run, /systemctl\s+(restart|stop|start)/u)
  assert.doesNotMatch(run, /prisma|npm\s+run\s+db|deploy-prebuilt|deploy-production|symlink|ln\s+-s/u)
  assert.doesNotMatch(run, /set -x|printenv|env\s*$/mu)
  for (const step of diagnose.steps) {
    if (!step.run) continue
    assert.equal((JSON.stringify(step.run).match(/\$\{\{\s*inputs\.[^}]+\}\}/gu) ?? []).length, 0)
  }
  const envJson = JSON.stringify(diagnose.steps)
  assert.match(envJson, /secrets\.VPS_HOST/u)
  assert.match(envJson, /secrets\.VPS_USER/u)
  assert.match(envJson, /secrets\.VPS_SSH_KEY/u)
  assert.doesNotMatch(run, /secrets\.VPS_/u)
})
