import type { AppEnvironment } from '@aivoya/config'
import { EchoProcessor } from './echo.processor.js'
import type { JobProcessor } from './job-processor.js'

export type ProcessorRegistryOptions = Readonly<{
  productParse?: JobProcessor
  textGeneration?: JobProcessor
  buyerDiscovery?: JobProcessor
}>

export function createProcessorRegistry(
  appEnv: AppEnvironment,
  options: ProcessorRegistryOptions = {},
): Map<string, JobProcessor> {
  const registry = new Map<string, JobProcessor>()
  if (appEnv !== 'production') registry.set('system.test.echo.v1', new EchoProcessor())
  if (options.productParse) registry.set('product.parse.v1', options.productParse)
  if (options.textGeneration) registry.set('content.generate-text.v1', options.textGeneration)
  if (options.buyerDiscovery) registry.set('buyer.discovery.v1', options.buyerDiscovery)
  return registry
}
