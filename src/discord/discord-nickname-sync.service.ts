import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Client, GuildMember } from 'discord.js';
import { SyncService } from '../sync/sync.service';

@Injectable()
export class DiscordNicknameSyncService {
  private readonly logger = new Logger(DiscordNicknameSyncService.name);
  private readonly pending = new Map<string, Promise<void>>();

  constructor(
    private readonly client: Client,
    private readonly config: ConfigService,
    private readonly syncService: SyncService,
  ) {}

  async syncLinkedPlayer(
    minecraftUuid: string,
    minecraftName: string,
    knownMember?: GuildMember,
  ): Promise<void> {
    if (!this.isEnabled()) return;

    const guildId =
      knownMember?.guild.id ?? this.config.get<string>('GUILD_ID');
    if (!guildId) return;

    const link = await this.syncService.findByMinecraftUuid(minecraftUuid);
    if (!link?.isSynced || !link.discordId) return;
    const discordId = link.discordId;
    if (knownMember && knownMember.id !== discordId) return;

    const format = this.config.get<string>('NICKNAME_FORMAT', '{ign}');
    const nickname = format.replace('{ign}', () => minecraftName);

    await this.serialize(guildId, discordId, async () => {
      try {
        const guild =
          knownMember?.guild ?? (await this.client.guilds.fetch(guildId));
        const member = await guild.members.fetch({
          user: discordId,
          force: true,
        });
        if (member.nickname === nickname) return;

        const current =
          await this.syncService.findByMinecraftUuid(minecraftUuid);
        if (current?.isSynced && current.discordId === discordId) {
          await member.setNickname(nickname);
        }
      } catch (error) {
        this.logger.warn(
          `Cannot set nickname for ${discordId}: ${error instanceof Error ? error.message : String(error)}`,
        );
      }
    });
  }

  async resetUnlinkedMember(member: GuildMember): Promise<void> {
    if (
      !this.isEnabled() ||
      this.config.get<string>('RESET_NICKNAME_ON_UNSYNC', 'true') !== 'true'
    )
      return;

    await this.serialize(member.guild.id, member.id, async () => {
      const current = await member.guild.members.fetch({
        user: member.id,
        force: true,
      });
      const link = await this.syncService.findByDiscordId(member.id);
      if (!link?.isSynced && current.nickname !== null) {
        await current.setNickname(null);
      }
    });
  }

  private isEnabled(): boolean {
    return this.config.get<string>('ENABLE_NICKNAME_SYNC', 'false') === 'true';
  }

  private async serialize(
    guildId: string,
    discordId: string,
    task: () => Promise<void>,
  ): Promise<void> {
    const key = `${guildId}:${discordId}`;
    const previous = this.pending.get(key);
    const next = (previous ?? Promise.resolve()).catch(() => {}).then(task);
    this.pending.set(key, next);
    try {
      await next;
    } finally {
      if (this.pending.get(key) === next) this.pending.delete(key);
    }
  }
}
