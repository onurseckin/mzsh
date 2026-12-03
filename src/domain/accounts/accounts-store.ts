import { chmodSync, existsSync, rmSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import {
  ensureOwnerDir,
  readOwnerJsonSafe,
  writeOwnerJsonAtomic,
} from '../profile-switcher/owner-json-store';
import { matchByQuery } from '../profile-switcher/query-matcher';
import type { AccountsPaths } from './accounts-paths';
import { isSafeCustomEnvVarName, normalizeSlug } from './accounts-providers';
import type {
  AccountBundle,
  AccountsRegistryData,
  BundleBinding,
  CustomProviderDefinition,
  ManagedToolProfile,
} from './accounts-types';

function emptyRegistry(): AccountsRegistryData {
  return {
    schemaVersion: 1,
    activeGlobalBundle: null,
    globalProfiles: {},
    customProviders: {},
    profiles: {},
    bundles: {},
  };
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function parseCustomProviders(raw: unknown): Record<string, CustomProviderDefinition> {
  const obj = asRecord(raw);
  if (!obj) {
    return {};
  }
  const result: Record<string, CustomProviderDefinition> = {};
  for (const [key, entry] of Object.entries(obj)) {
    const id = normalizeSlug(key);
    const rec = asRecord(entry);
    if (id === null || !rec || typeof rec.displayName !== 'string') {
      continue;
    }
    const envVars = Array.isArray(rec.allowedEnvVars)
      ? rec.allowedEnvVars.filter(
          (item): item is string => typeof item === 'string' && isSafeCustomEnvVarName(item)
        )
      : [];
    result[id] = {
      id,
      displayName: rec.displayName,
      ...(typeof rec.cliBinary === 'string' && rec.cliBinary.length > 0
        ? { cliBinary: rec.cliBinary }
        : {}),
      ...(typeof rec.summary === 'string' && rec.summary.length > 0
        ? { summary: rec.summary }
        : {}),
      allowedEnvVars: envVars,
      supportsConfigDir: rec.supportsConfigDir === true,
      createdAt: typeof rec.createdAt === 'string' ? rec.createdAt : '',
    };
  }
  return result;
}

function parseProfiles(raw: unknown): Record<string, Record<string, ManagedToolProfile>> {
  const root = asRecord(raw);
  if (!root) {
    return {};
  }
  const result: Record<string, Record<string, ManagedToolProfile>> = {};
  for (const [rawProvider, rawMap] of Object.entries(root)) {
    const provider = normalizeSlug(rawProvider);
    const map = asRecord(rawMap);
    if (provider === null || !map) {
      continue;
    }
    const providerProfiles: Record<string, ManagedToolProfile> = {};
    for (const [rawId, rawProfile] of Object.entries(map)) {
      const id = normalizeSlug(rawId);
      const rec = asRecord(rawProfile);
      if (id === null || !rec) {
        continue;
      }
      const envObj = asRecord(rec.env) ?? {};
      const env: Record<string, string> = {};
      for (const [k, v] of Object.entries(envObj)) {
        if (typeof v === 'string') {
          env[k] = v;
        }
      }
      providerProfiles[id] = {
        id,
        provider,
        ...(typeof rec.description === 'string' && rec.description.length > 0
          ? { description: rec.description }
          : {}),
        ...(typeof rec.configDir === 'string' && rec.configDir.length > 0
          ? { configDir: rec.configDir }
          : {}),
        env,
        updatedAt: typeof rec.updatedAt === 'string' ? rec.updatedAt : '',
      };
    }
    if (Object.keys(providerProfiles).length > 0) {
      result[provider] = providerProfiles;
    }
  }
  return result;
}

function parseBundles(raw: unknown): Record<string, AccountBundle> {
  const root = asRecord(raw);
  if (!root) {
    return {};
  }
  const result: Record<string, AccountBundle> = {};
  for (const [rawName, rawBundle] of Object.entries(root)) {
    const name = normalizeSlug(rawName);
    const rec = asRecord(rawBundle);
    if (name === null || !rec) {
      continue;
    }
    const rawProviders = asRecord(rec.providers) ?? {};
    const providers: Record<string, BundleBinding> = {};
    for (const [rawPid, rawBinding] of Object.entries(rawProviders)) {
      const pid = normalizeSlug(rawPid);
      const binding = asRecord(rawBinding);
      if (pid === null || !binding || typeof binding.account !== 'string') {
        continue;
      }
      const account = binding.account.trim();
      if (account.length === 0) {
        continue;
      }
      providers[pid] = {
        account,
        ...(typeof binding.workspace === 'string' && binding.workspace.trim().length > 0
          ? { workspace: binding.workspace.trim() }
          : {}),
      };
    }
    result[name] = {
      name,
      ...(typeof rec.description === 'string' && rec.description.length > 0
        ? { description: rec.description }
        : {}),
      providers,
      updatedAt: typeof rec.updatedAt === 'string' ? rec.updatedAt : '',
    };
  }
  return result;
}

function parseGlobalProfiles(raw: unknown): Record<string, string> {
  const obj = asRecord(raw);
  if (!obj) {
    return {};
  }
  const result: Record<string, string> = {};
  for (const [rawKey, rawVal] of Object.entries(obj)) {
    const provider = normalizeSlug(rawKey);
    if (provider !== null && typeof rawVal === 'string' && rawVal.trim().length > 0) {
      result[provider] = rawVal.trim();
    }
  }
  return result;
}

/**
 * Atomic owner-only JSON store for multi-provider profiles, custom providers,
 * named bundles, and global defaults.
 */
export class AccountsStore {
  public readonly paths: AccountsPaths;

  constructor(paths: AccountsPaths) {
    this.paths = paths;
  }

  public readRegistry(): AccountsRegistryData {
    const loaded = readOwnerJsonSafe(this.paths.registryPath, {
      onCorrupt: (filePath, backupPath, error) => {
        console.error(
          `mzsh accounts: unreadable registry (${error})${
            backupPath !== null ? `; kept backup at ${backupPath}` : ` at ${filePath}`
          }`
        );
      },
    });
    if (loaded.status !== 'ok') {
      return emptyRegistry();
    }
    const obj = asRecord(loaded.data);
    if (!obj) {
      return emptyRegistry();
    }
    return {
      schemaVersion: 1,
      activeGlobalBundle:
        typeof obj.activeGlobalBundle === 'string' && obj.activeGlobalBundle.trim().length > 0
          ? obj.activeGlobalBundle.trim()
          : null,
      globalProfiles: parseGlobalProfiles(obj.globalProfiles),
      customProviders: parseCustomProviders(obj.customProviders),
      profiles: parseProfiles(obj.profiles),
      bundles: parseBundles(obj.bundles),
    };
  }

  public writeRegistry(data: AccountsRegistryData): void {
    writeOwnerJsonAtomic(this.paths.registryPath, data);
    this.syncActiveVercelConfigMarker(data);
  }

  private syncActiveVercelConfigMarker(data: AccountsRegistryData): void {
    const globalVercelId = data.globalProfiles.vercel;
    const profile =
      globalVercelId !== undefined ? data.profiles.vercel?.[globalVercelId] : undefined;
    const configDir = profile?.configDir ?? profile?.env.MZSH_VERCEL_CONFIG_DIR;

    if (configDir !== undefined && configDir.length > 0) {
      ensureOwnerDir(dirname(this.paths.activeVercelConfigPath));
      writeFileSync(this.paths.activeVercelConfigPath, `${configDir}\n`, {
        encoding: 'utf8',
        mode: 0o600,
      });
      chmodSync(this.paths.activeVercelConfigPath, 0o600);
      return;
    }
    if (existsSync(this.paths.activeVercelConfigPath)) {
      rmSync(this.paths.activeVercelConfigPath, { force: true });
    }
  }

  public listCustomProviders(): readonly CustomProviderDefinition[] {
    const data = this.readRegistry();
    return Object.keys(data.customProviders)
      .sort()
      .map((key) => data.customProviders[key])
      .filter((item): item is CustomProviderDefinition => item !== undefined);
  }

  public upsertCustomProvider(definition: CustomProviderDefinition): AccountsRegistryData {
    const data = this.readRegistry();
    const next: AccountsRegistryData = {
      ...data,
      customProviders: { ...data.customProviders, [definition.id]: definition },
    };
    this.writeRegistry(next);
    return next;
  }

  public removeCustomProvider(id: string): boolean {
    const data = this.readRegistry();
    if (data.customProviders[id] === undefined) {
      return false;
    }
    const customProviders = { ...data.customProviders };
    delete customProviders[id];
    const profiles = { ...data.profiles };
    delete profiles[id];
    const globalProfiles = { ...data.globalProfiles };
    delete globalProfiles[id];
    this.writeRegistry({ ...data, customProviders, profiles, globalProfiles });
    return true;
  }

  public listProfiles(provider: string): readonly ManagedToolProfile[] {
    const data = this.readRegistry();
    const map = data.profiles[provider] ?? {};
    return Object.keys(map)
      .sort()
      .map((key) => map[key])
      .filter((item): item is ManagedToolProfile => item !== undefined);
  }

  public findProfile(
    provider: string,
    query: string
  ): { readonly profile?: ManagedToolProfile; readonly error?: string } {
    const items = this.listProfiles(provider);
    if (items.length === 0) {
      return {
        error: `No ${provider} profiles registered yet. Run \`mzsh accounts profile add ${provider} <name>\`.`,
      };
    }
    const matched = matchByQuery(items, query, (item) => item.id, {
      entityName: `${provider} profile`,
      notFoundLocation: 'in the accounts registry',
    });
    return matched.ok ? { profile: matched.item } : { error: matched.error };
  }

  public upsertProfile(profile: ManagedToolProfile): AccountsRegistryData {
    const data = this.readRegistry();
    const current = data.profiles[profile.provider] ?? {};
    const next: AccountsRegistryData = {
      ...data,
      profiles: {
        ...data.profiles,
        [profile.provider]: { ...current, [profile.id]: profile },
      },
    };
    this.writeRegistry(next);
    return next;
  }

  public removeProfile(provider: string, id: string): boolean {
    const data = this.readRegistry();
    const current = data.profiles[provider];
    if (current?.[id] === undefined) {
      return false;
    }
    const updatedProvider = { ...current };
    delete updatedProvider[id];
    const profiles = { ...data.profiles };
    if (Object.keys(updatedProvider).length === 0) {
      delete profiles[provider];
    } else {
      profiles[provider] = updatedProvider;
    }
    const globalProfiles = { ...data.globalProfiles };
    if (globalProfiles[provider] === id) {
      delete globalProfiles[provider];
    }
    this.writeRegistry({ ...data, profiles, globalProfiles });
    return true;
  }

  public setGlobalProfile(provider: string, id: string | null): AccountsRegistryData {
    const data = this.readRegistry();
    const globalProfiles = { ...data.globalProfiles };
    if (id === null) {
      delete globalProfiles[provider];
    } else {
      globalProfiles[provider] = id;
    }
    const next: AccountsRegistryData = { ...data, globalProfiles };
    this.writeRegistry(next);
    return next;
  }

  public listBundles(): readonly AccountBundle[] {
    const data = this.readRegistry();
    return Object.keys(data.bundles)
      .sort()
      .map((key) => data.bundles[key])
      .filter((item): item is AccountBundle => item !== undefined);
  }

  public findBundle(query: string): { readonly bundle?: AccountBundle; readonly error?: string } {
    const items = this.listBundles();
    if (items.length === 0) {
      return { error: 'No bundles configured yet. Run `mzsh accounts bundle add <name> ...`.' };
    }
    const matched = matchByQuery(items, query, (item) => item.name, {
      entityName: 'bundle',
      notFoundLocation: 'in the accounts registry',
    });
    return matched.ok ? { bundle: matched.item } : { error: matched.error };
  }

  public upsertBundle(bundle: AccountBundle): AccountsRegistryData {
    const data = this.readRegistry();
    const next: AccountsRegistryData = {
      ...data,
      bundles: { ...data.bundles, [bundle.name]: bundle },
    };
    this.writeRegistry(next);
    return next;
  }

  public removeBundle(name: string): boolean {
    const data = this.readRegistry();
    if (data.bundles[name] === undefined) {
      return false;
    }
    const bundles = { ...data.bundles };
    delete bundles[name];
    const activeGlobalBundle = data.activeGlobalBundle === name ? null : data.activeGlobalBundle;
    this.writeRegistry({ ...data, bundles, activeGlobalBundle });
    return true;
  }

  public setActiveGlobalBundle(name: string | null): AccountsRegistryData {
    const data = this.readRegistry();
    const next: AccountsRegistryData = { ...data, activeGlobalBundle: name };
    this.writeRegistry(next);
    return next;
  }
}
