import { ForbiddenException, NotFoundException } from '@nestjs/common';
import { SyncService } from '../sync/sync.service';
import { PasswordResetGateway } from './password-reset.gateway';
import { PasswordResetService } from './password-reset.service';
import { PendingPasswordResetStore } from './pending-password-reset.store';

describe('PasswordResetService', () => {
  const linkedRecord = {
    minecraftUuid: '00000000-0000-4000-8000-000000000001',
    minecraftName: 'Steve',
    discordId: '123456789012345678',
    isSynced: true,
  };

  it('resolves Discord identity and consumes one-time modal token', async () => {
    const findByDiscordId = jest.fn().mockResolvedValue(linkedRecord);
    const syncService = {
      findByDiscordId,
    } as unknown as SyncService;
    const changePassword = jest.fn().mockResolvedValue({
      requestId: 'request-id',
      minecraftUuid: linkedRecord.minecraftUuid,
      minecraftName: linkedRecord.minecraftName,
      status: 'PASSWORD_CHANGED',
    });
    const gateway = {
      changePassword,
    } as unknown as PasswordResetGateway;
    const service = new PasswordResetService(
      syncService,
      new PendingPasswordResetStore(),
      gateway,
    );

    const pending = service.beginAdmin('999999999999999999', {
      kind: 'DISCORD',
      discordId: linkedRecord.discordId,
    });
    expect(findByDiscordId).not.toHaveBeenCalled();
    const result = await service.completeAdmin(
      pending.token,
      '999999999999999999',
      'new-password',
      true,
    );

    expect(result.status).toBe('PASSWORD_CHANGED');
    expect(changePassword).toHaveBeenCalledWith(
      '999999999999999999',
      {
        minecraftUuid: linkedRecord.minecraftUuid,
        minecraftName: linkedRecord.minecraftName,
        discordId: linkedRecord.discordId,
      },
      'new-password',
    );
    await expect(
      service.completeAdmin(
        pending.token,
        '999999999999999999',
        'new-password',
        true,
      ),
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it.each(['Steve', '.Bedrock_User'])(
    'resets Minecraft player %s directly without requiring a sync record',
    async (minecraftName) => {
      const findByMinecraftName = jest.fn();
      const syncService = {
        findByMinecraftName,
      } as unknown as SyncService;
      const changePassword = jest.fn().mockResolvedValue({
        requestId: 'request-id',
        minecraftUuid: linkedRecord.minecraftUuid,
        minecraftName: linkedRecord.minecraftName,
        status: 'PASSWORD_CHANGED',
      });
      const service = new PasswordResetService(
        syncService,
        new PendingPasswordResetStore(),
        { changePassword } as unknown as PasswordResetGateway,
      );

      const pending = service.beginAdmin('999999999999999999', {
        kind: 'MINECRAFT',
        minecraft: minecraftName,
      });
      await expect(
        service.completeAdmin(
          pending.token,
          '999999999999999999',
          'new-password',
          true,
        ),
      ).resolves.toMatchObject({ status: 'PASSWORD_CHANGED' });
      expect(findByMinecraftName).not.toHaveBeenCalled();
      expect(changePassword).toHaveBeenCalledWith(
        '999999999999999999',
        { minecraftName },
        'new-password',
      );
    },
  );

  it('lets a synced Discord user change only their own password', async () => {
    const syncService = {
      findByDiscordId: jest.fn().mockResolvedValue(linkedRecord),
    } as unknown as SyncService;
    const changePassword = jest.fn().mockResolvedValue({
      requestId: 'self-request-id',
      minecraftUuid: linkedRecord.minecraftUuid,
      minecraftName: linkedRecord.minecraftName,
      status: 'PASSWORD_CHANGED',
    });
    const service = new PasswordResetService(
      syncService,
      new PendingPasswordResetStore(),
      { changePassword } as unknown as PasswordResetGateway,
    );

    await expect(service.prepareSelf(linkedRecord.discordId)).resolves.toEqual({
      minecraftUuid: linkedRecord.minecraftUuid,
      minecraftName: linkedRecord.minecraftName,
      discordId: linkedRecord.discordId,
    });
    const result = await service.completeSelf(
      linkedRecord.discordId,
      'new-password',
    );

    expect(result.status).toBe('PASSWORD_CHANGED');
    expect(changePassword).toHaveBeenCalledWith(
      linkedRecord.discordId,
      {
        minecraftUuid: linkedRecord.minecraftUuid,
        minecraftName: linkedRecord.minecraftName,
        discordId: linkedRecord.discordId,
      },
      'new-password',
    );

    await expect(
      service.completeSelf(linkedRecord.discordId, 'another-password'),
    ).rejects.toMatchObject({ status: 429 });
    expect(changePassword).toHaveBeenCalledTimes(1);
  });

  it('rejects self-service preflight when Discord is not synced', async () => {
    const syncService = {
      findByDiscordId: jest.fn().mockResolvedValue(null),
    } as unknown as SyncService;
    const service = new PasswordResetService(
      syncService,
      new PendingPasswordResetStore(),
      {} as PasswordResetGateway,
    );

    await expect(
      service.prepareSelf('123456789012345678'),
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it('rechecks Manage Server permission for admin modal submission', async () => {
    const findByDiscordId = jest.fn().mockResolvedValue(linkedRecord);
    const syncService = {
      findByDiscordId,
    } as unknown as SyncService;
    const changePassword = jest.fn();
    const service = new PasswordResetService(
      syncService,
      new PendingPasswordResetStore(),
      { changePassword } as unknown as PasswordResetGateway,
    );

    const pending = service.beginAdmin('999999999999999999', {
      kind: 'DISCORD',
      discordId: linkedRecord.discordId,
    });

    await expect(
      service.completeAdmin(
        pending.token,
        '999999999999999999',
        'new-password',
        false,
      ),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(findByDiscordId).not.toHaveBeenCalled();
    expect(changePassword).not.toHaveBeenCalled();
  });
});
