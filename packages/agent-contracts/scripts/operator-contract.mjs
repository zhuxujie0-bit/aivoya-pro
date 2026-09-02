/**
 * Operator contract extension for the Aivoya agent-contracts system.
 *
 * Agent skills declare what they consume and produce. Browser operators need
 * one more thing: the page state they must start from and the page state they
 * are guaranteed to end in. Without it a composed operator sequence can only be
 * checked by running a browser and waiting for INVALID_PAGE_STATE.
 *
 * `requires` / `ensures` are additive. A SKILL.md that omits them keeps its
 * existing validation behaviour untouched; only contracts that opt in are
 * subject to the checks in this module.
 */

import { readFile } from "node:fs/promises"
import { readdir } from "node:fs/promises"
import path from "node:path"
import YAML from "yaml"

const ANCHOR_PATTERN = /^[A-Z][A-Z0-9_.-]+$/u
const PAGE_TYPE_PATTERN = /^[A-Z][A-Z0-9_]*$/u

export class OperatorContractError extends TypeError {
  constructor(code, detail) {
    super(`${code}: ${detail}`)
    this.code = code
    this.name = "OperatorContractError"
  }
}

function fail(code, detail) {
  throw new OperatorContractError(code, detail)
}

function isPlainObject(value) {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return false
  const prototype = Object.getPrototypeOf(value)
  return prototype === Object.prototype || prototype === null
}

function assertStringList(value, label, { pattern, min = 1 }) {
  if (!Array.isArray(value) || value.length < min) fail("INVALID_OPERATOR_CONTRACT", `${label} 必须是非空数组`)
  if (new Set(value).size !== value.length) fail("INVALID_OPERATOR_CONTRACT", `${label} 不能重复`)
  for (const item of value) {
    if (typeof item !== "string" || !pattern.test(item)) fail("INVALID_OPERATOR_CONTRACT", `${label} 取值无效：${String(item)}`)
  }
  return [...value]
}

/**
 * Normalize the `requires` / `ensures` pair of a single operator declaration.
 * Both halves are mandatory once either is present: a precondition without a
 * postcondition cannot be composed and would silently degrade to the old
 * "run it and find out" behaviour.
 */
export function normalizeOperatorContract(declaration, label = "operator") {
  if (!isPlainObject(declaration)) fail("INVALID_OPERATOR_CONTRACT", `${label} 声明必须是对象`)
  const { requires, ensures } = declaration
  if (requires === undefined && ensures === undefined) return null
  if (!isPlainObject(requires)) fail("INVALID_OPERATOR_CONTRACT", `${label}.requires 缺失或不是对象`)
  if (!isPlainObject(ensures)) fail("INVALID_OPERATOR_CONTRACT", `${label}.ensures 缺失或不是对象`)

  const requiresKeys = Object.keys(requires).sort()
  if (requiresKeys.join(",") !== "anchor,page_type") fail("INVALID_OPERATOR_CONTRACT", `${label}.requires 键必须恰好是 page_type 与 anchor`)
  const ensuresKeys = Object.keys(ensures).sort()
  if (ensuresKeys.join(",") !== "anchors,page_type") fail("INVALID_OPERATOR_CONTRACT", `${label}.ensures 键必须恰好是 page_type 与 anchors`)

  const requiredPageTypes = assertStringList(requires.page_type, `${label}.requires.page_type`, { pattern: PAGE_TYPE_PATTERN })
  if (typeof requires.anchor !== "string" || !ANCHOR_PATTERN.test(requires.anchor)) {
    fail("INVALID_OPERATOR_CONTRACT", `${label}.requires.anchor 无效`)
  }
  if (typeof ensures.page_type !== "string" || !PAGE_TYPE_PATTERN.test(ensures.page_type)) {
    fail("INVALID_OPERATOR_CONTRACT", `${label}.ensures.page_type 必须是单个页面类型`)
  }
  const ensuredAnchors = assertStringList(ensures.anchors, `${label}.ensures.anchors`, { pattern: ANCHOR_PATTERN })

  return Object.freeze({
    requires: Object.freeze({ page_type: Object.freeze(requiredPageTypes), anchor: requires.anchor }),
    ensures: Object.freeze({ page_type: ensures.page_type, anchors: Object.freeze(ensuredAnchors) }),
  })
}

function contractOf(operator, side) {
  if (isPlainObject(operator) && isPlainObject(operator.requires) && isPlainObject(operator.ensures)) return operator
  fail("OPERATOR_CONTRACT_INCOMPLETE", `${side} 算子没有声明 requires/ensures，无法静态判定衔接`)
  return null
}

/**
 * Can operator `b` run immediately after operator `a` succeeded?
 *
 * Pure: no browser, no page read, no network. The answer comes only from the
 * two declarations, which is the whole point — composition errors surface at
 * assembly time instead of halfway through a live run.
 *
 * Throws OPERATOR_CONTRACT_INCOMPLETE when either side has not been migrated
 * to the extended contract. An un-migrated operator is *unknown*, not *unable*,
 * and returning `false` would quietly assert the stronger claim.
 */
export function canFollow(a, b) {
  const left = contractOf(a, "前一个")
  const right = contractOf(b, "后一个")
  return left.ensures.page_type !== undefined
    && right.requires.page_type.includes(left.ensures.page_type)
    && left.ensures.anchors.includes(right.requires.anchor)
}

/** Why `canFollow` said no — for diagnostics, never for control flow. */
export function explainFollow(a, b) {
  const left = contractOf(a, "前一个")
  const right = contractOf(b, "后一个")
  const reasons = []
  if (!right.requires.page_type.includes(left.ensures.page_type)) {
    reasons.push(`page_type 不匹配：前者结束于 ${left.ensures.page_type}，后者要求 ${right.requires.page_type.join("/")}`)
  }
  if (!left.ensures.anchors.includes(right.requires.anchor)) {
    reasons.push(`anchor 不可用：后者要求 ${right.requires.anchor}，前者结束后只提供 ${left.ensures.anchors.join("/")}`)
  }
  return reasons
}

const FRONTMATTER_PATTERN = /^---\n([\s\S]*?)\n---\n?/

export function parseSkillFrontmatter(source, file) {
  const match = FRONTMATTER_PATTERN.exec(source)
  if (!match) fail("MISSING_FRONTMATTER", file)
  let metadata
  try {
    metadata = YAML.parse(match[1])
  } catch (error) {
    fail("INVALID_FRONTMATTER", `${file}: ${error instanceof Error ? error.message : String(error)}`)
  }
  if (!isPlainObject(metadata)) fail("INVALID_FRONTMATTER", file)
  return metadata
}

/** Load one operator contract directory (SKILL.md + schemas + fixtures paths). */
export async function loadOperatorContract(directory) {
  const skillFile = path.join(directory, "SKILL.md")
  const metadata = parseSkillFrontmatter(await readFile(skillFile, "utf8"), skillFile)
  for (const key of ["schema_version", "name", "operator_id", "description", "version", "security_class", "input_schema", "output_schema"]) {
    if (metadata[key] === undefined) fail("INVALID_OPERATOR_SKILL", `${skillFile} 缺少 ${key}`)
  }
  if (metadata.schema_version !== 1) fail("INVALID_OPERATOR_SKILL", `${skillFile} schema_version 必须是 1`)
  if (metadata.name !== path.basename(directory)) fail("INVALID_OPERATOR_SKILL", `${skillFile} name 必须等于目录名`)
  if (!["READ", "NAVIGATE_READONLY"].includes(metadata.security_class)) {
    fail("OPERATOR_NOT_READONLY", `${skillFile} security_class 只允许 READ 或 NAVIGATE_READONLY`)
  }
  const contract = normalizeOperatorContract(metadata, metadata.operator_id)
  if (!contract) fail("MISSING_OPERATOR_CONTRACT", `${skillFile} 必须声明 requires/ensures`)
  return Object.freeze({
    directory,
    metadata,
    operatorId: metadata.operator_id,
    securityClass: metadata.security_class,
    requires: contract.requires,
    ensures: contract.ensures,
  })
}

/** Load every operator contract under `<root>/<family>/<operator>`. */
export async function loadOperatorContracts(root) {
  const contracts = new Map()
  let families
  try {
    families = (await readdir(root, { withFileTypes: true })).filter((entry) => entry.isDirectory()).map((entry) => entry.name).sort()
  } catch (error) {
    if (error?.code === "ENOENT") return contracts
    throw error
  }
  for (const family of families) {
    const familyRoot = path.join(root, family)
    const names = (await readdir(familyRoot, { withFileTypes: true })).filter((entry) => entry.isDirectory()).map((entry) => entry.name).sort()
    for (const name of names) {
      const contract = await loadOperatorContract(path.join(familyRoot, name))
      if (contracts.has(contract.operatorId)) fail("DUPLICATE_OPERATOR", contract.operatorId)
      contracts.set(contract.operatorId, contract)
    }
  }
  return contracts
}

/** Does a concrete page state satisfy an operator's precondition? */
export function satisfiesRequires(contract, pageState) {
  const left = contractOf(contract, "目标")
  if (!isPlainObject(pageState)) return false
  return left.requires.page_type.includes(pageState.pageType) && pageState.anchorKey === left.requires.anchor
}

/** Does a post-execution snapshot land where the operator promised? */
export function satisfiesEnsures(contract, snapshot) {
  const left = contractOf(contract, "目标")
  if (!isPlainObject(snapshot)) return false
  return snapshot.pageType === left.ensures.page_type && left.ensures.anchors.includes(snapshot.anchorKey)
}
