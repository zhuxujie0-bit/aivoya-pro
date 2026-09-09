import { type DynamicModule, Module } from '@nestjs/common'
import type { NodeConfig } from '@aivoya/config'
import { AuthModule } from '../auth/auth.module.js'
import { MembersController } from './members.controller.js'
import { MEMBER_PROVISIONER, MembersService } from './members.service.js'
import { MemberProvisioner } from './member-provisioner.js'
import { InvitesController } from './invites.controller.js'
import { InvitesService } from './invites.service.js'
import { InviteAcceptService } from './invite-accept.service.js'
import { InviteAcceptController } from './invite-accept.controller.js'

@Module({})
export class MembersModule {
  static register(config: NodeConfig): DynamicModule {
    // Provisioning writes users + password_credentials, which the runtime app role cannot do.
    // Use a role that can `SET LOCAL ROLE aivoya_owner` (the migrator DSN, as seed.ts does).
    // When absent, list stays available but create/update return 503 MEMBER_PROVISIONING_UNAVAILABLE.
    const provisioningUrl =
      process.env.MEMBER_PROVISIONING_DATABASE_URL ?? process.env.DATABASE_DIRECT_URL ?? null
    void config
    return {
      module: MembersModule,
      imports: [AuthModule],
      controllers: [MembersController, InvitesController, InviteAcceptController],
      providers: [
        MembersService,
        InvitesService,
        InviteAcceptService,
        {
          provide: MEMBER_PROVISIONER,
          useValue: provisioningUrl ? new MemberProvisioner(provisioningUrl) : null,
        },
      ],
      exports: [MembersService, InvitesService, InviteAcceptService],
    }
  }
}
