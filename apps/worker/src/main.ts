import { S3Client } from '@aws-sdk/client-s3'
import { loadNodeConfig, type NodeConfig } from '@aivoya/config'
import {
  ActiveTenantCatalog,
  AgentMemoryOwnerCatalog,
  AssetStore,
  AuditService,
  EventStore,
  GenerationStore,
  getPrismaClient,
  JobStore,
  KnowledgeStore,
  OutboxStore,
  ProductJobStore,
  QuotaService,
} from '@aivoya/database'
import {
  DefaultMemoryGateway,
  HindsightMemoryEngine,
  MemoryBankRouter,
  MemoryConsolidationCoordinator,
  MemoryConsolidator,
  PrismaMemoryRepository,
  PrismaBusinessFactSource,
} from '@aivoya/memory'
import {
  createErrorReporter,
  createProcessErrorBoundary,
  type ErrorReporter,
  type ProcessErrorBoundary,
} from '@aivoya/observability'
import {
  OPENAI_COMPATIBLE_ADAPTER_VERSION,
  OpenAiCompatibleLlmProvider,
  S3ObjectStorageProvider,
} from '@aivoya/provider-sdk'
import { randomUUID } from 'node:crypto'
import { Redis } from 'ioredis'
import {
  createWorkerBootstrapRuntime,
  runWorkerStartupStage,
  workerStartupFailureRecord,
} from './bootstrap.js'
import { DocumentExtractorRegistry } from './extractors/extractor-registry.js'
import {
  visionAdapterMaxInputCharacters,
  type ImageEvidenceProvider,
} from './processors/image-evidence.js'
import { createWorkerHealthRuntime } from './health/worker-readiness.js'
import { formatModelEgressProbe, probeModelEgress } from './health/model-egress-probe.js'
import { AgentMemoryRuntime } from './agents/agent-memory-runtime.js'
import { AgentMemoryEventProjector } from './agents/agent-memory-event-projector.js'
import { StaticEvidenceAuthorityRegistry } from './agents/evidence-authority-registry.js'
import { KnowledgeEvidenceAuthority } from './agents/knowledge-evidence-authority.js'
import { MemoryEventProjectorCoordinator } from './agents/memory-event-projector-coordinator.js'
import { createMemoryEventProjectorRuntime } from './agents/memory-event-projector-runtime.js'
import { AgentMemoryRegistry } from './agents/memory-profile-registry.js'
import {
  PrismaAgentMemoryEventSource,
  PrismaAgentMemoryReceipts,
  PrismaKnowledgeMemoryData,
  PrismaRunReflectionMemoryData,
} from './agents/prisma-agent-memory-infrastructure.js'
import { ProfileScopedMemoryBankRouter } from './agents/profile-scoped-memory-router.js'
import { createXiweiMemoryRegistration } from './agents/xiwei-memory-registration.js'
import { createGuanlanMemoryRegistration } from './agents/guanlan-memory-registration.js'
import { createFupanMemoryRegistration } from './agents/fupan-memory-registration.js'
import { createLieyingMemoryRegistration } from './agents/lieying-memory-registration.js'
import { createZhiyinMemoryRegistration } from './agents/zhiyin-memory-registration.js'
import { createZhibiMemoryRegistration } from './agents/zhibi-memory-registration.js'
import { createShouhengMemoryRegistration } from './agents/shouheng-memory-registration.js'
import { createFeishuMemoryRegistration } from './agents/feishu-memory-registration.js'
import { RunJournalEvidenceAuthority } from './agents/run-journal-evidence-authority.js'
import { AgentRunPipeline } from './agents/agent-run-pipeline.js'
import { PrismaAgentRunPipelinePersistence } from './agents/prisma-agent-run-pipeline-persistence.js'
import { AgentRunRecoveryCoordinator } from './agents/agent-run-recovery.js'
import { AgentRunSignalReflectionCoordinator } from './agents/agent-run-signal-reflection.js'
import { createXiweiReflectionGenerator } from './agents/xiwei-reflection-generator.js'
import { createGuanlanReflectionGenerator } from './agents/guanlan-reflection-generator.js'
import { createFupanReflectionGenerator } from './agents/fupan-reflection-generator.js'
import { createLieyingReflectionGenerator } from './agents/lieying-reflection-generator.js'
import { createZhiyinReflectionGenerator } from './agents/zhiyin-reflection-generator.js'
import { createZhibiReflectionGenerator } from './agents/zhibi-reflection-generator.js'
import { createShouhengReflectionGenerator } from './agents/shouheng-reflection-generator.js'
import { createFeishuReflectionGenerator } from './agents/feishu-reflection-generator.js'
import { createWorkerShutdownOptions, installWorkerShutdown } from './lifecycle/graceful-shutdown.js'
import { runWorkerStartupBoundary } from './lifecycle/startup-boundary.js'
import { UploadMaintenance } from './maintenance/upload-maintenance.js'
import { createUploadMaintenanceRole } from './maintenance/upload-maintenance-role.js'
import { createMemoryConsolidationRuntime } from './memory/memory-consolidation-runtime.js'
import { OutboxDispatcher } from './outbox/outbox-dispatcher.js'
import { JobReconciler } from './reconciler/job-reconciler.js'
import { JobRunner } from './processors/job-runner.js'
import { createProcessorRegistry } from './processors/processor-registry.js'
import { createContentAssetWorkflowProcessor } from './content-assets/runtime/index.js'
import { createFixedContentAssetObjectStore } from './content-assets/fixed/index.js'
import {
  createAivoFactoryTourModule,
  createAivoStoryboardVideoProvider,
} from './content-assets/modules/factory-tour/index.js'
import { createFactoryTourSourceSigner } from './content-assets/modules/factory-tour/source-signer.js'
import { FixedContentAssetProcessor } from './processors/fixed-content-asset.processor.js'
import { openAiOutboundFetch } from './content-assets/runtime/providers.js'
import { createDigitalHumanModule } from './content-assets/modules/digital-human/index.js'
import { createDigitalHumanLiveRuntime } from './content-assets/modules/digital-human/live-runtime.js'
import { createDigitalHumanRecoveryPersistence } from './content-assets/modules/digital-human/recovery.js'
import { createFindCustomersRuntime } from './processors/find-customers-runtime.js'
import { ProductParseProcessor } from './processors/product-parse.processor.js'
import { ProductEvidenceProcessor } from './processors/product-evidence.processor.js'
import { createProductEvidenceVisionProvider } from './processors/product-evidence-vision-provider.js'
import { TextGenerationProcessor } from './processors/text-generation.processor.js'
import { closeJobQueue, createJobQueue } from './queues/job-queue.js'
import {
  createAbortableLoopRole,
  createProcessorWorkerRole,
  createWorkerRoles,
  type ProcessorWorkerRole,
} from './roles.js'
import type { DependencyProbe } from './runtime.js'

let terminal: ProcessErrorBoundary | undefined

await runWorkerStartupBoundary(async () => {
  const config = await runWorkerStartupStage(
    'config',
    () => loadNodeConfig(process.env, 'worker'),
  )
  const reporter = await runWorkerStartupStage(
    'config',
    () => createErrorReporter(config.sentry),
  )
  terminal = createProcessErrorBoundary(reporter, { exit: (code) => process.exit(code) })
  process.once('uncaughtException', (error) => {
    void terminal?.handle(error, { code: 'PROCESS_UNCAUGHT_EXCEPTION' })
  })
  process.once('unhandledRejection', (error) => {
    void terminal?.handle(error, { code: 'PROCESS_UNHANDLED_REJECTION' })
  })

  const database = await runWorkerStartupStage(
    'postgres',
    () => getPrismaClient(),
  )
  const redis = await runWorkerStartupStage(
    'redis',
    () => new Redis(config.redisUrl, {
      lazyConnect: true,
      maxRetriesPerRequest: 1,
      retryStrategy: () => null,
    }),
  )
  redis.on('error', () => undefined)
  const dependencies = createWorkerHealthRuntime({
    database: {
      $queryRawUnsafe: (sql) => database.$queryRawUnsafe(sql),
      $disconnect: () => database.$disconnect(),
    },
    redis,
  })
  const queue = await runWorkerStartupStage(
    'bullmq',
    () => createJobQueue(config.redisUrl, config.reliability),
  )
  const dispatcher = new OutboxDispatcher(
    queue,
    new ActiveTenantCatalog(),
    `worker-${randomUUID()}`,
    config.reliability,
  )
  const reconciler = new JobReconciler(queue, new ActiveTenantCatalog(), config.reliability)
  const llm = config.reliability.workerRoles.includes('processors')
    ? createLlmProvider(config)
    : undefined
  const knowledgeMemoryData = new PrismaKnowledgeMemoryData('xiwei', database)
  const runReflectionMemoryData = new PrismaRunReflectionMemoryData('xiwei', database)
  const knowledgeEvidenceAuthority = new KnowledgeEvidenceAuthority(knowledgeMemoryData)
  const runJournalEvidenceAuthority = new RunJournalEvidenceAuthority('xiwei', runReflectionMemoryData)

  const guanlanKnowledgeMemoryData = new PrismaKnowledgeMemoryData('guanlan', database)
  const guanlanRunReflectionMemoryData = new PrismaRunReflectionMemoryData('guanlan', database)

  const fupanKnowledgeMemoryData = new PrismaKnowledgeMemoryData('fupan', database)
  const fupanRunReflectionMemoryData = new PrismaRunReflectionMemoryData('fupan', database)

  const lieyingKnowledgeMemoryData = new PrismaKnowledgeMemoryData('lieying', database)
  const lieyingRunReflectionMemoryData = new PrismaRunReflectionMemoryData('lieying', database)

  const zhiyinKnowledgeMemoryData = new PrismaKnowledgeMemoryData('zhiyin', database)
  const zhiyinRunReflectionMemoryData = new PrismaRunReflectionMemoryData('zhiyin', database)

  const zhibiKnowledgeMemoryData = new PrismaKnowledgeMemoryData('zhibi', database)
  const zhibiRunReflectionMemoryData = new PrismaRunReflectionMemoryData('zhibi', database)

  const shouhengKnowledgeMemoryData = new PrismaKnowledgeMemoryData('shouheng', database)
  const shouhengRunReflectionMemoryData = new PrismaRunReflectionMemoryData('shouheng', database)

  const feishuKnowledgeMemoryData = new PrismaKnowledgeMemoryData('feishu', database)
  const feishuRunReflectionMemoryData = new PrismaRunReflectionMemoryData('feishu', database)

  // The run-journal evidence authority is resolved by its authorityId ('run-journal-evidence'),
  // which every agent profile shares, so a single registered instance serves all agents. Registering
  // one per agent would trip StaticEvidenceAuthorityRegistry's EVIDENCE_AUTHORITY_DUPLICATE guard.
  const evidenceAuthorities = new StaticEvidenceAuthorityRegistry([
    knowledgeEvidenceAuthority, runJournalEvidenceAuthority,
  ])
  const memoryRegistry = new AgentMemoryRegistry(
    [
      createXiweiMemoryRegistration(knowledgeMemoryData, runReflectionMemoryData),
      createGuanlanMemoryRegistration(guanlanKnowledgeMemoryData, guanlanRunReflectionMemoryData),
      createFupanMemoryRegistration(fupanKnowledgeMemoryData, fupanRunReflectionMemoryData),
      createLieyingMemoryRegistration(lieyingKnowledgeMemoryData, lieyingRunReflectionMemoryData),
      createZhiyinMemoryRegistration(zhiyinKnowledgeMemoryData, zhiyinRunReflectionMemoryData),
      createZhibiMemoryRegistration(zhibiKnowledgeMemoryData, zhibiRunReflectionMemoryData),
      createShouhengMemoryRegistration(shouhengKnowledgeMemoryData, shouhengRunReflectionMemoryData),
      createFeishuMemoryRegistration(feishuKnowledgeMemoryData, feishuRunReflectionMemoryData),
    ],
    evidenceAuthorities.authorityIds(),
  )
  const memoryGateway = createMemoryGateway(config)
  const agentMemory = memoryGateway
    ? createAgentMemoryRuntime(config, memoryRegistry, reporter)
    : undefined
  const runPersistence = new PrismaAgentRunPipelinePersistence('xiwei', database)
  const runPipeline = new AgentRunPipeline({
    persistence: runPersistence,
    generator: createXiweiReflectionGenerator(),
  })
  const additionalRunAgents = config.reliability.workerRoles.includes('processors')
    ? [
      { persistence: new PrismaAgentRunPipelinePersistence('guanlan', database), generator: createGuanlanReflectionGenerator() },
      { persistence: new PrismaAgentRunPipelinePersistence('fupan', database), generator: createFupanReflectionGenerator() },
      { persistence: new PrismaAgentRunPipelinePersistence('lieying', database), generator: createLieyingReflectionGenerator() },
      { persistence: new PrismaAgentRunPipelinePersistence('zhiyin', database), generator: createZhiyinReflectionGenerator() },
      { persistence: new PrismaAgentRunPipelinePersistence('zhibi', database), generator: createZhibiReflectionGenerator() },
      { persistence: new PrismaAgentRunPipelinePersistence('shouheng', database), generator: createShouhengReflectionGenerator() },
      { persistence: new PrismaAgentRunPipelinePersistence('feishu', database), generator: createFeishuReflectionGenerator() },
    ].map(({ persistence, generator }) => {
      const pipeline = new AgentRunPipeline({ persistence, generator })
      return {
        recovery: createAbortableLoopRole((signal) => new AgentRunRecoveryCoordinator({
          source: persistence, pipeline, batchSize: 50,
          intervalMs: Math.max(10_000, config.memory.consolidationIntervalMs),
          onError: (runId) => reporter.capture(new Error('AGENT_RUN_RECOVERY_FAILED'), { runId }),
        }).run(signal)),
        signalReflection: createAbortableLoopRole((signal) => new AgentRunSignalReflectionCoordinator({
          source: persistence, pipeline, batchSize: 50,
          intervalMs: Math.max(10_000, config.memory.consolidationIntervalMs),
          onError: (eventId) => reporter.capture(new Error('AGENT_RUN_SIGNAL_REFLECTION_FAILED'), { eventId }),
        }).run(signal)),
      }
    })
    : []
  const productParseRuntime = config.reliability.workerRoles.includes('processors')
    ? createProductParseRuntime(
      config, llm, agentMemory, runPipeline,
    )
    : undefined
  const productEvidenceRuntime = config.reliability.workerRoles.includes('processors')
    ? createProductEvidenceRuntime(config, llm)
    : undefined
  // find-customers 工作流（观澜→猎影→知音）需要三个专属的 AgentRunPipeline，各自绑定
  // 自己 agent 的 persistence + reflection generator（与 additionalRunAgents 里的实例是
  // 兄弟：设计允许「为 processor 单独构造三个 pipeline」，不必与 recovery 循环共享同一实例）。
  const findCustomersRuntime = config.reliability.workerRoles.includes('processors') && llm
    ? createFindCustomersRuntime(config, llm, agentMemory, {
      guanlan: new AgentRunPipeline({
        persistence: new PrismaAgentRunPipelinePersistence('guanlan', database),
        generator: createGuanlanReflectionGenerator(),
      }),
      lieying: new AgentRunPipeline({
        persistence: new PrismaAgentRunPipelinePersistence('lieying', database),
        generator: createLieyingReflectionGenerator(),
      }),
      zhiyin: new AgentRunPipeline({
        persistence: new PrismaAgentRunPipelinePersistence('zhiyin', database),
        generator: createZhiyinReflectionGenerator(),
      }),
    })
    : undefined
  const runRecovery = config.reliability.workerRoles.includes('processors')
    ? createAbortableLoopRole((signal) => new AgentRunRecoveryCoordinator({
      source: runPersistence, pipeline: runPipeline, batchSize: 50,
      intervalMs: Math.max(10_000, config.memory.consolidationIntervalMs),
      onError: (runId) => reporter.capture(new Error('AGENT_RUN_RECOVERY_FAILED'), { runId }),
    }).run(signal))
    : undefined
  const runSignalReflection = config.reliability.workerRoles.includes('processors')
    ? createAbortableLoopRole((signal) => new AgentRunSignalReflectionCoordinator({
      source: runPersistence, pipeline: runPipeline, batchSize: 50,
      intervalMs: Math.max(10_000, config.memory.consolidationIntervalMs),
      onError: (eventId) => reporter.capture(new Error('AGENT_RUN_SIGNAL_REFLECTION_FAILED'), { eventId }),
    }).run(signal))
    : undefined
  const memoryRuntime = createMemoryRuntime(config, reporter)
  const memoryEventProjector = memoryGateway
    ? createMemoryEventProjectionRuntime(
      config, reporter, memoryGateway, memoryRegistry, evidenceAuthorities, database,
    )
    : undefined
  const textGeneration = llm ? createTextGenerationProcessor(config, llm) : undefined
  const contentAssetWorkflow = config.storage.enabled
    ? createContentAssetWorkflowProcessor(config)
    : undefined
  const digitalHumanRecovery = createDigitalHumanRecoveryPersistence()
  const digitalHumanRuntime = config.digitalHuman.enabled
    ? createDigitalHumanLiveRuntime({
      config: {
        llm: config.digitalHuman.llm,
        heyGen: config.digitalHuman.heyGen,
      },
      // OpenAI/HeyGen egress must honour the local proxy — built-in fetch ignores proxy env vars.
      fetch: openAiOutboundFetch,
      recordSubmitted: digitalHumanRecovery.recordSubmitted,
      llmTimeoutMs: config.digitalHuman.budgets.llmTimeoutMs,
      requestTimeoutMs: config.digitalHuman.budgets.requestTimeoutMs,
      downloadTimeoutMs: config.digitalHuman.budgets.downloadTimeoutMs,
      downloadMaxBytes: config.digitalHuman.budgets.downloadMaxBytes,
      downloadMaxRedirects: config.digitalHuman.budgets.downloadMaxRedirects,
      maxPollAttempts: config.digitalHuman.budgets.maxPollAttempts,
      pollIntervalMs: config.digitalHuman.budgets.pollIntervalMs,
    })
    : undefined
  const fixedContentAsset = config.storage.enabled && config.reliability.workerRoles.includes('processors')
    ? (() => {
        const factoryTour = createAivoFactoryTourModule({
          provider: createAivoStoryboardVideoProvider({
            baseUrl: config.aivoMedia.baseUrl,
            serviceToken: config.aivoMedia.serviceToken,
            inputHosts: config.aivoMedia.publicInputHosts,
            outputHosts: config.aivoMedia.publicOutputHosts,
            pollIntervalMs: config.aivoMedia.pollIntervalMs,
            maxPollAttempts: config.aivoMedia.maxPollAttempts,
            maxDownloadBytes: config.aivoMedia.maxDownloadBytes,
          }),
          signSource: createFactoryTourSourceSigner(config.storage),
        })
        return new FixedContentAssetProcessor({
          objects: createFixedContentAssetObjectStore(config),
          moduleFor: () => factoryTour,
          ...(digitalHumanRuntime ? {
            digitalHuman: {
              module: createDigitalHumanModule(digitalHumanRuntime),
              recovery: digitalHumanRecovery,
            },
          } : {}),
        })
      })()
    : undefined
  // Shared by JobRunner below for the content-asset job types' outer GenerationRecord RUNNING
  // transition; wired unconditionally because contentAssetWorkflow/fixedContentAsset only depend
  // on config.storage.enabled, not on llm being configured.
  const generationStore = new GenerationStore(new JobStore(new OutboxStore({
    batchSize: config.reliability.outboxBatchSize,
    leaseMs: config.reliability.outboxLeaseMs,
    maxAttempts: config.reliability.outboxMaxAttempts,
    maxAgeMs: config.reliability.outboxMaxAgeHours * 60 * 60 * 1_000,
    maxDelayMs: config.reliability.outboxMaxDelayMs,
  }), new EventStore()))
  const runner = new JobRunner(
    createProcessorRegistry(config.appEnv, {
      ...(productParseRuntime ? { productParse: productParseRuntime.processor } : {}),
      ...(productEvidenceRuntime ? { productEvidence: productEvidenceRuntime.processor } : {}),
      ...(textGeneration ? { textGeneration } : {}),
      ...(contentAssetWorkflow ? { contentAssetWorkflow: contentAssetWorkflow.processor } : {}),
      ...(fixedContentAsset ? { fixedContentAsset } : {}),
      ...(findCustomersRuntime ? { findCustomers: findCustomersRuntime.processor } : {}),
    }),
    config.reliability,
    new QuotaService(),
    {},
    generationStore,
  )
  const queueResource = {
    start: async () => undefined,
    stop: () => closeJobQueue(queue),
  }
  let processorRole: ProcessorWorkerRole | undefined
  let dispatcherRole: DependencyProbe | undefined
  let reconcilerRole: DependencyProbe | undefined
  const roles = await runWorkerStartupStage(
    'roles',
    () => createWorkerRoles(config, {
      queue,
      processors: () => {
        processorRole = createProcessorWorkerRole({
          queueName: queue.name,
          redisConnection: queue.redisConnection,
          reliability: config.reliability,
          runner,
        })
        return processorRole
      },
      outbox: () => {
        dispatcherRole = createAbortableLoopRole((signal) => dispatcher.run(signal))
        return dispatcherRole
      },
      reconciler: () => {
        reconcilerRole = createAbortableLoopRole((signal) => reconciler.run(signal))
        return reconcilerRole
      },
    }),
  )
  const runtime = createWorkerBootstrapRuntime({
    config,
    resources: [queueResource],
    health: dependencies,
    workloads: [
      productParseRuntime, findCustomersRuntime, runRecovery, runSignalReflection, memoryRuntime, memoryEventProjector,
      productEvidenceRuntime,
      ...additionalRunAgents.flatMap(({ recovery, signalReflection }) => [recovery, signalReflection]),
    ].filter(
      (workload): workload is DependencyProbe => workload !== undefined,
    ),
    roles,
    createUploadMaintenanceRole: (storage) => createUploadMaintenanceRuntime(storage, reporter),
  })
  await runtime.start()
  process.stdout.write('Aivoya worker runtime started\n')
  // 出网不通不拦启动——排队的作业至少还能落库。但必须在启动日志里说清楚，
  // 否则「产品概览一直是空的」查不到源头。
  if (config.reliability.workerRoles.includes('processors')) {
    process.stdout.write(formatModelEgressProbe(await probeModelEgress({
      baseUrl: config.llm.enabled ? config.llm.baseUrl : undefined,
      apiKey: config.llm.apiKey,
      fetchImpl: openAiOutboundFetch,
    })))
  }
  installWorkerShutdown(createWorkerShutdownOptions({
    ...(processorRole ? { processor: processorRole } : {}),
    ...(dispatcherRole ? { dispatcher: dispatcherRole } : {}),
    ...(reconcilerRole ? { reconciler: reconcilerRole } : {}),
    connections: runtime,
    reporter,
    forceExit: (code) => process.exit(code),
  }))
}, async (error) => {
  const failure = workerStartupFailureRecord(error)
  process.stderr.write(`${JSON.stringify(failure)}\n`)
  if (terminal) {
    await terminal.handle(new Error(failure.safeCode), {
      code: 'WORKER_STARTUP_FAILURE',
      stage: failure.stage,
      safeCode: failure.safeCode,
    })
    return
  }
  process.exitCode = 1
})

function createProductParseRuntime(
  config: NodeConfig,
  llm: OpenAiCompatibleLlmProvider | undefined,
  memoryRuntime: AgentMemoryRuntime | undefined,
  runPipeline: AgentRunPipeline,
) {
  if (!config.storage.enabled) return undefined
  const storage = config.storage
  if (!storage.endpoint || !storage.region || !storage.accessKeyId || !storage.secretAccessKey || !storage.bucket) {
    throw new Error('Phase one worker storage is not fully configured')
  }
  if (!llm) {
    throw new Error('Phase one worker LLM is not fully configured')
  }
  const client = new S3Client({
    endpoint: storage.endpoint,
    region: storage.region,
    forcePathStyle: storage.forcePathStyle,
    credentials: {
      accessKeyId: storage.accessKeyId,
      secretAccessKey: storage.secretAccessKey,
    },
  })
  const visionProvider = createProductVisionProvider(config)
  return {
    processor: new ProductParseProcessor({
      storage: new S3ObjectStorageProvider({ client, bucket: storage.bucket }),
      extractors: new DocumentExtractorRegistry(),
      llm,
      ...(visionProvider ? { visionProvider } : {}),
      providerProvenance: {
        providerKey: 'openai-compatible',
        model: config.llm.model!,
        adapterVersion: OPENAI_COMPATIBLE_ADAPTER_VERSION,
      },
      knowledgeStore: new KnowledgeStore(),
      runPipeline,
      ...(memoryRuntime ? { memoryRuntime } : {}),
    }),
    start: async () => undefined,
    stop: async () => { client.destroy() },
  }
}

function createProductVisionProvider(config: NodeConfig): ImageEvidenceProvider | undefined {
  const vision = config.productVision
  if (!vision.enabled || !vision.baseUrl || !vision.apiKey || !vision.model) return undefined
  return {
    llm: new OpenAiCompatibleLlmProvider({
      baseUrl: vision.baseUrl,
      apiKey: vision.apiKey,
      model: vision.model,
      timeoutMs: vision.timeoutMs,
      maxInputCharacters: visionAdapterMaxInputCharacters(vision.maxTransportBytes),
      maxOutputTokens: vision.maxOutputTokens,
    }),
    identity: {
      providerKey: 'openai-compatible-vision',
      model: vision.model,
      profileVersion: vision.profileVersion,
      adapterVersion: OPENAI_COMPATIBLE_ADAPTER_VERSION,
    },
    budget: {
      maxTransportBytes: vision.maxTransportBytes,
      maxDimension: vision.maxDimension,
      jpegQuality: vision.jpegQuality,
    },
  }
}

function createProductEvidenceRuntime(config: NodeConfig, llm: ReturnType<typeof createLlmProvider>) {
  if (!config.storage.enabled) return undefined
  const storage = config.storage
  if (!storage.endpoint || !storage.region || !storage.accessKeyId || !storage.secretAccessKey || !storage.bucket) {
    throw new Error('Phase one worker storage is not fully configured')
  }
  const client = new S3Client({
    endpoint: storage.endpoint,
    region: storage.region,
    forcePathStyle: storage.forcePathStyle,
    credentials: {
      accessKeyId: storage.accessKeyId,
      secretAccessKey: storage.secretAccessKey,
    },
  })
  const outbox = new OutboxStore({
    batchSize: config.reliability.outboxBatchSize,
    leaseMs: config.reliability.outboxLeaseMs,
    maxAttempts: config.reliability.outboxMaxAttempts,
    maxAgeMs: config.reliability.outboxMaxAgeHours * 60 * 60 * 1_000,
    maxDelayMs: config.reliability.outboxMaxDelayMs,
  })
  const extractors = new DocumentExtractorRegistry()
  return {
    processor: new ProductEvidenceProcessor({
      storage: new S3ObjectStorageProvider({ client, bucket: storage.bucket }),
      extractors,
      assetLimits: extractors.limits,
      visionReader: createProductEvidenceVisionProvider(),
      evidenceStore: new ProductJobStore(new JobStore(outbox, new EventStore())),
      ...(llm === undefined ? {} : { llm }),
      knowledgeStore: new KnowledgeStore(),
    }),
    start: async () => undefined,
    stop: async () => { client.destroy() },
  }
}

function createMemoryGateway(
  config: NodeConfig,
  router: MemoryBankRouter = new MemoryBankRouter(config.memory.globalBankSeed),
): DefaultMemoryGateway | undefined {
  const memory = config.memory
  if (!memory.enabled || !memory.hindsightBaseUrl) return undefined
  return new DefaultMemoryGateway({
    repository: new PrismaMemoryRepository(),
    engine: new HindsightMemoryEngine({
      baseUrl: memory.hindsightBaseUrl,
      ...(memory.hindsightApiToken ? { apiToken: memory.hindsightApiToken } : {}),
      timeoutMs: memory.timeoutMs,
    }),
    router,
    businessFacts: new PrismaBusinessFactSource(),
  })
}

function createAgentMemoryRuntime(
  config: NodeConfig,
  registry: AgentMemoryRegistry,
  reporter: ErrorReporter,
): AgentMemoryRuntime {
  const bindings = new Map<string, Readonly<{
    gateway: DefaultMemoryGateway
    router: ProfileScopedMemoryBankRouter
  }>>()
  return new AgentMemoryRuntime({
    registry,
    gatewayFor: (agentId) => {
      const existing = bindings.get(agentId)
      if (existing) return existing
      const registration = registry.get(agentId)
      const router = new ProfileScopedMemoryBankRouter(
        registration.profile,
        config.memory.globalBankSeed,
      )
      const gateway = createMemoryGateway(config, router)
      if (!gateway) throw new Error('Agent memory gateway is not configured')
      const binding = { gateway, router }
      bindings.set(agentId, binding)
      return binding
    },
    onError: (error) => reporter.capture(new Error(error.code), error),
    onTelemetry: emitAgentMemoryTelemetry,
  })
}

function createMemoryEventProjectionRuntime(
  config: NodeConfig,
  reporter: ErrorReporter,
  gateway: DefaultMemoryGateway,
  registry: AgentMemoryRegistry,
  evidenceAuthorities: StaticEvidenceAuthorityRegistry,
  database: ReturnType<typeof getPrismaClient>,
): DependencyProbe {
  const receipts = new PrismaAgentMemoryReceipts(`memory-projector-${randomUUID()}`, database)
  return createMemoryEventProjectorRuntime(new MemoryEventProjectorCoordinator({
    tenants: new ActiveTenantCatalog(),
    registry,
    events: new PrismaAgentMemoryEventSource(database),
    projector: new AgentMemoryEventProjector({
      ...receipts.projectorDependencies(),
      gateway,
      authorities: evidenceAuthorities,
      onTelemetry: emitAgentMemoryTelemetry,
    }),
    batchSize: Math.min(config.reliability.eventBatchSize, 100),
    intervalMs: config.memory.consolidationIntervalMs,
    onError: (error) => reporter.capture(new Error(error.code), error),
  }))
}

function emitAgentMemoryTelemetry(event: Readonly<Record<string, unknown>>): void {
  process.stdout.write(`${JSON.stringify({ event: 'agent_memory', ...event })}\n`)
}

function createMemoryRuntime(config: NodeConfig, reporter: ErrorReporter): DependencyProbe | undefined {
  const memory = config.memory
  if (!memory.enabled || !memory.consolidatorEnabled) return undefined
  if (!memory.hindsightBaseUrl) throw new Error('Hindsight base URL is not configured')

  const engine = new HindsightMemoryEngine({
    baseUrl: memory.hindsightBaseUrl,
    ...(memory.hindsightApiToken ? { apiToken: memory.hindsightApiToken } : {}),
    timeoutMs: memory.timeoutMs,
  })
  const router = new MemoryBankRouter(memory.globalBankSeed)
  const coordinator = new MemoryConsolidationCoordinator({
    tenants: new ActiveTenantCatalog(),
    owners: new AgentMemoryOwnerCatalog(),
    consolidator: new MemoryConsolidator({
      repository: new PrismaMemoryRepository(),
      engine,
      router,
    }),
    intervalMs: memory.consolidationIntervalMs,
    onError: (error) => reporter.capture(new Error(error.code), error),
  })
  return createMemoryConsolidationRuntime({
    engine,
    coordinator,
    onUnavailable: (error) => reporter.capture(new Error(error.code), error),
  })
}

function createUploadMaintenanceRuntime(
  storage: NodeConfig['storage'],
  reporter: ErrorReporter,
): DependencyProbe {
  const { endpoint, region, accessKeyId, secretAccessKey, bucket } = storage
  if (!endpoint || !region || !accessKeyId || !secretAccessKey || !bucket) {
    throw new Error('Phase one worker storage is not fully configured')
  }

  let client: S3Client | undefined
  let role: DependencyProbe | undefined
  return {
    async start() {
      if (role) {
        await role.start()
        return
      }
      const candidate = new S3Client({
        endpoint,
        region,
        forcePathStyle: storage.forcePathStyle,
        credentials: {
          accessKeyId,
          secretAccessKey,
        },
      })
      const candidateRole = createUploadMaintenanceRole({
        maintenance: new UploadMaintenance(
          new S3ObjectStorageProvider({ client: candidate, bucket }),
          new ActiveTenantCatalog(),
        ),
        intervalMs: storage.maintenanceIntervalMs,
        batchSize: storage.maintenanceBatchSize,
        onError: (error) => reporter.capture(error, { code: 'UPLOAD_MAINTENANCE_FAILURE' }),
      })
      client = candidate
      role = candidateRole
      try {
        await candidateRole.start()
      } catch (error) {
        role = undefined
        client = undefined
        candidate.destroy()
        throw error
      }
    },
    async stop() {
      const currentRole = role
      const currentClient = client
      try {
        await currentRole?.stop()
      } finally {
        role = undefined
        client = undefined
        currentClient?.destroy()
      }
    },
  }
}

function createLlmProvider(config: NodeConfig) {
  const llm = config.llm
  if (!llm.enabled || !llm.baseUrl || !llm.apiKey || !llm.model) return undefined
  return new OpenAiCompatibleLlmProvider({
    baseUrl: llm.baseUrl,
    apiKey: llm.apiKey,
    model: llm.model,
    timeoutMs: llm.timeoutMs,
    maxInputCharacters: llm.maxInputCharacters,
    // Direct OpenAI egress must honour the local proxy (built-in fetch ignores proxy env vars).
    ...(new URL(llm.baseUrl).hostname === 'api.openai.com' ? { fetch: openAiOutboundFetch } : {}),
    // DashScope 兼容模式不认 max_completion_tokens，会静默回落到默认输出上限，
    // 大文档的结构化输出因此被截成非法 JSON——显式补 max_tokens。
    ...(llm.baseUrl.includes('dashscope') ? {
      // qwen 推理模型的思考会吃光输出预算（finish_reason=length、正文为空），提炼任务不需要 CoT。
      vendorRequestFields: { max_tokens: llm.maxOutputTokens, enable_thinking: false },
    } : {}),
    maxOutputTokens: llm.maxOutputTokens,
  })
}

function createTextGenerationProcessor(config: NodeConfig, llm: OpenAiCompatibleLlmProvider) {
  const model = config.llm.model
  if (!model) throw new Error('Phase one worker LLM model is not configured')
  const events = new EventStore()
  return new TextGenerationProcessor({
    llm,
    providerKey: 'openai-compatible',
    model,
    generations: new GenerationStore(new JobStore(new OutboxStore({
      batchSize: config.reliability.outboxBatchSize,
      leaseMs: config.reliability.outboxLeaseMs,
      maxAttempts: config.reliability.outboxMaxAttempts,
      maxAgeMs: config.reliability.outboxMaxAgeHours * 60 * 60 * 1_000,
      maxDelayMs: config.reliability.outboxMaxDelayMs,
    }), events)),
    assets: new AssetStore(),
    audit: new AuditService(),
    events,
  })
}
