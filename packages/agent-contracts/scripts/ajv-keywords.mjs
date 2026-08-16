const UNIQUE_BY_KEYWORD = "x-aivoya-uniqueBy"

function uniqueBy(propertyName, data) {
  if (!Array.isArray(data)) return true
  const seen = new Set()
  for (const item of data) {
    const value = item && typeof item === "object" && !Array.isArray(item)
      ? item[propertyName]
      : undefined
    if (typeof value !== "string") continue
    if (seen.has(value)) return false
    seen.add(value)
  }
  return true
}

export function registerAivoyaKeywords(ajv) {
  ajv.addKeyword({
    keyword: UNIQUE_BY_KEYWORD,
    schemaType: "string",
    type: "array",
    errors: false,
    validate: uniqueBy,
  })
  return ajv
}
