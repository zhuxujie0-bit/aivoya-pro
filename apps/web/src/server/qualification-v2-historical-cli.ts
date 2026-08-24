import { pathToFileURL } from "node:url"

import {
  runHistoricalQualificationShadow,
  serializeHistoricalShadowReportCsv,
  serializeHistoricalShadowReportJson,
  type HistoricalQualificationReadRepository,
} from "@aivoya/buyer-qualification"
import { createDatabaseClient } from "@aivoya/database"

import { createPrismaClient } from "./db"
import {
  createQualificationV2ProductReadRepository,
  type QualificationV2ProductDatabase,
} from "./qualification-v2-product-read-repository"
import { createQualificationV2LegacyReadRepository } from "./qualification-v2-read-repository"

export interface HistoricalQualificationCliOptions {
  tenantId: string
  productId: string
  profileVersion?: string
  evaluatedAt: string
  buyerId?: string
  limit?: number
  format: "json" | "csv"
}

export function parseHistoricalQualificationCliArguments(args: readonly string[]): HistoricalQualificationCliOptions {
  const values = new Map<string, string>()
  for (let index = 0; index < args.length; index += 2) {
    const key = args[index]
    const value = args[index + 1]
    if (!key?.startsWith("--") || value === undefined || value.startsWith("--")) throw new Error(`INVALID_ARGUMENT:${key ?? "missing"}`)
    values.set(key.slice(2), value)
  }
  const tenantId = required(values, "tenant")
  const productId = required(values, "product")
  const evaluatedAt = required(values, "evaluated-at")
  const profileVersion = values.get("profile-version")?.trim()
  const buyerId = values.get("buyer")?.trim()
  const limitText = values.get("limit")?.trim()
  if ((buyerId ? 1 : 0) + (limitText ? 1 : 0) !== 1) throw new Error("BOUNDED_SCOPE_REQUIRED")
  const limit = limitText ? Number(limitText) : undefined
  if (limit !== undefined && (!Number.isInteger(limit) || limit < 1 || limit > 100)) throw new Error("BOUNDED_SCOPE_REQUIRED")
  const format = values.get("format")?.trim().toLowerCase() ?? "json"
  if (format !== "json" && format !== "csv") throw new Error("FORMAT_MUST_BE_JSON_OR_CSV")
  return {
    tenantId, productId, evaluatedAt,
    ...(profileVersion ? { profileVersion } : {}),
    ...(buyerId ? { buyerId } : {}), ...(limit ? { limit } : {}), format,
  }
}

export async function runQualificationV2HistoricalCommand(
  options: HistoricalQualificationCliOptions,
  repository: HistoricalQualificationReadRepository,
): Promise<string> {
  const report = await runHistoricalQualificationShadow({
    tenantId: options.tenantId,
    productId: options.productId,
    evaluatedAt: options.evaluatedAt,
    ...(options.profileVersion ? { profileVersion: options.profileVersion } : {}),
    ...(options.buyerId ? { buyerId: options.buyerId } : {}),
    ...(options.limit ? { limit: options.limit } : {}),
    repository,
  })
  return options.format === "csv"
    ? serializeHistoricalShadowReportCsv(report)
    : serializeHistoricalShadowReportJson(report)
}

export function createHistoricalQualificationCompositeRepository(input: {
  products: Pick<HistoricalQualificationReadRepository, "getProductProfile">
  buyers: Pick<HistoricalQualificationReadRepository, "listBuyers">
}): HistoricalQualificationReadRepository {
  return {
    getProductProfile: (request) => input.products.getProductProfile(request),
    listBuyers: (request) => input.buyers.listBuyers(request),
  }
}

async function main(): Promise<void> {
  const options = parseHistoricalQualificationCliArguments(process.argv.slice(2))
  const legacyUrl = requiredEnvironment("QUALIFICATION_LEGACY_DATABASE_URL")
  const productUrl = requiredEnvironment("QUALIFICATION_PRODUCT_DATABASE_URL")
  const legacyClient = createPrismaClient(readOnlyLegacyUrl(legacyUrl))
  const productClient = createDatabaseClient(productUrl)
  try {
    const repository = createHistoricalQualificationCompositeRepository({
      buyers: createQualificationV2LegacyReadRepository(legacyClient),
      products: createQualificationV2ProductReadRepository(productClient as unknown as QualificationV2ProductDatabase),
    })
    process.stdout.write(await runQualificationV2HistoricalCommand(options, repository))
  } finally {
    await Promise.all([legacyClient.$disconnect(), productClient.$disconnect()])
  }
}

export function readOnlyLegacyUrl(databaseUrl: string): string {
  const value = databaseUrl.trim()
  if (!/^postgres(?:ql)?:\/\//i.test(value)) throw new Error("QUALIFICATION_LEGACY_DATABASE_URL_MUST_BE_POSTGRESQL")
  return value
}

function required(values: Map<string, string>, key: string): string {
  const value = values.get(key)?.trim()
  if (!value) throw new Error(`${key.toUpperCase().replaceAll("-", "_")}_REQUIRED`)
  return value
}

function requiredEnvironment(key: string): string {
  const value = process.env[key]?.trim()
  if (!value) throw new Error(`${key}_REQUIRED`)
  return value
}

const invokedAsScript = process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url
if (invokedAsScript) {
  main().catch((error: unknown) => {
    process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`)
    process.exitCode = 1
  })
}
