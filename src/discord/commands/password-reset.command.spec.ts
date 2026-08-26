import type { ButtonContext, SlashCommandContext } from 'necord';
import { PasswordResetService } from '../../password-reset/password-reset.service';
import { PasswordResetCommand } from './password-reset.command';

describe('PasswordResetCommand', () => {
  it('defers before sync lookup and shows the modal button only when synced', async () => {
    const completeSelf = jest.fn();
    const prepareSelf = jest.fn().mockResolvedValue({
      minecraftUuid: '00000000-0000-4000-8000-000000000001',
      minecraftName: 'Steve',
      discordId: '123456789012345678',
    });
    const passwordResetService = {
      beginAdmin: jest.fn(),
      completeAdmin: jest.fn(),
      completeSelf,
      prepareSelf,
    } as unknown as PasswordResetService;
    const deferReply = jest.fn().mockResolvedValue(undefined);
    const edited: Array<{ content: string; components: unknown[] }> = [];
    const editReply = jest.fn(
      (payload: { content: string; components: unknown[] }) => {
        edited.push(payload);
        return Promise.resolve(undefined);
      },
    );
    const interaction = {
      user: { id: '123456789012345678' },
      deferReply,
      editReply,
    };
    const command = new PasswordResetCommand(passwordResetService);

    await command.onSelfPasswordReset([
      interaction,
    ] as unknown as SlashCommandContext);

    expect(deferReply).toHaveBeenCalledWith({ ephemeral: true });
    expect(deferReply.mock.invocationCallOrder[0]).toBeLessThan(
      prepareSelf.mock.invocationCallOrder[0],
    );
    expect(edited[0].content).toContain('Steve');
    expect(edited[0].components).toHaveLength(1);
    expect(completeSelf).not.toHaveBeenCalled();
  });

  it('does not show the modal button when Discord is not synced', async () => {
    const prepareSelf = jest
      .fn()
      .mockRejectedValue(new Error('Discord ของคุณยังไม่ได้ Sync'));
    const passwordResetService = {
      beginAdmin: jest.fn(),
      completeAdmin: jest.fn(),
      completeSelf: jest.fn(),
      prepareSelf,
    } as unknown as PasswordResetService;
    const deferReply = jest.fn().mockResolvedValue(undefined);
    const editReply = jest.fn().mockResolvedValue(undefined);
    const command = new PasswordResetCommand(passwordResetService);

    await command.onSelfPasswordReset([
      {
        user: { id: '123456789012345678' },
        deferReply,
        editReply,
      },
    ] as unknown as SlashCommandContext);

    expect(editReply).toHaveBeenCalledWith({
      content: 'Discord ของคุณยังไม่ได้ Sync',
      components: [],
    });
  });

  it('opens the self-service modal from the verified button interaction', async () => {
    const showModal = jest.fn().mockResolvedValue(undefined);
    const command = new PasswordResetCommand({} as PasswordResetService);

    await command.onSelfPasswordResetButton([
      { showModal },
    ] as unknown as ButtonContext);

    expect(showModal).toHaveBeenCalledTimes(1);
  });

  it('opens the admin modal from an unresolved target immediately', async () => {
    const beginAdmin = jest.fn().mockReturnValue({
      token: 'admin-token',
      actorDiscordId: '999999999999999999',
      target: { kind: 'MINECRAFT', minecraft: 'Steve' },
      expiresAt: Date.now() + 60_000,
    });
    const passwordResetService = {
      beginAdmin,
      completeAdmin: jest.fn(),
      completeSelf: jest.fn(),
    } as unknown as PasswordResetService;
    const showModal = jest.fn().mockResolvedValue(undefined);
    const interaction = {
      user: { id: '999999999999999999' },
      showModal,
    };
    const command = new PasswordResetCommand(passwordResetService);

    await command.onPasswordReset(
      [interaction] as unknown as SlashCommandContext,
      { player: 'Steve', discord: null },
    );

    expect(beginAdmin).toHaveBeenCalledWith('999999999999999999', {
      kind: 'MINECRAFT',
      minecraft: 'Steve',
    });
    expect(showModal).toHaveBeenCalledTimes(1);
  });
});
