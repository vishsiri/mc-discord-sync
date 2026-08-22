import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  ButtonStyle,
  EmbedBuilder,
  type APIEmbedField,
  type ColorResolvable,
} from 'discord.js';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import YAML, { isNode, LineCounter, type Document } from 'yaml';

interface RawEmbedConfig {
  title?: unknown;
  description?: unknown;
  color?: unknown;
  url?: unknown;
  author?: RawAuthorConfig;
  thumbnail?: unknown;
  image?: unknown;
  footer?: RawFooterConfig;
  timestamp?: unknown;
  fields?: unknown;
}

interface RawAuthorConfig {
  name?: unknown;
  iconUrl?: unknown;
  url?: unknown;
}

interface RawFooterConfig {
  text?: unknown;
  iconUrl?: unknown;
}

interface RawFieldConfig {
  name?: unknown;
  value?: unknown;
  inline?: unknown;
}

interface EmbedConfig {
  title?: string;
  description?: string;
  color?: number;
  url?: string;
  author?: {
    name: string;
    iconURL?: string;
    url?: string;
  };
  thumbnail?: string;
  image?: string;
  footer?: {
    text: string;
    iconURL?: string;
  };
  timestamp?: boolean;
  fields: APIEmbedField[];
}

interface ButtonConfig {
  label: string;
  emoji?: string;
  style: ButtonStyle;
}

interface ModalConfig {
  title: string;
  inputLabel: string;
  inputPlaceholder: string;
  minLength: number;
  maxLength: number;
}

interface DiscordEmbedsFile {
  brand?: {
    color?: unknown;
    footerText?: unknown;
    footerIconUrl?: unknown;
  };
  setup?: {
    embed?: RawEmbedConfig;
    button?: {
      label?: unknown;
      emoji?: unknown;
      style?: unknown;
    };
    modal?: {
      title?: unknown;
      inputLabel?: unknown;
      inputPlaceholder?: unknown;
      minLength?: unknown;
      maxLength?: unknown;
    };
  };
  success?: {
    embed?: RawEmbedConfig;
  };
  whois?: {
    embed?: RawEmbedConfig;
    syncedColor?: unknown;
    unsyncedColor?: unknown;
    fields?: unknown;
  };
  messages?: {
    invalidCode?: unknown;
    alreadySynced?: unknown;
    genericError?: unknown;
    whoisMissingInput?: unknown;
    whoisNotFound?: unknown;
  };
}

export interface EmbedConfigReloadResult {
  success: boolean;
  filePath: string;
  errors: string[];
  warnings: string[];
}

interface LoadedEmbedConfig extends EmbedConfigReloadResult {
  config?: DiscordEmbedsFile;
}

export interface SyncEmbedVariables {
  minecraftName: string;
  minecraftUuid?: string | null;
  discordId?: string | null;
  discordUsername?: string | null;
  discordDisplayName?: string | null;
  discordAvatarUrl?: string | null;
  discordProfileUrl?: string | null;
}

export interface WhoisEmbedVariables extends SyncEmbedVariables {
  id: number | string;
  isSynced: boolean;
  syncDate?: Date | null;
}

@Injectable()
export class DiscordEmbedConfigService {
  private readonly logger = new Logger(DiscordEmbedConfigService.name);
  private cachedFileConfig: DiscordEmbedsFile | null = null;

  constructor(private readonly configService: ConfigService) {}

  reload(): EmbedConfigReloadResult {
    const loaded = this.loadFileConfig();
    if (loaded.success && loaded.config) {
      this.cachedFileConfig = loaded.config;
      this.logger.log(`Reloaded Discord embed config from ${loaded.filePath}`);
    } else {
      this.logger.warn(
        `Discord embed config reload rejected: ${loaded.errors.join('; ')}`,
      );
    }

    return {
      success: loaded.success,
      filePath: loaded.filePath,
      errors: loaded.errors,
      warnings: loaded.warnings,
    };
  }

  getConfiguredFilePath(): string {
    const configuredPath = this.configService.get<string>(
      'DISCORD_EMBEDS_FILE',
      'discord-embeds.yml',
    );
    return resolve(process.cwd(), configuredPath);
  }

  createSetupEmbed(): EmbedBuilder {
    return this.createEmbed(this.getSetupEmbedConfig(), {});
  }

  getSetupButtonConfig(): ButtonConfig {
    const fileConfig = this.getFileConfig();
    return {
      label:
        this.getEnvString('SYNC_SETUP_BUTTON_LABEL') ??
        this.toStringValue(fileConfig.setup?.button?.label) ??
        'Link account',
      emoji:
        this.getEnvString('SYNC_SETUP_BUTTON_EMOJI') ??
        this.toStringValue(fileConfig.setup?.button?.emoji),
      style: this.toButtonStyle(
        this.getEnvString('SYNC_SETUP_BUTTON_STYLE') ??
          this.toStringValue(fileConfig.setup?.button?.style),
        ButtonStyle.Primary,
      ),
    };
  }

  getModalConfig(): ModalConfig {
    const fileConfig = this.getFileConfig();
    const modal = fileConfig.setup?.modal;

    return {
      title:
        this.getEnvString('SYNC_MODAL_TITLE') ??
        this.toStringValue(modal?.title) ??
        'Enter sync code',
      inputLabel:
        this.getEnvString('SYNC_MODAL_INPUT_LABEL') ??
        this.toStringValue(modal?.inputLabel) ??
        'Sync code from /sync',
      inputPlaceholder:
        this.getEnvString('SYNC_MODAL_INPUT_PLACEHOLDER') ??
        this.toStringValue(modal?.inputPlaceholder) ??
        'Example: A7X9Q',
      minLength:
        this.getEnvNumber('SYNC_MODAL_INPUT_MIN_LENGTH') ??
        this.toNumberValue(modal?.minLength) ??
        5,
      maxLength:
        this.getEnvNumber('SYNC_MODAL_INPUT_MAX_LENGTH') ??
        this.toNumberValue(modal?.maxLength) ??
        5,
    };
  }

  createSuccessEmbed(variables: SyncEmbedVariables): EmbedBuilder {
    return this.createEmbed(this.getSuccessEmbedConfig(), { ...variables });
  }

  createWhoisEmbed(variables: WhoisEmbedVariables): EmbedBuilder {
    const fileConfig = this.getFileConfig();
    const configuredEmbed = fileConfig.whois?.embed ?? {};
    const fallbackColor = variables.isSynced
      ? (this.parseColor(fileConfig.whois?.syncedColor) ?? 0x57f287)
      : (this.parseColor(fileConfig.whois?.unsyncedColor) ?? 0xed4245);
    const fieldsSource = Array.isArray(fileConfig.whois?.fields)
      ? fileConfig.whois?.fields
      : this.getDefaultWhoisFields();

    return this.createEmbed(
      {
        ...this.toEmbedConfig(
          {
            title: 'Sync information',
            color: fallbackColor,
            thumbnail: '{minecraftHeadUrl}',
            footer: { text: 'ID: {id}' },
            timestamp: true,
            ...configuredEmbed,
            fields: fieldsSource,
          },
          fallbackColor,
        ),
      },
      { ...variables },
    );
  }

  getMessage(
    key:
      | 'invalidCode'
      | 'alreadySynced'
      | 'genericError'
      | 'whoisMissingInput'
      | 'whoisNotFound',
    variables: Record<
      string,
      string | number | boolean | null | undefined
    > = {},
  ): string {
    const fileConfig = this.getFileConfig();
    const defaults = {
      invalidCode:
        'Invalid or expired sync code. Please run /sync in game again.',
      alreadySynced: 'This account is already synced.',
      genericError: 'Something went wrong. Please try again.',
      whoisMissingInput:
        'Please provide either a Discord user or Minecraft name.',
      whoisNotFound: 'No sync data was found for this player.',
    };
    const value =
      this.toStringValue(fileConfig.messages?.[key]) ?? defaults[key];

    return this.applyTemplate(value, variables);
  }

  private getSetupEmbedConfig(): EmbedConfig {
    const fileConfig = this.getFileConfig();
    const brand = this.getBrandDefaults();
    const setupEmbed = fileConfig.setup?.embed ?? {};

    return this.toEmbedConfig(
      {
        ...setupEmbed,
        title:
          this.getEnvString('SYNC_SETUP_EMBED_TITLE') ??
          setupEmbed.title ??
          'Link your Minecraft account',
        description:
          this.getEnvString('SYNC_SETUP_EMBED_DESCRIPTION') ??
          setupEmbed.description ??
          'Press the button below and enter the code you received from /sync in game.',
        color:
          this.getEnvString('SYNC_SETUP_EMBED_COLOR') ??
          setupEmbed.color ??
          brand.color,
        footer: setupEmbed.footer ?? brand.footer,
      },
      brand.color,
    );
  }

  private getSuccessEmbedConfig(): EmbedConfig {
    const fileConfig = this.getFileConfig();
    const brand = this.getBrandDefaults();
    const successEmbed = fileConfig.success?.embed ?? {};

    return this.toEmbedConfig(
      {
        ...successEmbed,
        title:
          this.getEnvString('SYNC_SUCCESS_EMBED_TITLE') ??
          successEmbed.title ??
          'Account linked successfully',
        description:
          this.getEnvString('SYNC_SUCCESS_EMBED_DESCRIPTION') ??
          successEmbed.description ??
          'Minecraft account `{minecraftName}` is now linked to your Discord account.',
        color:
          this.getEnvString('SYNC_SUCCESS_EMBED_COLOR') ??
          successEmbed.color ??
          0x57f287,
        thumbnail: successEmbed.thumbnail ?? '{minecraftHeadUrl}',
        footer: successEmbed.footer ?? brand.footer,
      },
      0x57f287,
    );
  }

  private createEmbed(
    config: EmbedConfig,
    variables: Record<string, unknown>,
  ): EmbedBuilder {
    const embed = new EmbedBuilder();
    const mergedVariables = this.withComputedVariables(variables);

    if (config.title) {
      embed.setTitle(this.applyTemplate(config.title, mergedVariables));
    }

    if (config.description) {
      embed.setDescription(
        this.applyTemplate(config.description, mergedVariables),
      );
    }

    if (typeof config.color === 'number') {
      embed.setColor(config.color as ColorResolvable);
    }

    if (config.url) {
      embed.setURL(this.applyTemplate(config.url, mergedVariables));
    }

    if (config.author) {
      embed.setAuthor({
        name: this.applyTemplate(config.author.name, mergedVariables),
        iconURL: this.applyOptionalTemplate(
          config.author.iconURL,
          mergedVariables,
        ),
        url: this.applyOptionalTemplate(config.author.url, mergedVariables),
      });
    }

    const thumbnail = this.applyOptionalTemplate(
      config.thumbnail,
      mergedVariables,
    );
    if (thumbnail) {
      embed.setThumbnail(thumbnail);
    }

    const image = this.applyOptionalTemplate(config.image, mergedVariables);
    if (image) {
      embed.setImage(image);
    }

    if (config.fields.length > 0) {
      embed.addFields(
        config.fields.map((field) => ({
          name: this.applyTemplate(field.name, mergedVariables),
          value: this.applyTemplate(field.value, mergedVariables),
          inline: field.inline,
        })),
      );
    }

    if (config.footer) {
      embed.setFooter({
        text: this.applyTemplate(config.footer.text, mergedVariables),
        iconURL: this.applyOptionalTemplate(
          config.footer.iconURL,
          mergedVariables,
        ),
      });
    }

    if (config.timestamp) {
      embed.setTimestamp();
    }

    return embed;
  }

  private toEmbedConfig(
    input: RawEmbedConfig,
    fallbackColor: number,
  ): EmbedConfig {
    return {
      title: this.toStringValue(input.title),
      description: this.toStringValue(input.description),
      color: this.parseColor(input.color) ?? fallbackColor,
      url: this.toStringValue(input.url),
      author: this.toAuthorConfig(input.author),
      thumbnail: this.toStringValue(input.thumbnail),
      image: this.toStringValue(input.image),
      footer: this.toFooterConfig(input.footer),
      timestamp: this.toBooleanValue(input.timestamp) ?? false,
      fields: this.toFields(input.fields),
    };
  }

  private toAuthorConfig(input?: RawAuthorConfig) {
    const name = this.toStringValue(input?.name);

    if (!name) {
      return undefined;
    }

    return {
      name,
      iconURL: this.toStringValue(input?.iconUrl),
      url: this.toStringValue(input?.url),
    };
  }

  private toFooterConfig(input?: RawFooterConfig) {
    const text = this.toStringValue(input?.text);

    if (!text) {
      return undefined;
    }

    return {
      text,
      iconURL: this.toStringValue(input?.iconUrl),
    };
  }

  private toFields(input: unknown): APIEmbedField[] {
    if (!Array.isArray(input)) {
      return [];
    }

    return input
      .map((item) => item as RawFieldConfig)
      .map((item): APIEmbedField | null => {
        const name = this.toStringValue(item.name);
        const value = this.toStringValue(item.value);

        if (!name || !value) {
          return null;
        }

        return {
          name,
          value,
          inline: this.toBooleanValue(item.inline) ?? false,
        };
      })
      .filter((item): item is APIEmbedField => item !== null);
  }

  private getDefaultWhoisFields(): RawFieldConfig[] {
    return [
      {
        name: 'Minecraft',
        value: '`{minecraftName}`\n`{minecraftUuid}`',
        inline: true,
      },
      {
        name: 'Discord',
        value: '{discordMention}',
        inline: true,
      },
      {
        name: 'Status',
        value: '{syncStatus}',
        inline: true,
      },
      {
        name: 'Sync date',
        value: '{syncDate}',
        inline: true,
      },
    ];
  }

  private getBrandDefaults() {
    const fileConfig = this.getFileConfig();
    const color =
      this.getEnvColor('DISCORD_EMBED_COLOR') ??
      this.parseColor(fileConfig.brand?.color) ??
      0x5865f2;
    const footerText =
      this.getEnvString('DISCORD_EMBED_FOOTER_TEXT') ??
      this.toStringValue(fileConfig.brand?.footerText) ??
      'minedream Discord Sync';
    const footerIconUrl =
      this.getEnvString('DISCORD_EMBED_FOOTER_ICON_URL') ??
      this.toStringValue(fileConfig.brand?.footerIconUrl);

    return {
      color,
      footer: {
        text: footerText,
        iconUrl: footerIconUrl,
      },
    };
  }

  private getFileConfig(): DiscordEmbedsFile {
    if (this.cachedFileConfig) {
      return this.cachedFileConfig;
    }

    const loaded = this.loadFileConfig();
    if (loaded.success && loaded.config) {
      this.cachedFileConfig = loaded.config;
      this.logger.log(`Loaded Discord embed config from ${loaded.filePath}`);
    } else {
      this.cachedFileConfig = {};
      this.logger.warn(
        `Using built-in embed defaults: ${loaded.errors.join('; ')}`,
      );
    }

    return this.cachedFileConfig;
  }

  private loadFileConfig(): LoadedEmbedConfig {
    const filePath = this.getConfiguredFilePath();
    if (!existsSync(filePath)) {
      return {
        success: false,
        filePath,
        errors: [`File not found: ${filePath}`],
        warnings: [],
      };
    }

    try {
      const source = readFileSync(filePath, 'utf8');
      const lineCounter = new LineCounter();
      const document = YAML.parseDocument(source, {
        lineCounter,
        prettyErrors: false,
        strict: true,
      });

      if (document.errors.length > 0) {
        return {
          success: false,
          filePath,
          errors: document.errors.map((error) => {
            const position =
              error.linePos?.[0] ?? lineCounter.linePos(error.pos[0]);
            return `Line ${position.line}, column ${position.col}: ${error.message}`;
          }),
          warnings: document.warnings.map((warning) => warning.message),
        };
      }

      const parsed = document.toJS() as unknown;
      if (!this.isRecord(parsed)) {
        return {
          success: false,
          filePath,
          errors: ['Line 1: Config root must be a YAML object'],
          warnings: [],
        };
      }

      const validation = this.validateFileConfig(
        parsed as DiscordEmbedsFile,
        document,
        lineCounter,
      );
      return {
        success: validation.errors.length === 0,
        filePath,
        config: validation.errors.length === 0 ? parsed : undefined,
        errors: validation.errors,
        warnings: [
          ...document.warnings.map((warning) => warning.message),
          ...validation.warnings,
        ],
      };
    } catch (error) {
      return {
        success: false,
        filePath,
        errors: [error instanceof Error ? error.message : 'Unknown YAML error'],
        warnings: [],
      };
    }
  }

  private validateFileConfig(
    config: DiscordEmbedsFile,
    document: Document,
    lineCounter: LineCounter,
  ): { errors: string[]; warnings: string[] } {
    const errors: string[] = [];
    const warnings: string[] = [];
    const addError = (path: (string | number)[], message: string) => {
      errors.push(
        `${this.formatDocumentPosition(document, lineCounter, path)} ${path.join('.')}: ${message}`,
      );
    };

    for (const [section, value] of [
      ['brand', config.brand],
      ['setup', config.setup],
      ['success', config.success],
      ['whois', config.whois],
    ] as const) {
      if (value !== undefined && !this.isRecord(value)) {
        addError([section], 'must be an object');
      }
    }

    this.validateEmbed(config.setup?.embed, ['setup', 'embed'], addError);
    this.validateEmbed(config.success?.embed, ['success', 'embed'], addError);
    this.validateEmbed(config.whois?.embed, ['whois', 'embed'], addError);
    this.validateFields(config.whois?.fields, ['whois', 'fields'], addError);
    this.validateColor(config.brand?.color, ['brand', 'color'], addError);
    this.validateColor(
      config.whois?.syncedColor,
      ['whois', 'syncedColor'],
      addError,
    );
    this.validateColor(
      config.whois?.unsyncedColor,
      ['whois', 'unsyncedColor'],
      addError,
    );
    this.validateText(
      config.brand?.footerText,
      ['brand', 'footerText'],
      2048,
      addError,
    );

    this.validateText(
      config.setup?.button?.label,
      ['setup', 'button', 'label'],
      80,
      addError,
    );
    const buttonStyle = this.toStringValue(config.setup?.button?.style);
    if (
      buttonStyle &&
      !['primary', 'secondary', 'success', 'danger'].includes(
        buttonStyle.toLowerCase(),
      )
    ) {
      addError(
        ['setup', 'button', 'style'],
        'must be primary, secondary, success, or danger',
      );
    }
    this.validateText(
      config.setup?.modal?.title,
      ['setup', 'modal', 'title'],
      45,
      addError,
    );
    this.validateText(
      config.setup?.modal?.inputLabel,
      ['setup', 'modal', 'inputLabel'],
      45,
      addError,
    );
    this.validateText(
      config.setup?.modal?.inputPlaceholder,
      ['setup', 'modal', 'inputPlaceholder'],
      100,
      addError,
    );

    const minLength = this.toNumberValue(config.setup?.modal?.minLength);
    const maxLength = this.toNumberValue(config.setup?.modal?.maxLength);
    if (minLength !== undefined && (minLength < 1 || minLength > 4000)) {
      addError(['setup', 'modal', 'minLength'], 'must be between 1 and 4000');
    }
    if (maxLength !== undefined && (maxLength < 1 || maxLength > 4000)) {
      addError(['setup', 'modal', 'maxLength'], 'must be between 1 and 4000');
    }
    if (
      minLength !== undefined &&
      maxLength !== undefined &&
      minLength > maxLength
    ) {
      addError(
        ['setup', 'modal', 'minLength'],
        'must not be greater than maxLength',
      );
    }

    if (config.messages !== undefined) {
      if (!this.isRecord(config.messages)) {
        addError(['messages'], 'must be an object');
      } else {
        for (const [key, value] of Object.entries(config.messages)) {
          this.validateText(value, ['messages', key], 2000, addError);
        }
      }
    }

    const knownRootKeys = new Set([
      '$schema',
      'brand',
      'setup',
      'success',
      'whois',
      'messages',
    ]);
    for (const key of Object.keys(config)) {
      if (!knownRootKeys.has(key)) {
        warnings.push(`Unknown root key: ${key}`);
      }
    }

    return { errors, warnings };
  }

  private validateEmbed(
    input: RawEmbedConfig | undefined,
    path: (string | number)[],
    addError: (path: (string | number)[], message: string) => void,
  ) {
    if (input === undefined) {
      return;
    }
    if (!this.isRecord(input)) {
      addError(path, 'must be an object');
      return;
    }
    const embed = input as RawEmbedConfig;

    if (embed.author !== undefined && !this.isRecord(embed.author)) {
      addError([...path, 'author'], 'must be an object');
    }
    if (embed.footer !== undefined && !this.isRecord(embed.footer)) {
      addError([...path, 'footer'], 'must be an object');
    }

    this.validateText(embed.title, [...path, 'title'], 256, addError);
    this.validateText(
      embed.description,
      [...path, 'description'],
      4096,
      addError,
    );
    this.validateText(
      embed.author?.name,
      [...path, 'author', 'name'],
      256,
      addError,
    );
    this.validateText(
      embed.footer?.text,
      [...path, 'footer', 'text'],
      2048,
      addError,
    );
    this.validateFields(embed.fields, [...path, 'fields'], addError);

    this.validateColor(embed.color, [...path, 'color'], addError);

    for (const [key, value] of [
      ['url', embed.url],
      ['thumbnail', embed.thumbnail],
      ['image', embed.image],
      ['author.iconUrl', embed.author?.iconUrl],
      ['author.url', embed.author?.url],
      ['footer.iconUrl', embed.footer?.iconUrl],
    ] as const) {
      if (!this.isValidTemplatedUrl(value)) {
        addError([...path, ...key.split('.')], 'must be an HTTP(S) URL');
      }
    }

    const fields = Array.isArray(embed.fields) ? embed.fields : [];
    const totalLength = [
      embed.title,
      embed.description,
      embed.author?.name,
      embed.footer?.text,
      ...fields.flatMap((field) =>
        this.isRecord(field) ? [field.name, field.value] : [],
      ),
    ].reduce<number>(
      (total, value) => total + (typeof value === 'string' ? value.length : 0),
      0,
    );
    if (totalLength > 6000) {
      addError(path, 'combined embed text must not exceed 6000 characters');
    }
  }

  private validateColor(
    value: unknown,
    path: (string | number)[],
    addError: (path: (string | number)[], message: string) => void,
  ) {
    if (value !== undefined && this.parseColor(value) === undefined) {
      addError(path, 'must be a 6-digit hex color');
    }
  }

  private validateFields(
    input: unknown,
    path: (string | number)[],
    addError: (path: (string | number)[], message: string) => void,
  ) {
    if (input === undefined) {
      return;
    }
    if (!Array.isArray(input)) {
      addError(path, 'must be an array');
      return;
    }
    if (input.length > 25) {
      addError(path, 'supports at most 25 fields');
    }

    input.forEach((field, index) => {
      if (!this.isRecord(field)) {
        addError([...path, index], 'must be an object');
        return;
      }
      this.validateText(
        field.name,
        [...path, index, 'name'],
        256,
        addError,
        true,
      );
      this.validateText(
        field.value,
        [...path, index, 'value'],
        1024,
        addError,
        true,
      );
    });
  }

  private validateText(
    value: unknown,
    path: (string | number)[],
    maxLength: number,
    addError: (path: (string | number)[], message: string) => void,
    required = false,
  ) {
    if (value === undefined || value === null) {
      if (required) {
        addError(path, 'is required');
      }
      return;
    }
    if (typeof value !== 'string') {
      addError(path, 'must be text');
      return;
    }
    if (required && value.trim().length === 0) {
      addError(path, 'must not be empty');
    } else if (value.length > maxLength) {
      addError(path, `must not exceed ${maxLength} characters`);
    }
  }

  private formatDocumentPosition(
    document: Document,
    lineCounter: LineCounter,
    path: (string | number)[],
  ): string {
    const node = document.getIn(path, true);
    if (isNode(node) && node.range) {
      const position = lineCounter.linePos(node.range[0]);
      return `Line ${position.line}, column ${position.col}:`;
    }
    return 'Config error:';
  }

  private isValidTemplatedUrl(value: unknown): boolean {
    if (value === undefined || value === null || value === '') {
      return true;
    }
    if (typeof value !== 'string') {
      return false;
    }
    if (/\{[a-zA-Z0-9_]+}/.test(value) || value.startsWith('attachment://')) {
      return true;
    }

    try {
      const url = new URL(value);
      return url.protocol === 'http:' || url.protocol === 'https:';
    } catch {
      return false;
    }
  }

  private isRecord(value: unknown): value is Record<string, unknown> {
    return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
  }

  private withComputedVariables(
    variables: Record<string, unknown>,
  ): Record<string, string | number | boolean | null | undefined> {
    const minecraftName = this.toDisplayValue(variables.minecraftName);
    const minecraftUuid = this.toDisplayValue(variables.minecraftUuid);
    const discordId = this.toDisplayValue(variables.discordId);
    const isSynced = Boolean(variables.isSynced);
    const syncDate =
      variables.syncDate instanceof Date
        ? `<t:${Math.floor(variables.syncDate.getTime() / 1000)}:f>`
        : '-';

    return {
      ...variables,
      minecraftName,
      minecraftUuid,
      discordId,
      minecraftHeadUrl: minecraftName
        ? `https://mineskin.eu/helm/${minecraftName}/100.png`
        : undefined,
      discordMention: discordId ? `<@${discordId}>` : '-',
      syncStatus: isSynced ? 'Linked' : 'Not linked',
      syncDate,
    } as Record<string, string | number | boolean | null | undefined>;
  }

  private applyOptionalTemplate(
    value: string | undefined,
    variables: Record<string, string | number | boolean | null | undefined>,
  ): string | undefined {
    if (!value) {
      return undefined;
    }

    const rendered = this.applyTemplate(value, variables);
    return rendered.trim() === '-' ? undefined : rendered;
  }

  private applyTemplate(
    value: string,
    variables: Record<string, string | number | boolean | null | undefined>,
  ): string {
    return value.replace(/\{([a-zA-Z0-9_]+)\}/g, (match, key: string) => {
      const replacement = variables[key];
      if (
        replacement === null ||
        replacement === undefined ||
        replacement === ''
      ) {
        return '-';
      }

      return String(replacement);
    });
  }

  private toDisplayValue(value: unknown): string {
    return typeof value === 'string' && value.trim() !== '' ? value : '';
  }

  private toStringValue(value: unknown): string | undefined {
    return typeof value === 'string' && value.trim() !== ''
      ? value.trim()
      : undefined;
  }

  private toNumberValue(value: unknown): number | undefined {
    if (typeof value === 'number' && Number.isFinite(value)) {
      return value;
    }

    if (typeof value === 'string' && value.trim() !== '') {
      const parsed = Number(value);
      return Number.isFinite(parsed) ? parsed : undefined;
    }

    return undefined;
  }

  private toBooleanValue(value: unknown): boolean | undefined {
    if (typeof value === 'boolean') {
      return value;
    }

    if (typeof value === 'string') {
      if (value.toLowerCase() === 'true') {
        return true;
      }

      if (value.toLowerCase() === 'false') {
        return false;
      }
    }

    return undefined;
  }

  private getEnvString(key: string): string | undefined {
    return this.toStringValue(this.configService.get<string>(key));
  }

  private getEnvNumber(key: string): number | undefined {
    return this.toNumberValue(this.configService.get<string>(key));
  }

  private getEnvColor(key: string): number | undefined {
    return this.parseColor(this.configService.get<string>(key));
  }

  private parseColor(value: unknown): number | undefined {
    if (
      typeof value === 'number' &&
      Number.isInteger(value) &&
      value >= 0 &&
      value <= 0xffffff
    ) {
      return value;
    }

    const stringValue = this.toStringValue(value);
    if (!stringValue) {
      return undefined;
    }

    const normalized = stringValue.startsWith('#')
      ? stringValue.slice(1)
      : stringValue.startsWith('0x')
        ? stringValue.slice(2)
        : stringValue;
    if (!/^[0-9a-fA-F]{6}$/.test(normalized)) {
      return undefined;
    }
    const parsed = Number.parseInt(normalized, 16);

    return Number.isFinite(parsed) ? parsed : undefined;
  }

  private toButtonStyle(value: string | undefined, fallback: ButtonStyle) {
    if (!value) {
      return fallback;
    }

    const normalized = value.trim().toLowerCase();
    const styles: Record<string, ButtonStyle> = {
      primary: ButtonStyle.Primary,
      secondary: ButtonStyle.Secondary,
      success: ButtonStyle.Success,
      danger: ButtonStyle.Danger,
    };

    return styles[normalized] ?? fallback;
  }
}
