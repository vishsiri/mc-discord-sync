import { Injectable } from '@nestjs/common';
import { ActionRowBuilder, ButtonBuilder, type EmbedBuilder } from 'discord.js';
import type { SlashCommandContext } from 'necord';
import { Context, Options, SlashCommand, StringOption } from 'necord';
import { DiscordEmbedConfigService } from '../discord-embed-config.service';

class PreviewEmbedOptions {
  @StringOption({
    name: 'panel',
    description: 'Embed ที่ต้องการดูตัวอย่าง',
    required: true,
    choices: [
      { name: 'Setup panel', value: 'setup' },
      { name: 'Sync success', value: 'success' },
      { name: 'Whois: linked', value: 'whois-linked' },
      { name: 'Whois: not linked', value: 'whois-unlinked' },
    ],
  })
  panel: string;
}

@Injectable()
export class EmbedConfigCommand {
  constructor(private readonly embedConfig: DiscordEmbedConfigService) {}

  @SlashCommand({
    name: 'reloadembeds',
    description: 'ตรวจสอบและโหลดไฟล์ Discord Embed config ใหม่',
    defaultMemberPermissions: ['ManageGuild'],
  })
  async onReloadEmbeds(@Context() [interaction]: SlashCommandContext) {
    await interaction.deferReply({ ephemeral: true });

    const result = this.embedConfig.reload();
    if (!result.success) {
      await interaction.editReply({
        content: [
          'โหลด Embed config ไม่สำเร็จ โดยยังใช้ config ชุดเดิมต่อไป',
          this.formatIssues(result.errors),
        ].join('\n\n'),
      });
      return;
    }

    const warningText =
      result.warnings.length > 0
        ? `\n\nคำเตือน:\n${this.formatIssues(result.warnings)}`
        : '';
    await interaction.editReply({
      content: `โหลด Embed config ใหม่เรียบร้อยแล้ว\n\`${result.filePath}\`${warningText}`,
    });
  }

  @SlashCommand({
    name: 'previewembed',
    description: 'ดูตัวอย่าง Discord Embed จาก config ปัจจุบัน',
    defaultMemberPermissions: ['ManageGuild'],
  })
  async onPreviewEmbed(
    @Context() [interaction]: SlashCommandContext,
    @Options() { panel }: PreviewEmbedOptions,
  ) {
    await interaction.deferReply({ ephemeral: true });

    const preview = this.createPreview(interaction.user.id, panel);
    await interaction.editReply({
      embeds: [preview.embed],
      components: preview.components,
    });
  }

  private createPreview(
    discordId: string,
    panel: string,
  ): {
    embed: EmbedBuilder;
    components: ActionRowBuilder<ButtonBuilder>[];
  } {
    if (panel === 'setup') {
      const buttonConfig = this.embedConfig.getSetupButtonConfig();
      const button = new ButtonBuilder()
        .setCustomId('embed_preview_disabled')
        .setLabel(buttonConfig.label)
        .setStyle(buttonConfig.style)
        .setDisabled(true);
      if (buttonConfig.emoji) {
        button.setEmoji(buttonConfig.emoji);
      }

      return {
        embed: this.embedConfig.createSetupEmbed(),
        components: [
          new ActionRowBuilder<ButtonBuilder>().addComponents(button),
        ],
      };
    }

    const variables = {
      minecraftName: 'SiamTalePlayer',
      minecraftUuid: '00000000-0000-0000-0000-000000000001',
      discordId,
      discordUsername: 'siamtale_player',
      discordDisplayName: 'SiamTale Player',
      discordAvatarUrl: null,
      discordProfileUrl: `https://discord.com/users/${discordId}`,
    };

    if (panel === 'success') {
      return {
        embed: this.embedConfig.createSuccessEmbed(variables),
        components: [],
      };
    }

    const linked = panel === 'whois-linked';
    return {
      embed: this.embedConfig.createWhoisEmbed({
        ...variables,
        discordId: linked ? discordId : null,
        id: 42,
        isSynced: linked,
        syncDate: linked ? new Date() : null,
      }),
      components: [],
    };
  }

  private formatIssues(issues: string[]): string {
    const lines = issues.slice(0, 8).map((issue) => `• ${issue}`);
    if (issues.length > lines.length) {
      lines.push(`• และอีก ${issues.length - lines.length} รายการ`);
    }
    return lines.join('\n').slice(0, 1700);
  }
}
