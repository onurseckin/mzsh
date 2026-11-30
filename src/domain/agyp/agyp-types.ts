export const KEYCHAIN_SERVICE = 'gemini';
export const KEYCHAIN_ACCOUNT = 'antigravity';
export const MIRROR_SERVICE = 'agyp';
export const PENDING_MIRROR_ACCOUNT = 'pending';
export const GO_KEYRING_BASE64_PREFIX = 'go-keyring-base64:';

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

export interface QuotaReading {
  remainingPercentage: number;
  resetTime: string | null;
  modelCount: number;
}

export type QuotaSource = 'live_session' | 'spawned_probe' | 'cache';

export interface QuotaSnapshot {
  email: string;
  planName: string | null;
  gemini: QuotaReading | null;
  capturedAt: string;
  source: QuotaSource;
}

export interface QuotaCache {
  version: 1;
  snapshots: Record<string, QuotaSnapshot>;
}

export interface LiveSession {
  pid: number;
  port: number;
  email: string;
  csrfToken?: string;
}

export interface AgypEnvironmentExport {
  email: string;
  shadowHome: string;
  realHome: string;
  exportScript: string;
}

export interface AgypScopeState {
  sessionAccount: string | null;
  globalAccount: string | null;
}

export interface AgypResult {
  success: boolean;
  message?: string;
  action?: 'export' | 'print' | 'none';
  payload?: string;
}
