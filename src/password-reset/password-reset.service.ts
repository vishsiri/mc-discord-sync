import {
  BadRequestException,
  ForbiddenException,
  HttpException,
  HttpStatus,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { SyncService } from '../sync/sync.service';
import { PasswordResetGateway } from './password-reset.gateway';
import { PendingPasswordResetStore } from './pending-password-reset.store';
import type {
  PasswordResetAdminTarget,
  PasswordResetIdentity,
  PasswordResetResponse,
} from './password-reset.types';

@Injectable()
export class PasswordResetService {
  private readonly selfServiceCooldownMs = 60_000;
  private readonly lastSelfServiceChange = new Map<string, number>();

  constructor(
    private readonly syncService: SyncService,
    private readonly pendingStore: PendingPasswordResetStore,
    private readonly gateway: PasswordResetGateway,
  ) {}

  beginAdmin(actorDiscordId: string, target: PasswordResetAdminTarget) {
    const normalizedTarget =
      target.kind === 'MINECRAFT'
        ? this.normalizeDirectMinecraftTarget(target.minecraft)
        : target;
    return this.pendingStore.create(actorDiscordId, normalizedTarget);
  }

  prepareAdmin(token: string, actorDiscordId: string, hasManageGuild: boolean) {
    if (!hasManageGuild) {
      throw new ForbiddenException(
        'คุณไม่มีสิทธิ์ Manage Server สำหรับคำสั่งนี้',
      );
    }
    const pending = this.pendingStore.find(token, actorDiscordId);
    if (!pending) {
      throw new NotFoundException('คำขอนี้หมดอายุหรือไม่ใช่คำขอของคุณ');
    }
    return pending;
  }

  async prepareSelf(actorDiscordId: string): Promise<PasswordResetIdentity> {
    return this.resolveSelfIdentity(actorDiscordId);
  }

  async completeSelf(
    actorDiscordId: string,
    newPassword: string,
  ): Promise<PasswordResetResponse> {
    const identity = await this.resolveSelfIdentity(actorDiscordId);
    const startedAt = Date.now();
    const lastChange = this.lastSelfServiceChange.get(actorDiscordId) ?? 0;
    if (startedAt - lastChange < this.selfServiceCooldownMs) {
      throw new HttpException(
        'กรุณารอ 60 วินาทีก่อนเปลี่ยนรหัสผ่านอีกครั้ง',
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
    this.lastSelfServiceChange.set(actorDiscordId, startedAt);

    try {
      return await this.gateway.changePassword(
        actorDiscordId,
        identity,
        newPassword,
      );
    } catch (error) {
      if (this.lastSelfServiceChange.get(actorDiscordId) === startedAt) {
        this.lastSelfServiceChange.delete(actorDiscordId);
      }
      throw error;
    }
  }

  private async resolveSelfIdentity(
    actorDiscordId: string,
  ): Promise<PasswordResetIdentity> {
    const record = await this.syncService.findByDiscordId(actorDiscordId);
    if (!record?.isSynced || record.discordId !== actorDiscordId) {
      throw new NotFoundException(
        'Discord ของคุณยังไม่ได้ Sync กับบัญชี Minecraft',
      );
    }

    return {
      minecraftUuid: record.minecraftUuid,
      minecraftName: record.minecraftName,
      discordId: record.discordId,
    };
  }

  async completeAdmin(
    token: string,
    actorDiscordId: string,
    newPassword: string,
    hasManageGuild: boolean,
  ): Promise<PasswordResetResponse> {
    if (!hasManageGuild) {
      throw new ForbiddenException(
        'คุณไม่มีสิทธิ์ Manage Server สำหรับคำสั่งนี้',
      );
    }
    const pending = this.pendingStore.consume(token, actorDiscordId);
    if (!pending) {
      throw new NotFoundException('คำขอนี้หมดอายุหรือถูกใช้งานแล้ว');
    }

    const identity =
      pending.target.kind === 'DISCORD'
        ? await this.resolveSyncedDiscordIdentity(pending.target.discordId)
        : this.createDirectMinecraftIdentity(pending.target.minecraft);
    return this.gateway.changePassword(actorDiscordId, identity, newPassword);
  }

  private async resolveSyncedDiscordIdentity(
    discordId: string,
  ): Promise<PasswordResetIdentity> {
    const record = await this.syncService.findByDiscordId(discordId);
    if (!record?.isSynced || !record.discordId) {
      throw new NotFoundException('ไม่พบบัญชี Minecraft ที่ Sync อยู่');
    }
    return {
      minecraftUuid: record.minecraftUuid,
      minecraftName: record.minecraftName,
      discordId: record.discordId,
    };
  }

  private createDirectMinecraftIdentity(
    identifier: string,
  ): PasswordResetIdentity {
    const target = this.normalizeDirectMinecraftTarget(identifier);
    return this.isMinecraftUuid(target.minecraft)
      ? { minecraftUuid: target.minecraft }
      : { minecraftName: target.minecraft };
  }

  private normalizeDirectMinecraftTarget(
    identifier: string,
  ): Extract<PasswordResetAdminTarget, { kind: 'MINECRAFT' }> {
    const normalized = identifier.trim();
    if (this.isMinecraftUuid(normalized)) {
      return { kind: 'MINECRAFT', minecraft: normalized.toLowerCase() };
    }
    if (/^[^\p{Cc}\p{Cs}\s`\\/]{1,48}$/u.test(normalized)) {
      return { kind: 'MINECRAFT', minecraft: normalized };
    }
    throw new BadRequestException(
      'player ต้องเป็น Java/Floodgate Username หรือ UUID ที่ถูกต้อง',
    );
  }

  private isMinecraftUuid(value: string): boolean {
    return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
      value,
    );
  }
}
