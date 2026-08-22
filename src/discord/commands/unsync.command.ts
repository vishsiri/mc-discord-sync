import { Injectable, Logger } from '@nestjs/common';
import { User } from 'discord.js';
import type { SlashCommandContext } from 'necord';
import {
  Context,
  Options,
  SlashCommand,
  StringOption,
  UserOption,
} from 'necord';
import { RedisService } from '../../redis/redis.service';
import { SyncService } from '../../sync/sync.service';
import { DiscordUnsyncService } from '../discord-unsync.service';

class UnsyncOptions {
  @UserOption({
    name: 'discord',
    description: 'Discord user ที่ต้องการยกเลิกการ Sync',
    required: false,
  })
  discord: User | null;

  @StringOption({
    name: 'minecraft',
    description: 'ชื่อหรือ UUID ของผู้เล่น Minecraft',
    required: false,
  })
  minecraft: string | null;
}

@Injectable()
export class UnsyncCommand {
  private readonly logger = new Logger(UnsyncCommand.name);

  constructor(
    private readonly syncService: SyncService,
    private readonly redisService: RedisService,
    private readonly discordUnsyncService: DiscordUnsyncService,
  ) {}

  @SlashCommand({
    name: 'unsync',
    description: 'ยกเลิกการเชื่อมบัญชี Minecraft และ Discord ของผู้เล่น',
    defaultMemberPermissions: ['ManageGuild'],
  })
  async onUnsync(
    @Context() [interaction]: SlashCommandContext,
    @Options() { discord, minecraft }: UnsyncOptions,
  ) {
    if ((!discord && !minecraft) || (discord && minecraft)) {
      await interaction.reply({
        content:
          'กรุณาระบุ Discord user หรือ Minecraft name/UUID อย่างใดอย่างหนึ่ง',
        ephemeral: true,
      });
      return;
    }

    await interaction.deferReply({ ephemeral: true });

    try {
      const record = discord
        ? await this.syncService.findByDiscordId(discord.id)
        : await this.findByMinecraftIdentifier(minecraft!);

      if (!record?.isSynced || !record.discordId) {
        await interaction.editReply({
          content: 'ไม่พบผู้เล่นที่ Sync อยู่ตามข้อมูลที่ระบุ',
        });
        return;
      }

      const result = await this.syncService.unsyncByMinecraftUuid(
        record.minecraftUuid,
      );
      await this.redisService.publishUnsync(result);
      const cleanup = await this.discordUnsyncService.cleanupLinkedMember(
        result.discordId!,
      );

      const warning =
        cleanup.failedActions.length > 0
          ? ' แต่มีบาง Role/Nickname ที่บอทล้างไม่ได้ กรุณาตรวจสอบสิทธิ์ของบอท'
          : '';

      await interaction.editReply({
        content: `ยกเลิก Sync ของ Minecraft \`${result.minecraftName}\` เรียบร้อยแล้ว${warning}`,
      });
      this.logger.log(
        `Admin ${interaction.user.id} unsynced ${result.minecraftName} (${result.minecraftUuid})`,
      );
    } catch (error) {
      this.logger.error(
        `Admin unsync failed: ${error instanceof Error ? error.message : String(error)}`,
      );
      await interaction.editReply({
        content: 'ยกเลิก Sync ไม่สำเร็จ กรุณาตรวจสอบ log ของบอท',
      });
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
