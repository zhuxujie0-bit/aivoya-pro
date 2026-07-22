import type { AppEnvironment } from '@aivoya/config'
import { EchoProcessor } from './echo.processor.js'
import type { JobProcessor } from './job-processor.js'

export type ProcessorRegistryOptions = Readonly<{
  productParse?: JobProcessor
}>

export function createProcessorRegistry(
  appEnv: AppEnvironment,
  options: ProcessorRegistryOptions = {},
): Map<string, JobProcessor> {
  const registry = new Map<string, JobProcessor>()
  if (appEnv !== 'production') registry.set('system.test.echo.v1', new EchoProcessor())
  if (options.productParse) registry.set('product.parse.v1', options.productParse)
  return registry
}
