import {
  type DynamicModule,
  type MiddlewareConsumer,
  Module,
  type NestModule,
} from '@nestjs/common'
import { APP_FILTER, APP_INTERCEPTOR, HttpAdapterHost } from '@nestjs/core'
import type { NodeConfig } from '@aivoya/config'
import { createLogger, NoopErrorReporter, type ErrorReporter, type Logger } from '@aivoya/observability'
import { HealthModule } from './health/health.module.js'
import type { HealthDependency } from './health/health.types.js'
import { RequestContextMiddleware } from './common/request-context.middleware.js'
import { APP_LOGGER, HttpLoggingInterceptor } from './common/http-logging.interceptor.js'
import { buildAuthImports } from './auth/auth-module.factory.js'
import { ErrorReportingExceptionFilter } from './common/error-reporting-exception.filter.js'
import { SystemTestModule } from './system-test/system-test.module.js'
import { EventsModule } from './events/events.module.js'
import { SystemJobsModule } from './system-jobs/system-jobs.module.js'
import { UploadsModule } from './uploads/uploads.module.js'
import { ProductsModule } from './products/products.module.js'
import { JobsModule } from './jobs/jobs.module.js'
import { KnowledgeModule } from './knowledge/knowledge.module.js'
import { AssetsModule } from './assets/assets.module.js'
import { ContentGenerationModule } from './content-generation/content-generation.module.js'
import { LeadSearchPlansModule } from './lead-search-plans/lead-search-plans.module.js'
import { LeadsModule } from './leads/leads.module.js'
import { MembersModule } from './members/members.module.js'
import { BillingAdminModule } from './admin/billing-admin.module.js'
import { PaymentsModule } from './payments/payments.module.js'
import { PricingModule } from './pricing/pricing.module.js'
import { CreditsModule } from './credits/credits.module.js'
import { ContentAssetsModule } from './content-assets/content-assets.module.js'
import { ProductionContentAssetWorkflow } from './content-assets/production-content-asset-workflow.js'
import { AgentRunsModule } from './agent-runs/agent-runs.module.js'
import { AgentRunReadsModule } from './agent-runs/agent-run-reads.module.js'
import { BrandProfilesModule } from './brand-profiles/brand-profiles.module.js'

export const ERROR_REPORTER = Symbol('ERROR_REPORTER')

@Module({})
export class AppModule implements NestModule {
  static register(
    config: NodeConfig,
    logger: Logger = createLogger({
      service: config.serviceName,
      environment: config.appEnv,
      version: config.appVersion,
      level: config.logLevel,
    }),
    errorReporter: ErrorReporter = new NoopErrorReporter(),
    healthDependencies: readonly HealthDependency[] = [],
    closeHealthResources: () => Promise<void> = async () => undefined,
  ): DynamicModule {
    const environmentImports = config.appEnv === 'development'
      ? [SystemTestModule.register(config)]
      : []
    const uploadsModule = config.storage.enabled ? UploadsModule.register(config) : undefined
    const phaseOneImports = uploadsModule
      ? [
          uploadsModule,
          ProductsModule.register(config),
          JobsModule.register(config),
          KnowledgeModule.register(config),
          AssetsModule.register(config, uploadsModule),
          ContentGenerationModule.register(config),
          ContentAssetsModule.register(new ProductionContentAssetWorkflow(config), uploadsModule),
          AgentRunsModule.register(config),
        ]
      : []
    const leadPlannerImports = [uploadsModule && config.llm.enabled
      ? LeadSearchPlansModule.register(config, uploadsModule)
      : LeadSearchPlansModule.unavailable()]
    return {
      module: AppModule,
      imports: [
        ...buildAuthImports(config),
        BrandProfilesModule,
        AgentRunReadsModule,
        EventsModule.register(config),
        SystemJobsModule.register(config),
        ...phaseOneImports,
        ...leadPlannerImports,
        LeadsModule.register(config),
        MembersModule.register(config),
        BillingAdminModule.register(config),
        PaymentsModule.register(config),
        PricingModule,
        // 桌面端扣费：注册在 phaseOneImports 之外，因为它不依赖对象存储
        // （uploadsModule 缺失时 phaseOne 整组不挂载，而扣费必须始终可用）。
        CreditsModule,
        HealthModule.register(healthDependencies, closeHealthResources),
        ...environmentImports,
      ],
      providers: [
        { provide: APP_LOGGER, useValue: logger },
        { provide: ERROR_REPORTER, useValue: errorReporter },
        {
          provide: APP_FILTER,
          useFactory: (reporter: ErrorReporter, adapterHost: HttpAdapterHost) =>
            new ErrorReportingExceptionFilter(reporter, adapterHost),
          inject: [ERROR_REPORTER, HttpAdapterHost],
        },
        HttpLoggingInterceptor,
        { provide: APP_INTERCEPTOR, useExisting: HttpLoggingInterceptor },
      ],
    }
  }

  configure(consumer: MiddlewareConsumer): void {
    consumer.apply(RequestContextMiddleware).forRoutes('*')
  }
}
