import { describe, expect, test } from 'bun:test';
import {
  buildExcludedHomeEntries,
  PROFILE_REAL_HOME_ENV_VARS,
  PROFILE_VAULT_DIRS,
  resolveRealHome,
} from '../../../src/domain/profile-switcher/real-home';
import {
  AgypPaths,
  resolveRealHome as agypResolveRealHome,
} from '../../../src/domain/agyp/agyp-paths';
import {
  ClaudepPaths,
  resolveRealHome as claudepResolveRealHome,
} from '../../../src/domain/claudep/claudep-paths';
import {
  RailwaypPaths,
  resolveRealHome as railwaypResolveRealHome,
} from '../../../src/domain/railwayp/railwayp-paths';

describe('profile-switcher real-home constants and exclusions', () => {
  test('declares canonical vault directories and real-home env vars', () => {
    expect(PROFILE_VAULT_DIRS).toEqual(['.agyp', '.claudep', '.railwayp']);
    expect(PROFILE_REAL_HOME_ENV_VARS).toEqual([
      'AGYP_REAL_HOME',
      'CLAUDEP_REAL_HOME',
      'RAILWAYP_REAL_HOME',
    ]);
  });

  test('buildExcludedHomeEntries includes Library by default and omits Library when excludeLibrary is false', () => {
    expect(buildExcludedHomeEntries()).toEqual(['Library', '.agyp', '.claudep', '.railwayp']);
    expect(buildExcludedHomeEntries(['.claude', '.agyp', '.railway', '.claude'])).toEqual([
      'Library',
      '.agyp',
      '.claudep',
      '.railwayp',
      '.claude',
      '.railway',
    ]);
    expect(buildExcludedHomeEntries(['.railway'], { excludeLibrary: true })).toEqual([
      'Library',
      '.agyp',
      '.claudep',
      '.railwayp',
      '.railway',
    ]);
    expect(buildExcludedHomeEntries(['.railway'], { excludeLibrary: false })).toEqual([
      '.agyp',
      '.claudep',
      '.railwayp',
      '.railway',
    ]);
    expect(buildExcludedHomeEntries([], { excludeLibrary: false })).toEqual([
      '.agyp',
      '.claudep',
      '.railwayp',
    ]);
  });

  test('AgypPaths, ClaudepPaths, and RailwaypPaths expose expected home exclusions', () => {
    const agypPaths = new AgypPaths('/sandbox/alice', '/sandbox/alice/.agyp');
    const claudepPaths = new ClaudepPaths('/sandbox/alice', '/sandbox/alice/.claudep');
    const railwaypPaths = new RailwaypPaths('/sandbox/alice', '/sandbox/alice/.railwayp');

    expect(agypPaths.excludedHomeEntries).toEqual(['Library', '.agyp', '.claudep', '.railwayp']);
    expect(claudepPaths.excludedHomeEntries).toEqual([
      'Library',
      '.agyp',
      '.claudep',
      '.railwayp',
      '.claude',
      '.claude.json',
    ]);
    expect(railwaypPaths.excludedHomeEntries).toEqual([
      '.agyp',
      '.claudep',
      '.railwayp',
      '.railway',
    ]);
    expect(agypResolveRealHome).toBe(resolveRealHome);
    expect(claudepResolveRealHome).toBe(resolveRealHome);
    expect(railwaypResolveRealHome).toBe(resolveRealHome);
  });
});

describe('resolveRealHome', () => {
  test('strips shadow homes across .agyp, .claudep, and .railwayp', () => {
    expect(resolveRealHome({ HOME: '/sandbox/alice/.agyp/accounts/alice@example.com/home' })).toBe(
      '/sandbox/alice'
    );
    expect(
      resolveRealHome({ HOME: '/sandbox/alice/.claudep/accounts/alice@example.com/home' })
    ).toBe('/sandbox/alice');
    expect(resolveRealHome({ HOME: '/sandbox/alice/.railwayp/profiles/work/home' })).toBe(
      '/sandbox/alice'
    );
    expect(resolveRealHome({ HOME: '/sandbox/alice/.agyp' })).toBe('/sandbox/alice');
    expect(resolveRealHome({ HOME: '/sandbox/alice/.claudep' })).toBe('/sandbox/alice');
    expect(resolveRealHome({ HOME: '/sandbox/alice/.railwayp/' })).toBe('/sandbox/alice');
  });

  test('strips at the earliest vault segment when sandboxes nest across apps', () => {
    const nested =
      '/sandbox/alice/.claudep/accounts/work@example.com/home/.railwayp/profiles/prod/home';
    expect(resolveRealHome({ HOME: nested })).toBe('/sandbox/alice');
  });

  test('honors REAL_HOME overrides in priority order and ignores blank overrides', () => {
    expect(
      resolveRealHome({
        HOME: '/sandbox/alice/.railwayp/profiles/prod/home',
        RAILWAYP_REAL_HOME: '/sandbox/railway-home',
      })
    ).toBe('/sandbox/railway-home');

    expect(
      resolveRealHome({
        HOME: '/sandbox/alice/.railwayp/profiles/prod/home',
        CLAUDEP_REAL_HOME: '/sandbox/claudep-home',
        RAILWAYP_REAL_HOME: '/sandbox/railway-home',
      })
    ).toBe('/sandbox/claudep-home');

    expect(
      resolveRealHome({
        HOME: '/sandbox/alice/.railwayp/profiles/prod/home',
        AGYP_REAL_HOME: '/sandbox/agyp-home',
        CLAUDEP_REAL_HOME: '/sandbox/claudep-home',
        RAILWAYP_REAL_HOME: '/sandbox/railway-home',
      })
    ).toBe('/sandbox/agyp-home');

    expect(
      resolveRealHome({
        HOME: '/sandbox/alice/.railwayp/profiles/prod/home',
        AGYP_REAL_HOME: '   ',
        CLAUDEP_REAL_HOME: '',
        RAILWAYP_REAL_HOME: '/sandbox/railway-home',
      })
    ).toBe('/sandbox/railway-home');
  });

  test('uses fallbackHome when HOME is absent or empty and strips vault suffixes', () => {
    expect(resolveRealHome({}, '/sandbox/fallback')).toBe('/sandbox/fallback');
    expect(resolveRealHome({ HOME: '  ' }, '/sandbox/fallback/.railwayp/profiles/team/home')).toBe(
      '/sandbox/fallback'
    );
  });

  test('returns explicit home directly when a non-empty string is passed', () => {
    expect(resolveRealHome('/sandbox/explicit-home')).toBe('/sandbox/explicit-home');
    expect(resolveRealHome('   ')).toBe(resolveRealHome());
  });
});
