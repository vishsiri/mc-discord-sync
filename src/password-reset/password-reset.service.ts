import { Injectable, NotFoundException } from '@nestjs/common';
import { SyncService } from '../sync/sync.service';
import { PasswordResetGateway } from './password-reset.gateway';
import { PendingPasswordResetStore } from './pending-password-reset.store';
import type { PasswordResetResponse } from './password-reset.types';

@Injectable()
export class PasswordResetService {
  constructor(
    private readonly syncService: SyncService,
    private readonly pendingStore: PendingPasswordResetStore,
    private readonly gateway: PasswordResetGateway,
  ) {}

  async begin(
    actorDiscordId: string,
    target: { discordId?: string; minecraft?: string },
  ) {
    const record = target.discordId
      ? await this.syncService.findByDiscordId(target.discordId)
      : await this.findByMinecraftIdentifier(target.minecraft!);

    if (!record?.isSynced || !record.discordId) {
      throw new NotFoundException('ไม่พบบัญชี Minecraft ที่ Sync อยู่');
    }

    return this.pendingStore.create(actorDiscordId, {
      minecraftUuid: record.minecraftUuid,
      minecraftName: record.minecraftName,
      discordId: record.discordId,
    });
  }

  async complete(
    token: string,
    actorDiscordId: string,
    newPassword: string,
  ): Promise<PasswordResetResponse> {
    const pending = this.pendingStore.consume(token, actorDiscordId);
    if (!pending) {
      throw new NotFoundException('คำขอนี้หมดอายุหรือถูกใช้งานแล้ว');
    }
    return this.gateway.changePassword(
      actorDiscordId,
      pending.identity,
      newPassword,
    );
  }

  private async findByMinecraftIdentifier(identifier: string) {
    const normalized = identifier.trim();
    return this.isMinecraftUuid(normalized)
      ? this.syncService.findByMinecraftUuid(normalized)
      : this.syncService.findByMinecraftName(normalized);
  }

  private isMinecraftUuid(value: string): boolean {
    return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
      value,
    );
  }
}
