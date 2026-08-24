import { execFileSync } from 'node:child_process'
import { lstatSync, readFileSync, realpathSync } from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import ts from 'typescript'

const MAX_TEXT_BYTES = 2 * 1024 * 1024
const CONTROLLER_PATHS = [
  'apps/api/src/uploads/uploads.controller.ts',
  'apps/api/src/products/products.controller.ts',
  'apps/api/src/knowledge/knowledge.controller.ts',
  'apps/api/src/assets/assets.controller.ts',
  'apps/api/src/assets/asset-folders.controller.ts',
  'apps/api/src/content-generation/content-generation.controller.ts',
  'apps/api/src/jobs/jobs.controller.ts',
]
const EXPECTED_CONTROLLER_NAMES = new Map([
  ['apps/api/src/uploads/uploads.controller.ts', 'UploadsController'],
  ['apps/api/src/products/products.controller.ts', 'ProductsController'],
  ['apps/api/src/knowledge/knowledge.controller.ts', 'KnowledgeController'],
  ['apps/api/src/assets/assets.controller.ts', 'AssetsController'],
  ['apps/api/src/assets/asset-folders.controller.ts', 'AssetFoldersController'],
  ['apps/api/src/content-generation/content-generation.controller.ts', 'ContentGenerationController'],
  ['apps/api/src/jobs/jobs.controller.ts', 'JobsController'],
])
const CONTROLLER_DIRECTORIES = ['uploads', 'products', 'knowledge', 'assets', 'content-generation', 'jobs']
const IMMUTABLE_DELEGATES = new Set([
  'knowledgeVersion',
  'knowledgeEvidence',
  'brandProfileVersion',
  'contentAssetVersion',
  'generationInput',
])
const IMMUTABLE_TABLES = [
  'knowledge_versions',
  'knowledge_evidence',
  'brand_profile_versions',
  'content_asset_versions',
  'generation_inputs',
]
const IMMUTABLE_MODELS = new Map([
  ['KnowledgeVersion', 'knowledge_versions'],
  ['KnowledgeEvidence', 'knowledge_evidence'],
  ['BrandProfileVersion', 'brand_profile_versions'],
  ['ContentAssetVersion', 'content_asset_versions'],
  ['GenerationInput', 'generation_inputs'],
])
const MUTATING_METHODS = new Set(['update', 'updateMany', 'upsert', 'delete', 'deleteMany'])
const SENSITIVE_FIELDS = new Set([
  'url',
  'signedurl',
  'presignedurl',
  'downloadurl',
  'uploadurl',
  'parturl',
  'prompt',
  'rawprompt',
  'messages',
  'content',
  'body',
  'generatedbody',
  'generatedcontent',
  'filecontent',
  'filetext',
  'extractedtext',
  'providerrequest',
  'providerresponse',
  'rawresponse',
  'rawoutput',
  'requestsnapshot',
  'responsesnapshot',
])
const SIGNING_METHODS = new Set(['signPart', 'signDownload', 'getSignedUrl'])
const ALLOWED_ENV_NAMES = new Set([
  'APOLLO_API_KEY',
  'AIVOYA_BOOTSTRAP_PASSWORD',
  'AIVOYA_MIGRATOR_PASSWORD',
  'AIVOYA_APP_PASSWORD',
  'AIVOYA_WORKER_PASSWORD',
  'DATABASE_BOOTSTRAP_URL',
  'DATABASE_DIRECT_URL',
  'DATABASE_URL',
  'DEV_SEED_PASSWORD',
  'EMAIL_VERIFIER_API_KEY',
  'GOOGLE_CLIENT_SECRET',
  'HINDSIGHT_API_DATABASE_URL',
  'HINDSIGHT_API_TOKEN',
  'HINDSIGHT_DB_PASSWORD',
  'IMPORTYETI_API_KEY',
  'LLM_API_KEY',
  'MINIO_ROOT_PASSWORD',
  'MINIO_ROOT_USER',
  'OPENAI_API_KEY',
  'OUTSCRAPER_API_KEY',
  'AIVO_SERVICE_TOKEN',
  'S3_ACCESS_KEY_ID',
  'S3_SECRET_ACCESS_KEY',
  'ZEROBOUNCE_API_KEY',
])
const PLACEHOLDER_PATTERN = /(?:change|example|local|dev|test|dummy|invalid|replace|your)/iu
const EXACT_ENV_EXAMPLE_PLACEHOLDERS = new Map([
  ['GOOGLE_CLIENT_SECRET', 'replace-with-google-client-secret'],
  ['AIVO_SERVICE_TOKEN', 'replace-with-aivo-service-token'],
])
const CREDENTIAL_SIGNATURES = [
  /-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/u,
  /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/u,
  /\bsk-[A-Za-z0-9_-]{20,}\b/u,
  /\bgh[pousr]_[A-Za-z0-9]{30,}\b/u,
  /\bxox[baprs]-[A-Za-z0-9-]{20,}\b/u,
  /\bAIza[0-9A-Za-z_-]{30,}\b/u,
  /\b(?:sk|rk)_(?:live|test)_[0-9A-Za-z]{16,}\b/u,
  /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/u,
  /\bBearer[ \t]+[A-Za-z0-9._~+/-]{16,}\b/u,
  /\b[a-z][a-z0-9+.-]*:\/\/[^/\s:@]{2,}:[^/\s@]{4,}@/iu,
]

function normalizePath(filePath) {
  return String(filePath).replaceAll('\\', '/')
}

function safeDiagnosticPath(filePath) {
  return normalizePath(filePath).replace(/[\u0000-\u001f\u007f]/gu, (character) =>
    `\\x${character.codePointAt(0).toString(16).padStart(2, '0')}`)
}

function lineOf(sourceFile, node) {
  return sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile)).line + 1
}

function addViolation(violations, rule, filePath, line = 1) {
  violations.push({ rule, path: normalizePath(filePath), line: Number.isInteger(line) ? line : 1 })
}

function scriptKind(filePath) {
  if (filePath.endsWith('.tsx')) return ts.ScriptKind.TSX
  if (filePath.endsWith('.jsx')) return ts.ScriptKind.JSX
  if (filePath.endsWith('.js') || filePath.endsWith('.mjs') || filePath.endsWith('.cjs')) {
    return ts.ScriptKind.JS
  }
  return ts.ScriptKind.TS
}

function isAstPath(filePath) {
  return /\.(?:[cm]?[jt]sx?)$/u.test(filePath)
}

function parseSource(filePath, content) {
  return ts.createSourceFile(filePath, content, ts.ScriptTarget.Latest, true, scriptKind(filePath))
}

function unwrap(expression) {
  let current = expression
  if (!current) return undefined
  while (
    ts.isParenthesizedExpression(current)
    || ts.isNonNullExpression(current)
    || ts.isAsExpression(current)
    || ts.isTypeAssertionExpression(current)
  ) {
    current = current.expression
  }
  return current
}

function propertyName(expression) {
  const current = unwrap(expression)
  if (!current) return undefined
  if (ts.isIdentifier(current)) return current.text
  if (ts.isPropertyAccessExpression(current)) return current.name.text
  if (ts.isElementAccessExpression(current)) {
    const argument = unwrap(current.argumentExpression)
    if (ts.isStringLiteralLike(argument)) return argument.text
  }
  return undefined
}

function propertyReceiver(expression) {
  const current = unwrap(expression)
  if (!current) return undefined
  if (ts.isPropertyAccessExpression(current) || ts.isElementAccessExpression(current)) {
    return unwrap(current.expression)
  }
  return undefined
}

function normalizedName(value) {
  return String(value ?? '').replace(/[^A-Za-z0-9]/gu, '').toLowerCase()
}

function nameSegments(value) {
  return String(value ?? '')
    .replace(/([a-z0-9])([A-Z])/gu, '$1 $2')
    .replace(/([A-Z]+)([A-Z][a-z])/gu, '$1 $2')
    .split(/[^A-Za-z0-9]+/u)
    .filter(Boolean)
    .map((segment) => segment.toLowerCase())
}

function isTestPath(filePath) {
  return /\.(?:test|spec)\.[cm]?[jt]sx?$/u.test(filePath)
    || /\.(?:integration|e2e)\.test\.[cm]?[jt]sx?$/u.test(filePath)
    || filePath.includes('/src/testing/')
}

function isBackendToolingPath(filePath) {
  return filePath.startsWith('apps/api/src/')
    || filePath.startsWith('apps/worker/src/')
    || /^packages\/[^/]+\/src\//u.test(filePath)
    || filePath.startsWith('packages/database/prisma/')
    || /^prisma\.config\.[cm]?[jt]s$/u.test(filePath)
    || filePath.startsWith('infra/')
    || filePath === 'docker-compose.yml'
    || filePath === '.env.example'
}

function isMandatorySecurityPath(filePath) {
  return isBackendToolingPath(filePath)
}

function isCredentialScope(filePath) {
  return isBackendToolingPath(filePath)
    && !isTestPath(filePath)
    && !filePath.includes('/generated/')
    && !filePath.includes('/dist/')
    && !filePath.includes('/node_modules/')
    && !filePath.includes('/coverage/')
}

function isRuntimeAst(filePath) {
  return isAstPath(filePath)
    && (filePath.startsWith('apps/api/src/')
      || filePath.startsWith('apps/worker/src/')
      || /^packages\/[^/]+\/src\//u.test(filePath)
      || /^prisma\.config\.[cm]?[jt]s$/u.test(filePath))
    && !isTestPath(filePath)
    && !filePath.includes('/generated/')
}

function collectConstAliases(sourceFile) {
  const aliases = new Map()
  function visit(node) {
    if (
      ts.isVariableDeclaration(node)
      && node.initializer
      && ts.isIdentifier(node.name)
      && node.parent
      && (node.parent.flags & ts.NodeFlags.Const) !== 0
    ) {
      aliases.set(node.name.text, node.initializer)
    }
    ts.forEachChild(node, visit)
  }
  visit(sourceFile)
  return aliases
}

function isExactThisQueue(expression) {
  const current = unwrap(expression)
  return ts.isPropertyAccessExpression(current)
    && current.name.text === 'queue'
    && current.expression.kind === ts.SyntaxKind.ThisKeyword
}

function isRecoveryFixtureQueue(expression) {
  const current = unwrap(expression)
  return (ts.isPropertyAccessExpression(current) || ts.isElementAccessExpression(current))
    && propertyName(current) === 'queue'
    && propertyName(current.expression) === 'fixture'
}

function expressionKey(expression) {
  const current = unwrap(expression)
  if (!current) return undefined
  if (ts.isIdentifier(current)) return current.text
  if (current.kind === ts.SyntaxKind.ThisKeyword) return 'this'
  if (ts.isPropertyAccessExpression(current)) {
    const receiver = expressionKey(current.expression)
    return receiver ? `${receiver}.${current.name.text}` : undefined
  }
  if (ts.isElementAccessExpression(current)) {
    const receiver = expressionKey(current.expression)
    const name = propertyName(current)
    return receiver && name ? `${receiver}.${name}` : undefined
  }
  return undefined
}

function typeNames(typeNode) {
  if (!typeNode) return []
  const names = []
  function visit(node) {
    if (ts.isTypeReferenceNode(node)) {
      const typeName = node.typeName
      names.push(ts.isQualifiedName(typeName) ? typeName.right.text : propertyName(typeName))
    }
    ts.forEachChild(node, visit)
  }
  visit(typeNode)
  return names.filter(Boolean)
}

function scanQueueCalls(filePath, sourceFile, violations) {
  if (!filePath.startsWith('apps/api/src/') && !filePath.startsWith('apps/worker/src/')) return
  const dispatcher = filePath === 'apps/worker/src/outbox/outbox-dispatcher.ts'
  const recovery = filePath === 'apps/worker/src/recovery/product-parse-recovery.integration.test.ts'
  const queueTypeNames = new Set(['Queue', 'AivoyaJobQueue'])
  const declared = new Set()
  const bindings = new Map()
  const methodBindings = new Map()
  for (const statement of sourceFile.statements) {
    if (!ts.isImportDeclaration(statement) || statement.moduleSpecifier.text !== 'bullmq') continue
    const imports = statement.importClause?.namedBindings
    if (!imports || !ts.isNamedImports(imports)) continue
    for (const element of imports.elements) {
      if ((element.propertyName?.text ?? element.name.text) === 'Queue') {
        queueTypeNames.add(element.name.text)
      }
    }
  }
  function queueOrigin(expression, visiting = new Set()) {
    const current = unwrap(expression)
    const key = expressionKey(current)
    if (key === 'this.queue') return 'this.queue'
    if (key === 'fixture.queue') return 'fixture.queue'
    if (key && bindings.has(key) && !visiting.has(key)) {
      const next = new Set(visiting)
      next.add(key)
      return queueOrigin(bindings.get(key), next)
    }
    if (ts.isNewExpression(current) && queueTypeNames.has(propertyName(current.expression))) {
      return key ?? 'queue-constructor'
    }
    if (ts.isCallExpression(current) && propertyName(current.expression) === 'createJobQueue') {
      return key ?? 'createJobQueue'
    }
    if (
      (ts.isPropertyAccessExpression(current) || ts.isElementAccessExpression(current))
      && /queue$/iu.test(propertyName(current))
    ) return key
    if (
      (ts.isPropertyAccessExpression(current) || ts.isElementAccessExpression(current))
      && current.expression.kind === ts.SyntaxKind.ThisKeyword
      && /queue$/iu.test(propertyName(current))
    ) return key
    if (ts.isIdentifier(current) && /queue$/iu.test(current.text) && !declared.has(current.text)) {
      return current.text
    }
    return undefined
  }
  function collect(node) {
    if (ts.isVariableDeclaration(node) || ts.isParameter(node) || ts.isPropertyDeclaration(node)) {
      if (ts.isIdentifier(node.name)) {
        declared.add(node.name.text)
        if (node.initializer) bindings.set(node.name.text, node.initializer)
        if (typeNames(node.type).some((name) => queueTypeNames.has(name))) {
          bindings.set(node.name.text, ts.factory.createIdentifier('__typedQueue'))
          declared.delete('__typedQueue')
        } else if (ts.isParameter(node) && /queue$/iu.test(node.name.text)) {
          bindings.set(node.name.text, ts.factory.createIdentifier('__parameterQueue'))
          declared.delete('__parameterQueue')
        }
      }
      if (
        ts.isVariableDeclaration(node)
        && ts.isObjectBindingPattern(node.name)
        && node.initializer
      ) {
        for (const element of node.name.elements) {
          if (propertyName(element.propertyName ?? element.name) === 'add' && ts.isIdentifier(element.name)) {
            methodBindings.set(element.name.text, node.initializer)
          }
        }
      }
    }
    if (
      ts.isBinaryExpression(node)
      && node.operatorToken.kind === ts.SyntaxKind.EqualsToken
    ) {
      const key = expressionKey(node.left)
      if (key) bindings.set(key, node.right)
    }
    if (
      ts.isVariableDeclaration(node)
      && ts.isIdentifier(node.name)
      && node.initializer
      && propertyName(node.initializer) === 'add'
    ) {
      methodBindings.set(node.name.text, propertyReceiver(node.initializer))
    }
    ts.forEachChild(node, collect)
  }
  collect(sourceFile)
  for (const [key, value] of bindings) {
    if (
      ts.isIdentifier(value)
      && value.text === '__typedQueue'
    ) {
      bindings.set(key, ts.factory.createIdentifier(`${key}Queue`))
    }
  }
  let dispatcherAllowedCount = 0
  let recoveryAllowedCount = 0
  function report(node) {
    addViolation(
      violations,
      filePath.startsWith('apps/api/src/') ? 'API_DIRECT_QUEUE_ADD' : 'UNEXPECTED_QUEUE_ADD',
      filePath,
      lineOf(sourceFile, node),
    )
  }
  function visit(node) {
    if (
      filePath.startsWith('apps/api/src/')
      && (ts.isPropertyAccessExpression(node) || ts.isElementAccessExpression(node))
      && propertyName(node) === 'add'
      && queueOrigin(propertyReceiver(node))
    ) {
      report(node)
    }
    if (
      filePath.startsWith('apps/api/src/')
      && ts.isVariableDeclaration(node)
      && ts.isObjectBindingPattern(node.name)
      && node.initializer
      && queueOrigin(node.initializer)
      && node.name.elements.some(
        (element) => propertyName(element.propertyName ?? element.name) === 'add',
      )
    ) {
      report(node)
    }
    if (ts.isCallExpression(node)) {
      const callee = unwrap(node.expression)
      const method = propertyName(callee)
      const receiver = propertyReceiver(callee)
      const origin = method === 'add' && receiver
        ? queueOrigin(receiver)
        : ts.isIdentifier(callee) && methodBindings.has(callee.text)
          ? queueOrigin(methodBindings.get(callee.text))
          : undefined
      if (origin) {
        if (dispatcher && origin === 'this.queue') dispatcherAllowedCount += 1
        else if (recovery && origin === 'fixture.queue') recoveryAllowedCount += 1
        else report(node)
      }
    }
    ts.forEachChild(node, visit)
  }
  visit(sourceFile)
  if (dispatcher && dispatcherAllowedCount !== 1) {
    addViolation(violations, 'QUEUE_ALLOWLIST_DRIFT', filePath, 1)
  }
  if (recovery && recoveryAllowedCount > 1) {
    addViolation(violations, 'QUEUE_ALLOWLIST_DRIFT', filePath, 1)
  }
}

function scanQueueDispatcherPresence(files, violations) {
  if (!files.some((file) => file.path === 'apps/worker/src/outbox/outbox-dispatcher.ts')) {
    addViolation(
      violations,
      'QUEUE_ALLOWLIST_DRIFT',
      'apps/worker/src/outbox/outbox-dispatcher.ts',
      1,
    )
  }
}

function credentialNameIsSensitive(name, value, authAncestor = false) {
  const normalized = normalizedName(name)
  if (normalized.endsWith('hash') || normalized.endsWith('digest')) return false
  const segments = nameSegments(name)
  const tokenIndex = segments.indexOf('token')
  const tokenQualifiers = new Set([
    'api', 'access', 'auth', 'authentication', 'bearer', 'client', 'credential',
    'refresh', 'session', 'secret', 'service',
  ])
  if (tokenIndex >= 0) {
    if (segments.length > 1) {
      return authAncestor || segments.some((segment) => tokenQualifiers.has(segment))
    }
    return authAncestor
      || (typeof value === 'string'
        && value.length >= 16
        && !PLACEHOLDER_PATTERN.test(value)
        && [/[A-Z]/u, /[a-z]/u, /[0-9]/u, /[^A-Za-z0-9]/u]
          .filter((pattern) => pattern.test(value)).length >= 2)
  }
  return normalized === 'apikey'
    || normalized.endsWith('apikey')
    || normalized === 'accesskeyid'
    || normalized.endsWith('accesskeyid')
    || normalized === 'secretaccesskey'
    || normalized.endsWith('secretaccesskey')
    || normalized === 'password'
    || normalized.endsWith('password')
    || normalized === 'authorization'
    || normalized.endsWith('authorization')
    || normalized === 'credential'
    || normalized.endsWith('credential')
    || normalized === 'clientsecret'
    || normalized.endsWith('clientsecret')
}

function literalText(expression) {
  const current = unwrap(expression)
  if (ts.isStringLiteralLike(current) || ts.isNoSubstitutionTemplateLiteral(current)) return current.text
  return undefined
}

function staticTemplateText(expression) {
  const current = unwrap(expression)
  const literal = literalText(current)
  if (literal !== undefined) return literal
  if (ts.isTemplateExpression(current)) {
    return current.head.text + current.templateSpans.map((span) => span.literal.text).join('')
  }
  return undefined
}

function scanCredentialAst(filePath, sourceFile, violations) {
  function check(name, initializer, node, authAncestor = false) {
    const value = literalText(initializer)
    if (value !== undefined && credentialNameIsSensitive(name, value, authAncestor)) {
      addViolation(violations, 'CREDENTIAL_LIKE_LITERAL', filePath, lineOf(sourceFile, node))
    }
  }
  function visit(node, authAncestor = false) {
    const ownName = ts.isPropertyAssignment(node)
      || ts.isPropertyDeclaration(node)
      || ts.isParameter(node)
      || ts.isVariableDeclaration(node)
      ? propertyName(node.name)
      : undefined
    const nestedAuth = authAncestor || nameSegments(ownName).some(
      (segment) => new Set(['auth', 'authentication', 'credential', 'credentials', 'secret']).has(segment),
    )
    if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.initializer) {
      check(node.name.text, node.initializer, node, authAncestor)
    } else if (
      (ts.isPropertyDeclaration(node) || ts.isParameter(node))
      && ts.isIdentifier(node.name)
      && node.initializer
    ) {
      check(node.name.text, node.initializer, node, authAncestor)
    } else if (ts.isPropertyAssignment(node)) {
      check(propertyName(node.name), node.initializer, node, authAncestor)
    } else if (
      ts.isBinaryExpression(node)
      && node.operatorToken.kind === ts.SyntaxKind.EqualsToken
    ) {
      check(propertyName(node.left), node.right, node, authAncestor)
    }
    ts.forEachChild(node, (child) => visit(child, nestedAuth))
  }
  visit(sourceFile)
}

function composeInterpolationIsAllowed(value) {
  const match = /^\$\{([A-Z0-9_]+)(?:(-|:-|\?|:\?)([^}]+))?\}$/u.exec(value.trim())
  if (!match || !ALLOWED_ENV_NAMES.has(match[1])) return false
  return match[2] !== '-' && match[2] !== ':-' || PLACEHOLDER_PATTERN.test(match[3])
}

function envExamplePlaceholderIsAllowed(key, value) {
  const exactPlaceholder = EXACT_ENV_EXAMPLE_PLACEHOLDERS.get(key)
  if (exactPlaceholder !== undefined) return value === exactPlaceholder
  return ALLOWED_ENV_NAMES.has(key) && PLACEHOLDER_PATTERN.test(value)
}

function envExampleAssignmentIsAllowed(key, value) {
  if (EXACT_ENV_EXAMPLE_PLACEHOLDERS.has(key)) {
    return envExamplePlaceholderIsAllowed(key, value)
  }
  return envExamplePlaceholderIsAllowed(key, value)
    || (ALLOWED_ENV_NAMES.has(key) && composeInterpolationIsAllowed(value))
}

function scanEnvironmentAssignments(filePath, content, violations) {
  const lines = content.split(/\r?\n/u)
  let environmentIndent
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index]
    const indent = line.match(/^\s*/u)?.[0].length ?? 0
    if (filePath !== '.env.example') {
      const header = /^(\s*)environment\s*:\s*(?:#.*)?$/u.exec(line)
      if (header) {
        environmentIndent = header[1].length
        continue
      }
      if (
        environmentIndent !== undefined
        && line.trim()
        && !line.trimStart().startsWith('#')
        && indent <= environmentIndent
      ) environmentIndent = undefined
      if (environmentIndent === undefined && /^\s*-\s*/u.test(line)) continue
    }
    const quotedListEntry = /^\s*-\s*(["'])(.*)\1\s*$/u.exec(line)
    const assignmentLine = quotedListEntry ? quotedListEntry[2] : line
    const match = /^\s*(?:-\s*)?([A-Z][A-Z0-9_]*)\s*(?::|=)\s*(.*?)\s*$/u.exec(assignmentLine)
    if (!match || !credentialNameIsSensitive(match[1], match[2])) continue
    const key = match[1]
    let value = match[2].trim()
    if (
      value.length >= 2
      && ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'")))
    ) value = value.slice(1, -1)
    let allowed = false
    if (filePath === '.env.example') {
      allowed = envExampleAssignmentIsAllowed(key, value)
    } else if (filePath === 'docker-compose.yml' || filePath.startsWith('infra/')) {
      allowed = composeInterpolationIsAllowed(value)
    }
    if (!allowed) addViolation(violations, 'CREDENTIAL_LIKE_LITERAL', filePath, index + 1)
  }
}

function scanCredentials(filePath, content, sourceFile, violations) {
  if (!isCredentialScope(filePath)) return
  for (const pattern of CREDENTIAL_SIGNATURES) {
    const matches = content.matchAll(new RegExp(pattern.source, `${pattern.flags}g`))
    for (const match of matches) {
      const matchedLine = content.slice(0, match.index).split(/\r?\n/u).length
      const sourceLine = content.split(/\r?\n/u)[matchedLine - 1] ?? ''
      const placeholderAssignment = /^\s*([A-Z][A-Z0-9_]*)\s*=\s*(.*?)\s*$/u.exec(sourceLine)
      if (
        filePath === '.env.example'
        && placeholderAssignment
        && envExamplePlaceholderIsAllowed(placeholderAssignment[1], placeholderAssignment[2])
      ) continue
      addViolation(
        violations,
        'CREDENTIAL_SIGNATURE',
        filePath,
        matchedLine,
      )
    }
  }
  if (sourceFile) scanCredentialAst(filePath, sourceFile, violations)
  if (filePath === '.env.example' || filePath === 'docker-compose.yml' || filePath.startsWith('infra/')) {
    scanEnvironmentAssignments(filePath, content, violations)
  }
}

function sinkKind(callee) {
  const current = unwrap(callee)
  if (ts.isIdentifier(current) && current.text === 'reportProgress') return 'reportProgress'
  const method = propertyName(current)
  const receiver = propertyReceiver(current)
  const receiverSegments = nameSegments(propertyName(receiver))
  if (!method || receiverSegments.length === 0) return undefined
  const suffixIs = (...suffix) =>
    receiverSegments.length >= suffix.length
    && suffix.every((segment, index) =>
      receiverSegments[receiverSegments.length - suffix.length + index] === segment)
  if (suffixIs('console')) return 'console'
  if (
    (suffixIs('log') || suffixIs('logger'))
    && new Set(['trace', 'debug', 'info', 'warn', 'error', 'fatal', 'log', 'child']).has(method)
  ) return 'logger'
  if (
    (suffixIs('reporter') || suffixIs('error', 'reporter'))
    && new Set(['capture', 'report']).has(method)
  ) return 'reporter'
  const eventReceiver = [
    ['event'],
    ['events'],
    ['event', 'store'],
    ['events', 'store'],
    ['event', 'service'],
    ['events', 'service'],
    ['audit'],
    ['audit', 'store'],
    ['audit', 'service'],
    ['security', 'events'],
    ['security', 'event', 'store'],
    ['security', 'event', 'service'],
  ].some((suffix) => suffixIs(...suffix))
  if (
    eventReceiver
    && new Set(['append', 'record']).has(method)
  ) return 'event'
  return undefined
}

function expressionContainsSensitive(expression, aliases, depth = 0, visiting = new Set()) {
  if (!expression || depth > 12) return false
  const current = unwrap(expression)
  if (ts.isIdentifier(current)) {
    const name = normalizedName(current.text)
    if (SENSITIVE_FIELDS.has(name)) return true
    if (name.endsWith('hash') || name.endsWith('digest')) return false
    if (aliases.has(current.text) && !visiting.has(current.text)) {
      const next = new Set(visiting)
      next.add(current.text)
      return expressionContainsSensitive(aliases.get(current.text), aliases, depth + 1, next)
    }
  }
  if (ts.isPropertyAccessExpression(current) || ts.isElementAccessExpression(current)) {
    if (SENSITIVE_FIELDS.has(normalizedName(propertyName(current)))) return true
    const receiver = unwrap(current.expression)
    return (ts.isPropertyAccessExpression(receiver) || ts.isElementAccessExpression(receiver))
      && expressionContainsSensitive(receiver, aliases, depth + 1, visiting)
  }
  if (
    (ts.isPropertyAssignment(current)
      || ts.isShorthandPropertyAssignment(current)
      || ts.isMethodDeclaration(current))
    && SENSITIVE_FIELDS.has(normalizedName(propertyName(current.name)))
  ) return true
  if (
    ts.isSpreadAssignment(current)
    && SENSITIVE_FIELDS.has(normalizedName(propertyName(current.expression)))
  ) return true
  if (
    ts.isCallExpression(current)
    && SIGNING_METHODS.has(propertyName(current.expression))
  ) return true
  if (
    (ts.isStringLiteralLike(current)
      || ts.isNoSubstitutionTemplateLiteral(current)
      || ts.isTemplateExpression(current))
    && /X-Amz-(?:Credential|Signature|Security-Token)/u.test(current.getText())
  ) return true
  let found = false
  ts.forEachChild(current, (child) => {
    if (!found && expressionContainsSensitive(child, aliases, depth + 1, visiting)) found = true
  })
  return found
}

function scanSinks(filePath, sourceFile, violations) {
  if (!isRuntimeAst(filePath)) return
  const aliases = collectConstAliases(sourceFile)
  function visit(node) {
    if (ts.isCallExpression(node)) {
      const kind = sinkKind(node.expression)
      if (kind === 'console') {
        addViolation(violations, 'PRODUCTION_CONSOLE_CALL', filePath, lineOf(sourceFile, node))
      }
      if (
        kind
        && node.arguments.some((argument) => expressionContainsSensitive(argument, aliases))
      ) {
        addViolation(violations, 'SENSITIVE_SINK_ARGUMENT', filePath, lineOf(sourceFile, node))
      }
    }
    ts.forEachChild(node, visit)
  }
  visit(sourceFile)
}

function decoratorsOf(node) {
  return ts.canHaveDecorators(node) ? (ts.getDecorators(node) ?? []) : []
}

function decoratorParts(decorator) {
  const expression = unwrap(decorator.expression)
  if (ts.isCallExpression(expression)) {
    return { name: propertyName(expression.expression), args: [...expression.arguments] }
  }
  return { name: propertyName(expression), args: [] }
}

function hasExportModifier(node) {
  return node.modifiers?.some((modifier) => modifier.kind === ts.SyntaxKind.ExportKeyword) === true
}

function scanController(filePath, sourceFile, violations) {
  const classes = sourceFile.statements.filter(
    (statement) =>
      ts.isClassDeclaration(statement)
      && decoratorsOf(statement).some(
        (decorator) => decoratorParts(decorator).name === 'Controller',
      ),
  )
  for (const classNode of classes) {
    const decorators = decoratorsOf(classNode).map(decoratorParts)
    const controller = decorators.find((decorator) => decorator.name === 'Controller')
    const guards = decorators.find((decorator) => decorator.name === 'UseGuards')
    const permission = decorators.some((decorator) => decorator.name === 'requirePermission')
    const guardNames = guards?.args.map((argument) => propertyName(argument)).slice(0, 4)
    const expected = [
      'SessionAuthGuard',
      'AuthenticatedRequestContextGuard',
      'TenantGuard',
      'PermissionGuard',
    ]
    if (!controller || !guards || JSON.stringify(guardNames) !== JSON.stringify(expected)) {
      addViolation(
        violations,
        'PHASE_ONE_CONTROLLER_GUARDS',
        filePath,
        classNode.name ? lineOf(sourceFile, classNode.name) : 1,
      )
    }
    for (const member of classNode.members) {
      if (!ts.isMethodDeclaration(member)) continue
      const methodDecorators = decoratorsOf(member).map(decoratorParts)
      const isRoute = methodDecorators.some((decorator) =>
        new Set(['Get', 'Post', 'Put', 'Patch', 'Delete']).has(decorator.name))
      const hasPermission = permission
        || methodDecorators.some((decorator) => decorator.name === 'requirePermission')
      if (isRoute && !hasPermission) {
        addViolation(
          violations,
          'PHASE_ONE_ROUTE_PERMISSION',
          filePath,
          member.name ? lineOf(sourceFile, member.name) : 1,
        )
      }
    }
  }
}

function isPhaseOneController(filePath) {
  const match = /^apps\/api\/src\/([^/]+)\/.*\.controller\.ts$/u.exec(filePath)
  return Boolean(match && CONTROLLER_DIRECTORIES.includes(match[1]))
}

function scanControllerManifest(files, parsed, violations) {
  const discovered = files.filter((file) => isPhaseOneController(file.path))
  const discoveredPaths = new Set(discovered.map((file) => file.path))
  for (const expectedPath of CONTROLLER_PATHS) {
    if (!discoveredPaths.has(expectedPath)) {
      addViolation(violations, 'PHASE_ONE_CONTROLLER_MISSING', expectedPath, 1)
    }
  }
  for (const file of discovered) {
    const sourceFile = parsed.get(file.path)
    const expectedName = EXPECTED_CONTROLLER_NAMES.get(file.path)
    if (expectedName) {
      const expectedClass = sourceFile.statements.find(
        (statement) =>
          ts.isClassDeclaration(statement)
          && statement.name?.text === expectedName,
      )
      const expectedIsController = expectedClass
        && hasExportModifier(expectedClass)
        && decoratorsOf(expectedClass).some(
          (decorator) => decoratorParts(decorator).name === 'Controller',
        )
      if (!expectedIsController) {
        addViolation(violations, 'PHASE_ONE_CONTROLLER_MISSING', file.path, 1)
      }
    }
    scanController(file.path, sourceFile, violations)
  }
}

function collectPrismaRoots(sourceFile) {
  const prismaClientNames = new Set(['PrismaClient'])
  const prismaTypeNames = new Set(['TransactionClient', 'PrismaClient'])
  const typeAliases = new Set()
  const assignments = new Map()
  const roots = new Set()
  for (const statement of sourceFile.statements) {
    if (
      ts.isImportDeclaration(statement)
      && /@prisma\/client|generated\/prisma/iu.test(String(statement.moduleSpecifier.text))
    ) {
      const imports = statement.importClause?.namedBindings
      if (imports && ts.isNamedImports(imports)) {
        for (const element of imports.elements) {
          const imported = element.propertyName?.text ?? element.name.text
          if (imported === 'PrismaClient') prismaClientNames.add(element.name.text)
          if (imported === 'PrismaClient' || imported === 'TransactionClient') {
            prismaTypeNames.add(element.name.text)
          }
        }
      }
    }
    if (
      ts.isTypeAliasDeclaration(statement)
      && typeNames(statement.type).some((name) => prismaTypeNames.has(name))
    ) typeAliases.add(statement.name.text)
  }
  function isRootType(typeNode) {
    return typeNames(typeNode).some((name) => prismaTypeNames.has(name) || typeAliases.has(name))
  }
  function markName(node, name) {
    if (!ts.isIdentifier(name)) return
    roots.add(name.text)
    if (ts.isPropertyDeclaration(node)) roots.add(`this.${name.text}`)
  }
  function collect(node) {
    if (
      (ts.isParameter(node) || ts.isVariableDeclaration(node) || ts.isPropertyDeclaration(node))
      && ts.isIdentifier(node.name)
    ) {
      if (isRootType(node.type)) markName(node, node.name)
      if (node.initializer) assignments.set(node.name.text, node.initializer)
      const initializer = unwrap(node.initializer)
      if (
        initializer
        && ((ts.isNewExpression(initializer) && prismaClientNames.has(propertyName(initializer.expression)))
          || (ts.isCallExpression(initializer)
            && propertyName(initializer.expression) === 'getPrismaClient'))
      ) markName(node, node.name)
    }
    if (
      ts.isBinaryExpression(node)
      && node.operatorToken.kind === ts.SyntaxKind.EqualsToken
    ) {
      const key = expressionKey(node.left)
      if (key) assignments.set(key, node.right)
    }
    if (
      ts.isCallExpression(node)
      && propertyName(node.expression) === 'withTenantTransaction'
    ) {
      for (const argument of node.arguments) {
        const callback = unwrap(argument)
        if (ts.isArrowFunction(callback) || ts.isFunctionExpression(callback)) {
          for (const parameter of callback.parameters) markName(parameter, parameter.name)
        }
      }
    }
    ts.forEachChild(node, collect)
  }
  collect(sourceFile)
  let changed = true
  while (changed) {
    changed = false
    for (const [target, expression] of assignments) {
      const source = expressionKey(expression)
      if (source && roots.has(source) && !roots.has(target)) {
        roots.add(target)
        changed = true
      }
    }
  }
  return roots
}

function resolveDelegate(expression, aliases, prismaRoots, depth = 0, visiting = new Set()) {
  if (!expression || depth > 12) return undefined
  const current = unwrap(expression)
  if (ts.isIdentifier(current)) {
    if (aliases.has(current.text) && !visiting.has(current.text)) {
      const next = new Set(visiting)
      next.add(current.text)
      return resolveDelegate(aliases.get(current.text), aliases, prismaRoots, depth + 1, next)
    }
  }
  const name = propertyName(current)
  if (
    IMMUTABLE_DELEGATES.has(name)
    && prismaRoots.has(expressionKey(propertyReceiver(current)))
  ) return name
  return undefined
}

function stripSqlComments(sql) {
  const output = [...sql]
  let state = 'normal'
  let blockDepth = 0
  let dollarTag = ''
  for (let index = 0; index < sql.length; index += 1) {
    const character = sql[index]
    const next = sql[index + 1]
    if (state === 'line-comment') {
      if (character === '\n' || character === '\r') state = 'normal'
      else output[index] = ' '
      continue
    }
    if (state === 'block-comment') {
      if (character === '/' && next === '*') {
        output[index] = output[index + 1] = ' '
        blockDepth += 1
        index += 1
      } else if (character === '*' && next === '/') {
        output[index] = output[index + 1] = ' '
        blockDepth -= 1
        index += 1
        if (blockDepth === 0) state = 'normal'
      } else if (character !== '\n' && character !== '\r') output[index] = ' '
      continue
    }
    if (state === 'single') {
      if (character === "'" && next === "'") index += 1
      else if (character === "'") state = 'normal'
      continue
    }
    if (state === 'double') {
      if (character === '"' && next === '"') index += 1
      else if (character === '"') state = 'normal'
      continue
    }
    if (state === 'dollar') {
      if (sql.startsWith(dollarTag, index)) {
        index += dollarTag.length - 1
        state = 'normal'
      }
      continue
    }
    if (character === '-' && next === '-') {
      output[index] = output[index + 1] = ' '
      index += 1
      state = 'line-comment'
    } else if (character === '/' && next === '*') {
      output[index] = output[index + 1] = ' '
      index += 1
      blockDepth = 1
      state = 'block-comment'
    } else if (character === "'") {
      state = 'single'
    } else if (character === '"') {
      state = 'double'
    } else if (character === '$') {
      const tag = /^\$[A-Za-z_][A-Za-z0-9_]*\$|^\$\$/u.exec(sql.slice(index))?.[0]
      if (tag) {
        dollarTag = tag
        index += tag.length - 1
        state = 'dollar'
      }
    }
  }
  return output.join('')
}

function stripPlpgsqlBodyComments(body) {
  const output = [...body]
  let state = 'normal'
  let blockDepth = 0
  for (let index = 0; index < body.length; index += 1) {
    const character = body[index]
    const next = body[index + 1]
    if (state === 'line-comment') {
      if (character === '\n' || character === '\r') state = 'normal'
      else output[index] = ' '
    } else if (state === 'block-comment') {
      if (character === '/' && next === '*') {
        output[index] = output[index + 1] = ' '
        blockDepth += 1
        index += 1
      } else if (character === '*' && next === '/') {
        output[index] = output[index + 1] = ' '
        blockDepth -= 1
        index += 1
        if (blockDepth === 0) state = 'normal'
      } else if (character !== '\n' && character !== '\r') output[index] = ' '
    } else if (state === 'single') {
      if (character === "'" && next === "'") index += 1
      else if (character === "'") state = 'normal'
    } else if (state === 'double') {
      if (character === '"' && next === '"') index += 1
      else if (character === '"') state = 'normal'
    } else if (character === '-' && next === '-') {
      output[index] = output[index + 1] = ' '
      index += 1
      state = 'line-comment'
    } else if (character === '/' && next === '*') {
      output[index] = output[index + 1] = ' '
      index += 1
      blockDepth = 1
      state = 'block-comment'
    } else if (character === "'") state = 'single'
    else if (character === '"') state = 'double'
  }
  return output.join('')
}

function stripTriggerProofComments(sql) {
  const cleaned = stripSqlComments(sql)
  let result = ''
  let cursor = 0
  while (cursor < cleaned.length) {
    const opening = /\$[A-Za-z_][A-Za-z0-9_]*\$|\$\$/u.exec(cleaned.slice(cursor))
    if (!opening) return result + cleaned.slice(cursor)
    const openingIndex = cursor + opening.index
    const bodyStart = openingIndex + opening[0].length
    const bodyEnd = cleaned.indexOf(opening[0], bodyStart)
    if (bodyEnd < 0) return result + cleaned.slice(cursor)
    result += cleaned.slice(cursor, bodyStart)
    result += stripPlpgsqlBodyComments(cleaned.slice(bodyStart, bodyEnd))
    result += opening[0]
    cursor = bodyEnd + opening[0].length
  }
  return result
}

function immutableSqlMutationIndex(sql) {
  const cleaned = stripSqlComments(sql)
  let earliest = -1
  for (const table of IMMUTABLE_TABLES) {
    const escaped = table.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&')
    const match = new RegExp(
      `\\b(?:UPDATE\\s+|DELETE\\s+FROM\\s+|TRUNCATE\\s+(?:TABLE\\s+)?)"?${escaped}"?\\b`,
      'iu',
    ).exec(cleaned)
    if (match && (earliest < 0 || match.index < earliest)) earliest = match.index
  }
  return earliest
}

function sqlMutatesImmutable(sql) {
  return immutableSqlMutationIndex(sql) >= 0
}

function splitSqlStatements(sql) {
  const statements = []
  let start = 0
  let state = 'normal'
  let dollarTag = ''
  for (let index = 0; index < sql.length; index += 1) {
    const character = sql[index]
    const next = sql[index + 1]
    if (state === 'single') {
      if (character === "'" && next === "'") index += 1
      else if (character === "'") state = 'normal'
    } else if (state === 'double') {
      if (character === '"' && next === '"') index += 1
      else if (character === '"') state = 'normal'
    } else if (state === 'dollar') {
      if (sql.startsWith(dollarTag, index)) {
        index += dollarTag.length - 1
        state = 'normal'
      }
    } else if (character === "'") state = 'single'
    else if (character === '"') state = 'double'
    else if (character === '$') {
      const tag = /^\$[A-Za-z_][A-Za-z0-9_]*\$|^\$\$/u.exec(sql.slice(index))?.[0]
      if (tag) {
        dollarTag = tag
        index += tag.length - 1
        state = 'dollar'
      }
    } else if (character === ';') {
      statements.push(sql.slice(start, index + 1))
      start = index + 1
    }
  }
  if (sql.slice(start).trim()) statements.push(sql.slice(start))
  return statements
}

function rawSqlLiteral(node) {
  const parent = node.parent
  if (ts.isCallExpression(parent) && parent.arguments.includes(node)) {
    const callee = propertyName(parent.expression) ?? ''
    if (/\$(?:execute|query)Raw(?:Unsafe)?$/u.test(callee)) return staticTemplateText(node)
  }
  if (ts.isTaggedTemplateExpression(parent) && parent.template === node) {
    const tag = propertyName(parent.tag) ?? ''
    if (/\$(?:execute|query)Raw$/u.test(tag)) return staticTemplateText(node)
  }
  return undefined
}

function scanImmutableAst(filePath, sourceFile, violations) {
  if (!isRuntimeAst(filePath)) return
  const aliases = collectConstAliases(sourceFile)
  const prismaRoots = collectPrismaRoots(sourceFile)
  function visit(node) {
    if (ts.isCallExpression(node)) {
      const method = propertyName(node.expression)
      const receiver = propertyReceiver(node.expression)
      if (MUTATING_METHODS.has(method) && resolveDelegate(receiver, aliases, prismaRoots)) {
        addViolation(violations, 'IMMUTABLE_HISTORY_MUTATION', filePath, lineOf(sourceFile, node))
      }
    }
    if (
      ts.isStringLiteralLike(node)
      || ts.isNoSubstitutionTemplateLiteral(node)
      || ts.isTemplateExpression(node)
    ) {
      const sql = rawSqlLiteral(node)
      if (sql !== undefined && sqlMutatesImmutable(sql)) {
        addViolation(violations, 'IMMUTABLE_HISTORY_SQL', filePath, lineOf(sourceFile, node))
      }
    }
    ts.forEachChild(node, visit)
  }
  visit(sourceFile)
}

function scanImmutableSchema(files, violations) {
  const schemaPath = 'packages/database/prisma/schema.prisma'
  const schema = files.find((file) => file.path === schemaPath)
  if (!schema) {
    addViolation(violations, 'IMMUTABLE_SCHEMA_MISSING', schemaPath, 1)
  } else {
    for (const [model, table] of IMMUTABLE_MODELS) {
      const block = new RegExp(`\\bmodel\\s+${model}\\s*\\{[\\s\\S]*?\\}`, 'u').exec(schema.content)?.[0]
      if (!block || !new RegExp(`@@map\\(["']${table}["']\\)`, 'u').test(block)) {
        addViolation(violations, 'IMMUTABLE_SCHEMA_MISSING', schemaPath, 1)
      }
    }
  }
  const triggerPath = 'packages/database/prisma/migrations/20260722110000_phase_one_domain/migration.sql'
  const trigger = files.find((file) => file.path === triggerPath)
  if (!trigger || !hasImmutableTriggerStructure(trigger.content)) {
    addViolation(violations, 'IMMUTABLE_TRIGGER_MISSING', triggerPath, 1)
  }
  const triggerState = new Map(IMMUTABLE_TABLES.map((table) => [table, true]))
  let functionRejects = true
  const laterMigrations = files
    .filter((file) =>
      file.path.includes('/prisma/migrations/')
      && file.path.endsWith('/migration.sql')
      && file.path > triggerPath)
    .sort((left, right) => left.path.localeCompare(right.path))
  for (const file of laterMigrations) {
    const cleaned = stripSqlComments(file.content)
    for (const statement of splitSqlStatements(cleaned)) {
      if (/\bDROP\s+FUNCTION\b[\s\S]*\breject_immutable_row_change\b/iu.test(statement)) {
        functionRejects = false
      }
      if (/\bCREATE\s+(?:OR\s+REPLACE\s+)?FUNCTION\s+app_private\.reject_immutable_row_change\b/iu.test(statement)) {
        functionRejects = functionStatementRejects(statement)
      }
      for (const table of IMMUTABLE_TABLES) {
        const escaped = table.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&')
        if (
          new RegExp(`\\bDROP\\s+TRIGGER\\b[\\s\\S]*?\\bON\\s+"?${escaped}"?\\b`, 'iu').test(statement)
          || new RegExp(`\\bALTER\\s+TABLE\\s+"?${escaped}"?[\\s\\S]*?\\bDISABLE\\s+TRIGGER\\b`, 'iu').test(statement)
        ) triggerState.set(table, false)
        if (statementCreatesImmutableTrigger(statement, table)) triggerState.set(table, true)
      }
    }
    if (!functionRejects || [...triggerState.values()].some((active) => !active)) {
      addViolation(violations, 'IMMUTABLE_TRIGGER_REMOVED', file.path, 1)
    }
  }
}

function functionStatementRejects(statement) {
  return /\bCREATE\s+(?:OR\s+REPLACE\s+)?FUNCTION\s+app_private\.reject_immutable_row_change\s*\([^)]*\)\s+RETURNS\s+trigger\b/iu.test(statement)
    && (/\bRAISE\s+(?:EXCEPTION|SQLSTATE)\b/iu.test(statement)
      || /\bRETURN\s+NULL\s*;/iu.test(statement))
}

function statementCreatesImmutableTrigger(statement, table) {
  const escaped = table.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&')
  return new RegExp(
    `\\bCREATE\\s+TRIGGER\\b[\\s\\S]*?\\bBEFORE\\s+UPDATE\\s+OR\\s+DELETE\\s+ON\\s+"?${escaped}"?[\\s\\S]*?\\bEXECUTE\\s+FUNCTION\\s+app_private\\.reject_immutable_row_change\\s*\\(`,
    'iu',
  ).test(statement)
}

function hasImmutableTriggerStructure(content) {
  const cleaned = stripTriggerProofComments(content)
  const statements = splitSqlStatements(cleaned)
  const hasFunction = statements.some(functionStatementRejects)
  if (!hasFunction) return false

  const explicit = IMMUTABLE_TABLES.every((table) =>
    statements.some((statement) => statementCreatesImmutableTrigger(statement, table)))
  if (explicit) return true

  for (const statement of statements) {
    if (!/^\s*DO\b/iu.test(statement)) continue
    const loopPattern = /\bFOREACH\s+([A-Za-z_][A-Za-z0-9_]*)\s+IN\s+ARRAY\s+ARRAY\s*\[([\s\S]*?)\]\s+LOOP([\s\S]*?)\bEND\s+LOOP\b/giu
    for (const match of statement.matchAll(loopPattern)) {
      const [, variable, tableList, loopBody] = match
      if (IMMUTABLE_TABLES.some((table) => !new RegExp(`['"]${table}['"]`, 'u').test(tableList))) continue
      const triggerTemplate = /\bCREATE\s+TRIGGER\b[\s\S]*?\bBEFORE\s+UPDATE\s+OR\s+DELETE\s+ON\s+%I\b[\s\S]*?\bFOR\s+EACH\s+ROW\s+EXECUTE\s+FUNCTION\s+app_private\.reject_immutable_row_change\s*\(\s*\)/iu.test(loopBody)
      const withoutStrings = loopBody.replace(/'(?:''|[^'])*'/gu, '')
      const variableFeedsFormat = new RegExp(`\\b${variable}\\b`, 'u').test(withoutStrings)
      if (triggerTemplate && variableFeedsFormat) return true
    }
  }
  return false
}

function scanSqlFiles(files, violations) {
  for (const file of files) {
    if (!file.path.endsWith('.sql') || isTestPath(file.path)) continue
    const mutationIndex = immutableSqlMutationIndex(file.content)
    if (mutationIndex >= 0) {
      addViolation(
        violations,
        'IMMUTABLE_HISTORY_SQL',
        file.path,
        file.content.slice(0, mutationIndex).split(/\r?\n/u).length,
      )
    }
  }
}

function normalizedFiles(files) {
  const values = files instanceof Map
    ? [...files].map(([filePath, content]) => ({ path: filePath, content }))
    : [...files]
  return values.map((file) => ({ path: normalizePath(file.path), content: String(file.content) }))
}

export function scanSecuritySnapshot({ files, changedWebFiles = [] }) {
  const normalized = normalizedFiles(files)
  const violations = []
  const parsed = new Map()
  for (const file of normalized) {
    if (isAstPath(file.path)) parsed.set(file.path, parseSource(file.path, file.content))
  }
  scanQueueDispatcherPresence(normalized, violations)
  for (const file of normalized) {
    const sourceFile = parsed.get(file.path)
    if (sourceFile) {
      scanQueueCalls(file.path, sourceFile, violations)
      scanSinks(file.path, sourceFile, violations)
      scanImmutableAst(file.path, sourceFile, violations)
    }
    scanCredentials(file.path, file.content, sourceFile, violations)
  }
  scanControllerManifest(normalized, parsed, violations)
  scanImmutableSchema(normalized, violations)
  scanSqlFiles(normalized, violations)
  for (const changedPath of changedWebFiles) {
    const normalizedPath = normalizePath(changedPath)
    if (normalizedPath.startsWith('apps/web/src/')) {
      addViolation(violations, 'WEB_SOURCE_CHANGE', normalizedPath, 1)
    }
  }
  const unique = new Map()
  for (const violation of violations) {
    const key = `${violation.rule}\0${violation.path}\0${violation.line}`
    unique.set(key, violation)
  }
  return [...unique.values()].sort((left, right) =>
    left.path.localeCompare(right.path)
    || left.line - right.line
    || left.rule.localeCompare(right.rule))
}

export function formatSecurityViolations(violations) {
  return violations
    .map((violation) =>
      `[phase-one-security] ${/^[A-Z0-9_]+$/u.test(violation.rule) ? violation.rule : 'SECURITY_VIOLATION'} ${safeDiagnosticPath(violation.path)}:${Number.isInteger(violation.line) ? violation.line : 1}`)
    .join('\n')
}

function gitRead(args, cwd, setupLabel) {
  try {
    return execFileSync('git', args, {
      cwd,
      encoding: 'utf8',
      maxBuffer: 32 * 1024 * 1024,
      stdio: ['ignore', 'pipe', 'ignore'],
    })
  } catch {
    throw new Error(setupLabel)
  }
}

const LEGACY_PHASE_ONE_BASE_REF = 'feat/phase-0-core-foundation'

function gitRefExists(ref, cwd) {
  try {
    execFileSync('git', ['rev-parse', '--verify', '--quiet', `${ref}^{commit}`], {
      cwd,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    })
    return true
  } catch {
    return false
  }
}

// Base ref resolution order: an explicit PHASE_ONE_BASE_REF is used as-is;
// otherwise use the fork point of the current branch with the repository
// trunk (origin/main, then main), and only then try the legacy default branch.
// A stale local legacy branch must not make already-landed Web changes look
// new on every modern branch. Falling back to a full-history scan is not an option:
// WEB_SOURCE_CHANGE gates the frozen Web source tree, so an over-wide base
// flags every file. When nothing resolves, fail closed.
export function resolvePhaseOneBaseRef(cwd = process.cwd(), envBaseRef = process.env.PHASE_ONE_BASE_REF) {
  if (envBaseRef) return envBaseRef
  for (const trunk of ['origin/main', 'main']) {
    try {
      const forkPoint = execFileSync('git', ['merge-base', 'HEAD', trunk], {
        cwd,
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'ignore'],
      }).trim()
      if (forkPoint) return forkPoint
    } catch {
      // trunk ref unavailable; try the next candidate
    }
  }
  if (gitRefExists(LEGACY_PHASE_ONE_BASE_REF, cwd)) return LEGACY_PHASE_ONE_BASE_REF
  throw new Error('SECURITY_BASE_REF_INVALID')
}

export function changedPhaseOneWebFiles(baseRef, cwd = process.cwd()) {
  gitRead(['rev-parse', '--verify', '--quiet', `${baseRef}^{commit}`], cwd, 'SECURITY_BASE_REF_INVALID')
  const changed = gitRead(
    ['diff', '--name-only', '-z', '--diff-filter=ACDMRTUXB', baseRef, '--', 'apps/web/src'],
    cwd,
    'SECURITY_WEB_DIFF_FAILED',
  )
  const untracked = gitRead(
    ['ls-files', '-z', '--others', '--exclude-standard', '--', 'apps/web/src'],
    cwd,
    'SECURITY_WEB_DIFF_FAILED',
  )
  return [...new Set(`${changed}${untracked}`.split('\0').filter(Boolean).map(normalizePath))]
}

function assertSafeTrackedPath(cwdReal, cwd, filePath) {
  const normalized = normalizePath(filePath)
  if (
    normalized.startsWith('/')
    || normalized.split('/').includes('..')
    || normalized.includes('\0')
  ) throw new Error('SECURITY_TRACKED_PATH_INVALID')
  const absolute = path.resolve(cwd, ...normalized.split('/'))
  const relative = path.relative(cwdReal, realpathSync(path.dirname(absolute)))
  if (relative.startsWith('..') || path.isAbsolute(relative)) {
    throw new Error('SECURITY_TRACKED_PATH_INVALID')
  }
  return { normalized, absolute }
}

export function trackedSecurityFiles(cwd = process.cwd()) {
  const cwdReal = realpathSync(cwd)
  const output = gitRead(
    ['ls-files', '-z', '--cached', '--stage'],
    cwd,
    'SECURITY_TRACKED_FILES_FAILED',
  )
  const files = []
  for (const record of output.split('\0').filter(Boolean)) {
    const trackedEntry = /^(\d{6}) [0-9a-f]+ \d+\t([\s\S]+)$/u.exec(record)
    if (!trackedEntry) throw new Error('SECURITY_TRACKED_FILES_FAILED')
    const [, trackedMode, rawPath] = trackedEntry
    const normalized = normalizePath(rawPath)
    if (!isMandatorySecurityPath(normalized)) continue
    if (trackedMode === '120000') throw new Error('SECURITY_TRACKED_SYMLINK')
    const { absolute } = assertSafeTrackedPath(cwdReal, cwd, normalized)
    const stat = lstatSync(absolute)
    if (stat.isSymbolicLink()) throw new Error('SECURITY_TRACKED_SYMLINK')
    const resolved = realpathSync(absolute)
    const relative = path.relative(cwdReal, resolved)
    if (relative.startsWith('..') || path.isAbsolute(relative)) {
      throw new Error('SECURITY_TRACKED_PATH_INVALID')
    }
    if (stat.size > MAX_TEXT_BYTES) throw new Error('SECURITY_FILE_TOO_LARGE')
    const content = readFileSync(absolute)
    if (content.includes(0)) throw new Error('SECURITY_BINARY_FILE')
    files.push({ path: normalized, content: content.toString('utf8') })
  }
  return files
}

class SecurityVerificationError extends Error {
  constructor(violations) {
    super('SECURITY_VIOLATIONS_FOUND')
    this.violations = violations
  }
}

export async function verifyPhaseOneSecurity({
  cwd = process.cwd(),
  baseRef,
} = {}) {
  const resolvedBaseRef = baseRef ?? resolvePhaseOneBaseRef(cwd)
  const files = trackedSecurityFiles(cwd)
  const changedWebFiles = changedPhaseOneWebFiles(resolvedBaseRef, cwd)
  const violations = scanSecuritySnapshot({ files, changedWebFiles })
  if (violations.length > 0) throw new SecurityVerificationError(violations)
  return {
    fileCount: files.length,
    webChangeCount: changedWebFiles.length,
    violationCount: 0,
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const result = await verifyPhaseOneSecurity()
    process.stdout.write(
      `[phase-one-security] checked ${result.fileCount} tracked files and ${result.webChangeCount} Web changes\n`,
    )
  } catch (error) {
    if (error instanceof SecurityVerificationError) {
      process.stderr.write(`${formatSecurityViolations(error.violations)}\n`)
      process.stderr.write(`[phase-one-security] ${error.violations.length} violation(s)\n`)
    } else {
      const label = error instanceof Error && /^SECURITY_[A-Z0-9_]+$/u.test(error.message)
        ? error.message
        : 'SECURITY_VERIFICATION_FAILED'
      process.stderr.write(`[phase-one-security] ${label}\n`)
    }
    process.exitCode = 1
  }
}
