import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  ActionRowBuilder,
  ButtonBuilder,
  GuildMember,
  ModalBuilder,
  TextInputBuilder,
  TextInputStyle,
  User,
} from 'discord.js';
import type { ButtonContext, ModalContext, SlashCommandContext } from 'necord';
import { Button, Context, Modal, SlashCommand } from 'necord';
import { RedisService } from '../../redis/redis.service';
import { SyncService } from '../../sync/sync.service';
import { DiscordEmbedConfigService } from '../discord-embed-config.service';

@Injectable()
export class SetupSyncCommand {
  private readonly logger = new Logger(SetupSyncCommand.name);

  constructor(
    private readonly syncService: SyncService,
    private readonly redisService: RedisService,
    private readonly config: ConfigService,
    private readonly embedConfig: DiscordEmbedConfigService,
  ) {}

  @SlashCommand({
    name: 'setupsync',
    description: 'สร้างแผงเชื่อมต่อบัญชี Minecraft กับ Discord',
    defaultMemberPermissions: ['Administrator'],
  })
  async onSetupSync(@Context() [interaction]: SlashCommandContext) {
    const embed = this.embedConfig.createSetupEmbed();
    const buttonConfig = this.embedConfig.getSetupButtonConfig();

    const button = new ButtonBuilder()
      .setCustomId('sync_button')
      .setLabel(buttonConfig.label)
      .setStyle(buttonConfig.style);

    if (buttonConfig.emoji) {
      button.setEmoji(buttonConfig.emoji);
    }

    const row = new ActionRowBuilder<ButtonBuilder>().addComponents(button);

    await interaction.reply({ embeds: [embed], components: [row] });
  }

  @Button('sync_button')
  async onSyncButton(@Context() [interaction]: ButtonContext) {
    const modalConfig = this.embedConfig.getModalConfig();
    const modal = new ModalBuilder()
      .setCustomId('sync_modal')
      .setTitle(modalConfig.title);

    const codeInput = new TextInputBuilder()
      .setCustomId('sync_code')
      .setLabel(modalConfig.inputLabel)
      .setStyle(TextInputStyle.Short)
      .setMinLength(modalConfig.minLength)
      .setMaxLength(modalConfig.maxLength)
      .setPlaceholder(modalConfig.inputPlaceholder)
      .setRequired(true);

    modal.addComponents(
      new ActionRowBuilder<TextInputBuilder>().addComponents(codeInput),
    );

    await interaction.showModal(modal);
  }

  @Modal('sync_modal')
  async onSyncModal(@Context() [interaction]: ModalContext) {
    await interaction.deferReply({ ephemeral: true });

    const code = interaction.fields
      .getTextInputValue('sync_code')
      .trim()
      .toUpperCase();
    const discordId = interaction.user.id;

    try {
      const result = await this.syncService.verifyCode(discordId, code);

      const member = interaction.member as GuildMember;
      if (member) {
        await this.applyDiscordActions(member, result.minecraftName);
      }

      const discordProfilePayload = this.createDiscordProfilePayload(
        interaction.user,
        member,
      );

      await this.redisService.publishSyncSuccess({
        minecraftUuid: result.minecraftUuid,
        minecraftName: result.minecraftName,
        discordId: result.discordId,
        ...discordProfilePayload,
      });

      if (member && this.isBoostRewardEnabled()) {
        await this.handleBoostRewardAfterSync(member, result);
      }

      const successEmbed = this.embedConfig.createSuccessEmbed({
        minecraftUuid: result.minecraftUuid,
        minecraftName: result.minecraftName,
        discordId: result.discordId,
        ...discordProfilePayload,
      });

      await interaction.editReply({ embeds: [successEmbed] });

      this.logger.log(
        `Sync success: ${result.minecraftName} <-> ${discordId}`,
      );
    } catch (error) {
      const message =
        error?.status === 404
          ? this.embedConfig.getMessage('invalidCode')
          : error?.status === 401
            ? this.embedConfig.getMessage('alreadySynced')
            : this.embedConfig.getMessage('genericError');

      await interaction.editReply({ content: message });
    }
  }

  private async applyDiscordActions(member: GuildMember, minecraftName: string) {
    const syncedRoleId = this.config.get<string>('DISCORD_SYNCED_ROLE_ID');
    const removeRoleId = this.config.get<string>('DISCORD_REMOVE_ROLE_ID');
    const enableNicknameSync = this.config.get<string>(
      'ENABLE_NICKNAME_SYNC',
      'false',
    );
    const nicknameFormat = this.config.get<string>(
      'NICKNAME_FORMAT',
      '{ign}',
    );

    try {
      if (syncedRoleId) {
        await member.roles.add(syncedRoleId);
      }

      if (removeRoleId) {
        await member.roles.remove(removeRoleId).catch(() => {});
      }

      if (enableNicknameSync === 'true') {
        const nickname = nicknameFormat.replace('{ign}', minecraftName);
        await member.setNickname(nickname).catch((err) =>
          this.logger.warn(`Cannot set nickname: ${err.message}`),
        );
      }
    } catch (err) {
      this.logger.error('Failed to apply Discord actions', err);
    }
  }

  private createDiscordProfilePayload(user: User, member?: GuildMember) {
    const discordDisplayName =
      user.globalName ?? member?.displayName ?? user.username;

    return {
      discordName: discordDisplayName,
      discordUsername: user.username,
      discordDisplayName,
      discordAvatarUrl: user.displayAvatarURL({ size: 256 }),
      discordProfileUrl: `https://discord.com/users/${user.id}`,
    };
  }

  private isBoostRewardEnabled(): boolean {
    return this.config.get<string>('ENABLE_BOOST_REWARDS', 'false') === 'true';
  }

  private async handleBoostRewardAfterSync(
    member: GuildMember,
    result: { minecraftUuid: string; minecraftName: string; discordId: string },
  ) {
    if (!member.premiumSinceTimestamp) {
      return;
    }

    const boostRewardRoleId = this.config.get<string>(
      'DISCORD_BOOST_REWARD_ROLE_ID',
    );
    if (boostRewardRoleId) {
      await member.roles.add(boostRewardRoleId).catch((err) =>
        this.logger.warn(`Cannot add boost reward role: ${err.message}`),
      );
    }

    await this.redisService.publishBoostReward({
      minecraftUuid: result.minecraftUuid,
      minecraftName: result.minecraftName,
      discordId: result.discordId,
      boosted: true,
    });
  }
}
