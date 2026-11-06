import {
  chmodSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  writeFileSync,
} from 'node:fs';
import type { ClaudepPaths } from './claudep-paths';
import { matchAccount, type MatchOutcome } from './claudep-matcher';
import type { AccountMetadata, AccountRegistry, QuotaCache, QuotaSnapshot } from './claudep-types';

function emptyRegistry(): AccountRegistry {
  return { version: 2, globalAccount: null, accounts: [] };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isAccountMetadata(value: unknown): value is AccountMetadata {
  return (
    isRecord(value) &&
    typeof value.email === 'string' &&
    typeof value.addedAt === 'string' &&
    typeof value.lastUsedAt === 'string'
  );
}

function isValidQuotaWindow(value: unknown): boolean {
  if (value === null || value === undefined) {
    return true;
  }
  if (!isRecord(value)) {
    return false;
  }
  return (
    typeof value.remainingPercentage === 'number' &&
    typeof value.utilizationPercentage === 'number' &&
    (value.resetTime === null || typeof value.resetTime === 'string')
  );
}

function isValidQuotaSnapshot(value: unknown): value is QuotaSnapshot {
  if (!isRecord(value)) {
    return false;
  }
  return (
    typeof value.email === 'string' &&
    (value.planName === null ||
      value.planName === undefined ||
      typeof value.planName === 'string') &&
    (value.remainingPercentage === null || typeof value.remainingPercentage === 'number') &&
    (value.resetTime === null ||
      value.resetTime === undefined ||
      typeof value.resetTime === 'string') &&
    isValidQuotaWindow(value.fiveHour) &&
    isValidQuotaWindow(value.sevenDay) &&
    typeof value.capturedAt === 'string' &&
    typeof value.source === 'string'
  );
}

/**
 * Owner-only JSON store for the account roster and the last quota reading.
 *
 * No credential material lives here — tokens stay in each account's keychain.
 */
export class ClaudepVault {
  private readonly paths: ClaudepPaths;

  constructor(paths: ClaudepPaths) {
    this.paths = paths;
  }

  private ensureVaultRoot(): void {
    if (!existsSync(this.paths.vaultRoot)) {
      mkdirSync(this.paths.vaultRoot, { recursive: true, mode: 0o700 });
      chmodSync(this.paths.vaultRoot, 0o700);
    }
  }

  private writeJson(filePath: string, payload: unknown): void {
    this.ensureVaultRoot();
    const suffix = `${Date.now()}.${Math.random().toString(36).slice(2, 8)}`;
    const temporaryPath = `${filePath}.tmp.${suffix}`;
    writeFileSync(temporaryPath, `${JSON.stringify(payload, null, 2)}\n`, {
      encoding: 'utf8',
      mode: 0o600,
    });
    chmodSync(temporaryPath, 0o600);
    renameSync(temporaryPath, filePath);
    chmodSync(filePath, 0o600);
  }

  private readJson(filePath: string): unknown {
    if (!existsSync(filePath)) {
      return null;
    }
    try {
      return JSON.parse(readFileSync(filePath, 'utf8')) as unknown;
    } catch {
      try {
        const backup = `${filePath}.corrupt.${Date.now()}`;
        copyFileSync(filePath, backup);
        chmodSync(backup, 0o600);
        console.error(`[claudep] ${filePath} was unreadable. Preserved a copy at ${backup}`);
      } catch {
        // Nothing further to salvage.
      }
      return null;
    }
  }

  public canonicalizeEmail(email: string): string {
    return this.paths.canonicalizeEmail(email);
  }

  public readRegistry(): AccountRegistry {
    const parsed = this.readJson(this.paths.registryPath);
    if (!isRecord(parsed) || !Array.isArray(parsed.accounts)) {
      return emptyRegistry();
    }

    return {
      version: 2,
      globalAccount: typeof parsed.globalAccount === 'string' ? parsed.globalAccount : null,
      accounts: parsed.accounts.filter(isAccountMetadata),
    };
  }

  public loadRegistry(): AccountRegistry {
    return this.readRegistry();
  }

  public saveRegistry(registry: AccountRegistry): void {
    this.writeJson(this.paths.registryPath, registry);
  }

  public listAccounts(): AccountMetadata[] {
    return this.readRegistry().accounts;
  }

  public registerAccount(email: string): AccountMetadata {
    const canonical = this.canonicalizeEmail(email);
    const registry = this.readRegistry();
    const now = new Date().toISOString();
    const existing = registry.accounts.find((account) => account.email === canonical);

    if (existing) {
      existing.lastUsedAt = now;
      this.saveRegistry(registry);
      return existing;
    }

    const created: AccountMetadata = { email: canonical, addedAt: now, lastUsedAt: now };
    registry.accounts.push(created);
    if (registry.globalAccount === null) {
      registry.globalAccount = canonical;
    }
    this.saveRegistry(registry);
    return created;
  }

  public touchAccount(email: string): void {
    const canonical = this.canonicalizeEmail(email);
    const registry = this.readRegistry();
    const account = registry.accounts.find((entry) => entry.email === canonical);
    if (account) {
      account.lastUsedAt = new Date().toISOString();
      this.saveRegistry(registry);
    }
  }

  public removeAccount(email: string): boolean {
    const canonical = this.canonicalizeEmail(email);
    const registry = this.readRegistry();
    const index = registry.accounts.findIndex((account) => account.email === canonical);
    if (index === -1) {
      return false;
    }
    registry.accounts.splice(index, 1);
    if (registry.globalAccount === canonical) {
      registry.globalAccount = registry.accounts[0]?.email ?? null;
    }
    this.saveRegistry(registry);
    this.clearQuota(canonical);
    return true;
  }

  public getGlobalAccount(): string | null {
    return this.readRegistry().globalAccount;
  }

  public setGlobalAccount(email: string | null): void {
    const registry = this.readRegistry();
    registry.globalAccount = email === null ? null : this.canonicalizeEmail(email);
    this.saveRegistry(registry);
  }

  public findAccount(query: string): MatchOutcome {
    return matchAccount(this.listAccounts(), query);
  }

  public loadQuotaCache(): QuotaCache {
    const parsed = this.readJson(this.paths.quotaCachePath);
    if (!isRecord(parsed) || !isRecord(parsed.snapshots)) {
      return { version: 1, snapshots: {} };
    }
    const validSnapshots: Record<string, QuotaSnapshot> = {};
    for (const [key, value] of Object.entries(parsed.snapshots)) {
      if (isValidQuotaSnapshot(value)) {
        validSnapshots[key] = value;
      }
    }
    return { version: 1, snapshots: validSnapshots };
  }

  public rememberQuota(snapshot: QuotaSnapshot): void {
    const canonical = this.canonicalizeEmail(snapshot.email);
    const cache = this.loadQuotaCache();
    cache.snapshots[canonical] = { ...snapshot, email: canonical };
    this.writeJson(this.paths.quotaCachePath, cache);
  }

  public recallQuota(email: string): QuotaSnapshot | null {
    const cached = this.loadQuotaCache().snapshots[this.canonicalizeEmail(email)];
    return cached ? { ...cached, source: 'cache' } : null;
  }

  private clearQuota(email: string): void {
    const cache = this.loadQuotaCache();
    if (delete cache.snapshots[this.canonicalizeEmail(email)]) {
      this.writeJson(this.paths.quotaCachePath, cache);
    }
  }
}
