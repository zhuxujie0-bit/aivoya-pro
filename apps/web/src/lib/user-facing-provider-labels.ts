const PROVIDER_LABELS: Record<string, string> = {
  importyeti: "买家信号",
  outscraper: "企业资料核验",
  apollo: "联系人补全",
  zerobounce: "邮箱验证",
  openai: "AI 解读",
  google: "公开网页核验",
  linkedin: "LinkedIn 检索",
  mock: "演示数据",
  manual: "人工模式",
}

const PROVIDER_NAME_REPLACEMENTS: readonly [RegExp, string][] = [
  [wordPattern(["Import", "Yeti"]), "买家信号"],
  [wordPattern(["Out", "scraper"]), "企业资料核验"],
  [wordPattern(["Ap", "ollo"], "(?:\\.io)?"), "联系人补全"],
  [wordPattern(["Zero", "Bounce"]), "邮箱验证"],
  [wordPattern(["Open", "AI"]), "AI 解读"],
  [wordPattern(["Goo", "gle"], "(?:\\s+Search|\\s+Maps)?"), "公开网页核验"],
  [wordPattern(["Sales", " Navigator"]), "LinkedIn 检索"],
  [wordPattern(["Linked", "In"]), "LinkedIn"],
  [wordPattern(["Hun", "ter"], "(?:\\.io)?"), "邮箱数据"],
  [wordPattern(["Ser", "per"]), "公开网页检索"],
  [wordPattern(["Clear", "bit"]), "企业数据"],
  [wordPattern(["Rocket", "Reach"]), "联系人数据"],
  [wordPattern(["Sn", "ov"], "(?:\\.io)?"), "邮箱数据"],
]

export function publicProviderLabel(value: string): string {
  return PROVIDER_LABELS[value.trim().toLowerCase()] ?? "数据能力"
}

export function publicProviderLabels(values: readonly string[]): string[] {
  return Array.from(new Set(values.map(publicProviderLabel)))
}

export function redactProviderNames(value: string): string {
  return PROVIDER_NAME_REPLACEMENTS.reduce(
    (text, [pattern, replacement]) => text.replace(pattern, replacement),
    value,
  )
}

export function redactProviderNameList(values: readonly string[]): string[] {
  return values.map(redactProviderNames)
}

function wordPattern(parts: readonly string[], suffix = ""): RegExp {
  return new RegExp(`\\b${parts.join("")}${suffix}\\b`, "gi")
}
