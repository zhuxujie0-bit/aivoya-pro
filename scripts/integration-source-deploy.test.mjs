import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { parse } from 'yaml'

const source = readFileSync(new URL('../.github/workflows/deploy-production.yml', import.meta.url), 'utf8')
const workflow = parse(source)
const deployStep = workflow.jobs.deploy.steps.find((step) => step.name === 'Deploy exact commit')
const sourceStart = deployStep.run.indexOf('if [[ "$SOURCE_DEPLOY" == true ]]')
const sourceEnd = deployStep.run.indexOf('\nelse\n', sourceStart)
const sourceBranch = deployStep.run.slice(sourceStart, sourceEnd)

test('source deployment is manual, exact-integration-only, and serialized with production', () => {
  assert.equal(workflow.on.workflow_dispatch.inputs.use_integration_source_deploy.type, 'boolean')
  assert.equal(workflow.on.workflow_dispatch.inputs.use_integration_source_deploy.default, false)
  assert.deepEqual(workflow.permissions, { contents: 'read' })
  assert.equal(workflow.concurrency.group, 'aivoya-production')
  assert.equal(workflow.concurrency['cancel-in-progress'], false)
  assert.equal(workflow.jobs.deploy.environment, 'VPS_HOST')
  const commands = deployStep.run
  assert.match(commands, /refs\/heads\/integration\/content-pipeline-test-20260901/u)
  assert.match(commands, /source deploy is disabled for push/u)
  assert.match(commands, /source deploy requires the integration branch/u)
})

test('source deployment excludes bulky and sensitive paths and uses the fail-safe source deployer', () => {
  assert.ok(sourceStart >= 0 && sourceEnd > sourceStart)
  assert.match(sourceBranch, /tar --create --gzip/u)
  assert.match(sourceBranch, /--exclude='\.\/node_modules'/u)
  assert.match(sourceBranch, /--exclude='\.\/website\/node_modules'/u)
  assert.match(sourceBranch, /--exclude='\.\/\.env'/u)
  assert.match(sourceBranch, /--exclude='\.\/\.env\.\*'/u)
  assert.match(sourceBranch, /--exclude='\.\/apps\/desktop'/u)
  assert.match(sourceBranch, /deploy-production\.sh/u)
  assert.doesNotMatch(sourceBranch, /deploy-prebuilt\.sh/u)
  assert.match(sourceBranch, /env -i PATH=\/usr\/local\/sbin:\/usr\/local\/bin:\/usr\/sbin:\/usr\/bin:\/sbin:\/bin bash/u)
  assert.doesNotMatch(sourceBranch, /set -x|git reset|git clean|rm -rf/u)
})

test('source deployment keeps VPS credentials in step env and never interpolates them into shell text', () => {
  assert.equal(deployStep.env.VPS_HOST, '${{ secrets.VPS_HOST }}')
  assert.equal(deployStep.env.VPS_USER, '${{ secrets.VPS_USER }}')
  assert.equal(deployStep.env.VPS_SSH_KEY, '${{ secrets.VPS_SSH_KEY }}')
  assert.equal(deployStep.env.AIVOYA_INTEGRATION_SOURCE_DEPLOY, '${{ inputs.use_integration_source_deploy }}')
  assert.doesNotMatch(deployStep.run, /secrets\.VPS_/u)
  assert.match(deployStep.run, /KEY_FILE="\$TEMP_DIR\/deploy-key"/u)
  assert.match(deployStep.run, /trap cleanup EXIT/u)
  assert.match(deployStep.run, /rm -f "\$KEY_FILE" "\$KNOWN_HOSTS" "\$ARCHIVE"/u)
})
