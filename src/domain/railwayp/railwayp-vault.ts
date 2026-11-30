import { chmodSync, existsSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import {
  ensureOwnerDir,
  readOwnerJsonSafe,
  writeOwnerJsonAtomic,
} from '../profile-switcher/owner-json-store';
import type { QueryMatchResult } from '../profile-switcher/query-matcher';
import { matchRailwaypAccount, normalizeRailwaypWorkspaces } from './railwayp-matcher';
import { toRailwaypSlug, type RailwaypPaths } from './railwayp-paths';
import type {
  RailwaypAccountRecord,
  RailwaypVaultState,
  RailwaypWorkspace,
} from './railwayp-types';

export interface UpsertRailwaypAccountInput {
  readonly email: string;
  readonly name?: string | null;
  readonly userId?: string | null;
  readonly workspaces?: readonly RailwaypWorkspace[];
  readonly defaultWorkspaceId?: string | null;
  readonly syncedAt?: string | null;
  readonly slug?: string;
}

export interface RailwaypVaultIntegrity {
  readonly exists: boolean;
  readonly valid: boolean;
  readonly error?: string;
}

function emptyVaultState(): RailwaypVaultState {
  return { version: 1, globalAccount: null, globalWorkspaceId: null, accounts: [] };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function trimOrNull(value: unknown): string | null {
  if (typeof value !== 'string') {
    return null;
  }
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function isWorkspace(value: unknown): value is RailwaypWorkspace {
  return isRecord(value) && trimOrNull(value.id) !== null && typeof value.name === 'string';
}

function parseAccountRecord(value: unknown): RailwaypAccountRecord | null {
  if (!isRecord(value)) {
    return null;
  }
  const slug = trimOrNull(value.slug);
  if (
    slug === null ||
    typeof value.email !== 'string' ||
    typeof value.addedAt !== 'string' ||
    typeof value.lastUsedAt !== 'string'
  ) {
    return null;
  }
  return {
    slug: toRailwaypSlug(slug),
    email: value.email.trim().toLowerCase(),
    name: trimOrNull(value.name),
    userId: trimOrNull(value.userId),
    workspaces: normalizeRailwaypWorkspaces(
      Array.isArray(value.workspaces) ? value.workspaces.filter(isWorkspace) : []
    ),
    defaultWorkspaceId: trimOrNull(value.defaultWorkspaceId),
    addedAt: value.addedAt,
    lastUsedAt: value.lastUsedAt,
    lastSyncedAt: typeof value.lastSyncedAt === 'string' ? value.lastSyncedAt : null,
  };
}

function parseVaultState(value: unknown): RailwaypVaultState | null {
  if (!isRecord(value) || value.version !== 1 || !Array.isArray(value.accounts)) {
    return null;
  }
  const accounts: RailwaypAccountRecord[] = [];
  const seen = new Set<string>();
  for (const entry of value.accounts) {
    const parsed = parseAccountRecord(entry);
    if (parsed !== null && !seen.has(parsed.slug)) {
      seen.add(parsed.slug);
      accounts.push(parsed);
    }
  }
  const rawGlobal = trimOrNull(value.globalAccount);
  const globalAccount = rawGlobal === null ? null : toRailwaypSlug(rawGlobal);
  return {
    version: 1,
    globalAccount,
    globalWorkspaceId: globalAccount === null ? null : trimOrNull(value.globalWorkspaceId),
    accounts,
  };
}

function writeOwnerTextAtomic(filePath: string, content: string): void {
  ensureOwnerDir(dirname(filePath));
  const tempPath = `${filePath}.tmp.${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2, 8)}`;
  try {
    writeFileSync(tempPath, content, { encoding: 'utf8', mode: 0o600 });
    chmodSync(tempPath, 0o600);
    renameSync(tempPath, filePath);
    chmodSync(filePath, 0o600);
  } catch (error: unknown) {
    try {
      rmSync(tempPath, { force: true });
    } catch {
      void 0;
    }
    throw error;
  }
}

export class RailwaypVault {
  private readonly paths: RailwaypPaths;

  constructor(paths: RailwaypPaths) {
    this.paths = paths;
  }

  public checkIntegrity(): RailwaypVaultIntegrity {
    if (!existsSync(this.paths.vaultFile)) {
      return { exists: false, valid: true };
    }
    try {
      const parsed = JSON.parse(readFileSync(this.paths.vaultFile, 'utf8')) as unknown;
      return parseVaultState(parsed) === null
        ? { exists: true, valid: false, error: 'Vault JSON does not match expected schema.' }
        : { exists: true, valid: true };
    } catch (error: unknown) {
      return {
        exists: true,
        valid: false,
        error: error instanceof Error ? error.message : String(error),
      };
    }
  }

  public load(): RailwaypVaultState {
    const result = readOwnerJsonSafe(this.paths.vaultFile);
    return result.status === 'ok'
      ? (parseVaultState(result.data) ?? emptyVaultState())
      : emptyVaultState();
  }

  public save(state: RailwaypVaultState): void {
    ensureOwnerDir(this.paths.vaultDir);
    writeOwnerJsonAtomic(this.paths.vaultFile, state);
    this.syncActiveWorkspaceIdFile(state.globalWorkspaceId);
  }

  public syncActiveWorkspaceIdFile(workspaceId: string | null): void {
    const clean = trimOrNull(workspaceId);
    if (clean === null) {
      rmSync(this.paths.activeWorkspaceIdFile, { force: true });
      return;
    }
    writeOwnerTextAtomic(this.paths.activeWorkspaceIdFile, `${clean}\n`);
  }

  public readActiveWorkspaceIdFile(): string | null {
    if (!existsSync(this.paths.activeWorkspaceIdFile)) {
      return null;
    }
    try {
      return trimOrNull(readFileSync(this.paths.activeWorkspaceIdFile, 'utf8'));
    } catch {
      return null;
    }
  }

  public isActiveWorkspaceFileSynced(state?: RailwaypVaultState): boolean {
    const current = state ?? this.load();
    return current.globalWorkspaceId === null
      ? !existsSync(this.paths.activeWorkspaceIdFile)
      : this.readActiveWorkspaceIdFile() === current.globalWorkspaceId;
  }

  public listAccounts(): readonly RailwaypAccountRecord[] {
    return this.load().accounts;
  }

  public getAccount(slugOrEmail: string): RailwaypAccountRecord | null {
    const clean = slugOrEmail.trim().toLowerCase();
    if (clean.length === 0) {
      return null;
    }
    const slug = toRailwaypSlug(clean);
    return (
      this.load().accounts.find((account) => account.slug === slug || account.email === clean) ??
      null
    );
  }

  public findAccount(query: string): QueryMatchResult<RailwaypAccountRecord> {
    return matchRailwaypAccount(this.listAccounts(), query);
  }

  private allocateSlug(base: string, accounts: readonly RailwaypAccountRecord[]): string {
    const root = toRailwaypSlug(base);
    const taken = new Set(accounts.map((account) => account.slug));
    if (!taken.has(root)) {
      return root;
    }
    let index = 2;
    while (taken.has(`${root}-${index}`)) {
      index += 1;
    }
    return `${root}-${index}`;
  }

  private updateAccount(
    slug: string,
    updater: (account: RailwaypAccountRecord) => RailwaypAccountRecord
  ): RailwaypAccountRecord | null {
    const state = this.load();
    const targetSlug = toRailwaypSlug(slug);
    let updated: RailwaypAccountRecord | null = null;
    const accounts = state.accounts.map((account) => {
      if (account.slug !== targetSlug) {
        return account;
      }
      updated = updater(account);
      return updated;
    });
    if (updated === null) {
      return null;
    }
    this.save({ ...state, accounts });
    return updated;
  }

  public upsertAccount(input: UpsertRailwaypAccountInput): RailwaypAccountRecord {
    const state = this.load();
    const now = new Date().toISOString();
    const email = input.email.trim().toLowerCase();
    const userId = trimOrNull(input.userId);
    const explicitSlug = trimOrNull(input.slug);
    const normalizedSlug = explicitSlug === null ? null : toRailwaypSlug(explicitSlug);

    const existingIndex = state.accounts.findIndex(
      (account) =>
        (userId !== null && account.userId === userId) ||
        (email.length > 0 && account.email === email) ||
        (normalizedSlug !== null && account.slug === normalizedSlug)
    );
    const existing = existingIndex === -1 ? null : (state.accounts[existingIndex] ?? null);
    const workspaces =
      input.workspaces !== undefined
        ? normalizeRailwaypWorkspaces(input.workspaces)
        : (existing?.workspaces ?? []);
    const preserved = existing?.defaultWorkspaceId ?? null;
    const soleWorkspaceId = workspaces.length === 1 ? (workspaces[0]?.id ?? null) : null;
    const defaultWorkspaceId =
      input.defaultWorkspaceId !== undefined
        ? trimOrNull(input.defaultWorkspaceId)
        : preserved === null
          ? soleWorkspaceId
          : workspaces.length === 0 || workspaces.some((ws) => ws.id === preserved)
            ? preserved
            : null;

    const record: RailwaypAccountRecord = {
      slug:
        existing?.slug ??
        this.allocateSlug(
          normalizedSlug ?? (email || userId || input.name || 'account'),
          state.accounts
        ),
      email: email.length > 0 ? email : (existing?.email ?? ''),
      name: input.name !== undefined ? trimOrNull(input.name) : (existing?.name ?? null),
      userId: userId ?? existing?.userId ?? null,
      workspaces,
      defaultWorkspaceId,
      addedAt: existing?.addedAt ?? now,
      lastUsedAt: now,
      lastSyncedAt:
        input.syncedAt !== undefined ? input.syncedAt : (existing?.lastSyncedAt ?? null),
    };

    const accounts =
      existingIndex === -1
        ? [...state.accounts, record]
        : state.accounts.map((entry, idx) => (idx === existingIndex ? record : entry));
    const dropGlobalWorkspace =
      state.globalAccount === record.slug &&
      state.globalWorkspaceId !== null &&
      workspaces.length > 0 &&
      !workspaces.some((ws) => ws.id === state.globalWorkspaceId);

    this.save({
      ...state,
      globalWorkspaceId: dropGlobalWorkspace ? null : state.globalWorkspaceId,
      accounts,
    });
    return record;
  }

  public touchAccount(slug: string): RailwaypAccountRecord | null {
    return this.updateAccount(slug, (account) => ({
      ...account,
      lastUsedAt: new Date().toISOString(),
    }));
  }

  public setAccountDefaultWorkspace(
    slug: string,
    workspaceId: string | null
  ): RailwaypAccountRecord | null {
    const clean = trimOrNull(workspaceId);
    return this.updateAccount(slug, (account) => ({ ...account, defaultWorkspaceId: clean }));
  }

  public setGlobal(slug: string | null, workspaceId?: string | null): RailwaypVaultState {
    const state = this.load();
    if (slug === null) {
      const cleared: RailwaypVaultState = {
        ...state,
        globalAccount: null,
        globalWorkspaceId: null,
      };
      this.save(cleared);
      return cleared;
    }
    const targetSlug = toRailwaypSlug(slug);
    const account = state.accounts.find((entry) => entry.slug === targetSlug) ?? null;
    const fallbackWorkspaceId =
      account === null
        ? null
        : (account.defaultWorkspaceId ??
          (account.workspaces.length === 1 ? (account.workspaces[0]?.id ?? null) : null));
    const nextState: RailwaypVaultState = {
      ...state,
      globalAccount: account?.slug ?? targetSlug,
      globalWorkspaceId: workspaceId !== undefined ? trimOrNull(workspaceId) : fallbackWorkspaceId,
    };
    this.save(nextState);
    return nextState;
  }

  public setGlobalWorkspace(workspaceId: string | null): RailwaypVaultState {
    const state = this.load();
    const clean = trimOrNull(workspaceId);
    const accounts =
      state.globalAccount === null
        ? state.accounts
        : state.accounts.map((account) =>
            account.slug === state.globalAccount
              ? { ...account, defaultWorkspaceId: clean }
              : account
          );
    const nextState: RailwaypVaultState = {
      ...state,
      globalWorkspaceId: state.globalAccount === null ? null : clean,
      accounts,
    };
    this.save(nextState);
    return nextState;
  }

  public removeAccount(slug: string): {
    readonly removed: RailwaypAccountRecord | null;
    readonly state: RailwaypVaultState;
  } {
    const state = this.load();
    const targetSlug = toRailwaypSlug(slug);
    const removed = state.accounts.find((account) => account.slug === targetSlug) ?? null;
    if (removed === null) {
      return { removed: null, state };
    }
    const accounts = state.accounts.filter((account) => account.slug !== targetSlug);
    const wasGlobal = state.globalAccount === removed.slug;
    const replacement = wasGlobal ? (accounts[0] ?? null) : null;
    const nextState: RailwaypVaultState = {
      ...state,
      globalAccount: wasGlobal ? (replacement?.slug ?? null) : state.globalAccount,
      globalWorkspaceId: wasGlobal
        ? (replacement?.defaultWorkspaceId ?? null)
        : state.globalWorkspaceId,
      accounts,
    };
    this.save(nextState);
    return { removed, state: nextState };
  }
}
