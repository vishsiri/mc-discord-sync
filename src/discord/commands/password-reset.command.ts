import { Injectable, Logger } from '@nestjs/common';
import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ModalBuilder,
  PermissionFlagsBits,
  TextInputBuilder,
  TextInputStyle,
  User,
} from 'discord.js';
import type { ButtonContext, ModalContext, SlashCommandContext } from 'necord';
import {
  Button,
  Context,
  Modal,
  Options,
  SlashCommand,
  StringOption,
  UserOption,
} from 'necord';
import { PasswordResetGatewayError } from '../../password-reset/password-reset.gateway';
import { PasswordResetService } from '../../password-reset/password-reset.service';

class PasswordResetOptions {
  @StringOption({
    name: 'player',
    description: 'ชื่อหรือ UUID ของผู้เล่น Minecraft ที่ Sync แล้ว',
    required: false,
  })
  player: string | null;

  @UserOption({
    name: 'discord',
    description: 'Discord user ที่ Sync กับบัญชี Minecraft',
    required: false,
  })
  discord: User | null;
}

@Injectable()
export class PasswordResetCommand {
  private readonly logger = new Logger(PasswordResetCommand.name);

  constructor(private readonly passwordResetService: PasswordResetService) {}

  @SlashCommand({
    name: 'resetpassword',
    description: 'ตั้งรหัสผ่าน LibreLoginNext ใหม่ผ่านบัญชี Discord ที่ Sync',
  })
  async onSelfPasswordReset(@Context() [interaction]: SlashCommandContext) {
    await interaction.deferReply({ ephemeral: true });
    try {
      const identity = await this.passwordResetService.prepareSelf(
        interaction.user.id,
      );
      const button = new ButtonBuilder()
        .setCustomId('self_password_reset_open')
        .setLabel('สร้างรหัสผ่านใหม่')
        .setStyle(ButtonStyle.Primary);
      const row = new ActionRowBuilder<ButtonBuilder>().addComponents(button);
      await interaction.editReply({
        content: `พบบัญชี Minecraft \`${identity.minecraftName}\` ที่ Sync อยู่ กดปุ่มด้านล่างเพื่อตั้งรหัสผ่านใหม่`,
        components: [row],
      });
    } catch (error) {
      await interaction.editReply({
        content:
          error instanceof Error
            ? error.message
            : 'ไม่สามารถเตรียมการเปลี่ยนรหัสผ่านได้',
        components: [],
      });
    }
  }

  @Button('self_password_reset_open')
  async onSelfPasswordResetButton(@Context() [interaction]: ButtonContext) {
    await interaction.showModal(this.createPasswordModal('self'));
  }

  @SlashCommand({
    name: 'passwordreset',
    description: 'เปลี่ยนรหัสผ่าน LibreLoginNext ให้ผู้เล่นที่ Sync บัญชีแล้ว',
    defaultMemberPermissions: ['ManageGuild'],
  })
  async onPasswordReset(
    @Context() [interaction]: SlashCommandContext,
    @Options() { player, discord }: PasswordResetOptions,
  ) {
    if ((!player && !discord) || (player && discord)) {
      await interaction.reply({
        content: 'กรุณาระบุ `player` หรือ `discord` อย่างใดอย่างหนึ่ง',
        ephemeral: true,
      });
      return;
    }

    try {
      const pending = this.passwordResetService.beginAdmin(
        interaction.user.id,
        discord
          ? { kind: 'DISCORD', discordId: discord.id }
          : { kind: 'MINECRAFT', minecraft: player! },
      );
      await interaction.showModal(this.createPasswordModal(pending.token));
    } catch (error) {
      await interaction.reply({
        content:
          error instanceof Error
            ? error.message
            : 'ไม่สามารถเตรียมการเปลี่ยนรหัสผ่านได้',
        ephemeral: true,
      });
    }
  }

  @Modal('password_reset/:token')
  async onPasswordResetModal(@Context() [interaction]: ModalContext) {
    const newPassword = interaction.fields.getTextInputValue('new_password');
    const confirmation =
      interaction.fields.getTextInputValue('confirm_password');
    if (newPassword !== confirmation) {
      await interaction.reply({
        content: 'รหัสผ่านใหม่ทั้งสองช่องไม่ตรงกัน',
        ephemeral: true,
      });
      return;
    }

    await interaction.deferReply({ ephemeral: true });
    const token = interaction.customId.slice('password_reset/'.length);
    try {
      const result =
        token === 'self'
          ? await this.passwordResetService.completeSelf(
              interaction.user.id,
              newPassword,
            )
          : await this.passwordResetService.completeAdmin(
              token,
              interaction.user.id,
              newPassword,
              interaction.memberPermissions?.has(
                PermissionFlagsBits.ManageGuild,
              ) ?? false,
            );
      await interaction.editReply({
        content: `เปลี่ยนรหัสผ่านของ \`${result.minecraftName}\` เรียบร้อยแล้ว`,
      });
      this.logger.log(
        `Discord user ${interaction.user.id} changed password for ${result.minecraftName} (${result.minecraftUuid}); request=${result.requestId}`,
      );
    } catch (error) {
      const message = this.toUserMessage(error);
      this.logger.warn(
        `Password change failed for Discord user ${interaction.user.id}: ${error instanceof Error ? error.message : String(error)}`,
      );
      await interaction.editReply({ content: message });
    }
  }

  private createPasswordModal(
    token: string,
    minecraftName?: string,
  ): ModalBuilder {
    const modal = new ModalBuilder()
      .setCustomId(`password_reset/${token}`)
      .setTitle(
        minecraftName
          ? `เปลี่ยนรหัสผ่าน: ${minecraftName}`
          : 'เปลี่ยนรหัสผ่าน Minecraft',
      );
    const password = new TextInputBuilder()
      .setCustomId('new_password')
      .setLabel('รหัสผ่านใหม่')
      .setStyle(TextInputStyle.Short)
      .setMinLength(4)
      .setMaxLength(128)
      .setRequired(true);
    const confirmation = new TextInputBuilder()
      .setCustomId('confirm_password')
      .setLabel('ยืนยันรหัสผ่านใหม่')
      .setStyle(TextInputStyle.Short)
      .setMinLength(4)
      .setMaxLength(128)
      .setRequired(true);

    modal.addComponents(
      new ActionRowBuilder<TextInputBuilder>().addComponents(password),
      new ActionRowBuilder<TextInputBuilder>().addComponents(confirmation),
    );
    return modal;
  }

  private toUserMessage(error: unknown): string {
    if (error instanceof PasswordResetGatewayError) {
      switch (error.code) {
        case 'PLAYER_ONLINE':
          return 'ผู้เล่นต้องออกจากเครือข่ายก่อน จึงจะเปลี่ยนรหัสผ่านได้';
        case 'PLAYER_NOT_REGISTERED':
          return 'ผู้เล่นนี้ยังไม่มีรหัสผ่านใน LibreLoginNext';
        case 'FORBIDDEN_PASSWORD':
        case 'PASSWORD_TOO_LONG':
          return 'รหัสผ่านนี้ไม่ผ่าน policy ของ LibreLoginNext กรุณาใช้รหัสอื่น';
        case 'BRIDGE_UNAVAILABLE':
          return 'ติดต่อ viLibreLoginAddon ไม่ได้ กรุณาตรวจสอบ proxy และ config';
      }
    }
    return error instanceof Error
      ? error.message
      : 'เปลี่ยนรหัสผ่านไม่สำเร็จ กรุณาตรวจสอบ log';
  }
}
