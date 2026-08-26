import { NotFoundException } from '@nestjs/common';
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
    const syncService = {
      findByDiscordId: jest.fn().mockResolvedValue(linkedRecord),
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

    const pending = await service.begin('999999999999999999', {
      discordId: linkedRecord.discordId,
    });
    const result = await service.complete(
      pending.token,
      '999999999999999999',
      'new-password',
    );

    expect(result.status).toBe('PASSWORD_CHANGED');
    expect(changePassword).toHaveBeenCalledWith(
      '999999999999999999',
      pending.identity,
      'new-password',
    );
    await expect(
      service.complete(pending.token, '999999999999999999', 'new-password'),
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it('rejects records that are not actively synced', async () => {
    const syncService = {
      findByMinecraftName: jest
        .fn()
        .mockResolvedValue({ ...linkedRecord, isSynced: false }),
    } as unknown as SyncService;
    const service = new PasswordResetService(
      syncService,
      new PendingPasswordResetStore(),
      {} as PasswordResetGateway,
    );

    await expect(
      service.begin('999999999999999999', { minecraft: 'Steve' }),
    ).rejects.toBeInstanceOf(NotFoundException);
  });
});
