import { afterEach, describe, expect, test } from 'bun:test';
import {
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { join, resolve } from 'node:path';
import {
  buildBundleVariableExport,
  buildProfileExportScript,
  buildProviderClearScript,
  computeBundleDrift,
} from '../../../src/domain/accounts/accounts-export';
import { AccountsPaths } from '../../../src/domain/accounts/accounts-paths';
import {
  findProviderDescriptor,
  isBlockedEnvVarName,
  isSafeCustomEnvVarName,
  normalizeSlug,
  resolveProviders,
  toCustomProviderDescriptor,
} from '../../../src/domain/accounts/accounts-providers';
import { AccountsStore } from '../../../src/domain/accounts/accounts-store';
import {
  addCustomProviderRecord,
  ensureProfileStoragePath,
  provisionProfileStorage,
  upsertBundleRecord,
  upsertProfileRecord,
} from '../../../src/infrastructure/accounts/accounts-crud';
import { AccountsProviderBridge } from '../../../src/infrastructure/accounts/accounts-provider-bridge';

const repoRoot = resolve(import.meta.dir, '../../..');
const fixtureParent = join(repoRoot, 'tests', '.fixtures');
const roots: string[] = [];

function makeFixture(): {
  readonly root: string;
  readonly paths: AccountsPaths;
  readonly store: AccountsStore;
} {
  mkdirSync(fixtureParent, { recursive: true });
  const root = mkdtempSync(join(fixtureParent, 'accounts-domain-'));
  roots.push(root);
  const paths = new AccountsPaths(join(root, 'home'), join(root, 'xdg-config'));
  return { root, paths, store: new AccountsStore(paths) };
}

afterEach(() => {
  for (const root of roots.splice(0)) {
    rmSync(root, { recursive: true, force: true });
  }
});

describe('accounts domain store, providers, and exports', () => {
  test('persists registry atomically with 0600 mode, backups on corruption, and vercel marker sync', () => {
    const { paths, store } = makeFixture();
    const vercelDir = join(paths.profilesRoot, 'vercel', 'work');
    store.upsertProfile({
      id: 'work',
      provider: 'vercel',
      configDir: vercelDir,
      env: {},
      updatedAt: '2026-01-01T00:00:00.000Z',
    });
    store.setGlobalProfile('vercel', 'work');

    expect(lstatSync(paths.registryPath).mode & 0o777).toBe(0o600);
    expect(readFileSync(paths.activeVercelConfigPath, 'utf8')).toBe(`${vercelDir}\n`);

    store.setGlobalProfile('vercel', null);
    expect(existsSync(paths.activeVercelConfigPath)).toBe(false);

    writeFileSync(paths.registryPath, '{bad json');
    const recovered = store.readRegistry();
    expect(recovered.schemaVersion).toBe(1);
    expect(recovered.bundles).toEqual({});
  });

  test('resolves built-in aliases, rejects blocked env vars, and registers custom providers', () => {
    expect(findProviderDescriptor('github')?.id).toBe('gh');
    expect(findProviderDescriptor('k8s')?.id).toBe('kube');
    expect(findProviderDescriptor('gcp')?.id).toBe('gcloud');
    expect(normalizeSlug('Work-Company_1')).toBe('work-company_1');
    expect(normalizeSlug('work\n')).toBeNull();
    expect(normalizeSlug('../escape')).toBeNull();
    expect(isSafeCustomEnvVarName('PATH')).toBe(false);
    expect(isSafeCustomEnvVarName('DYLD_INSERT_LIBRARIES')).toBe(false);
    expect(isSafeCustomEnvVarName('LD_AUDIT')).toBe(false);
    expect(isSafeCustomEnvVarName('DYLD_PRINT_LIBRARIES')).toBe(false);
    expect(isBlockedEnvVarName('LD_AUDIT')).toBe(true);
    expect(isBlockedEnvVarName('DYLD_PRINT_LIBRARIES')).toBe(true);
    expect(isSafeCustomEnvVarName('CUSTOM_LD_TOKEN')).toBe(true);
    expect(isSafeCustomEnvVarName('CUSTOM_API_TOKEN')).toBe(true);

    const customDesc = toCustomProviderDescriptor({
      id: 'fly',
      displayName: 'Fly.io',
      allowedEnvVars: ['FLY_ACCESS_TOKEN', 'PATH'],
      supportsConfigDir: true,
      createdAt: '2026-01-01T00:00:00.000Z',
    });
    expect(customDesc.allowedEnvVars).toEqual([
      'MZSH_CUSTOM_FLY_PROFILE',
      'MZSH_CUSTOM_FLY_CONFIG_DIR',
      'FLY_ACCESS_TOKEN',
    ]);
    expect(
      resolveProviders({
        fly: {
          id: 'fly',
          displayName: 'Fly.io',
          allowedEnvVars: ['FLY_ACCESS_TOKEN'],
          supportsConfigDir: false,
          createdAt: '',
        },
      }).some((p) => p.id === 'fly')
    ).toBe(true);
  });

  test('provisions isolated profile storage and builds filtered exports with unsets', () => {
    const { paths } = makeFixture();
    const gitDesc = findProviderDescriptor('git')!;
    const gitConfigPath = provisionProfileStorage(paths, gitDesc, 'work');
    expect(gitConfigPath).toBe(join(paths.profileDir('git', 'work'), 'gitconfig'));
    expect(existsSync(gitConfigPath!)).toBe(true);
    expect(lstatSync(gitConfigPath!).mode & 0o777).toBe(0o600);

    const built = buildProfileExportScript(gitDesc, {
      id: 'work',
      provider: 'git',
      configDir: gitConfigPath,
      env: {
        GIT_AUTHOR_NAME: "Alice O'Connor",
        GIT_AUTHOR_EMAIL: 'alice@example.com',
        PATH: '/tmp/evil',
      },
      updatedAt: '2026-01-01T00:00:00.000Z',
    });
    expect(built.script).toContain('export MZSH_GIT_PROFILE="work"');
    expect(built.script).toContain("export GIT_AUTHOR_NAME='Alice O'\\''Connor'");
    expect(built.script).toContain('export GIT_CONFIG_GLOBAL=');
    expect(built.script).not.toContain('PATH');
    expect(built.script).toContain('unset GIT_COMMITTER_NAME GIT_COMMITTER_EMAIL GIT_SSH_COMMAND');
    expect(buildProviderClearScript(gitDesc)).toContain('unset MZSH_GIT_PROFILE GIT_CONFIG_GLOBAL');
    expect(buildBundleVariableExport('work')).toBe('export MZSH_ACCOUNT_BUNDLE="work"');
    expect(buildBundleVariableExport(null)).toBe('unset MZSH_ACCOUNT_BUNDLE');
  });

  test('computes aligned, overridden, missing-bundle, and none drift reports', () => {
    const bundle = {
      name: 'work',
      providers: {
        git: { account: 'work' },
        railwayp: { account: 'alice@example.com', workspace: 'team-prod' },
      },
      updatedAt: '2026-01-01T00:00:00.000Z',
    };
    const aligned = computeBundleDrift('work', bundle, [
      {
        provider: 'git',
        displayName: 'Git',
        tier: 'native',
        installed: true,
        shellAccount: 'work',
        globalAccount: null,
        effectiveAccount: 'work',
        accountCount: 1,
      },
      {
        provider: 'railwayp',
        displayName: 'Railway',
        tier: 'vault',
        installed: true,
        shellAccount: 'alice@example.com',
        shellWorkspace: 'team-prod',
        globalAccount: null,
        effectiveAccount: 'alice@example.com',
        effectiveWorkspace: 'team-prod',
        accountCount: 1,
      },
    ]);
    expect(aligned.status).toBe('aligned');

    const overridden = computeBundleDrift('work', bundle, [
      {
        provider: 'git',
        displayName: 'Git',
        tier: 'native',
        installed: true,
        shellAccount: 'personal',
        globalAccount: null,
        effectiveAccount: 'personal',
        accountCount: 2,
      },
      {
        provider: 'railwayp',
        displayName: 'Railway',
        tier: 'vault',
        installed: true,
        shellAccount: 'alice@example.com',
        shellWorkspace: 'other-ws',
        globalAccount: null,
        effectiveAccount: 'alice@example.com',
        effectiveWorkspace: 'other-ws',
        accountCount: 1,
      },
    ]);
    expect(overridden.status).toBe('overridden');
    expect(overridden.overrides).toHaveLength(2);
    expect(computeBundleDrift(null, null, []).status).toBe('none');
    expect(computeBundleDrift('deleted', null, []).status).toBe('missing-bundle');
  });

  test('rejects unsafe control characters and blocked loader env vars in accounts CRUD', () => {
    const { root, paths, store } = makeFixture();
    const bridge = new AccountsProviderBridge({
      realHome: join(root, 'home'),
      xdgConfigHome: join(root, 'xdg-config'),
      paths,
      store,
      commandExists: () => true,
    });
    const gitDesc = findProviderDescriptor('git')!;

    for (const badDir of [
      join(root, 'bad\nexport PATH=/evil'),
      join(root, 'bad\rpath'),
      join(root, 'bad\0path'),
    ]) {
      const res = upsertProfileRecord(bridge, {
        providerQuery: 'git',
        profileId: 'bad-dir',
        configDir: badDir,
        envEntries: [],
        mode: 'add',
      });
      expect(res.ok).toBe(false);
      expect(store.listProfiles('git')).toEqual([]);
      expect(existsSync(join(root, 'bad'))).toBe(false);
    }

    expect(() => ensureProfileStoragePath(gitDesc, join(root, 'direct\npath'))).toThrow();

    const badDesc = upsertProfileRecord(bridge, {
      providerQuery: 'git',
      profileId: 'bad-desc',
      description: 'line1\nline2',
      envEntries: [],
      mode: 'add',
    });
    expect(badDesc.ok).toBe(false);

    const badEnvKey = upsertProfileRecord(bridge, {
      providerQuery: 'git',
      profileId: 'bad-key',
      envEntries: ['GIT_AUTHOR_NAME\n=Alice'],
      mode: 'add',
    });
    expect(badEnvKey.ok).toBe(false);

    const badCustomLd = addCustomProviderRecord(bridge, {
      id: 'mytool',
      displayName: 'My Tool',
      allowedEnvVars: ['LD_AUDIT'],
      supportsConfigDir: false,
    });
    expect(badCustomLd.ok).toBe(false);

    const badCustomSummary = addCustomProviderRecord(bridge, {
      id: 'mytool',
      displayName: 'My Tool',
      summary: 'bad\rsummary',
      allowedEnvVars: ['MYTOOL_TOKEN'],
      supportsConfigDir: false,
    });
    expect(badCustomSummary.ok).toBe(false);

    const badBundleDesc = upsertBundleRecord(bridge, {
      name: 'work',
      description: 'bad\0desc',
      setEntries: ['git=work'],
      mode: 'add',
    });
    expect(badBundleDesc.ok).toBe(false);

    const badBundleEntry = upsertBundleRecord(bridge, {
      name: 'work',
      setEntries: ['git=work\n'],
      mode: 'add',
    });
    expect(badBundleEntry.ok).toBe(false);

    for (const reservedId of ['status', 'use', 'bundle', 'help']) {
      const reservedRes = addCustomProviderRecord(bridge, {
        id: reservedId,
        displayName: reservedId,
        allowedEnvVars: [],
        supportsConfigDir: false,
      });
      expect(reservedRes.ok).toBe(false);
    }

    store.upsertCustomProvider({
      id: 'fly',
      displayName: 'Fly Old',
      allowedEnvVars: ['FLY_TOKEN'],
      supportsConfigDir: false,
      createdAt: '2025-01-02T03:04:05.000Z',
    });
    const updatedCustom = addCustomProviderRecord(bridge, {
      id: 'fly',
      displayName: 'Fly New',
      allowedEnvVars: ['FLY_TOKEN'],
      supportsConfigDir: true,
    });
    expect(updatedCustom.ok).toBe(true);
    if (updatedCustom.ok) {
      expect(updatedCustom.provider.createdAt).toBe('2025-01-02T03:04:05.000Z');
      expect(updatedCustom.provider.displayName).toBe('Fly New');
    }

    const unsupportedIsolated = upsertProfileRecord(bridge, {
      providerQuery: 'stripe',
      profileId: 'work',
      isolated: true,
      envEntries: [],
      mode: 'add',
    });
    expect(unsupportedIsolated.ok).toBe(false);

    const unsupportedConfigDir = upsertProfileRecord(bridge, {
      providerQuery: 'stripe',
      profileId: 'work',
      configDir: join(root, 'stripe-cfg'),
      envEntries: [],
      mode: 'add',
    });
    expect(unsupportedConfigDir.ok).toBe(false);

    for (const badBinding of [
      'railwayp=:team',
      'railwayp=alice@example.com:',
      'railwayp=alice : ',
    ]) {
      const malformedRes = upsertBundleRecord(bridge, {
        name: 'rail-bad',
        setEntries: [badBinding],
        mode: 'add',
      });
      expect(malformedRes.ok).toBe(false);
    }

    const validRailwayBundle = upsertBundleRecord(bridge, {
      name: 'rail-ok',
      setEntries: ['railwayp=alice@example.com:team-prod'],
      mode: 'add',
    });
    expect(validRailwayBundle.ok).toBe(true);
    if (validRailwayBundle.ok) {
      expect(validRailwayBundle.bundle.providers.railwayp).toEqual({
        account: 'alice@example.com',
        workspace: 'team-prod',
      });
    }
  });
});
