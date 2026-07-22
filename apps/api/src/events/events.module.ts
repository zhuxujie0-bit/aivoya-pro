import { type DynamicModule, Module } from '@nestjs/common'
import type { NodeConfig } from '@aivoya/config'
import { AuthModule } from '../auth/auth.module.js'
import { EventsController } from './events.controller.js'
import { PgEventListener } from './pg-event-listener.js'
import { SseConnectionRegistry } from './sse-connection-registry.js'
import { EVENTS_NODE_CONFIG, SseStreamService } from './sse-stream.service.js'

@Module({})
export class EventsModule {
  static register(config: NodeConfig): DynamicModule {
    return {
      module: EventsModule,
      imports: [AuthModule],
      controllers: [EventsController],
      providers: [
        { provide: EVENTS_NODE_CONFIG, useValue: config },
        {
          provide: PgEventListener,
          useFactory: () => new PgEventListener(config.databaseUrl),
        },
        {
          provide: SseConnectionRegistry,
          useFactory: () => new SseConnectionRegistry(config.reliability),
        },
        SseStreamService,
      ],
    }
  }
}
