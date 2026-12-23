import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  Headers,
  HttpCode,
  HttpStatus,
  Logger,
  Post,
  Param,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ModuleRef } from '@nestjs/core';
import { Client, User } from 'discord.js';
import { DiscordNicknameSyncService } from '../discord/discord-nickname-sync.service';
import { DiscordRankSyncService } from '../discord/discord-rank-sync.service';
import { DiscordUnsyncService } from '../discord/discord-unsync.service';
import { RedisService } from '../redis/redis.service';
import { BulkUpdateRankSyncDto } from './dto/bulk-update-rank-sync.dto';
import { GenerateSyncDto } from './dto/generate-sync.dto';
import { UpdateRankSyncDto } from './dto/update-rank-sync.dto';
import { RankSyncConfigService } from './rank-sync-config.service';
import { SyncService } from './sync.service';

@Controller('api/sync')
export class SyncController {
  private readonly logger = new Logger(SyncController.name);

  constructor(
    private readonly syncService: SyncService,
    private readonly config: ConfigService,
    private readonly redisService: RedisService,
    private readonly rankSyncConfigService: RankSyncConfigService,
    private readonly moduleRef: ModuleRef,
  ) {}

  @Post('generate')
  async generate(
    @Headers('x-secret-key') secretKey: string,
    @Body() dto: GenerateSyncDto,
  ) {
    this.validateSecretKey(secretKey);
    return this.syncService.generateCode(dto);
  }

  @Get('status/:uuid')
  async status(
    @Headers('x-secret-key') secretKey: string,
    @Param('uuid') uuid: string,
  ) {
    this.validateSecretKey(secretKey);
    const record = await this.syncService.findByMinecraftUuid(uuid);
    const discordProfile =
      record?.isSynced && record.discordId
        ? await this.resolveDiscordProfile(record.discordId)
        : this.emptyDiscordProfile(null);

    return {
      isSynced: record?.isSynced ?? false,
      minecraftName: record?.minecraftName ?? null,
      discordId: record?.discordId ?? null,
      ...discordProfile,
    };
  }

  @Post('nickname')
  @HttpCode(HttpStatus.NO_CONTENT)
  async syncNicknameOnJoin(
    @Headers('x-secret-key') secretKey: string,
    @Body('minecraftUuid') minecraftUuid: unknown,
    @Body('minecraftName') minecraftName: unknown,
  ): Promise<void> {
    this.validateSecretKey(secretKey);
    if (
      typeof minecraftUuid !== 'string' ||
      !/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(minecraftUuid) ||
      typeof minecraftName !== 'string' ||
      !minecraftName.trim() ||
      minecraftName.length > 32 ||
      /\p{Cc}/u.test(minecraftName)
    ) {
      throw new BadRequestException('Invalid Minecraft player identity');
    }

    const nicknameSync = this.moduleRef.get(DiscordNicknameSyncService, {
      strict: false,
    });
    await nicknameSync.syncLinkedPlayer(minecraftUuid, minecraftName.trim());
  }

  @Post('rank')
  async syncRank(
    @Headers('x-secret-key') secretKey: string,
    @Body() dto: UpdateRankSyncDto,
  ) {
    this.validateSecretKey(secretKey);
    return this.processRankSync(dto);
  }

  @Post('rank/bulk')
  async syncRankBulk(
    @Headers('x-secret-key') secretKey: string,
    @Body() dto: BulkUpdateRankSyncDto,
  ) {
    this.validateSecretKey(secretKey);

    const items = Array.isArray(dto.items) ? dto.items : [];
    const results: Awaited<ReturnType<SyncController['processRankSync']>>[] =
      [];
    for (const item of items) {
      results.push(await this.processRankSync(item));
    }

    return { items: results };
  }

  @Delete('unlink/:uuid')
  async unlink(
    @Headers('x-secret-key') secretKey: string,
    @Param('uuid') uuid: string,
  ) {
    this.validateSecretKey(secretKey);
    const result = await this.syncService.unsyncByMinecraftUuid(uuid);
    await this.redisService.publishUnsync(result);
    const discordCleanup = await this.cleanupDiscordAccount(result.discordId);
    return {
      success: true,
      minecraftUuid: result.minecraftUuid,
      minecraftName: result.minecraftName,
      discordCleanup,
    };
  }

  @Delete('admin/unlink/:identifier')
  async adminUnlink(
    @Headers('x-secret-key') secretKey: string,
    @Param('identifier') identifier: string,
  ) {
    this.validateSecretKey(secretKey);
    const result =
      await this.syncService.unsyncByMinecraftIdentifier(identifier);
    await this.redisService.publishUnsync(result);
    const discordCleanup = await this.cleanupDiscordAccount(result.discordId);
    return {
      success: true,
      minecraftUuid: result.minecraftUuid,
      minecraftName: result.minecraftName,
      discordCleanup,
    };
  }

  private validateSecretKey(key: string) {
    const expected = this.config.getOrThrow<string>('API_SECRET_KEY');
    if (key !== expected) {
      throw new UnauthorizedException('Invalid secret key');
    }
  }

  private getDiscordRankSyncService(): DiscordRankSyncService | null {
    try {
      return this.moduleRef.get(DiscordRankSyncService, { strict: false });
    } catch {
      this.logger.warn('Discord rank sync service is not available');
      return null;
    }
  }

  private getDiscordClient(): Client | null {
    try {
      return this.moduleRef.get(Client, { strict: false });
    } catch {
      return null;
    }
  }

  private getDiscordUnsyncService(): DiscordUnsyncService | null {
    try {
      return this.moduleRef.get(DiscordUnsyncService, { strict: false });
    } catch {
      return null;
    }
  }

  private async cleanupDiscordAccount(discordId: string | null) {
    if (!discordId) {
      return { attempted: false, memberFound: false, failedActions: [] };
    }

    const service = this.getDiscordUnsyncService();
    if (!service) {
      return { attempted: false, memberFound: false, failedActions: [] };
    }

    const result = await service.cleanupLinkedMember(discordId);
    return { attempted: true, ...result };
  }

  private async resolveDiscordProfile(discordId: string) {
    const client = this.getDiscordClient();
    if (!client) {
      return this.emptyDiscordProfile(discordId);
    }

    const user = await client.users.fetch(discordId).catch((error) => {
      this.logger.warn(
        `Cannot fetch Discord profile ${discordId}: ${this.getErrorMessage(error)}`,
      );
      return null;
    });

    if (!user) {
      return this.emptyDiscordProfile(discordId);
    }

    return this.createDiscordProfile(user);
  }

  private createDiscordProfile(user: User) {
    const discordDisplayName = user.globalName ?? user.username;

    return {
      discordName: discordDisplayName,
      discordUsername: user.username,
      discordDisplayName,
      discordAvatarUrl: user.displayAvatarURL({ size: 256 }),
      discordProfileUrl: `https://discord.com/users/${user.id}`,
    };
  }

  private emptyDiscordProfile(discordId: string | null) {
    return {
      discordName: null,
      discordUsername: null,
      discordDisplayName: null,
      discordAvatarUrl: null,
      discordProfileUrl: discordId
        ? `https://discord.com/users/${discordId}`
        : null,
    };
  }

  private getErrorMessage(error: unknown): string {
    return error instanceof Error ? error.message : String(error);
  }

  private async processRankSync(dto: UpdateRankSyncDto) {
    const serverId = this.rankSyncConfigService.normalizeServerId(dto.serverId);
    const record = await this.syncService.findByMinecraftUuid(
      dto.minecraftUuid,
    );
    const resolution = this.rankSyncConfigService.resolve(
      serverId,
      dto.groups ?? [],
    );
    const discordRankSyncService = this.getDiscordRankSyncService();

    let discordApplied = false;

    if (record?.isSynced && record.discordId && discordRankSyncService) {
      discordApplied = await discordRankSyncService.syncMemberRoles(
        record.discordId,
        serverId,
        resolution.series,
      );
    }

    await this.redisService.publishRankSync({
      serverId,
      minecraftUuid: dto.minecraftUuid,
      minecraftName: record?.minecraftName ?? dto.minecraftName ?? null,
      discordId: record?.discordId ?? null,
      selectedRanks: resolution.selectedRanks.map((rank) => ({
        key: rank.key,
        series: rank.series,
        weight: rank.weight,
        minecraftGroup: rank.minecraftGroup,
        discordRoleId: rank.discordRoleId,
      })),
      selectedRank: resolution.selected
        ? {
            key: resolution.selected.key,
            series: resolution.selected.series,
            weight: resolution.selected.weight,
            minecraftGroup: resolution.selected.minecraftGroup,
            discordRoleId: resolution.selected.discordRoleId,
          }
        : null,
      minecraftGroupToAdd: resolution.minecraftGroupToAdd,
      minecraftGroupsToAdd: resolution.minecraftGroupsToAdd,
      minecraftGroupsToRemove: resolution.minecraftGroupsToRemove,
      sourceGroups: dto.groups ?? [],
    });

    return {
      serverId,
      minecraftUuid: dto.minecraftUuid,
      isSynced: record?.isSynced ?? false,
      discordApplied,
      effectiveRank: resolution.selected
        ? {
            key: resolution.selected.key,
            series: resolution.selected.series,
            weight: resolution.selected.weight,
            minecraftGroup: resolution.selected.minecraftGroup,
            discordRoleId: resolution.selected.discordRoleId,
          }
        : null,
      effectiveRanks: resolution.selectedRanks.map((rank) => ({
        key: rank.key,
        series: rank.series,
        weight: rank.weight,
        minecraftGroup: rank.minecraftGroup,
        discordRoleId: rank.discordRoleId,
      })),
      minecraftGroupToAdd: resolution.minecraftGroupToAdd,
      minecraftGroupsToAdd: resolution.minecraftGroupsToAdd,
      minecraftGroupsToRemove: resolution.minecraftGroupsToRemove,
    };
  }
}
