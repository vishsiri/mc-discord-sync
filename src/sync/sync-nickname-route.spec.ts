import { BadRequestException, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ModuleRef } from '@nestjs/core';
import { DiscordNicknameSyncService } from '../discord/discord-nickname-sync.service';
import { RedisService } from '../redis/redis.service';
import { RankSyncConfigService } from './rank-sync-config.service';
import { SyncController } from './sync.controller';
import { SyncService } from './sync.service';

describe('Join nickname endpoint', () => {
  const uuid = '12345678-1234-1234-1234-123456789012';
  let controller: SyncController;
  let syncLinkedPlayer: jest.Mock;
  let get: jest.Mock;

  beforeEach(() => {
    const config = new ConfigService({ API_SECRET_KEY: 'unit-test-key' });
    config.skipProcessEnv = true;
    syncLinkedPlayer = jest.fn();
    get = jest.fn().mockReturnValue({ syncLinkedPlayer });
    controller = new SyncController(
      {} as SyncService,
      config,
      {} as RedisService,
      {} as RankSyncConfigService,
      { get } as unknown as ModuleRef,
    );
  });

  it('forwards an authenticated Minecraft join to nickname sync', async () => {
    await controller.syncNicknameOnJoin('unit-test-key', uuid, 'NewName');

    expect(get).toHaveBeenCalledWith(DiscordNicknameSyncService, {
      strict: false,
    });
    expect(syncLinkedPlayer).toHaveBeenCalledWith(uuid, 'NewName');
  });

  it('rejects an invalid secret before resolving the nickname service', async () => {
    await expect(
      controller.syncNicknameOnJoin('wrong-key', uuid, 'NewName'),
    ).rejects.toBeInstanceOf(UnauthorizedException);
    expect(get).not.toHaveBeenCalled();
  });

  it.each([
    ['invalid-uuid', 'ValidName'],
    [uuid, ''],
    [uuid, 'Name\nWithNewline'],
    [uuid, 'x'.repeat(33)],
    [uuid, { name: 'NewName' }],
  ])('rejects invalid player details', async (playerUuid, playerName) => {
    await expect(
      controller.syncNicknameOnJoin('unit-test-key', playerUuid, playerName),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(get).not.toHaveBeenCalled();
  });
});
