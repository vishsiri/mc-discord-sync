import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Client, GuildMember } from 'discord.js';
import { RankSyncConfigService } from '../sync/rank-sync-config.service';

export interface DiscordUnsyncResult {
  memberFound: boolean;
  failedActions: string[];
}

@Injectable()
export class DiscordUnsyncService {
  private readonly logger = new Logger(DiscordUnsyncService.name);

  constructor(
    private readonly client: Client,
    private readonly config: ConfigService,
    private readonly rankSyncConfigService: RankSyncConfigService,
  ) {}

  async cleanupLinkedMember(discordId: string): Promise<DiscordUnsyncResult> {
    const guildId = this.config.get<string>('GUILD_ID');
    if (!guildId) {
      this.logger.warn(
        'Cannot clean up Discord member because GUILD_ID is not configured',
      );
      return { memberFound: false, failedActions: ['guild-not-configured'] };
    }

    const guild = await this.client.guilds.fetch(guildId).catch((error) => {
      this.logger.warn(
        `Cannot fetch guild ${guildId}: ${this.getErrorMessage(error)}`,
      );
      return null;
    });

    if (!guild) {
      return { memberFound: false, failedActions: ['guild-not-found'] };
    }

    const member = await guild.members.fetch(discordId).catch((error) => {
      this.logger.warn(
        `Cannot fetch member ${discordId}: ${this.getErrorMessage(error)}`,
      );
      return null;
    });

    if (!member) {
      return { memberFound: false, failedActions: [] };
    }

    return this.cleanupMember(member);
  }

  private async cleanupMember(
    member: GuildMember,
  ): Promise<DiscordUnsyncResult> {
    const failedActions: string[] = [];
    const roleIdsToRemove = new Set<string>();
    const syncedRoleId = this.config.get<string>('DISCORD_SYNCED_ROLE_ID');
    const boostRewardRoleId = this.config.get<string>(
      'DISCORD_BOOST_REWARD_ROLE_ID',
    );

    if (syncedRoleId) {
      roleIdsToRemove.add(syncedRoleId);
    }
    if (boostRewardRoleId) {
      roleIdsToRemove.add(boostRewardRoleId);
    }
    for (const mapping of this.rankSyncConfigService.getMappings()) {
      if (mapping.discordRoleId) {
        roleIdsToRemove.add(mapping.discordRoleId);
      }
    }

    for (const roleId of roleIdsToRemove) {
      if (!member.roles.cache.has(roleId)) {
        continue;
      }

      await member.roles.remove(roleId).catch((error) => {
        failedActions.push(`remove-role:${roleId}`);
        this.logger.warn(
          `Cannot remove role ${roleId} from ${member.id}: ${this.getErrorMessage(error)}`,
        );
      });
    }

    const restoreRoleId = this.config.get<string>('DISCORD_REMOVE_ROLE_ID');
    if (restoreRoleId && !member.roles.cache.has(restoreRoleId)) {
      await member.roles.add(restoreRoleId).catch((error) => {
        failedActions.push(`restore-role:${restoreRoleId}`);
        this.logger.warn(
          `Cannot restore role ${restoreRoleId} to ${member.id}: ${this.getErrorMessage(error)}`,
        );
      });
    }

    if (this.shouldResetNickname() && member.nickname !== null) {
      await member.setNickname(null).catch((error) => {
        failedActions.push('reset-nickname');
        this.logger.warn(
          `Cannot reset nickname for ${member.id}: ${this.getErrorMessage(error)}`,
        );
      });
    }

    return { memberFound: true, failedActions };
  }

  private shouldResetNickname(): boolean {
    return (
      this.config.get<string>('ENABLE_NICKNAME_SYNC', 'false') === 'true' &&
      this.config.get<string>('RESET_NICKNAME_ON_UNSYNC', 'true') === 'true'
    );
  }

  private getErrorMessage(error: unknown): string {
    return error instanceof Error ? error.message : String(error);
  }
}
