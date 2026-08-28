export interface ComposerAssetDto {
  source: 'WORKFLOW_ARTIFACT' | 'PRODUCT_FILE' | 'CONTENT_ASSET'
  id: string
  workflowRunId: string | null
  productId: string | null
  productName: string | null
  filename: string
  mimeType: string
  kind: 'IMAGE' | 'DOCUMENT' | 'VIDEO'
  size: number
  sha256: string
  locale: string | null
  status: 'UNASSOCIATED' | 'READY' | 'APPROVED'
  createdAt: string
  contentPath: string
}

export async function listComposerAssets(kind?: 'IMAGE' | 'DOCUMENT' | 'VIDEO', library?: 'PRODUCT' | 'CONTENT'): Promise<{ ok: true; assets: ComposerAssetDto[] } | { ok: false; error: { message: string } }> {
  const params = new URLSearchParams()
  if (kind) params.set('kind', kind)
  if (library) params.set('library', library)
  const response = await fetch(`/api/v1/composer-assets${params.size ? `?${params}` : ''}`, { credentials: 'include' })
  return response.json().catch(() => ({ ok: false, error: { message: '资产接口返回了非 JSON 响应。' } }))
}

export async function bindConversationAssetWorkflow(conversationId: string, workflowRunId: string): Promise<void> {
  const response = await fetch(`/api/v1/conversations/${encodeURIComponent(conversationId)}/asset-workflow/${encodeURIComponent(workflowRunId)}`, {
    method: 'POST', credentials: 'include',
  })
  if (!response.ok) throw new Error(`无法绑定产品资产（HTTP ${response.status}）`)
}

export async function composerAssetToFile(asset: ComposerAssetDto): Promise<File> {
  const response = await fetch(asset.contentPath, { credentials: 'include' })
  if (!response.ok) throw new Error(`无法读取资产（HTTP ${response.status}）`)
  const blob = await response.blob()
  if (blob.size !== asset.size) throw new Error('资产大小校验失败。')
  return new File([blob], asset.filename, { type: asset.mimeType, lastModified: Date.parse(asset.createdAt) || Date.now() })
}
