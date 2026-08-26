export interface PasswordResetIdentity {
  minecraftUuid: string;
  minecraftName: string;
  discordId: string;
}

export interface PendingPasswordReset {
  token: string;
  actorDiscordId: string;
  identity: PasswordResetIdentity;
  scope: 'SELF' | 'ADMIN';
  expiresAt: number;
}

export interface PasswordResetResponse {
  requestId: string;
  minecraftUuid: string;
  minecraftName: string;
  status: 'PASSWORD_CHANGED';
}
