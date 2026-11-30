export const KEYCHAIN_SERVICE = 'Claude Code-credentials';
export const MIRROR_SERVICE = 'claudep';
export const PENDING_MIRROR_ACCOUNT = 'pending';
export const CLAUDE_OAUTH_CLIENT_ID = '9d1c250a-e61b-44d9-88ed-5944d1962f5e';
export const CLAUDE_OAUTH_BETA_HEADER = 'oauth-2025-04-20';

export interface AccountMetadata {
  email: string;
  addedAt: string;
  lastUsedAt: string;
}

export interface AccountRegistry {
  version: 2;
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

export interface LiveSession {
  pid: number;
  email: string;
  entrypoint?: string;
}

export interface ClaudepEnvironmentExport {
  email: string;
  shadowHome: string;
  realHome: string;
  exportScript: string;
}

export interface ClaudepScopeState {
  sessionAccount: string | null;
  globalAccount: string | null;
}

export interface ClaudepResult {
  success: boolean;
  message?: string;
  action?: 'export' | 'print' | 'none';
  payload?: string;
}
