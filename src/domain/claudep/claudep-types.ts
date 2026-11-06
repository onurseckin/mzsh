/**
 * Claude Code multi-account vault types.
 *
 * Claude Code stores its OAuth credential in the macOS Keychain under service
 * `Claude Code-credentials` (with the local username as the account attribute)
 * and stores account identity metadata in `$HOME/.claude.json`.
 */

export const KEYCHAIN_SERVICE = 'Claude Code-credentials';

/**
 * Service name for claudep's own copy of each credential, kept in the backup
 * keychain and real login keychain under the account's email.
 */
export const MIRROR_SERVICE = 'claudep';

/**
 * Mirror account under which a sign-in whose identity could not be read is
 * kept until `claudep claim <email>` attaches it. One slot: the newest wins.
 */
export const PENDING_MIRROR_ACCOUNT = 'pending';

/** Claude Code's public OAuth client ID used for refresh-token exchange. */
export const CLAUDE_OAUTH_CLIENT_ID = '9d1c250a-e61b-44d9-88ed-5944d1962f5e';

/** Required beta header when calling `/api/oauth/usage` and `/api/oauth/profile`. */
export const CLAUDE_OAUTH_BETA_HEADER = 'oauth-2025-04-20';

export interface AccountMetadata {
  email: string;
  addedAt: string;
  lastUsedAt: string;
}

export interface AccountRegistry {
  version: 2;
  /** Account mirrored into the real login keychain, used by unwrapped `claude`. */
  globalAccount: string | null;
  accounts: AccountMetadata[];
}

export interface QuotaWindowReading {
  remainingPercentage: number;
  utilizationPercentage: number;
  resetTime: string | null;
}

export interface ExtraUsageReading {
  enabled: boolean;
  utilizationPercentage: number | null;
  usedCredits: number | null;
  monthlyLimit: number | null;
  currency: string | null;
}

export type QuotaSource = 'live_api' | 'live_session' | 'claude_cache' | 'cache';

export interface QuotaSnapshot {
  email: string;
  planName: string | null;
  /** Constraining remaining percentage across active windows (min of fiveHour and sevenDay when present). */
  remainingPercentage: number | null;
  resetTime: string | null;
  fiveHour: QuotaWindowReading | null;
  sevenDay: QuotaWindowReading | null;
  extraUsage: ExtraUsageReading | null;
  capturedAt: string;
  source: QuotaSource;
}

export interface QuotaCache {
  version: 1;
  snapshots: Record<string, QuotaSnapshot>;
}

/** A running `claude` process discovered via process inspection. */
export interface LiveSession {
  pid: number;
  email: string;
  entrypoint?: string;
}

export interface ClaudepEnvironmentExport {
  email: string;
  shadowHome: string;
  exportScript: string;
}

export interface ClaudepScopeState {
  /** Account bound to the invoking shell via `CLAUDEP_ACCOUNT`. */
  sessionAccount: string | null;
  /** Account mirrored into the real login keychain. */
  globalAccount: string | null;
}

export interface ClaudepResult {
  success: boolean;
  message?: string;
  action?: 'export' | 'print' | 'none';
  payload?: string;
}
