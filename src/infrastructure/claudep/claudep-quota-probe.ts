import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseOAuthUsage } from '../../domain/claudep/claudep-quota';
import {
  CLAUDE_OAUTH_BETA_HEADER,
  CLAUDE_OAUTH_CLIENT_ID,
  type LiveSession,
  type QuotaSnapshot,
} from '../../domain/claudep/claudep-types';
import { ClaudepKeychain } from './claudep-keychain';

const OAUTH_TOKEN_URL = 'https://platform.claude.com/v1/oauth/token';
const OAUTH_USAGE_URL = 'https://api.anthropic.com/api/oauth/usage';
const OAUTH_PROFILE_URL = 'https://api.anthropic.com/api/oauth/profile';
const REFRESH_WINDOW_MS = 5 * 60 * 1000;
const DESKTOP_TOKEN_TTL_MS = 8 * 3600 * 1000;

export interface ClaudepQuotaProbeOptions {
  claudeBinary?: string;
  fetchFn?: typeof fetch;
  psRunner?: () => string;
}

export interface ExtractedDesktopSession {
  email: string;
  blob: string;
  oauthAccount: Record<string, unknown>;
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function defaultPsRunner(): string {
  try {
    return execFileSync('ps', ['eww', '-axo', 'pid=,comm=,args='], {
      encoding: 'utf8',
      timeout: 4000,
    });
  } catch {
    return '';
  }
}

function readEnvVar(line: string, name: string): string | undefined {
  return new RegExp(`(?:^|\\s)${name}=([^\\s]+)`).exec(line)?.[1];
}

function isClaudeCliProcessLine(line: string): boolean {
  return (
    !line.includes('Claude Helper') &&
    !line.includes('crashpad') &&
    /(?:^|\s|\/)claude(?:\s|$)/.test(line)
  );
}

function readEmailFromStateFile(statePath: string): string | null {
  if (!existsSync(statePath)) {
    return null;
  }
  try {
    const parsed = asRecord(JSON.parse(readFileSync(statePath, 'utf8')));
    const email = asRecord(parsed?.oauthAccount)?.emailAddress;
    return typeof email === 'string' && email.includes('@') ? email.trim().toLowerCase() : null;
  } catch {
    return null;
  }
}

function extractEmailFromRecord(record: Record<string, unknown>): string | null {
  const account = asRecord(record.account);
  for (const candidate of [
    record.email,
    record.email_address,
    account?.email_address,
    account?.email,
  ]) {
    if (typeof candidate === 'string' && candidate.includes('@')) {
      return candidate.trim().toLowerCase();
    }
  }
  return null;
}

/**
 * Probes Claude Code usage, profile identity, and live CLI/Desktop sessions.
 */
export class ClaudepQuotaProbe {
  private readonly claudeBinary: string;
  private readonly fetchFn: typeof fetch;
  private readonly psRunner: () => string;

  constructor(options: ClaudepQuotaProbeOptions | string = {}) {
    const resolved = typeof options === 'string' ? { claudeBinary: options } : options;
    this.claudeBinary = resolved.claudeBinary ?? 'claude';
    this.fetchFn = resolved.fetchFn ?? fetch;
    this.psRunner = resolved.psRunner ?? defaultPsRunner;
  }

  public async discoverLiveSessions(): Promise<LiveSession[]> {
    const sessions: LiveSession[] = [];
    const seenPids = new Set<number>();

    for (const rawLine of this.psRunner().split('\n')) {
      const line = rawLine.trim();
      if (line.length === 0 || !isClaudeCliProcessLine(line)) {
        continue;
      }
      const pid = Number.parseInt(/^(\d+)\s+/.exec(line)?.[1] ?? '', 10);
      if (!Number.isFinite(pid) || seenPids.has(pid)) {
        continue;
      }

      const envEmail =
        readEnvVar(line, 'CLAUDE_CODE_USER_EMAIL') ?? readEnvVar(line, 'CLAUDEP_ACCOUNT');
      const homePath = readEnvVar(line, 'HOME');
      let email: string | null = null;

      if (envEmail?.includes('@')) {
        email = envEmail.trim().toLowerCase();
      } else if (homePath) {
        const shadowMatch = /\/\.claudep\/accounts\/([^/\s]+)\/home(?:\/|$)/.exec(homePath);
        email = shadowMatch?.[1]?.includes('@')
          ? shadowMatch[1].trim().toLowerCase()
          : readEmailFromStateFile(join(homePath, '.claude.json'));
      }
      if (email === null) {
        continue;
      }
      seenPids.add(pid);
      const entrypoint = readEnvVar(line, 'CLAUDE_CODE_ENTRYPOINT');
      sessions.push({ pid, email, ...(entrypoint !== undefined ? { entrypoint } : {}) });
    }
    return sessions;
  }

  public extractLiveDesktopCredential(): ExtractedDesktopSession | null {
    for (const rawLine of this.psRunner().split('\n')) {
      const line = rawLine.trim();
      if (line.length === 0 || !isClaudeCliProcessLine(line)) {
        continue;
      }
      const token = readEnvVar(line, 'CLAUDE_CODE_OAUTH_TOKEN');
      const rawEmail = readEnvVar(line, 'CLAUDE_CODE_USER_EMAIL');
      if (!token || !rawEmail?.includes('@')) {
        continue;
      }
      const email = rawEmail.trim().toLowerCase();
      const subscriptionType = readEnvVar(line, 'CLAUDE_CODE_SUBSCRIPTION_TYPE') ?? null;
      const rateLimitTier = readEnvVar(line, 'CLAUDE_CODE_RATE_LIMIT_TIER') ?? null;
      const accountUuid = readEnvVar(line, 'CLAUDE_CODE_ACCOUNT_UUID');
      const organizationUuid = readEnvVar(line, 'CLAUDE_CODE_ORGANIZATION_UUID');

      const blob = JSON.stringify({
        claudeAiOauth: {
          accessToken: token,
          refreshToken: '',
          expiresAt: Date.now() + DESKTOP_TOKEN_TTL_MS,
          scopes: ['user:inference', 'user:profile', 'user:sessions:claude_code'],
          subscriptionType,
          rateLimitTier,
        },
      });
      const oauthAccount: Record<string, unknown> = {
        emailAddress: email,
        ...(accountUuid !== undefined ? { accountUuid } : {}),
        ...(organizationUuid !== undefined ? { organizationUuid } : {}),
      };
      return { email, blob, oauthAccount };
    }
    return null;
  }

  public async refreshOAuthToken(
    blob: string
  ): Promise<{ blob: string; email: string | null } | null> {
    const refreshToken = ClaudepKeychain.parseCredential(blob)?.claudeAiOauth?.refreshToken;
    if (typeof refreshToken !== 'string' || refreshToken.trim().length === 0) {
      return null;
    }
    try {
      const response = await this.fetchFn(OAUTH_TOKEN_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({
          grant_type: 'refresh_token',
          refresh_token: refreshToken,
          client_id: CLAUDE_OAUTH_CLIENT_ID,
        }),
      });
      if (!response.ok) {
        return null;
      }
      const data = asRecord(await response.json());
      const accessToken = data?.access_token;
      if (!data || typeof accessToken !== 'string' || accessToken.trim().length === 0) {
        return null;
      }
      const newRefreshToken =
        typeof data.refresh_token === 'string' && data.refresh_token.trim().length > 0
          ? data.refresh_token
          : undefined;
      const expiresIn =
        typeof data.expires_in === 'number' &&
        Number.isFinite(data.expires_in) &&
        data.expires_in > 0
          ? data.expires_in
          : undefined;

      const updatedBlob = ClaudepKeychain.mergeRefreshedOAuth(blob, {
        accessToken,
        ...(newRefreshToken !== undefined ? { refreshToken: newRefreshToken } : {}),
        ...(expiresIn !== undefined ? { expiresAt: Date.now() + expiresIn * 1000 } : {}),
      });
      return { blob: updatedBlob, email: extractEmailFromRecord(data) };
    } catch {
      return null;
    }
  }

  private async requestOAuthEndpoint(url: string, accessToken: string): Promise<Response | null> {
    try {
      return await this.fetchFn(url, {
        method: 'GET',
        headers: {
          Authorization: `Bearer ${accessToken}`,
          'anthropic-beta': CLAUDE_OAUTH_BETA_HEADER,
          Accept: 'application/json',
        },
      });
    } catch {
      return null;
    }
  }

  public async fetchUsage(
    email: string,
    blob: string,
    onTokenRefreshed?: (newBlob: string) => void
  ): Promise<QuotaSnapshot | null> {
    let activeBlob = blob;
    let oauth = ClaudepKeychain.parseCredential(activeBlob)?.claudeAiOauth;
    if (!oauth) {
      return null;
    }
    const needsRefresh =
      oauth.accessToken.trim().length === 0 ||
      oauth.expiresAt === undefined ||
      oauth.expiresAt <= Date.now() + REFRESH_WINDOW_MS;

    if (needsRefresh && oauth.refreshToken && oauth.refreshToken.trim().length > 0) {
      const refreshed = await this.refreshOAuthToken(activeBlob);
      if (refreshed) {
        activeBlob = refreshed.blob;
        onTokenRefreshed?.(activeBlob);
        oauth = ClaudepKeychain.parseCredential(activeBlob)?.claudeAiOauth;
      }
    }
    if (!oauth || oauth.accessToken.trim().length === 0) {
      return null;
    }

    let response = await this.requestOAuthEndpoint(OAUTH_USAGE_URL, oauth.accessToken);
    if (response?.status === 401 && oauth.refreshToken && oauth.refreshToken.trim().length > 0) {
      const refreshed = await this.refreshOAuthToken(activeBlob);
      if (!refreshed) {
        return null;
      }
      activeBlob = refreshed.blob;
      onTokenRefreshed?.(activeBlob);
      const retryToken = ClaudepKeychain.parseCredential(activeBlob)?.claudeAiOauth?.accessToken;
      if (!retryToken || retryToken.trim().length === 0) {
        return null;
      }
      response = await this.requestOAuthEndpoint(OAUTH_USAGE_URL, retryToken);
    }

    if (!response || !response.ok) {
      return null;
    }
    try {
      const data: unknown = await response.json();
      return parseOAuthUsage(email, data, ClaudepKeychain.readPlanName(activeBlob), 'live_api');
    } catch {
      return null;
    }
  }

  public async fetchProfileEmail(blob: string): Promise<string | null> {
    let activeBlob = blob;
    let oauth = ClaudepKeychain.parseCredential(activeBlob)?.claudeAiOauth;
    if (!oauth) {
      return null;
    }
    const expired =
      oauth.accessToken.trim().length === 0 ||
      (oauth.expiresAt !== undefined && oauth.expiresAt <= Date.now());
    if (expired && oauth.refreshToken && oauth.refreshToken.trim().length > 0) {
      const refreshed = await this.refreshOAuthToken(activeBlob);
      if (refreshed) {
        if (refreshed.email !== null) {
          return refreshed.email;
        }
        activeBlob = refreshed.blob;
        oauth = ClaudepKeychain.parseCredential(activeBlob)?.claudeAiOauth;
      }
    }
    if (!oauth || oauth.accessToken.trim().length === 0) {
      return null;
    }
    const response = await this.requestOAuthEndpoint(OAUTH_PROFILE_URL, oauth.accessToken);
    if (!response || !response.ok) {
      return null;
    }
    try {
      const data = asRecord(await response.json());
      return data ? extractEmailFromRecord(data) : null;
    } catch {
      return null;
    }
  }

  public async readIdentityFromSandbox(shadowHome: string): Promise<string | null> {
    const fromState = readEmailFromStateFile(join(shadowHome, '.claude.json'));
    if (fromState !== null) {
      return fromState;
    }
    try {
      const env: NodeJS.ProcessEnv = { ...process.env, HOME: shadowHome };
      delete env.CLAUDE_CONFIG_DIR;
      const result = spawnSync(this.claudeBinary, ['auth', 'status', '--json'], {
        encoding: 'utf8',
        env,
        timeout: 5000,
      });
      if (result.status !== 0 && !result.stdout) {
        return null;
      }
      const parsed = asRecord(JSON.parse(result.stdout ?? ''));
      return !parsed || parsed.loggedIn === false ? null : extractEmailFromRecord(parsed);
    } catch {
      return null;
    }
  }

  public readCachedUtilizationFromState(
    email: string,
    statePath: string,
    planName: string | null
  ): QuotaSnapshot | null {
    if (!existsSync(statePath)) {
      return null;
    }
    try {
      const parsed = asRecord(JSON.parse(readFileSync(statePath, 'utf8')));
      if (!parsed || parsed.cachedUsageUtilization === undefined) {
        return null;
      }
      return parseOAuthUsage(email, parsed.cachedUsageUtilization, planName, 'claude_cache');
    } catch {
      return null;
    }
  }
}
