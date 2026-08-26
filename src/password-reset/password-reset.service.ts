import {
  ForbiddenException,
  HttpException,
  HttpStatus,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { SyncService } from '../sync/sync.service';
import { PasswordResetGateway } from './password-reset.gateway';
import { PendingPasswordResetStore } from './pending-password-reset.store';
import type { PasswordResetResponse } from './password-reset.types';

@Injectable()
export class PasswordResetService {
  private readonly selfServiceCooldownMs = 60_000;
  private readonly lastSelfServiceChange = new Map<string, number>();

  constructor(
    private readonly syncService: SyncService,
    private readonly pendingStore: PendingPasswordResetStore,
    private readonly gateway: PasswordResetGateway,
  ) {}

  async beginAdmin(
    actorDiscordId: string,
    target: { discordId?: string; minecraft?: string },
  ) {
    const record = target.discordId
      ? await this.syncService.findByDiscordId(target.discordId)
      : await this.findByMinecraftIdentifier(target.minecraft!);

    if (!record?.isSynced || !record.discordId) {
      throw new NotFoundException('ไม่พบบัญชี Minecraft ที่ Sync อยู่');
    }

    return this.pendingStore.create(
      actorDiscordId,
      {
        minecraftUuid: record.minecraftUuid,
        minecraftName: record.minecraftName,
        discordId: record.discordId,
      },
      'ADMIN',
    );
  }

  async beginSelf(actorDiscordId: string) {
    const record = await this.syncService.findByDiscordId(actorDiscordId);
    if (!record?.isSynced || record.discordId !== actorDiscordId) {
      throw new NotFoundException(
        'Discord ของคุณยังไม่ได้ Sync กับบัญชี Minecraft',
      );
    }

    return this.pendingStore.create(
      actorDiscordId,
      {
        minecraftUuid: record.minecraftUuid,
        minecraftName: record.minecraftName,
        discordId: record.discordId,
      },
      'SELF',
    );
  }

  async complete(
    token: string,
    actorDiscordId: string,
    newPassword: string,
    hasManageGuild: boolean,
  ): Promise<PasswordResetResponse> {
    const pending = this.pendingStore.consume(token, actorDiscordId);
    if (!pending) {
      throw new NotFoundException('คำขอนี้หมดอายุหรือถูกใช้งานแล้ว');
    }
    if (pending.scope === 'ADMIN' && !hasManageGuild) {
      throw new ForbiddenException(
        'คุณไม่มีสิทธิ์ Manage Server สำหรับคำสั่งนี้',
      );
    }
    if (
      pending.scope === 'SELF' &&
      pending.identity.discordId !== actorDiscordId
    ) {
      throw new ForbiddenException('คำขอนี้ไม่ใช่ของบัญชี Discord คุณ');
    }

    const startedAt = Date.now();
    if (pending.scope === 'SELF') {
      const lastChange = this.lastSelfServiceChange.get(actorDiscordId) ?? 0;
      if (startedAt - lastChange < this.selfServiceCooldownMs) {
        throw new HttpException(
          'กรุณารอ 60 วินาทีก่อนเปลี่ยนรหัสผ่านอีกครั้ง',
          HttpStatus.TOO_MANY_REQUESTS,
        );
      }
      this.lastSelfServiceChange.set(actorDiscordId, startedAt);
    }

    try {
      return await this.gateway.changePassword(
        actorDiscordId,
        pending.identity,
        newPassword,
      );
    } catch (error) {
      if (
        pending.scope === 'SELF' &&
        this.lastSelfServiceChange.get(actorDiscordId) === startedAt
      ) {
        this.lastSelfServiceChange.delete(actorDiscordId);
      }
      throw error;
    }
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
