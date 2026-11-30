import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ClaudepKeychain } from '../../../src/infrastructure/claudep/claudep-keychain';
import { ClaudepQuotaProbe } from '../../../src/infrastructure/claudep/claudep-quota-probe';
import { FAKE_CLAUDE } from './claudep-cli-harness';

function makeFetch(handler: (url: string, init?: RequestInit) => Promise<Response>): typeof fetch {
  return Object.assign(
    (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
      const url =
        typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      return handler(url, init);
    },
    { preconnect: () => {} }
  );
}

describe('ClaudepQuotaProbe', () => {
  let rootDir = '';

  beforeEach(() => {
    rootDir = mkdtempSync(join(tmpdir(), 'claudep-probe-'));
  });

  afterEach(() => {
    if (rootDir) {
      rmSync(rootDir, { recursive: true, force: true });
    }
  });

  test('discoverLiveSessions parses CLAUDE_CODE_USER_EMAIL, CLAUDEP_ACCOUNT, shadow HOME, and ignores Claude Helper', async () => {
    const fallbackHome = join(rootDir, 'fallback-home');
    mkdirSync(fallbackHome, { recursive: true, mode: 0o700 });
    writeFileSync(
      join(fallbackHome, '.claude.json'),
      JSON.stringify({ oauthAccount: { emailAddress: 'state@example.com' } }),
      'utf8'
    );

    const psOutput = [
      '101 /Applications/Claude.app/Contents/Frameworks/Claude Helper.app/Contents/MacOS/Claude Helper CLAUDE_CODE_USER_EMAIL=ignore@example.com',
      '202 /opt/homebrew/bin/claude claude --resume CLAUDE_CODE_USER_EMAIL=Alice@Example.com CLAUDE_CODE_ENTRYPOINT=claude-desktop',
      '303 claude claude CLAUDEP_ACCOUNT=bob@example.com',
      '404 claude claude HOME=/sandbox/u/.claudep/accounts/work@example.com/home',
      `505 claude claude HOME=${fallbackHome}`,
    ].join('\n');

    const probe = new ClaudepQuotaProbe({
      claudeBinary: FAKE_CLAUDE,
      fetchFn: makeFetch(async () => new Response('unused', { status: 500 })),
      psRunner: () => psOutput,
    });

    const sessions = await probe.discoverLiveSessions();
    expect(sessions).toEqual([
      { pid: 202, email: 'alice@example.com', entrypoint: 'claude-desktop' },
      { pid: 303, email: 'bob@example.com' },
      { pid: 404, email: 'work@example.com' },
      { pid: 505, email: 'state@example.com' },
    ]);
  });

  test('extractLiveDesktopCredential synthesizes claudeAiOauth blob and oauthAccount from running claude process', () => {
    const psOutput = [
      '101 Claude Helper CLAUDE_CODE_OAUTH_TOKEN=ignored CLAUDE_CODE_USER_EMAIL=helper@example.com',
      [
        '888 /opt/homebrew/bin/claude claude',
        'CLAUDE_CODE_OAUTH_TOKEN=oat01-desktop-live-token',
        'CLAUDE_CODE_USER_EMAIL=Alice@Example.com',
        'CLAUDE_CODE_SUBSCRIPTION_TYPE=max',
        'CLAUDE_CODE_RATE_LIMIT_TIER=default_claude_max_20x',
        'CLAUDE_CODE_ACCOUNT_UUID=acc-uuid-1',
        'CLAUDE_CODE_ORGANIZATION_UUID=org-uuid-2',
      ].join(' '),
    ].join('\n');

    const probe = new ClaudepQuotaProbe({
      claudeBinary: FAKE_CLAUDE,
      fetchFn: makeFetch(async () => new Response('unused', { status: 500 })),
      psRunner: () => psOutput,
    });

    const extracted = probe.extractLiveDesktopCredential();
    expect(extracted).not.toBeNull();
    expect(extracted?.email).toBe('alice@example.com');
    expect(extracted?.oauthAccount).toEqual({
      emailAddress: 'alice@example.com',
      accountUuid: 'acc-uuid-1',
      organizationUuid: 'org-uuid-2',
    });

    const parsed = ClaudepKeychain.parseCredential(extracted?.blob ?? '');
    expect(parsed?.claudeAiOauth?.accessToken).toBe('oat01-desktop-live-token');
    expect(parsed?.claudeAiOauth?.subscriptionType).toBe('max');
    expect(parsed?.claudeAiOauth?.rateLimitTier).toBe('default_claude_max_20x');
    expect(ClaudepKeychain.hasUsableToken(extracted?.blob ?? null)).toBeTrue();
  });

  test('fetchUsage refreshes expired OAuth token, preserves mcpOAuth in onTokenRefreshed, and parses usage', async () => {
    const calls: { url: string; method: string; auth?: string }[] = [];
    let refreshedCallbackBlob: string | null = null;

    const expiredBlob = JSON.stringify({
      claudeAiOauth: {
        accessToken: 'oat01-expired-token',
        refreshToken: 'ort01-refresh-token-1',
        expiresAt: Date.now() - 60_000,
        subscriptionType: 'max',
        rateLimitTier: 'default_claude_max_20x',
      },
      mcpOAuth: {
        'notion|abc': { accessToken: 'mcp-notion-secret' },
      },
    });

    const probe = new ClaudepQuotaProbe({
      claudeBinary: FAKE_CLAUDE,
      psRunner: () => '',
      fetchFn: makeFetch(async (url, init) => {
        const headers = new Headers(init?.headers);
        calls.push({
          url,
          method: init?.method ?? 'GET',
          auth: headers.get('Authorization') ?? undefined,
        });

        if (url === 'https://platform.claude.com/v1/oauth/token') {
          return new Response(
            JSON.stringify({
              access_token: 'oat01-rotated-access',
              refresh_token: 'ort01-rotated-refresh',
              expires_in: 28800,
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        }

        if (url === 'https://api.anthropic.com/api/oauth/usage') {
          return new Response(
            JSON.stringify({
              five_hour: { utilization: 20, resets_at: '2026-11-06T08:00:00Z' },
              seven_day: { utilization: 65, resets_at: '2026-11-10T08:00:00Z' },
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        }

        return new Response('not found', { status: 404 });
      }),
    });

    const snapshot = await probe.fetchUsage('alice@example.com', expiredBlob, (newBlob) => {
      refreshedCallbackBlob = newBlob;
    });

    expect(calls).toHaveLength(2);
    expect(calls[0]?.url).toBe('https://platform.claude.com/v1/oauth/token');
    expect(calls[1]?.url).toBe('https://api.anthropic.com/api/oauth/usage');
    expect(calls[1]?.auth).toBe('Bearer oat01-rotated-access');

    expect(refreshedCallbackBlob).not.toBeNull();
    const merged = ClaudepKeychain.parseCredential(refreshedCallbackBlob ?? '');
    expect(merged?.claudeAiOauth?.accessToken).toBe('oat01-rotated-access');
    expect(merged?.claudeAiOauth?.refreshToken).toBe('ort01-rotated-refresh');
    expect(merged?.mcpOAuth).toEqual({
      'notion|abc': { accessToken: 'mcp-notion-secret' },
    });

    expect(snapshot?.planName).toBe('max 20x');
    expect(snapshot?.fiveHour?.remainingPercentage).toBe(80);
    expect(snapshot?.sevenDay?.remainingPercentage).toBe(35);
    expect(snapshot?.remainingPercentage).toBe(35);
  });

  test('fetchUsage retries once after HTTP 401 by refreshing token', async () => {
    let usageAttempts = 0;
    const validLookingBlob = JSON.stringify({
      claudeAiOauth: {
        accessToken: 'oat01-revoked-token',
        refreshToken: 'ort01-valid-refresh',
        expiresAt: Date.now() + 3600_000,
        subscriptionType: 'team',
        rateLimitTier: 'default_claude_max_5x',
      },
    });

    const probe = new ClaudepQuotaProbe({
      claudeBinary: FAKE_CLAUDE,
      psRunner: () => '',
      fetchFn: makeFetch(async (url) => {
        if (url === 'https://api.anthropic.com/api/oauth/usage') {
          usageAttempts += 1;
          if (usageAttempts === 1) {
            return new Response('unauthorized', { status: 401 });
          }
          return new Response(
            JSON.stringify({
              five_hour: { utilization: 10, resets_at: '2026-11-06T08:00:00Z' },
              seven_day: { utilization: 30, resets_at: '2026-11-10T08:00:00Z' },
            }),
            { status: 200 }
          );
        }
        if (url === 'https://platform.claude.com/v1/oauth/token') {
          return new Response(
            JSON.stringify({
              access_token: 'oat01-fresh-after-401',
              refresh_token: 'ort01-fresh-refresh',
              expires_in: 3600,
            }),
            { status: 200 }
          );
        }
        return new Response('not found', { status: 404 });
      }),
    });

    let rotatedBlob: string | null = null;
    const snapshot = await probe.fetchUsage('bob@example.com', validLookingBlob, (b) => {
      rotatedBlob = b;
    });
    expect(usageAttempts).toBe(2);
    expect(rotatedBlob).not.toBeNull();
    expect(snapshot?.planName).toBe('team 5x');
    expect(snapshot?.remainingPercentage).toBe(70);
  });

  test('readCachedUtilizationFromState reads .claude.json cachedUsageUtilization', () => {
    const statePath = join(rootDir, '.claude.json');
    writeFileSync(
      statePath,
      JSON.stringify({
        cachedUsageUtilization: {
          utilization: {
            five_hour: { utilization: 15, resets_at: '2026-11-06T09:00:00Z' },
            seven_day: { utilization: 55, resets_at: '2026-11-11T09:00:00Z' },
          },
        },
      }),
      'utf8'
    );

    const probe = new ClaudepQuotaProbe({
      claudeBinary: FAKE_CLAUDE,
      fetchFn: makeFetch(async () => new Response('unused', { status: 500 })),
      psRunner: () => '',
    });

    const snapshot = probe.readCachedUtilizationFromState(
      'alice@example.com',
      statePath,
      'max 20x'
    );
    expect(snapshot).not.toBeNull();
    expect(snapshot?.source).toBe('claude_cache');
    expect(snapshot?.fiveHour?.remainingPercentage).toBe(85);
    expect(snapshot?.sevenDay?.remainingPercentage).toBe(45);
    expect(snapshot?.remainingPercentage).toBe(45);
  });

  test('readIdentityFromSandbox passes CLAUDEP_SHIM_BYPASS=1 and shadow HOME when invoking claude auth status', async () => {
    const shadowHome = join(rootDir, 'shadow-status-home');
    mkdirSync(shadowHome, { recursive: true, mode: 0o700 });
    const recordFile = join(rootDir, 'status-env.txt');
    const fakeStatusBinary = join(rootDir, 'fake-claude-status.sh');
    writeFileSync(
      fakeStatusBinary,
      [
        '#!/usr/bin/env sh',
        'set -eu',
        `printf 'BYPASS=%s\\nHOME=%s\\n' "\${CLAUDEP_SHIM_BYPASS:-}" "\${HOME:-}" > "${recordFile}"`,
        'printf \'{"loggedIn":true,"email":"status@example.com"}\\n\'',
      ].join('\n'),
      { encoding: 'utf8', mode: 0o755 }
    );
    chmodSync(fakeStatusBinary, 0o755);

    const probe = new ClaudepQuotaProbe({
      claudeBinary: fakeStatusBinary,
      fetchFn: makeFetch(async () => new Response('unused', { status: 500 })),
      psRunner: () => '',
    });

    const email = await probe.readIdentityFromSandbox(shadowHome);
    expect(email).toBe('status@example.com');
    const recorded = readFileSync(recordFile, 'utf8');
    expect(recorded).toContain('BYPASS=1\n');
    expect(recorded).toContain(`HOME=${shadowHome}\n`);
  });
});
