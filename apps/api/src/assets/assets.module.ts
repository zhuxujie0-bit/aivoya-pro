import { type DynamicModule, Module } from '@nestjs/common'
import type { NodeConfig } from '@aivoya/config'
import { AssetStore, AuditService, IdempotentCommandService, UploadStore, withTenantTransaction } from '@aivoya/database'

import { AuthModule } from '../auth/auth.module.js'
import { UploadsModule } from '../uploads/uploads.module.js'
import { AssetFoldersController } from './asset-folders.controller.js'
import { AssetFoldersService } from './asset-folders.service.js'
import { AssetsController } from './assets.controller.js'
import { AssetsService } from './assets.service.js'

@Module({})
export class AssetsModule {
  static register(
    config: NodeConfig,
    uploadsModule: DynamicModule = UploadsModule.register(config),
  ): DynamicModule {
    return {
      module: AssetsModule,
      imports: [AuthModule, uploadsModule],
      controllers: [AssetFoldersController, AssetsController],
      providers: [
        AuditService,
        AssetFoldersService,
        AssetsService,
        { provide: AssetStore, useFactory: (uploads: UploadStore) => new AssetStore(uploads), inject: [UploadStore] },
        { provide: IdempotentCommandService, useFactory: () => new IdempotentCommandService(withTenantTransaction, {
          ttlHours: config.reliability.idempotencyTtlHours,
          responseMaxBytes: config.reliability.idempotencyResponseMaxBytes,
          waitMs: config.reliability.idempotencyWaitMs,
        }) },
      ],
    }
  }
}
