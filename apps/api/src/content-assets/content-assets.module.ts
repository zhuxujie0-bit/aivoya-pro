import { type DynamicModule, Module } from '@nestjs/common'

import { AuthModule } from '../auth/auth.module.js'
import {
  CONTENT_ASSET_WORKFLOW_PORT,
  type ContentAssetWorkflowPort,
  UnavailableContentAssetWorkflow,
} from './content-asset-workflow.port.js'
import { ContentAssetsController } from './content-assets.controller.js'
import { ContentAssetsService } from './content-assets.service.js'
import { ContentAssetUploadsController } from './content-asset-uploads.controller.js'

@Module({})
export class ContentAssetsModule {
  static register(
    workflow: ContentAssetWorkflowPort = new UnavailableContentAssetWorkflow(),
    uploadsModule?: DynamicModule,
  ): DynamicModule {
    return {
      module: ContentAssetsModule,
      imports: [AuthModule, ...(uploadsModule ? [uploadsModule] : [])],
      controllers: [ContentAssetsController, ...(uploadsModule ? [ContentAssetUploadsController] : [])],
      providers: [
        ContentAssetsService,
        { provide: CONTENT_ASSET_WORKFLOW_PORT, useValue: workflow },
      ],
      exports: [CONTENT_ASSET_WORKFLOW_PORT],
    }
  }
}
