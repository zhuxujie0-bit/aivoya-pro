export interface LiveBuyerDiscoveryFeatureGate {
  isEnabled(input: Readonly<{
    tenantId: string
    discoveryRequestId: string
    jobId: string
    signal: AbortSignal
  }>): Promise<boolean>
}
