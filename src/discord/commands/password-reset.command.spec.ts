import type { SlashCommandContext } from 'necord';
import { PasswordResetService } from '../../password-reset/password-reset.service';
import { PasswordResetCommand } from './password-reset.command';

describe('PasswordResetCommand', () => {
  it('opens the self-service modal before any database operation', async () => {
    const completeSelf = jest.fn();
    const passwordResetService = {
      beginAdmin: jest.fn(),
      completeAdmin: jest.fn(),
      completeSelf,
    } as unknown as PasswordResetService;
    const showModal = jest.fn().mockResolvedValue(undefined);
    const interaction = {
      user: { id: '123456789012345678' },
      showModal,
    };
    const command = new PasswordResetCommand(passwordResetService);

    await command.onSelfPasswordReset([
      interaction,
    ] as unknown as SlashCommandContext);

    expect(showModal).toHaveBeenCalledTimes(1);
    expect(completeSelf).not.toHaveBeenCalled();
  });
});
