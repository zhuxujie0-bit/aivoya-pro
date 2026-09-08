import { readdir, readFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'

const HAN = /\p{Script=Han}/u
const INTERFACE_DIRECTORIES = [
  'apps/web/src/pages/',
  'apps/web/src/components/layout/',
  'apps/web/src/components/pages/',
  'apps/web/src/components/shared/',
]

const args = process.argv.slice(2)
if (args.length && (args.length !== 2 || args[0] !== '--root' || !args[1])) {
  process.stderr.write('Usage: node scripts/check-interface-copy.mjs [--root <repository>]\n')
  process.exit(2)
}
const repositoryRoot = args.length
  ? path.resolve(args[1])
  : path.dirname(fileURLToPath(new URL('../package.json', import.meta.url)))
const violations = []
const keys = new Map()
const files = await collectSources(path.join(repositoryRoot, 'apps/web/src'))
const sources = await Promise.all(files.sort().map(async (filename) => ({
  relativePath: path.relative(repositoryRoot, filename).split(path.sep).join('/'),
  sourceFile: ts.createSourceFile(filename, await readFile(filename, 'utf8'), ts.ScriptTarget.Latest, true,
    filename.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS),
})))

for (const { relativePath, sourceFile } of sources) {
  if (relativePath.startsWith('apps/web/src/i18n/catalogs/')) inspectCatalog(sourceFile, relativePath)
}
for (const { relativePath, sourceFile } of sources) {
  const isInterface = relativePath.endsWith('.tsx') && INTERFACE_DIRECTORIES.some((directory) => relativePath.startsWith(directory))
  inspectSource(sourceFile, relativePath, isInterface)
}

for (const violation of violations) process.stderr.write(`${violation}\n`)
if (violations.length) {
  process.exitCode = 1
} else {
  process.stdout.write(`Interface copy check passed. ${keys.size} bilingual keys checked.\n`)
}

async function collectSources(directory) {
  let entries
  try {
    entries = await readdir(directory, { withFileTypes: true })
  } catch (error) {
    if (error?.code === 'ENOENT') return []
    throw error
  }
  const nested = await Promise.all(entries.map((entry) => {
    const filename = path.join(directory, entry.name)
    if (entry.isDirectory()) return collectSources(filename)
    return entry.isFile() && /\.tsx?$/.test(entry.name) && !/\.(?:test|spec)\.tsx?$/.test(entry.name) ? [filename] : []
  }))
  return nested.flat()
}

function report(sourceFile, relativePath, node, message) {
  const position = sourceFile.getLineAndCharacterOfPosition((node ?? sourceFile).getStart(sourceFile))
  violations.push(`${relativePath}:${position.line + 1}:${position.character + 1} ${message}`)
}

function inspectSource(sourceFile, relativePath, isInterface) {
  function visit(node) {
    if (isInterface && (ts.isJsxText(node) || isTextLiteral(node)) && !isPreserved(node) && HAN.test(node.text)) {
      report(sourceFile, relativePath, node, `untranslated Han interface copy: ${JSON.stringify(node.text.replace(/\s+/g, ' ').trim())}`)
    }
    if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === 't'
      && node.arguments[0] && ts.isStringLiteralLike(node.arguments[0]) && !keys.has(node.arguments[0].text)) {
      report(sourceFile, relativePath, node, `missing translation key ${node.arguments[0].text}`)
    }
    ts.forEachChild(node, visit)
  }
  visit(sourceFile)
}

function isTextLiteral(node) {
  return ts.isStringLiteralLike(node) || ts.isTemplateHead(node) || ts.isTemplateMiddle(node) || ts.isTemplateTail(node)
}

function isPreserved(node) {
  // Types/import paths never render. originalText explicitly identifies source
  // content; walking its first argument also supports interpolated templates.
  for (let current = node; current; current = current.parent) {
    if (ts.isTypeNode(current) || ts.isImportDeclaration(current) || ts.isExportDeclaration(current)) return true
    const parent = current.parent
    if (parent && ts.isCallExpression(parent) && parent.arguments[0] === current
      && ts.isIdentifier(parent.expression) && parent.expression.text === 'originalText') return true
  }
  return false
}

function inspectCatalog(sourceFile, relativePath) {
  const exported = sourceFile.statements.find(ts.isExportAssignment)?.expression
  const catalog = exported && ts.isCallExpression(exported) && ts.isIdentifier(exported.expression)
    && exported.expression.text === 'defineMessages' ? exported.arguments[0] : undefined
  const locales = properties(catalog, 'catalog', sourceFile, relativePath)
  const zh = properties(locales.get('zh'), 'zh catalog', sourceFile, relativePath)
  const en = properties(locales.get('en'), 'en catalog', sourceFile, relativePath)
  const namespace = `${path.basename(relativePath, '.ts')}.`
  for (const key of new Set([...zh.keys(), ...en.keys()])) {
    const chinese = zh.get(key)
    const english = en.get(key)
    if (!chinese || !english) {
      report(sourceFile, relativePath, chinese ?? english, `missing translation for ${key}`)
    } else if (!ts.isStringLiteralLike(chinese) || !ts.isStringLiteralLike(english)) {
      report(sourceFile, relativePath, chinese, `expected literal message for ${key}`)
    } else if (placeholders(chinese.text) !== placeholders(english.text)) {
      report(sourceFile, relativePath, chinese, `mismatched placeholders for ${key}`)
    }
    if (!key.startsWith(namespace)) report(sourceFile, relativePath, chinese ?? english, `wrong namespace for ${key}; expected ${namespace}`)
    if (keys.has(key)) report(sourceFile, relativePath, chinese ?? english, `duplicate translation key ${key} from ${keys.get(key)}`)
    keys.set(key, relativePath)
  }
}

function properties(node, label, sourceFile, relativePath) {
  const result = new Map()
  if (!node || !ts.isObjectLiteralExpression(node)) {
    report(sourceFile, relativePath, node, `expected literal ${label} object`)
    return result
  }
  for (const property of node.properties) {
    if (!ts.isPropertyAssignment(property) || !(ts.isIdentifier(property.name) || ts.isStringLiteralLike(property.name))) {
      report(sourceFile, relativePath, property, `expected literal ${label} property`)
      continue
    }
    const key = property.name.text
    if (result.has(key)) report(sourceFile, relativePath, property, `duplicate translation key ${key}`)
    result.set(key, property.initializer)
  }
  return result
}

function placeholders(value) {
  return [...new Set([...value.matchAll(/\{(\w+)\}/g)].map((match) => match[1]))].sort().join(',')
}
