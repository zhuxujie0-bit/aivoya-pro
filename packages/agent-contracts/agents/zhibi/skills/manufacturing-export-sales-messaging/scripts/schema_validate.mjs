#!/usr/bin/env node
import { readFile, readdir } from "node:fs/promises"
import path from "node:path"
import { fileURLToPath } from "node:url"

import Ajv2020 from "ajv/dist/2020.js"
import addFormats from "ajv-formats"

const scriptDir = path.dirname(fileURLToPath(import.meta.url))
const skillRoot = path.resolve(scriptDir, "..")
const packageRoot = path.resolve(skillRoot, "../../../..")

function fail(reason, detail) {
  process.stdout.write(`${JSON.stringify({ valid: false, reasons: [reason], detail })}\n`)
  process.exitCode = 2
}

async function main() {
  const [kind, inputPath] = process.argv.slice(2)
  if (!['input', 'draft', 'output'].includes(kind) || !inputPath) {
    fail('validator_usage_invalid', 'Usage: schema_validate.mjs <input|draft|output> <json-file>')
    return
  }
  const ajv = new Ajv2020({ allErrors: true, strict: true })
  addFormats(ajv)
  if (kind === 'input' || kind === 'output') {
    const contractsRoot = path.join(packageRoot, 'contracts')
    for (const name of await readdir(contractsRoot)) {
      if (!name.endsWith('.schema.json')) continue
      ajv.addSchema(JSON.parse(await readFile(path.join(contractsRoot, name), 'utf8')))
    }
  }
  const schemaPath = path.join(
    skillRoot,
    kind === 'input' ? 'input.schema.json' : kind === 'output' ? 'output.schema.json' : 'draft.schema.json',
  )
  const validate = ajv.compile(JSON.parse(await readFile(schemaPath, 'utf8')))
  const payload = JSON.parse(await readFile(inputPath, 'utf8'))
  if (!validate(payload)) {
    fail(`${kind}_schema_invalid`, (validate.errors ?? []).map((error) => `${error.instancePath} ${error.message}`).join('; '))
    return
  }
  process.stdout.write(`${JSON.stringify({ valid: true, reasons: [] })}\n`)
}

main().catch((error) => fail(
  'validator_execution_failed',
  error && typeof error === 'object' && 'code' in error ? String(error.code) : error instanceof Error ? error.name : String(error),
))
