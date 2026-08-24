import { type DynamicModule, Module } from '@nestjs/common'
import type { NodeConfig } from '@aivoya/config'
import { OpenAiCompatibleLlmProvider } from '@aivoya/provider-sdk'
import { AuthModule } from '../auth/auth.module.js'
import { LeadSearchImageService } from './image-input.js'
import {
  LEAD_SEARCH_LLM_PROVIDER,
  LeadSearchPlannerService,
} from './lead-search-planner.service.js'
import { LeadSearchPlansController } from './lead-search-plans.controller.js'
import { LeadSearchPlansUnavailableController } from './lead-search-plans-unavailable.controller.js'

@Module({})
export class LeadSearchPlansModule {
  static unavailable(): DynamicModule {
    return {
      module: LeadSearchPlansModule,
      imports: [AuthModule],
      controllers: [LeadSearchPlansUnavailableController],
    }
  }

  static register(config: NodeConfig, uploadsModule: DynamicModule): DynamicModule {
    const llm = config.llm
    if (!llm.enabled || !llm.baseUrl || !llm.apiKey || !llm.model) {
      throw new Error('Lead planner LLM is not fully configured')
    }
    return {
      module: LeadSearchPlansModule,
      imports: [AuthModule, uploadsModule],
      controllers: [LeadSearchPlansController],
      providers: [
        LeadSearchPlannerService,
        LeadSearchImageService,
        {
          provide: LEAD_SEARCH_LLM_PROVIDER,
          useFactory: () => new OpenAiCompatibleLlmProvider({
            baseUrl: llm.baseUrl!, apiKey: llm.apiKey!, model: llm.model!,
            timeoutMs: llm.timeoutMs,
            maxInputCharacters: llm.maxInputCharacters,
            maxOutputTokens: llm.maxOutputTokens,
          }),
        },
      ],
    }
  }
}
