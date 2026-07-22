import type { AppEnvironment } from '@aivoya/config'
import { EchoProcessor, type JobProcessor } from './echo.processor.js'

export function createProcessorRegistry(appEnv: AppEnvironment): Map<string, JobProcessor> {
  const registry = new Map<string, JobProcessor>()
  if (appEnv !== 'production') registry.set('system.test.echo.v1', new EchoProcessor())
  return registry
}
