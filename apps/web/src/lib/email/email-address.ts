const EMAIL_ADDRESS_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

export function normalizeEmailAddress(value: string | null | undefined): string | null {
  const normalized = value?.trim().toLowerCase() ?? ''
  return EMAIL_ADDRESS_PATTERN.test(normalized) ? normalized : null
}

export function isValidEmailAddress(value: string | null | undefined): boolean {
  return normalizeEmailAddress(value) !== null
}
