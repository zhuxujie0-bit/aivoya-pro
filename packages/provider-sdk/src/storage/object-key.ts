function assertUuid(value: string, field: string): void {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu.test(value)) {
    throw new Error(`${field} must be a UUID`)
  }
}

export function tenantUploadObjectKey(tenantId: string, uploadId: string, originalName: string): string {
  assertUuid(tenantId, 'tenantId')
  assertUuid(uploadId, 'uploadId')
  if ([...originalName].some((character) => {
    const codePoint = character.codePointAt(0) ?? 0
    return codePoint < 32 || codePoint === 127
  })) throw new Error('originalName contains control characters')

  const leaf = originalName.replaceAll('\\', '/').split('/').filter(Boolean).at(-1)?.normalize('NFC').trim()
  if (!leaf || leaf === '.' || leaf === '..') throw new Error('originalName has no safe filename')
  const safeLeaf = leaf.replaceAll(/[^\p{L}\p{N}._ -]/gu, '_').slice(0, 255)
  if (!safeLeaf) throw new Error('originalName has no safe filename')
  return `tenants/${tenantId}/uploads/${uploadId}/${safeLeaf}`
}
