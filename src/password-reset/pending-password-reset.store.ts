import { Injectable } from '@nestjs/common';
import { randomBytes } from 'node:crypto';
import type {
  PasswordResetAdminTarget,
  PendingPasswordReset,
} from './password-reset.types';

@Injectable()
export class PendingPasswordResetStore {
  private readonly entries = new Map<string, PendingPasswordReset>();
  private readonly ttlMs = 5 * 60 * 1000;

  create(
    actorDiscordId: string,
    target: PasswordResetAdminTarget,
  ): PendingPasswordReset {
    this.removeExpired();
    const token = randomBytes(18).toString('base64url');
    const pending: PendingPasswordReset = {
      token,
      actorDiscordId,
      target,
      expiresAt: Date.now() + this.ttlMs,
    };
    this.entries.set(token, pending);
    return pending;
  }

  consume(token: string, actorDiscordId: string): PendingPasswordReset | null {
    this.removeExpired();
    const pending = this.entries.get(token);
    if (!pending || pending.actorDiscordId !== actorDiscordId) {
      return null;
    }
    this.entries.delete(token);
    return pending;
  }

  find(token: string, actorDiscordId: string): PendingPasswordReset | null {
    this.removeExpired();
    const pending = this.entries.get(token);
    return pending?.actorDiscordId === actorDiscordId ? pending : null;
  }

  private removeExpired(): void {
    const now = Date.now();
    for (const [token, pending] of this.entries) {
      if (pending.expiresAt <= now) this.entries.delete(token);
    }
  }
}
