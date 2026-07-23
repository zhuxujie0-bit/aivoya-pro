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
]
const CONTROLLER_DIRECTORIES = ['uploads', 'products', 'knowledge', 'assets', 'content-generation']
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
  'AIVOYA_BOOTSTRAP_PASSWORD',
  'AIVOYA_MIGRATOR_PASSWORD',
  'AIVOYA_APP_PASSWORD',
  'AIVOYA_WORKER_PASSWORD',
  'DATABASE_BOOTSTRAP_URL',
  'DATABASE_DIRECT_URL',
  'DATABASE_URL',
  'DEV_SEED_PASSWORD',
  'LLM_API_KEY',
  'MINIO_ROOT_PASSWORD',
  'MINIO_ROOT_USER',
  'S3_ACCESS_KEY_ID',
  'S3_SECRET_ACCESS_KEY',
])
const PLACEHOLDER_PATTERN = /(?:change|example|local|dev|test|dummy|invalid|replace|your)/iu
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

function receiverEndsInQueue(expression) {
  const name = propertyName(expression)
  return typeof name === 'string' && /queue$/iu.test(name)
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

function scanQueueCalls(filePath, sourceFile, violations) {
  if (!filePath.startsWith('apps/api/src/') && !filePath.startsWith('apps/worker/src/')) return
  const dispatcher = filePath === 'apps/worker/src/outbox/outbox-dispatcher.ts'
  const recovery = filePath === 'apps/worker/src/recovery/product-parse-recovery.integration.test.ts'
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
    if (ts.isCallExpression(node)) {
      const callee = unwrap(node.expression)
      const method = propertyName(callee)
      const receiver = propertyReceiver(callee)
      if (method === 'add' && receiver && receiverEndsInQueue(receiver)) {
        if (dispatcher && isExactThisQueue(receiver)) dispatcherAllowedCount += 1
        else if (recovery && isRecoveryFixtureQueue(receiver)) recoveryAllowedCount += 1
        else report(node)
      }
    }
    if (
      filePath.startsWith('apps/api/src/')
      && ts.isVariableDeclaration(node)
      && ts.isObjectBindingPattern(node.name)
      && node.initializer
      && receiverEndsInQueue(node.initializer)
      && node.name.elements.some((element) => propertyName(element.propertyName ?? element.name) === 'add')
    ) {
      report(node)
    }
    if (
      filePath.startsWith('apps/api/src/')
      && ts.isVariableDeclaration(node)
      && ts.isIdentifier(node.name)
      && node.name.text === 'add'
      && node.initializer
      && propertyName(node.initializer) === 'add'
      && receiverEndsInQueue(propertyReceiver(node.initializer))
    ) {
      report(node)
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

function credentialNameIsSensitive(name, value) {
  const normalized = normalizedName(name)
  if (normalized.endsWith('hash') || normalized.endsWith('digest')) return false
  if (normalized === 'token' || normalized.endsWith('token')) {
    return typeof value === 'string' && value.length >= 16 && /[A-Za-z0-9]/u.test(value)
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
  function check(name, initializer, node) {
    const value = literalText(initializer)
    if (value !== undefined && credentialNameIsSensitive(name, value)) {
      addViolation(violations, 'CREDENTIAL_LIKE_LITERAL', filePath, lineOf(sourceFile, node))
    }
  }
  function visit(node) {
    if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.initializer) {
      check(node.name.text, node.initializer, node)
    } else if (
      (ts.isPropertyDeclaration(node) || ts.isParameter(node))
      && ts.isIdentifier(node.name)
      && node.initializer
    ) {
      check(node.name.text, node.initializer, node)
    } else if (ts.isPropertyAssignment(node)) {
      check(propertyName(node.name), node.initializer, node)
    } else if (
      ts.isBinaryExpression(node)
      && node.operatorToken.kind === ts.SyntaxKind.EqualsToken
    ) {
      check(propertyName(node.left), node.right, node)
    }
    ts.forEachChild(node, visit)
  }
  visit(sourceFile)
}

function composeInterpolationIsAllowed(value) {
  const match = /^\$\{([A-Z0-9_]+)(?::-([^}]+))?\}$/u.exec(value.trim())
  if (!match || !ALLOWED_ENV_NAMES.has(match[1])) return false
  return match[2] === undefined || PLACEHOLDER_PATTERN.test(match[2])
}

function scanEnvironmentAssignments(filePath, content, violations) {
  const lines = content.split(/\r?\n/u)
  for (let index = 0; index < lines.length; index += 1) {
    const match = /^\s*([A-Z][A-Z0-9_]*)\s*(?::|=)\s*["']?([^"'#]*?)["']?\s*$/u.exec(lines[index])
    if (!match || !credentialNameIsSensitive(match[1], match[2])) continue
    const key = match[1]
    const value = match[2].trim()
    let allowed = false
    if (filePath === '.env.example') {
      allowed = ALLOWED_ENV_NAMES.has(key)
        && (PLACEHOLDER_PATTERN.test(value) || composeInterpolationIsAllowed(value))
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
        && ALLOWED_ENV_NAMES.has(placeholderAssignment[1])
        && PLACEHOLDER_PATTERN.test(placeholderAssignment[2])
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
  const receiverName = normalizedName(propertyName(receiver))
  if (!method || !receiverName) return undefined
  if (receiverName === 'console') return 'console'
  if (
    (receiverName === 'log' || receiverName === 'logger' || receiverName.endsWith('logger'))
    && new Set(['trace', 'debug', 'info', 'warn', 'error', 'fatal', 'log', 'child']).has(method)
  ) return 'logger'
  if (
    (receiverName === 'reporter' || receiverName.endsWith('reporter'))
    && new Set(['capture', 'report']).has(method)
  ) return 'reporter'
  if (
    new Set(['events', 'eventstore', 'audit', 'auditservice', 'securityevents']).has(receiverName)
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
    (statement) => ts.isClassDeclaration(statement) && hasExportModifier(statement),
  )
  if (classes.length === 0) {
    addViolation(violations, 'PHASE_ONE_CONTROLLER_GUARDS', filePath, 1)
    return
  }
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
  for (const file of discovered) scanController(file.path, parsed.get(file.path), violations)
}

function resolveDelegate(expression, aliases, depth = 0, visiting = new Set()) {
  if (!expression || depth > 12) return undefined
  const current = unwrap(expression)
  if (ts.isIdentifier(current)) {
    if (IMMUTABLE_DELEGATES.has(current.text)) return current.text
    if (aliases.has(current.text) && !visiting.has(current.text)) {
      const next = new Set(visiting)
      next.add(current.text)
      return resolveDelegate(aliases.get(current.text), aliases, depth + 1, next)
    }
  }
  const name = propertyName(current)
  if (IMMUTABLE_DELEGATES.has(name)) return name
  return undefined
}

function stripSqlComments(sql) {
  return sql.replace(/--[^\n\r]*/gu, '').replace(/\/\*[\s\S]*?\*\//gu, '')
}

function sqlMutatesImmutable(sql) {
  const cleaned = stripSqlComments(sql)
  return IMMUTABLE_TABLES.some((table) => {
    const escaped = table.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&')
    return new RegExp(
      `\\b(?:UPDATE\\s+|DELETE\\s+FROM\\s+|TRUNCATE\\s+(?:TABLE\\s+)?)"?${escaped}"?\\b`,
      'iu',
    ).test(cleaned)
  })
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
  function visit(node) {
    if (ts.isCallExpression(node)) {
      const method = propertyName(node.expression)
      const receiver = propertyReceiver(node.expression)
      if (MUTATING_METHODS.has(method) && resolveDelegate(receiver, aliases)) {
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
  if (
    !trigger
    || !trigger.content.includes('app_private.reject_immutable_row_change')
    || !/BEFORE\s+UPDATE\s+OR\s+DELETE/iu.test(trigger.content)
    || IMMUTABLE_TABLES.some((table) => !trigger.content.includes(table))
  ) {
    addViolation(violations, 'IMMUTABLE_TRIGGER_MISSING', triggerPath, 1)
  }
  for (const file of files) {
    if (
      file.path.includes('/prisma/migrations/')
      && file.path.endsWith('/migration.sql')
      && file.path !== triggerPath
    ) {
      const cleaned = stripSqlComments(file.content)
      const removesFunction = /\b(?:DROP\s+FUNCTION|CREATE\s+OR\s+REPLACE\s+FUNCTION)\b[\s\S]{0,160}reject_immutable_row_change/iu.test(cleaned)
      const removesTrigger = /\bDROP\s+TRIGGER\b[\s\S]{0,240}(?:knowledge_versions|knowledge_evidence|brand_profile_versions|content_asset_versions|generation_inputs)/iu.test(cleaned)
      if (removesFunction || removesTrigger) {
        addViolation(violations, 'IMMUTABLE_TRIGGER_REMOVED', file.path, 1)
      }
    }
  }
}

function scanSqlFiles(files, violations) {
  for (const file of files) {
    if (!file.path.endsWith('.sql') || isTestPath(file.path)) continue
    if (sqlMutatesImmutable(file.content)) {
      addViolation(violations, 'IMMUTABLE_HISTORY_SQL', file.path, 1)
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
  baseRef = process.env.PHASE_ONE_BASE_REF ?? 'feat/phase-0-core-foundation',
} = {}) {
  const files = trackedSecurityFiles(cwd)
  const changedWebFiles = changedPhaseOneWebFiles(baseRef, cwd)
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
