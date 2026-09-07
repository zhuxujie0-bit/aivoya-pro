import type { AppEnvironment } from '@aivoya/config'
import {
  CONTENT_ASSET_WORKFLOW_JOB_TYPE,
  FIND_CUSTOMERS_JOB_TYPE,
  FIXED_CONTENT_ASSET_JOB_TYPE,
  PRODUCT_PREPARE_EVIDENCE_JOB_TYPE,
} from '@aivoya/contracts'

import { EchoProcessor } from './echo.processor.js'
import type { JobProcessor } from './job-processor.js'

export type ProcessorRegistryOptions = Readonly<{
  productParse?: JobProcessor
  productEvidence?: JobProcessor
  textGeneration?: JobProcessor
  buyerDiscovery?: JobProcessor
  contentAssetWorkflow?: JobProcessor
  fixedContentAsset?: JobProcessor
  findCustomers?: JobProcessor
}>

export function createProcessorRegistry(
  appEnv: AppEnvironment,
  options: ProcessorRegistryOptions = {},
): Map<string, JobProcessor> {
  const registry = new Map<string, JobProcessor>()
  if (appEnv !== 'production') registry.set('system.test.echo.v1', new EchoProcessor())
  if (options.productParse) registry.set('product.parse.v1', options.productParse)
  if (options.productEvidence) registry.set(PRODUCT_PREPARE_EVIDENCE_JOB_TYPE, options.productEvidence)
  if (options.textGeneration) registry.set('content.generate-text.v1', options.textGeneration)
  if (options.buyerDiscovery) registry.set('buyer.discovery.v1', options.buyerDiscovery)
  if (options.contentAssetWorkflow) registry.set(CONTENT_ASSET_WORKFLOW_JOB_TYPE, options.contentAssetWorkflow)
  if (options.fixedContentAsset) registry.set(FIXED_CONTENT_ASSET_JOB_TYPE, options.fixedContentAsset)
  if (options.findCustomers) registry.set(FIND_CUSTOMERS_JOB_TYPE, options.findCustomers)
  return registry
}
