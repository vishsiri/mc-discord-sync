import { ConfigService } from '@nestjs/config';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { resolve } from 'node:path';
import { DiscordEmbedConfigService } from './discord-embed-config.service';

describe('DiscordEmbedConfigService reload', () => {
  let tempDirectory: string;
  let configPath: string;
  let service: DiscordEmbedConfigService;

  beforeEach(() => {
    tempDirectory = mkdtempSync(join(tmpdir(), 'discord-embeds-'));
    configPath = join(tempDirectory, 'discord-embeds.yml');
    writeFileSync(
      configPath,
      [
        'setup:',
        '  embed:',
        '    title: "Original title"',
        '  button:',
        '    label: "Original button"',
      ].join('\n'),
      'utf8',
    );
    service = new DiscordEmbedConfigService(
      new ConfigService({ DISCORD_EMBEDS_FILE: configPath }),
    );
  });

  afterEach(() => {
    rmSync(tempDirectory, { recursive: true, force: true });
  });

  it('loads a valid replacement', () => {
    expect(service.getSetupButtonConfig().label).toBe('Original button');
    writeFileSync(
      configPath,
      ['setup:', '  button:', '    label: "Updated button"'].join('\n'),
      'utf8',
    );

    const result = service.reload();

    expect(result.success).toBe(true);
    expect(service.getSetupButtonConfig().label).toBe('Updated button');
  });

  it('reports YAML line information and preserves the last valid config', () => {
    expect(service.getSetupButtonConfig().label).toBe('Original button');
    writeFileSync(configPath, 'setup:\n  embed:\n    title: [broken\n', 'utf8');

    const result = service.reload();

    expect(result.success).toBe(false);
    expect(result.errors[0]).toMatch(/Line \d+, column \d+/);
    expect(service.getSetupButtonConfig().label).toBe('Original button');
  });

  it('rejects values outside Discord limits with their config path', () => {
    writeFileSync(
      configPath,
      `setup:\n  embed:\n    title: "${'x'.repeat(257)}"\n`,
      'utf8',
    );

    const result = service.reload();

    expect(result.success).toBe(false);
    expect(result.errors[0]).toContain('setup.embed.title');
    expect(result.errors[0]).toContain('256 characters');
  });

  it('accepts the checked-in example config', () => {
    const exampleService = new DiscordEmbedConfigService(
      new ConfigService({
        DISCORD_EMBEDS_FILE: resolve(
          process.cwd(),
          'discord-embeds.yml.example',
        ),
      }),
    );

    expect(exampleService.reload()).toMatchObject({
      success: true,
      errors: [],
    });
  });
});
