import type { DependencyHealth, HealthResponse } from '@aivoya/contracts'
import type { S3PublicEndpointCategory } from '@aivoya/config'

export const HEALTH_DEPENDENCIES = Symbol('HEALTH_DEPENDENCIES')

export interface HealthDependency {
  readonly name: string
  readonly requiredForApi: boolean
  check(): Promise<void>
}

export type DependencyStatus = DependencyHealth
export type StorageHealth = Readonly<{
  internalEndpoint: 'available' | 'unavailable' | 'not-configured'
  publicEndpoint: S3PublicEndpointCategory
}>
export type ApiHealthResponse = HealthResponse & Readonly<{ storage: StorageHealth }>
export type { HealthResponse }
