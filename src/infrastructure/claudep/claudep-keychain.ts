import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, rmSync } from 'node:fs';
import { userInfo } from 'node:os';
import { dirname, join } from 'node:path';
import { formatPlanLabel } from '../../domain/claudep/claudep-quota';
import { KEYCHAIN_SERVICE, MIRROR_SERVICE } from '../../domain/claudep/claudep-types';

const SECURITY_BINARY = '/usr/bin/security';

export interface ClaudeOAuthRecord {
  accessToken: string;
  refreshToken?: string;
  expiresAt?: number;
  scopes?: string[];
  subscriptionType?: string | null;
  rateLimitTier?: string | null;
}

export interface ClaudeCredentialPayload {
  claudeAiOauth?: ClaudeOAuthRecord;
  mcpOAuth?: Record<string, unknown>;
}

export interface SandboxKeychainReport {
  keychainRebuilt: boolean;
}

interface SecurityRun {
  exitCode: number;
  stdout: string;
  stderr: string;
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

/**
 * Thin wrapper over `/usr/bin/security` for Claude Code credentials.
 *
 * Claude Code stores its OAuth JSON payload under service `Claude Code-credentials`
 * and the local OS username as the `-a` account attribute.
 */
export class ClaudepKeychain {
  private readonly securityBinary: string;
  private readonly accountName: string | undefined;

  constructor(securityBinary: string = SECURITY_BINARY, accountName?: string) {
    this.securityBinary = securityBinary;
    this.accountName = accountName;
  }

  private resolveAccountName(): string {
    if (this.accountName !== undefined && this.accountName.trim().length > 0) {
      return this.accountName.trim();
    }
    if (process.env.USER !== undefined && process.env.USER.trim().length > 0) {
      return process.env.USER.trim();
    }
    try {
      const name = userInfo().username;
      if (name.trim().length > 0) {
        return name.trim();
      }
    } catch {
      // Fall back to a stable synthetic username in restricted containers.
    }
    return 'claude-code-user';
  }

  private run(args: readonly string[], home?: string): SecurityRun {
    const env = home === undefined ? process.env : { ...process.env, HOME: home };
    const result = spawnSync(this.securityBinary, [...args], { encoding: 'utf8', env });
    return {
      exitCode: result.status ?? 1,
      stdout: result.stdout ?? '',
      stderr: result.stderr ?? '',
    };
  }

  public createKeychain(keychainPath: string, home: string): boolean {
    const parent = dirname(keychainPath);
    if (!existsSync(parent)) {
      mkdirSync(parent, { recursive: true, mode: 0o700 });
    }
    if (existsSync(keychainPath)) {
      return true;
    }
    return this.run(['create-keychain', '-p', '', keychainPath], home).exitCode === 0;
  }

  public disableAutoLock(keychainPath: string): boolean {
    return this.run(['set-keychain-settings', keychainPath]).exitCode === 0;
  }

  public unlockKeychain(keychainPath: string, password = ''): boolean {
    if (!existsSync(keychainPath)) {
      return false;
    }
    return this.run(['unlock-keychain', '-p', password, keychainPath]).exitCode === 0;
  }

  public createUnlockedKeychain(keychainPath: string, isolatedHome: string): boolean {
    mkdirSync(join(isolatedHome, 'Library', 'Preferences'), { recursive: true, mode: 0o700 });
    mkdirSync(dirname(keychainPath), { recursive: true, mode: 0o700 });
    const created = this.createKeychain(keychainPath, isolatedHome);
    const unlocked = this.unlockKeychain(keychainPath, '');
    if (unlocked) {
      this.disableAutoLock(keychainPath);
    }
    try {
      chmodSync(keychainPath, 0o600);
    } catch {
      // Reported through created && unlocked.
    }
    return created && unlocked;
  }

  public setKeychainSearchList(isolatedHome: string, keychains: readonly string[]): boolean {
    const present = keychains.filter((path) => existsSync(path));
    if (present.length === 0) {
      return false;
    }
    return (
      this.run(['list-keychains', '-d', 'user', '-s', ...present], isolatedHome).exitCode === 0
    );
  }

  public setSearchList(shadowHome: string, keychainPaths: readonly string[]): boolean {
    return this.setKeychainSearchList(shadowHome, keychainPaths);
  }

  public setDefaultKeychain(shadowHome: string, keychainPath: string): boolean {
    return (
      this.run(['default-keychain', '-d', 'user', '-s', keychainPath], shadowHome).exitCode === 0
    );
  }

  public readDefaultKeychain(shadowHome: string): string | null {
    const result = this.run(['default-keychain', '-d', 'user'], shadowHome);
    if (result.exitCode !== 0) {
      return null;
    }
    const value = result.stdout.trim().replace(/^"|"$/g, '');
    return value.length > 0 ? value : null;
  }

  public readSearchList(shadowHome: string): string[] {
    const result = this.run(['list-keychains', '-d', 'user'], shadowHome);
    if (result.exitCode !== 0) {
      return [];
    }
    return result.stdout
      .split('\n')
      .map((line) => line.trim().replace(/^"|"$/g, ''))
      .filter((line) => line.length > 0);
  }

  public prepareSandbox(
    shadowHome: string,
    keychainPath: string,
    realKeychainPath: string,
    layered: boolean
  ): SandboxKeychainReport {
    mkdirSync(join(shadowHome, 'Library', 'Preferences'), { recursive: true, mode: 0o700 });
    mkdirSync(dirname(keychainPath), { recursive: true, mode: 0o700 });

    this.createKeychain(keychainPath, shadowHome);
    let keychainRebuilt = false;
    if (!this.unlockKeychain(keychainPath, '')) {
      rmSync(keychainPath, { force: true });
      this.createKeychain(keychainPath, shadowHome);
      this.unlockKeychain(keychainPath, '');
      keychainRebuilt = true;
    }
    this.disableAutoLock(keychainPath);
    try {
      chmodSync(keychainPath, 0o600);
    } catch {
      // Non-fatal if keychain creation failed in a stubbed environment.
    }

    const searchList = layered ? [keychainPath, realKeychainPath] : [keychainPath];
    this.setKeychainSearchList(shadowHome, searchList);
    this.setDefaultKeychain(shadowHome, keychainPath);
    return { keychainRebuilt };
  }

  public readCredential(keychainPath?: string): string | null {
    if (keychainPath !== undefined) {
      if (!existsSync(keychainPath)) {
        return null;
      }
      this.unlockKeychain(keychainPath, '');
    }

    const tail = keychainPath !== undefined ? [keychainPath] : [];
    const primary = [
      'find-generic-password',
      '-s',
      KEYCHAIN_SERVICE,
      '-a',
      this.resolveAccountName(),
      '-w',
      ...tail,
    ];
    let result = this.run(primary);
    if (result.exitCode !== 0 || result.stdout.trim().length === 0) {
      result = this.run(['find-generic-password', '-s', KEYCHAIN_SERVICE, '-w', ...tail]);
    }
    if (result.exitCode !== 0) {
      return null;
    }
    const blob = result.stdout.trim();
    return blob.length > 0 ? blob : null;
  }

  public hasCredential(keychainPath?: string): boolean {
    return ClaudepKeychain.hasUsableToken(this.readCredential(keychainPath));
  }

  public writeCredential(keychainPath: string, blob: string): boolean {
    this.unlockKeychain(keychainPath, '');
    return (
      this.run([
        'add-generic-password',
        '-U',
        '-s',
        KEYCHAIN_SERVICE,
        '-a',
        this.resolveAccountName(),
        '-w',
        blob,
        keychainPath,
      ]).exitCode === 0
    );
  }

  public readMirror(keychainPath: string, email: string): string | null {
    const canonical = email.trim().toLowerCase();
    const result = this.run([
      'find-generic-password',
      '-s',
      MIRROR_SERVICE,
      '-a',
      canonical,
      '-w',
      keychainPath,
    ]);
    if (result.exitCode !== 0) {
      return null;
    }
    const blob = result.stdout.trim();
    return blob.length > 0 ? blob : null;
  }

  public writeMirror(keychainPath: string, email: string, blob: string): boolean {
    const canonical = email.trim().toLowerCase();
    return (
      this.run([
        'add-generic-password',
        '-U',
        '-s',
        MIRROR_SERVICE,
        '-a',
        canonical,
        '-w',
        blob,
        keychainPath,
      ]).exitCode === 0
    );
  }

  public deleteMirror(keychainPath: string, email: string): boolean {
    const canonical = email.trim().toLowerCase();
    return (
      this.run(['delete-generic-password', '-s', MIRROR_SERVICE, '-a', canonical, keychainPath])
        .exitCode === 0
    );
  }

  public static parseCredential(blob: string): ClaudeCredentialPayload | null {
    const trimmed = blob.trim();
    if (trimmed.length === 0) {
      return null;
    }
    try {
      const parsed = asRecord(JSON.parse(trimmed));
      if (!parsed) {
        return null;
      }
      const rawOAuth = asRecord(parsed.claudeAiOauth);
      const rawMcp = asRecord(parsed.mcpOAuth);
      if (!rawOAuth && !rawMcp) {
        return null;
      }
      const payload: ClaudeCredentialPayload = {};
      if (rawOAuth) {
        const record: ClaudeOAuthRecord = {
          accessToken: typeof rawOAuth.accessToken === 'string' ? rawOAuth.accessToken : '',
        };
        if (typeof rawOAuth.refreshToken === 'string') {
          record.refreshToken = rawOAuth.refreshToken;
        }
        if (typeof rawOAuth.expiresAt === 'number' && Number.isFinite(rawOAuth.expiresAt)) {
          record.expiresAt = rawOAuth.expiresAt;
        }
        if (Array.isArray(rawOAuth.scopes)) {
          record.scopes = rawOAuth.scopes.filter(
            (scope): scope is string => typeof scope === 'string'
          );
        }
        if (typeof rawOAuth.subscriptionType === 'string' || rawOAuth.subscriptionType === null) {
          record.subscriptionType = rawOAuth.subscriptionType;
        }
        if (typeof rawOAuth.rateLimitTier === 'string' || rawOAuth.rateLimitTier === null) {
          record.rateLimitTier = rawOAuth.rateLimitTier;
        }
        payload.claudeAiOauth = record;
      }
      if (rawMcp) {
        payload.mcpOAuth = rawMcp;
      }
      return payload;
    } catch {
      return null;
    }
  }

  public static hasUsableToken(blob: string | null): boolean {
    if (blob === null) {
      return false;
    }
    const oauth = ClaudepKeychain.parseCredential(blob)?.claudeAiOauth;
    if (!oauth) {
      return false;
    }
    const hasAccess = oauth.accessToken.trim().length > 0;
    const hasRefresh =
      typeof oauth.refreshToken === 'string' && oauth.refreshToken.trim().length > 0;
    return hasAccess || hasRefresh;
  }

  public static readCredentialExpiry(blob: string): string | null {
    const expiresAt = ClaudepKeychain.parseCredential(blob)?.claudeAiOauth?.expiresAt;
    if (typeof expiresAt !== 'number' || !Number.isFinite(expiresAt) || expiresAt <= 0) {
      return null;
    }
    return new Date(expiresAt).toISOString();
  }

  public static readPlanName(blob: string): string | null {
    const oauth = ClaudepKeychain.parseCredential(blob)?.claudeAiOauth;
    return oauth ? formatPlanLabel(oauth.subscriptionType, oauth.rateLimitTier) : null;
  }

  public static mergeRefreshedOAuth(
    existingBlob: string,
    updates: Partial<ClaudeOAuthRecord>
  ): string {
    let root: Record<string, unknown> = {};
    try {
      const parsed = asRecord(JSON.parse(existingBlob));
      if (parsed) {
        root = { ...parsed };
      }
    } catch {
      root = {};
    }
    const currentOAuth = asRecord(root.claudeAiOauth);
    const mergedOAuth: Record<string, unknown> = currentOAuth ? { ...currentOAuth } : {};
    for (const [key, value] of Object.entries(updates)) {
      if (value !== undefined) {
        mergedOAuth[key] = value;
      }
    }
    root.claudeAiOauth = mergedOAuth;
    return JSON.stringify(root);
  }
}
