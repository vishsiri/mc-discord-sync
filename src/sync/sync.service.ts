import {
  Inject,
  InternalServerErrorException,
  Injectable,
  Logger,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { and, eq } from 'drizzle-orm';
import { MySql2Database } from 'drizzle-orm/mysql2';
import { DRIZZLE } from '../database/database.module';
import * as schema from '../database/schema';
import { GenerateSyncDto } from './dto/generate-sync.dto';

@Injectable()
export class SyncService {
  private readonly logger = new Logger(SyncService.name);

  constructor(
    @Inject(DRIZZLE)
    private readonly db: MySql2Database<typeof schema>,
  ) {}

  async generateCode(dto: GenerateSyncDto): Promise<{ code: string }> {
    const existing = await this.db.query.discordSyncUsers.findFirst({
      where: eq(schema.discordSyncUsers.minecraftUuid, dto.minecraftUuid),
    });

    if (existing?.isSynced) {
      throw new UnauthorizedException('Player is already synced');
    }

    if (existing) {
      if (existing.syncCode) {
        if (existing.minecraftName !== dto.minecraftName) {
          await this.db
            .update(schema.discordSyncUsers)
            .set({ minecraftName: dto.minecraftName })
            .where(
              eq(schema.discordSyncUsers.minecraftUuid, dto.minecraftUuid),
            );
        }

        this.logger.log(
          `Reused sync code for ${dto.minecraftName}: ${existing.syncCode}`,
        );
        return { code: existing.syncCode };
      }

      const code = await this.createUniqueCode();
      await this.db
        .update(schema.discordSyncUsers)
        .set({ syncCode: code, minecraftName: dto.minecraftName })
        .where(eq(schema.discordSyncUsers.minecraftUuid, dto.minecraftUuid));
      this.logger.log(`Generated sync code for ${dto.minecraftName}: ${code}`);
      return { code };
    } else {
      const code = await this.createUniqueCode();
      await this.db.insert(schema.discordSyncUsers).values({
        minecraftUuid: dto.minecraftUuid,
        minecraftName: dto.minecraftName,
        syncCode: code,
      });
      this.logger.log(`Generated sync code for ${dto.minecraftName}: ${code}`);
      return { code };
    }
  }

  async verifyCode(discordId: string, code: string) {
    const record = await this.db.query.discordSyncUsers.findFirst({
      where: eq(schema.discordSyncUsers.syncCode, code),
    });

    if (!record) {
      throw new NotFoundException('Invalid or expired sync code');
    }

    if (record.isSynced) {
      throw new UnauthorizedException('This account is already synced');
    }

    const existingDiscordLink = await this.findByDiscordId(discordId);
    if (existingDiscordLink && existingDiscordLink.id !== record.id) {
      throw new UnauthorizedException('This Discord account is already synced');
    }

    try {
      const updateResult = await this.db
        .update(schema.discordSyncUsers)
        .set({
          discordId,
          isSynced: true,
          syncCode: null,
          syncDate: new Date(),
        })
        .where(
          and(
            eq(schema.discordSyncUsers.id, record.id),
            eq(schema.discordSyncUsers.syncCode, code),
            eq(schema.discordSyncUsers.isSynced, false),
          ),
        );

      const resultHeader = updateResult[0];
      if (resultHeader.affectedRows === 0) {
        throw new NotFoundException('Invalid or expired sync code');
      }
    } catch (error) {
      if (error instanceof NotFoundException) {
        throw error;
      }

      if (this.isDuplicateEntryError(error)) {
        throw new UnauthorizedException(
          'This Discord account is already synced',
        );
      }

      throw error;
    }

    return {
      minecraftUuid: record.minecraftUuid,
      minecraftName: record.minecraftName,
      discordId,
    };
  }

  async findByMinecraftUuid(uuid: string) {
    return this.db.query.discordSyncUsers.findFirst({
      where: eq(schema.discordSyncUsers.minecraftUuid, uuid),
    });
  }

  async findByDiscordId(discordId: string) {
    return this.db.query.discordSyncUsers.findFirst({
      where: eq(schema.discordSyncUsers.discordId, discordId),
    });
  }

  async findByMinecraftName(name: string) {
    return this.db.query.discordSyncUsers.findFirst({
      where: eq(schema.discordSyncUsers.minecraftName, name),
    });
  }

  async unsyncPlayer(discordId: string) {
    return this.unsyncByDiscordId(discordId);
  }

  async unsyncByDiscordId(discordId: string) {
    const record = await this.findByDiscordId(discordId);

    if (!record?.isSynced) {
      throw new NotFoundException('Player is not synced');
    }

    return this.unsyncRecord(record);
  }

  async unsyncByMinecraftUuid(uuid: string) {
    const record = await this.findByMinecraftUuid(uuid);

    if (!record?.isSynced) {
      throw new NotFoundException('Player is not synced');
    }

    return this.unsyncRecord(record);
  }

  async unsyncByMinecraftIdentifier(identifier: string) {
    const normalized = identifier.trim();
    const record = this.isMinecraftUuid(normalized)
      ? await this.findByMinecraftUuid(normalized)
      : await this.findByMinecraftName(normalized);

    if (!record?.isSynced) {
      throw new NotFoundException('Player is not synced');
    }

    return this.unsyncRecord(record);
  }

  private async unsyncRecord(record: schema.DiscordSyncUser) {
    const updateResult = await this.db
      .update(schema.discordSyncUsers)
      .set({
        discordId: null,
        isSynced: false,
        syncCode: null,
        syncDate: null,
      })
      .where(
        and(
          eq(schema.discordSyncUsers.id, record.id),
          eq(schema.discordSyncUsers.isSynced, true),
        ),
      );

    const resultHeader = updateResult[0];
    if (resultHeader.affectedRows === 0) {
      throw new NotFoundException('Player is not synced');
    }

    return {
      minecraftUuid: record.minecraftUuid,
      minecraftName: record.minecraftName,
      discordId: record.discordId,
    };
  }

  private isMinecraftUuid(value: string): boolean {
    return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
      value,
    );
  }

  private async createUniqueCode(): Promise<string> {
    for (let attempt = 0; attempt < 10; attempt++) {
      const code = this.createCode();
      const existing = await this.db.query.discordSyncUsers.findFirst({
        where: eq(schema.discordSyncUsers.syncCode, code),
      });

      if (!existing) {
        return code;
      }
    }

    throw new InternalServerErrorException(
      'Unable to generate a unique sync code',
    );
  }

  private createCode(): string {
    const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    return Array.from({ length: 5 }, () =>
      chars.charAt(Math.floor(Math.random() * chars.length)),
    ).join('');
  }

  private isDuplicateEntryError(error: unknown): boolean {
    if (!error || typeof error !== 'object') {
      return false;
    }

    const candidate = error as { code?: string; errno?: number };
    return candidate.code === 'ER_DUP_ENTRY' || candidate.errno === 1062;
  }
}
