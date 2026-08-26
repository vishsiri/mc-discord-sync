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

    const pending = await service.beginAdmin('999999999999999999', {
      discordId: linkedRecord.discordId,
    });
    const result = await service.complete(
      pending.token,
      '999999999999999999',
      'new-password',
      true,
    );

    expect(result.status).toBe('PASSWORD_CHANGED');
    expect(changePassword).toHaveBeenCalledWith(
      '999999999999999999',
      pending.identity,
      'new-password',
    );
    await expect(
      service.complete(
        pending.token,
        '999999999999999999',
        'new-password',
        true,
      ),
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
      service.beginAdmin('999999999999999999', { minecraft: 'Steve' }),
    ).rejects.toBeInstanceOf(NotFoundException);
  });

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

    const pending = await service.beginSelf(linkedRecord.discordId);
    const result = await service.complete(
      pending.token,
      linkedRecord.discordId,
      'new-password',
      false,
    );

    expect(pending.scope).toBe('SELF');
    expect(result.status).toBe('PASSWORD_CHANGED');
    expect(changePassword).toHaveBeenCalledWith(
      linkedRecord.discordId,
      pending.identity,
      'new-password',
    );

    const secondPending = await service.beginSelf(linkedRecord.discordId);
    await expect(
      service.complete(
        secondPending.token,
        linkedRecord.discordId,
        'another-password',
        false,
      ),
    ).rejects.toMatchObject({ status: 429 });
    expect(changePassword).toHaveBeenCalledTimes(1);
  });

  it('rechecks Manage Server permission for admin modal submission', async () => {
    const syncService = {
      findByDiscordId: jest.fn().mockResolvedValue(linkedRecord),
    } as unknown as SyncService;
    const changePassword = jest.fn();
    const service = new PasswordResetService(
      syncService,
      new PendingPasswordResetStore(),
      { changePassword } as unknown as PasswordResetGateway,
    );

    const pending = await service.beginAdmin('999999999999999999', {
      discordId: linkedRecord.discordId,
    });

    await expect(
      service.complete(
        pending.token,
        '999999999999999999',
        'new-password',
        false,
      ),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(changePassword).not.toHaveBeenCalled();
  });
});
