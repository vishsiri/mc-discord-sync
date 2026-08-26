import { Module } from '@nestjs/common';
import { SyncModule } from '../sync/sync.module';
import { PasswordResetGateway } from './password-reset.gateway';
import { PasswordResetService } from './password-reset.service';
import { PendingPasswordResetStore } from './pending-password-reset.store';

@Module({
  imports: [SyncModule],
  providers: [
    PasswordResetGateway,
    PasswordResetService,
    PendingPasswordResetStore,
  ],
  exports: [PasswordResetService],
})
export class PasswordResetModule {}
