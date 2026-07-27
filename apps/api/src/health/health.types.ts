import type { DependencyHealth, HealthResponse } from '@aivoya/contracts'

export const HEALTH_DEPENDENCIES = Symbol('HEALTH_DEPENDENCIES')

export interface HealthDependency {
  readonly name: string
  readonly requiredForApi: boolean
  check(): Promise<void>
}

export type DependencyStatus = DependencyHealth
export type { HealthResponse }
