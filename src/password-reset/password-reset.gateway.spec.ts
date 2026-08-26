import { ConfigService } from '@nestjs/config';
import { createHmac } from 'node:crypto';
import { PasswordResetGateway } from './password-reset.gateway';

describe('PasswordResetGateway', () => {
  const originalFetch = global.fetch;

  afterEach(() => {
    global.fetch = originalFetch;
    jest.restoreAllMocks();
  });

  it('signs exactly the body sent to viLibreLoginAddon', async () => {
    const secret = '0123456789abcdef0123456789abcdef';
    let captured: RequestInit | undefined;
    global.fetch = jest.fn((_url, init) => {
      captured = init;
      const request = JSON.parse(init!.body as string) as {
        requestId: string;
      };
      return Promise.resolve({
        ok: true,
        status: 200,
        json: () =>
          Promise.resolve({
            requestId: request.requestId,
            minecraftUuid: '00000000-0000-4000-8000-000000000001',
            minecraftName: 'Steve',
            status: 'PASSWORD_CHANGED',
          }),
      } as Response);
    });
    const gateway = new PasswordResetGateway(
      new ConfigService({
        LIBRELOGIN_RESET_URL: 'http://127.0.0.1:8765/v1/password-resets',
        LIBRELOGIN_RESET_SECRET: secret,
        LIBRELOGIN_RESET_TIMEOUT_MS: '10000',
      }),
    );

    await gateway.changePassword(
      '123456789012345678',
      {
        minecraftUuid: '00000000-0000-4000-8000-000000000001',
        minecraftName: 'Steve',
        discordId: '123456789012345678',
      },
      'new-password',
    );

    const headers = captured!.headers as Record<string, string>;
    const body = captured!.body as string;
    const expected = createHmac('sha256', secret)
      .update(headers['x-vi-timestamp'])
      .update('\n')
      .update(headers['x-vi-nonce'])
      .update('\n')
      .update(body)
      .digest('hex');
    expect(headers['x-vi-signature']).toBe(expected);
    expect(body).toContain('"newPassword":"new-password"');
    expect(captured!.signal).toBeInstanceOf(AbortSignal);
  });

  it('accepts a canonical UUID when the admin targets a player by name only', async () => {
    const secret = '0123456789abcdef0123456789abcdef';
    let sentBody = '';
    global.fetch = jest.fn((_url, init) => {
      sentBody = init!.body as string;
      const request = JSON.parse(sentBody) as { requestId: string };
      return Promise.resolve({
        ok: true,
        status: 200,
        json: () =>
          Promise.resolve({
            requestId: request.requestId,
            minecraftUuid: '00000000-0000-4000-8000-000000000001',
            minecraftName: 'Steve',
            status: 'PASSWORD_CHANGED',
          }),
      } as Response);
    });
    const gateway = new PasswordResetGateway(
      new ConfigService({
        LIBRELOGIN_RESET_URL: 'http://127.0.0.1:8765/v1/password-resets',
        LIBRELOGIN_RESET_SECRET: secret,
      }),
    );

    await expect(
      gateway.changePassword(
        '999999999999999999',
        { minecraftName: 'Steve' },
        'new-password',
      ),
    ).resolves.toMatchObject({
      minecraftUuid: '00000000-0000-4000-8000-000000000001',
      minecraftName: 'Steve',
    });
    expect(JSON.parse(sentBody)).toMatchObject({
      actorDiscordId: '999999999999999999',
      minecraftName: 'Steve',
    });
    expect(JSON.parse(sentBody)).not.toHaveProperty('minecraftUuid');
  });
});
