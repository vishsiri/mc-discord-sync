export type PasswordResetIdentity = (
  | { minecraftUuid: string; minecraftName?: string }
  | { minecraftUuid?: string; minecraftName: string }
) & { discordId?: string };

export type PasswordResetAdminTarget =
  | { kind: 'DISCORD'; discordId: string }
  | { kind: 'MINECRAFT'; minecraft: string };

export interface PendingPasswordReset {
  token: string;
  actorDiscordId: string;
  target: PasswordResetAdminTarget;
  expiresAt: number;
}

export interface PasswordResetResponse {
  requestId: string;
  minecraftUuid: string;
  minecraftName: string;
  status: 'PASSWORD_CHANGED';
}
