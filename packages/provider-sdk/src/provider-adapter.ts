export type ProviderKind = 'search' | 'email' | 'llm' | 'storage' | 'media'

export interface ProviderExecutionContext {
  readonly tenantId: string
  readonly requestId: string
  readonly signal: AbortSignal
}

export interface ProviderHealth {
  readonly ok: boolean
  readonly latencyMs: number
  readonly errorCode?: string
}

export interface ProviderAdapter {
  readonly key: string
  readonly kind: ProviderKind
  health(context: ProviderExecutionContext): Promise<ProviderHealth>
}
