import { chmodSync, existsSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import {
  RESERVED_CUSTOM_PROVIDER_IDS,
  VAULT_PROVIDER_IDS,
  isBlockedEnvVarName,
  isSafeCustomEnvVarName,
  normalizeSlug,
} from '../../domain/accounts/accounts-providers';
import type { AccountsPaths } from '../../domain/accounts/accounts-paths';
import type {
  AccountBundle,
  BundleBinding,
  CustomProviderDefinition,
  ManagedToolProfile,
  ProviderDescriptor,
} from '../../domain/accounts/accounts-types';
import { ensureOwnerDir } from '../../domain/profile-switcher/owner-json-store';
import type { AccountsProviderBridge } from './accounts-provider-bridge';
import type {
  BundleUpsertInput,
  CustomProviderInput,
  ProfileUpsertInput,
} from './accounts-service-types';

export function ensureProfileStoragePath(descriptor: ProviderDescriptor, targetPath: string): void {
  if (hasUnsafeControlChars(targetPath)) {
    throw new Error('Config path contains disallowed control characters.');
  }
  if (descriptor.configFileSuffix !== undefined) {
    ensureOwnerDir(dirname(targetPath));
    if (!existsSync(targetPath)) {
      writeFileSync(targetPath, '', { encoding: 'utf8', mode: 0o600 });
      chmodSync(targetPath, 0o600);
    }
    return;
  }
  ensureOwnerDir(targetPath);
}

export function provisionProfileStorage(
  paths: AccountsPaths,
  descriptor: ProviderDescriptor,
  slug: string,
  configDirOverride?: string,
  isolated?: boolean
): string | undefined {
  const useIsolation =
    descriptor.supportsConfigDir &&
    (configDirOverride !== undefined || isolated === true || descriptor.defaultIsolated === true);
  if (!useIsolation) return undefined;
  const baseDir = paths.profileDir(descriptor.id, slug);
  const custom = configDirOverride?.trim() ?? '';
  const resolvedPath =
    custom.length > 0
      ? custom
      : descriptor.configFileSuffix !== undefined
        ? join(baseDir, descriptor.configFileSuffix)
        : baseDir;
  ensureProfileStoragePath(descriptor, resolvedPath);
  return resolvedPath;
}

function hasUnsafeControlChars(value: string): boolean {
  return /[\r\n\0]/.test(value);
}

function controlCharsError(
  checks: ReadonlyArray<readonly [string, string | undefined]>
): { readonly ok: false; readonly message: string } | null {
  for (const [label, value] of checks) {
    if (value !== undefined && hasUnsafeControlChars(value)) {
      return { ok: false, message: `${label} contains disallowed control characters.` };
    }
  }
  return null;
}

function parseBundleAssignment(
  bridge: AccountsProviderBridge,
  raw: string
):
  | { readonly ok: true; readonly provider: string; readonly binding: BundleBinding }
  | { readonly ok: false; readonly message: string } {
  if (hasUnsafeControlChars(raw)) {
    return { ok: false, message: 'Bundle binding contains disallowed control characters.' };
  }
  const eqIndex = raw.indexOf('=');
  if (eqIndex <= 0 || eqIndex === raw.length - 1) {
    return {
      ok: false,
      message: `Invalid binding "${raw}". Expected <provider>=<account[:workspace]>.`,
    };
  }
  const rawProvider = raw.slice(0, eqIndex).trim();
  const rhs = raw.slice(eqIndex + 1).trim();
  const descriptor = bridge.resolveDescriptor(rawProvider);
  if (descriptor === undefined) {
    return { ok: false, message: `Unknown provider "${rawProvider}" in "${raw}".` };
  }
  if (hasUnsafeControlChars(rhs) || rhs.length === 0) {
    return { ok: false, message: `Invalid account value in "${raw}".` };
  }
  if (descriptor.supportsWorkspace === true && rhs.includes(':')) {
    const colonIdx = rhs.indexOf(':');
    const account = rhs.slice(0, colonIdx).trim();
    const workspace = rhs.slice(colonIdx + 1).trim();
    if (
      colonIdx === 0 ||
      colonIdx === rhs.length - 1 ||
      account.length === 0 ||
      workspace.length === 0
    ) {
      return {
        ok: false,
        message: `Invalid binding "${raw}". Expected ${descriptor.id}=<account[:workspace]>.`,
      };
    }
    return { ok: true, provider: descriptor.id, binding: { account, workspace } };
  }
  return { ok: true, provider: descriptor.id, binding: { account: rhs } };
}

export function upsertBundleRecord(
  bridge: AccountsProviderBridge,
  input: BundleUpsertInput
):
  | { readonly ok: true; readonly bundle: AccountBundle }
  | { readonly ok: false; readonly message: string } {
  const slug = normalizeSlug(input.name);
  if (slug === null) {
    return {
      ok: false,
      message: `Invalid bundle name "${input.name}". Use lowercase letters, digits, ., _, or -.`,
    };
  }
  const existing = bridge.store.readRegistry().bundles[slug];
  if (input.mode === 'add' && existing !== undefined) {
    return {
      ok: false,
      message: `Bundle "${slug}" already exists. Use \`bundle edit ${slug}\` to update it.`,
    };
  }
  if (input.mode === 'edit' && existing === undefined) {
    return { ok: false, message: `Bundle "${slug}" does not exist.` };
  }
  if (input.description !== undefined && hasUnsafeControlChars(input.description)) {
    return { ok: false, message: 'Bundle description contains disallowed control characters.' };
  }

  const providers: Record<string, BundleBinding> = { ...existing?.providers };
  for (const rawRemoval of input.removeProviders ?? []) {
    const desc = bridge.resolveDescriptor(rawRemoval);
    if (desc === undefined) {
      return { ok: false, message: `Unknown provider "${rawRemoval}" to remove.` };
    }
    delete providers[desc.id];
  }
  for (const entry of input.setEntries) {
    const parsed = parseBundleAssignment(bridge, entry);
    if (!parsed.ok) {
      return parsed;
    }
    providers[parsed.provider] = parsed.binding;
  }

  const description = input.description ?? existing?.description;
  const bundle: AccountBundle = {
    name: slug,
    ...(description !== undefined && description.length > 0 ? { description } : {}),
    providers,
    updatedAt: new Date().toISOString(),
  };
  bridge.store.upsertBundle(bundle);
  return { ok: true, bundle };
}

export function removeBundleRecord(
  bridge: AccountsProviderBridge,
  nameQuery: string
): { readonly ok: boolean; readonly message: string } {
  const found = bridge.store.findBundle(nameQuery);
  if (!found.bundle) {
    return { ok: false, message: found.error ?? `Bundle "${nameQuery}" not found.` };
  }
  bridge.store.removeBundle(found.bundle.name);
  return { ok: true, message: `Removed bundle "${found.bundle.name}".` };
}

function validateAndMergeEnv(
  descriptor: ProviderDescriptor,
  base: Readonly<Record<string, string>>,
  input: ProfileUpsertInput
):
  | { readonly ok: true; readonly env: Record<string, string> }
  | { readonly ok: false; readonly message: string } {
  const env: Record<string, string> = { ...base };
  for (const unsetKey of input.unsetEnvKeys ?? []) {
    if (Object.hasOwn(env, unsetKey)) {
      delete env[unsetKey];
    }
  }
  const allowedSet = new Set(descriptor.allowedEnvVars);
  for (const rawEntry of input.envEntries) {
    const eqIdx = rawEntry.indexOf('=');
    if (eqIdx <= 0) {
      return { ok: false, message: `Invalid env entry "${rawEntry}". Expected KEY=VALUE.` };
    }
    const rawKey = rawEntry.slice(0, eqIdx);
    if (hasUnsafeControlChars(rawKey)) {
      return {
        ok: false,
        message: 'Environment variable name contains disallowed control characters.',
      };
    }
    const key = rawKey.trim();
    const value = rawEntry.slice(eqIdx + 1);
    if (isBlockedEnvVarName(key) || !allowedSet.has(key) || key === descriptor.primaryEnvVar) {
      return {
        ok: false,
        message: `Variable "${key}" is not allowed for provider ${descriptor.id}. Allowed: ${descriptor.allowedEnvVars.filter((v) => v !== descriptor.primaryEnvVar).join(', ')}`,
      };
    }
    if (hasUnsafeControlChars(value)) {
      return { ok: false, message: `Value for "${key}" contains disallowed control characters.` };
    }
    env[key] = value;
  }
  return { ok: true, env };
}

export function upsertProfileRecord(
  bridge: AccountsProviderBridge,
  input: ProfileUpsertInput
):
  | { readonly ok: true; readonly profile: ManagedToolProfile }
  | { readonly ok: false; readonly message: string } {
  const descriptor = bridge.resolveDescriptor(input.providerQuery);
  if (descriptor === undefined) {
    return { ok: false, message: `Unknown provider "${input.providerQuery}".` };
  }
  if (VAULT_PROVIDER_IDS.has(descriptor.id)) {
    return {
      ok: false,
      message: `${descriptor.id} manages accounts in its own encrypted vault. Run \`mzsh accounts ${descriptor.id} login\`.`,
    };
  }
  const slug = normalizeSlug(input.profileId);
  if (slug === null) {
    return {
      ok: false,
      message: `Invalid profile name "${input.profileId}". Use lowercase letters, digits, ., _, or -.`,
    };
  }
  const existing = bridge.store.readRegistry().profiles[descriptor.id]?.[slug];
  if (input.mode === 'add' && existing !== undefined) {
    return {
      ok: false,
      message: `Profile "${slug}" already exists for ${descriptor.id}. Use \`profile edit\` to modify it.`,
    };
  }
  if (input.mode === 'edit' && existing === undefined) {
    return { ok: false, message: `Profile "${slug}" does not exist for ${descriptor.id}.` };
  }
  const controlError = controlCharsError([
    ['Profile description', input.description],
    ['Config path', input.configDir ?? existing?.configDir],
  ]);
  if (controlError !== null) return controlError;
  if (!descriptor.supportsConfigDir && (input.configDir !== undefined || input.isolated === true)) {
    return {
      ok: false,
      message: `Provider ${descriptor.id} does not support isolated config directories (--isolated / --config-dir).`,
    };
  }

  const mergedEnv = validateAndMergeEnv(descriptor, existing?.env ?? {}, input);
  if (!mergedEnv.ok) {
    return mergedEnv;
  }

  const configDir =
    input.configDir !== undefined || input.isolated === true || existing === undefined
      ? (provisionProfileStorage(
          bridge.paths,
          descriptor,
          slug,
          input.configDir ?? existing?.configDir,
          input.isolated
        ) ?? existing?.configDir)
      : existing.configDir;
  const description = input.description ?? existing?.description;
  const profile: ManagedToolProfile = {
    id: slug,
    provider: descriptor.id,
    ...(description !== undefined && description.length > 0 ? { description } : {}),
    ...(configDir !== undefined ? { configDir } : {}),
    env: mergedEnv.env,
    updatedAt: new Date().toISOString(),
  };
  bridge.store.upsertProfile(profile);
  if (input.setGlobal === true) {
    bridge.store.setGlobalProfile(descriptor.id, profile.id);
  }
  return { ok: true, profile };
}

export function removeProfileRecord(
  bridge: AccountsProviderBridge,
  providerQuery: string,
  profileQuery: string
): { readonly ok: boolean; readonly message: string } {
  const descriptor = bridge.resolveDescriptor(providerQuery);
  if (descriptor === undefined) {
    return { ok: false, message: `Unknown provider "${providerQuery}".` };
  }
  if (VAULT_PROVIDER_IDS.has(descriptor.id)) {
    return {
      ok: false,
      message: `Remove ${descriptor.id} accounts using \`mzsh accounts ${descriptor.id} logout <account>\`.`,
    };
  }
  const found = bridge.store.findProfile(descriptor.id, profileQuery);
  if (!found.profile) {
    return { ok: false, message: found.error ?? `Profile "${profileQuery}" not found.` };
  }
  bridge.store.removeProfile(descriptor.id, found.profile.id);
  return { ok: true, message: `Removed ${descriptor.id} profile "${found.profile.id}".` };
}

export function addCustomProviderRecord(
  bridge: AccountsProviderBridge,
  input: CustomProviderInput
):
  | { readonly ok: true; readonly provider: CustomProviderDefinition }
  | { readonly ok: false; readonly message: string } {
  const id = normalizeSlug(input.id);
  if (id === null) {
    return { ok: false, message: `Invalid provider ID "${input.id}".` };
  }
  if (RESERVED_CUSTOM_PROVIDER_IDS.has(id)) {
    return { ok: false, message: `"${id}" is a reserved accounts command or alias.` };
  }
  const existing = bridge.resolveDescriptor(id);
  if (existing !== undefined && existing.tier !== 'custom') {
    return { ok: false, message: `"${id}" conflicts with a built-in provider or alias.` };
  }
  const controlError = controlCharsError([
    ['Display name', input.displayName],
    ['CLI binary', input.cliBinary],
    ['Provider summary', input.summary],
  ]);
  if (controlError !== null) return controlError;
  const previousDef =
    existing?.tier === 'custom' ? bridge.store.readRegistry().customProviders[id] : undefined;
  const safeVars: string[] = [];
  for (const envVar of input.allowedEnvVars) {
    if (!isSafeCustomEnvVarName(envVar)) {
      return { ok: false, message: `Environment variable "${envVar}" is reserved or invalid.` };
    }
    if (!safeVars.includes(envVar)) {
      safeVars.push(envVar);
    }
  }
  const cliBinary = input.cliBinary?.trim();
  const summary = input.summary?.trim();
  const definition: CustomProviderDefinition = {
    id,
    displayName: input.displayName.trim() || id,
    ...(cliBinary !== undefined && cliBinary.length > 0 ? { cliBinary } : {}),
    ...(summary !== undefined && summary.length > 0 ? { summary } : {}),
    allowedEnvVars: safeVars,
    supportsConfigDir: input.supportsConfigDir,
    createdAt:
      previousDef !== undefined && previousDef.createdAt.length > 0
        ? previousDef.createdAt
        : new Date().toISOString(),
  };
  bridge.store.upsertCustomProvider(definition);
  return { ok: true, provider: definition };
}

export function removeCustomProviderRecord(
  bridge: AccountsProviderBridge,
  idQuery: string
): { readonly ok: boolean; readonly message: string } {
  const descriptor = bridge.resolveDescriptor(idQuery);
  if (descriptor === undefined) {
    return { ok: false, message: `Custom provider "${idQuery}" not found.` };
  }
  if (descriptor.tier !== 'custom') {
    return { ok: false, message: `Built-in provider "${descriptor.id}" cannot be removed.` };
  }
  bridge.store.removeCustomProvider(descriptor.id);
  return { ok: true, message: `Removed custom provider "${descriptor.id}".` };
}
