import { Injectable } from '@nestjs/common';
import { User } from 'discord.js';
import type { SlashCommandContext } from 'necord';
import { Context, Options, SlashCommand, StringOption, UserOption } from 'necord';
import { SyncService } from '../../sync/sync.service';
import { DiscordEmbedConfigService } from '../discord-embed-config.service';

class WhoisOptions {
  @UserOption({
    name: 'discord',
    description: 'ค้นหาจาก Discord User',
    required: false,
  })
  discord: User | null;

  @StringOption({
    name: 'minecraft',
    description: 'ค้นหาจาก Minecraft Name',
    required: false,
  })
  minecraft: string | null;
}

@Injectable()
export class WhoisCommand {
  constructor(
    private readonly syncService: SyncService,
    private readonly embedConfig: DiscordEmbedConfigService,
  ) {}

  @SlashCommand({
    name: 'whois',
    description: 'ตรวจสอบสถานะ Sync ของผู้เล่น',
    defaultMemberPermissions: ['ManageGuild'],
  })
  async onWhois(
    @Context() [interaction]: SlashCommandContext,
    @Options() { discord, minecraft }: WhoisOptions,
  ) {
    if (!discord && !minecraft) {
      await interaction.reply({
        content: this.embedConfig.getMessage('whoisMissingInput'),
        ephemeral: true,
      });
      return;
    }

    await interaction.deferReply({ ephemeral: true });

    const record = discord
      ? await this.syncService.findByDiscordId(discord.id)
      : await this.syncService.findByMinecraftName(minecraft!);

    if (!record) {
      await interaction.editReply({
        content: this.embedConfig.getMessage('whoisNotFound'),
      });
      return;
    }

    const embed = this.embedConfig.createWhoisEmbed({
      id: record.id,
      minecraftName: record.minecraftName,
      minecraftUuid: record.minecraftUuid,
      discordId: record.discordId,
      isSynced: record.isSynced,
      syncDate: record.syncDate,
    });

    await interaction.editReply({ embeds: [embed] });
  }
}
