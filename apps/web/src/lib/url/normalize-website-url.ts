/** Normalize user-entered websites to absolute HTTP(S) URLs. */
export function normalizeWebsiteUrl(input: string): string | null {
  const value = input.trim()
  if (!value) return null

  const hasScheme = /^[a-z][a-z\d+.-]*:/iu.test(value)
  if (hasScheme && !/^https?:\/\//iu.test(value)) return null
  const normalized = hasScheme ? value : `https://${value}`

  try {
    const url = new URL(normalized)
    if (url.protocol !== "http:" && url.protocol !== "https:") return null
    const labels = url.hostname.replace(/\.$/u, "").split(".")
    if (labels.length < 2 || labels.some((label) => !label)) return null
    return normalized
  } catch {
    return null
  }
}
