import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createHmac, randomBytes, randomUUID } from 'node:crypto';
import type {
  PasswordResetIdentity,
  PasswordResetResponse,
} from './password-reset.types';

export class PasswordResetGatewayError extends Error {
  constructor(
    readonly code: string,
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

@Injectable()
export class PasswordResetGateway {
  constructor(private readonly config: ConfigService) {}

  async changePassword(
    actorDiscordId: string,
    identity: PasswordResetIdentity,
    newPassword: string,
  ): Promise<PasswordResetResponse> {
    const url = this.config.getOrThrow<string>('LIBRELOGIN_RESET_URL');
    const secret = this.config.getOrThrow<string>('LIBRELOGIN_RESET_SECRET');
    if (secret.length < 32) {
      throw new PasswordResetGatewayError(
        'INVALID_CONFIGURATION',
        500,
        'LIBRELOGIN_RESET_SECRET must contain at least 32 characters',
      );
    }

    const requestId = randomUUID();
    const body = JSON.stringify({
      requestId,
      actorDiscordId,
      minecraftUuid: identity.minecraftUuid,
      minecraftName: identity.minecraftName,
      newPassword,
    });
    const timestamp = Math.floor(Date.now() / 1000).toString();
    const nonce = randomBytes(18).toString('base64url');
    const signature = createHmac('sha256', secret)
      .update(timestamp)
      .update('\n')
      .update(nonce)
      .update('\n')
      .update(body)
      .digest('hex');
    const timeoutMs = this.readTimeoutMs();

    let response: Response;
    try {
      response = await fetch(url, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-vi-timestamp': timestamp,
          'x-vi-nonce': nonce,
          'x-vi-signature': signature,
        },
        body,
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (error) {
      throw new PasswordResetGatewayError(
        'BRIDGE_UNAVAILABLE',
        503,
        error instanceof Error ? error.message : 'Password bridge unavailable',
      );
    }

    const payload = (await response.json().catch(() => ({}))) as {
      error?: string;
      message?: string;
    } & Partial<PasswordResetResponse>;
    if (!response.ok) {
      throw new PasswordResetGatewayError(
        payload.error ?? 'BRIDGE_ERROR',
        response.status,
        payload.message ?? `Password bridge returned HTTP ${response.status}`,
      );
    }
    if (
      payload.requestId !== requestId ||
      typeof payload.minecraftUuid !== 'string' ||
      (identity.minecraftUuid !== undefined &&
        payload.minecraftUuid !== identity.minecraftUuid) ||
      payload.status !== 'PASSWORD_CHANGED' ||
      typeof payload.minecraftName !== 'string'
    ) {
      throw new PasswordResetGatewayError(
        'INVALID_BRIDGE_RESPONSE',
        502,
        'Password bridge returned an invalid success response',
      );
    }
    return payload as PasswordResetResponse;
  }

  private readTimeoutMs(): number {
    const configured = this.config.get<string | number>(
      'LIBRELOGIN_RESET_TIMEOUT_MS',
      10_000,
    );
    const timeoutMs = Number(configured);
    if (!Number.isInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 60_000) {
      throw new PasswordResetGatewayError(
        'INVALID_CONFIGURATION',
        500,
        'LIBRELOGIN_RESET_TIMEOUT_MS must be an integer between 1 and 60000',
      );
    }
    return timeoutMs;
  }
}
