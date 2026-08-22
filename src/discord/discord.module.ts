import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { NecordModule } from 'necord';
import { IntentsBitField } from 'discord.js';
import { SyncModule } from '../sync/sync.module';
import { EmbedConfigCommand } from './commands/embed-config.command';
import { SetupSyncCommand } from './commands/setup-sync.command';
import { UnsyncCommand } from './commands/unsync.command';
import { WhoisCommand } from './commands/whois.command';
import { DiscordEmbedConfigService } from './discord-embed-config.service';
import { DiscordRankSyncService } from './discord-rank-sync.service';
import { DiscordUnsyncService } from './discord-unsync.service';
import { MemberBoostEvent } from './events/member-boost.event';
import { MemberLeaveEvent } from './events/member-leave.event';

@Module({
  imports: [
    NecordModule.forRootAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService) => ({
        token: config.getOrThrow<string>('DISCORD_BOT_TOKEN'),
        intents: [
          IntentsBitField.Flags.Guilds,
          IntentsBitField.Flags.GuildMembers,
        ],
        development: config.get<string>('GUILD_ID')
          ? [config.get<string>('GUILD_ID')!]
          : false,
      }),
    }),
    SyncModule,
  ],
  providers: [
    EmbedConfigCommand,
    SetupSyncCommand,
    UnsyncCommand,
    WhoisCommand,
    MemberLeaveEvent,
    MemberBoostEvent,
    DiscordEmbedConfigService,
    DiscordRankSyncService,
    DiscordUnsyncService,
  ],
  exports: [DiscordRankSyncService, DiscordUnsyncService],
})
export class DiscordModule {}
