import { ConfigService } from '@nestjs/config';
import { RankSyncConfigService } from './rank-sync-config.service';

describe('RankSyncConfigService multi-server mappings', () => {
  const mappings = [
    {
      server: 'smp',
      key: 'vip',
      series: 'donator',
      weight: 10,
      minecraftGroup: 'vip',
      discordRoleId: 'smp-vip-role',
    },
    {
      server: 'smp',
      key: 'diamond',
      series: 'donator',
      weight: 20,
      minecraftGroup: 'diamond',
      discordRoleId: 'smp-diamond-role',
    },
    {
      server: 'skyblock',
      key: 'vip',
      series: 'donator',
      weight: 10,
      minecraftGroup: 'vip',
      discordRoleId: 'skyblock-vip-role',
    },
  ];

  function createService() {
    return new RankSyncConfigService(
      new ConfigService({ SYNC_ROLE_MAPPINGS: JSON.stringify(mappings) }),
    );
  }

  it('resolves only mappings owned by the requesting server', () => {
    const resolution = createService().resolve('smp', ['vip', 'diamond']);

    expect(resolution.selectedRanks.map((rank) => rank.key)).toEqual([
      'diamond',
    ]);
    expect(resolution.configuredDiscordRoleIds).toEqual([
      'smp-diamond-role',
      'smp-vip-role',
    ]);
  });

  it('keeps an empty configured series so stale Discord roles are removed', () => {
    const resolution = createService().resolve('smp', []);

    expect(resolution.series).toHaveLength(1);
    expect(resolution.series[0].series).toBe('donator');
    expect(resolution.series[0].selected).toBeNull();
    expect(resolution.series[0].configuredDiscordRoleIds).toEqual([
      'smp-diamond-role',
      'smp-vip-role',
    ]);
  });

  it('does not expose roles from another server', () => {
    const resolution = createService().resolve('skyblock', ['vip']);

    expect(resolution.selected?.discordRoleId).toBe('skyblock-vip-role');
    expect(resolution.configuredDiscordRoleIds).toEqual(['skyblock-vip-role']);
  });
});
