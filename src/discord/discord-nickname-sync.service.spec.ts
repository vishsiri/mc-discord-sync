import { ConfigService } from '@nestjs/config';
import { Client, GuildMember } from 'discord.js';
import { SyncService } from '../sync/sync.service';
import { DiscordNicknameSyncService } from './discord-nickname-sync.service';

describe('DiscordNicknameSyncService', () => {
  const uuid = '12345678-1234-1234-1234-123456789012';
  const discordId = '123456789012345678';
  const linked = { isSynced: true, discordId, minecraftName: 'OldName' };

  function fixture(enabled = 'true') {
    const config = new ConfigService({
      ENABLE_NICKNAME_SYNC: enabled,
      GUILD_ID: 'test-guild',
      NICKNAME_FORMAT: '[MC] {ign}',
    });
    config.skipProcessEnv = true;
    const links = {
      findByMinecraftUuid: jest.fn().mockResolvedValue(linked),
      findByDiscordId: jest.fn().mockResolvedValue(undefined),
    };
    const fetchMember = jest.fn();
    const guild = { id: 'test-guild', members: { fetch: fetchMember } };
    const member = {
      id: discordId,
      guild,
      nickname: null as string | null,
      setNickname: jest.fn(async (nickname: string | null) => {
        member.nickname = nickname;
      }),
    };
    fetchMember.mockResolvedValue(member);
    const fetchGuild = jest.fn().mockResolvedValue(guild);
    const client = { guilds: { fetch: fetchGuild } };
    const service = new DiscordNicknameSyncService(
      client as unknown as Client,
      config,
      links as unknown as SyncService,
    );
    return { service, links, fetchGuild, fetchMember, member };
  }

  it('uses the name received on join and skips an identical nickname', async () => {
    const { service, fetchMember, member } = fixture();

    await service.syncLinkedPlayer(uuid, 'NewName');
    await service.syncLinkedPlayer(uuid, 'NewName');

    expect(fetchMember).toHaveBeenCalledWith({ user: discordId, force: true });
    expect(member.setNickname).toHaveBeenCalledTimes(1);
    expect(member.setNickname).toHaveBeenCalledWith('[MC] NewName');
  });

  it('never contacts Discord for an unlinked player', async () => {
    const { service, links, fetchGuild } = fixture();
    links.findByMinecraftUuid.mockResolvedValue(undefined);

    await service.syncLinkedPlayer(uuid, 'NewName');

    expect(fetchGuild).not.toHaveBeenCalled();
  });

  it('does no lookups when nickname sync is disabled', async () => {
    const { service, links, fetchGuild } = fixture('false');

    await service.syncLinkedPlayer(uuid, 'NewName');

    expect(links.findByMinecraftUuid).not.toHaveBeenCalled();
    expect(fetchGuild).not.toHaveBeenCalled();
  });

  it('skips a nickname write if the link changed during the member fetch', async () => {
    const { service, links, member } = fixture();
    links.findByMinecraftUuid
      .mockResolvedValueOnce(linked)
      .mockResolvedValueOnce({ ...linked, discordId: '123456789012345679' });

    await service.syncLinkedPlayer(uuid, 'NewName');

    expect(member.setNickname).not.toHaveBeenCalled();
  });

  it('clears the nickname after an already in-flight join write on unlink', async () => {
    const { service, member } = fixture();
    let releaseWrite!: () => void;
    let markStarted!: () => void;
    const writeMayFinish = new Promise<void>((resolve) => {
      releaseWrite = resolve;
    });
    const writeStarted = new Promise<void>((resolve) => {
      markStarted = resolve;
    });
    member.setNickname.mockImplementationOnce(async (nickname) => {
      markStarted();
      await writeMayFinish;
      member.nickname = nickname;
    });

    const join = service.syncLinkedPlayer(uuid, 'NewName');
    await writeStarted;
    const unlink = service.resetUnlinkedMember(
      member as unknown as GuildMember,
    );
    releaseWrite();
    await Promise.all([join, unlink]);

    expect(member.setNickname.mock.calls).toEqual([['[MC] NewName'], [null]]);
  });

  it('does not clear the nickname if the Discord member has linked again', async () => {
    const { service, links, member } = fixture();
    links.findByDiscordId.mockResolvedValue(linked);
    member.nickname = '[MC] NewName';

    await service.resetUnlinkedMember(member as unknown as GuildMember);

    expect(member.setNickname).not.toHaveBeenCalled();
  });
});
