import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import {
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { ClaudepKeychain } from '../../src/infrastructure/claudep/claudep-keychain';
import {
  buildHarness,
  FAKE_CLAUDE,
  makeCredentialBlob,
  runCli,
  type ClaudepHarness,
} from '../unit/claudep/claudep-cli-harness';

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

describe('claudep end-to-end integration', () => {
  let harness: ClaudepHarness;

  beforeEach(() => {
    harness = buildHarness();
    mkdirSync(join(harness.fakeHome, '.config'), { recursive: true, mode: 0o700 });
    writeFileSync(join(harness.fakeHome, '.gitconfig'), '[user]\n\tname = Test\n', 'utf8');
    mkdirSync(harness.paths.realClaudeDir, { recursive: true, mode: 0o700 });
    writeFileSync(
      join(harness.paths.realClaudeDir, 'CLAUDE.md'),
      '# Global Instructions\n',
      'utf8'
    );
    writeFileSync(
      join(harness.paths.realClaudeDir, 'settings.json'),
      JSON.stringify({ effortLevel: 'high' }),
      'utf8'
    );
    writeFileSync(
      harness.paths.realClaudeStatePath,
      JSON.stringify({
        projects: { '/workspace/my-repo': { allowedTools: ['Bash'] } },
        mcpServers: { linear: { type: 'http', url: 'https://mcp.linear.app/mcp' } },
        theme: 'dark',
      }),
      'utf8'
    );
  });

  afterEach(() => {
    harness.cleanup();
  });

  test('shares conversations, memory, history.jsonl, CLAUDE.md, and settings.json across alice and bob while isolating credentials and .claude.json identity', () => {
    const alice = 'alice@example.com';
    const bob = 'bob@example.com';

    harness.vault.registerAccount(alice);
    harness.vault.registerAccount(bob);
    harness.shadow.ensure(alice, true);
    harness.shadow.ensure(bob, true);

    harness.shadow.syncClaudeState(alice, {
      emailAddress: alice,
      accountUuid: 'uuid-alice',
      organizationUuid: 'org-personal',
    });
    harness.shadow.syncClaudeState(bob, {
      emailAddress: bob,
      accountUuid: 'uuid-bob',
      organizationUuid: 'org-company',
    });

    const aliceBlob = makeCredentialBlob({ accessToken: 'oat01-alice-secret' });
    const bobBlob = makeCredentialBlob({ accessToken: 'oat01-bob-secret' });
    harness.keychain.writeCredential(harness.paths.shadowKeychain(alice), aliceBlob);
    harness.keychain.writeCredential(harness.paths.shadowKeychain(bob), bobBlob);

    const aliceClaude = harness.paths.shadowClaudeDir(alice);
    const bobClaude = harness.paths.shadowClaudeDir(bob);

    for (const sharedEntry of [
      'projects',
      'memory',
      'history.jsonl',
      'CLAUDE.md',
      'settings.json',
    ]) {
      expect(lstatSync(join(aliceClaude, sharedEntry)).isSymbolicLink()).toBeTrue();
      expect(lstatSync(join(bobClaude, sharedEntry)).isSymbolicLink()).toBeTrue();
    }

    const aliceProjectDir = join(aliceClaude, 'projects', 'my-repo');
    const aliceProjectMemoryDir = join(aliceProjectDir, 'memory');
    mkdirSync(aliceProjectMemoryDir, { recursive: true, mode: 0o700 });
    writeFileSync(
      join(aliceProjectDir, 'session-1.jsonl'),
      '{"uuid":"msg-1","content":"hello from alice"}\n',
      'utf8'
    );
    writeFileSync(
      join(aliceProjectMemoryDir, 'MEMORY.md'),
      '# Learned Project Architecture\n',
      'utf8'
    );
    writeFileSync(join(aliceClaude, 'memory', 'global.md'), '# Global User Memory\n', 'utf8');
    writeFileSync(join(aliceClaude, 'history.jsonl'), '{"display":"/resume"}\n', 'utf8');

    expect(readFileSync(join(bobClaude, 'projects', 'my-repo', 'session-1.jsonl'), 'utf8')).toBe(
      '{"uuid":"msg-1","content":"hello from alice"}\n'
    );
    expect(
      readFileSync(join(bobClaude, 'projects', 'my-repo', 'memory', 'MEMORY.md'), 'utf8')
    ).toBe('# Learned Project Architecture\n');
    expect(readFileSync(join(bobClaude, 'memory', 'global.md'), 'utf8')).toBe(
      '# Global User Memory\n'
    );
    expect(readFileSync(join(bobClaude, 'history.jsonl'), 'utf8')).toBe('{"display":"/resume"}\n');
    expect(
      readFileSync(
        join(harness.paths.realClaudeDir, 'projects', 'my-repo', 'session-1.jsonl'),
        'utf8'
      )
    ).toBe('{"uuid":"msg-1","content":"hello from alice"}\n');

    expect(harness.keychain.readCredential(harness.paths.shadowKeychain(alice))).toBe(aliceBlob);
    expect(harness.keychain.readCredential(harness.paths.shadowKeychain(bob))).toBe(bobBlob);
    expect(statSync(harness.paths.shadowKeychain(alice)).mode & 0o777).toBe(0o600);

    const aliceState = JSON.parse(
      readFileSync(harness.paths.shadowClaudeStatePath(alice), 'utf8')
    ) as {
      oauthAccount: { emailAddress: string; organizationUuid: string };
      projects: Record<string, unknown>;
      mcpServers: Record<string, unknown>;
    };
    const bobState = JSON.parse(readFileSync(harness.paths.shadowClaudeStatePath(bob), 'utf8')) as {
      oauthAccount: { emailAddress: string; organizationUuid: string };
      projects: Record<string, unknown>;
      mcpServers: Record<string, unknown>;
    };

    expect(aliceState.oauthAccount.emailAddress).toBe(alice);
    expect(aliceState.oauthAccount.organizationUuid).toBe('org-personal');
    expect(bobState.oauthAccount.emailAddress).toBe(bob);
    expect(bobState.oauthAccount.organizationUuid).toBe('org-company');
    expect(aliceState.projects).toEqual(bobState.projects);
    expect(aliceState.mcpServers).toEqual(bobState.mcpServers);
  });

  test('prunes stale excluded vault symlinks during buildFarm without deleting real entries', () => {
    const email = 'alice@example.com';
    mkdirSync(join(harness.fakeHome, '.agyp'), { recursive: true, mode: 0o700 });
    mkdirSync(join(harness.fakeHome, '.claudep'), { recursive: true, mode: 0o700 });
    mkdirSync(join(harness.fakeHome, '.railwayp'), { recursive: true, mode: 0o700 });
    harness.vault.registerAccount(email);
    harness.shadow.ensure(email, true);
    const home = harness.paths.shadowHome(email);

    symlinkSync(join(harness.fakeHome, '.agyp'), join(home, '.agyp'));
    symlinkSync(join(harness.fakeHome, '.railwayp'), join(home, '.railwayp'));
    mkdirSync(join(home, '.claudep'), { recursive: true, mode: 0o700 });
    writeFileSync(join(home, '.claudep', 'keep.txt'), 'keep', 'utf8');

    harness.shadow.buildFarm(home);

    expect(lstatSync(join(home, '.agyp'), { throwIfNoEntry: false })).toBeUndefined();
    expect(lstatSync(join(home, '.railwayp'), { throwIfNoEntry: false })).toBeUndefined();
    expect(lstatSync(join(home, '.claudep')).isDirectory()).toBeTrue();
    expect(readFileSync(join(home, '.claudep', 'keep.txt'), 'utf8')).toBe('keep');
  });

  test('persists rotated OAuth refresh tokens into claudep.keychain-db and backup stores and repairs re-keyed keychains', async () => {
    const customHarness = buildHarness({
      claudeBinary: FAKE_CLAUDE,
      psRunner: () => '',
      fetchFn: makeFetch(async (url) => {
        if (url === 'https://platform.claude.com/v1/oauth/token') {
          return new Response(
            JSON.stringify({
              access_token: 'oat01-rotated-live-token',
              refresh_token: 'ort01-rotated-live-refresh',
              expires_in: 7200,
            }),
            { status: 200 }
          );
        }
        if (url === 'https://api.anthropic.com/api/oauth/usage') {
          return new Response(
            JSON.stringify({
              five_hour: { utilization: 18, resets_at: '2026-11-06T08:00:00Z' },
              seven_day: { utilization: 42, resets_at: '2026-11-10T08:00:00Z' },
            }),
            { status: 200 }
          );
        }
        return new Response('not found', { status: 404 });
      }),
    });

    try {
      const email = 'alice@example.com';
      customHarness.vault.registerAccount(email);
      customHarness.shadow.ensure(email, true);

      const expiredBlob = makeCredentialBlob({
        accessToken: 'oat01-expired',
        refreshToken: 'ort01-initial-refresh',
        expiresAt: Date.now() - 10_000,
      });
      const shadowKc = customHarness.paths.shadowKeychain(email);
      customHarness.keychain.writeCredential(shadowKc, expiredBlob);
      customHarness.backups.save(email, expiredBlob);

      const quotaResult = await runCli(customHarness.cli, ['quota', email, '--json']);
      expect(quotaResult.code).toBe(0);

      const storedAfterRefresh = customHarness.keychain.readCredential(shadowKc) ?? '';
      expect(ClaudepKeychain.parseCredential(storedAfterRefresh)?.claudeAiOauth?.accessToken).toBe(
        'oat01-rotated-live-token'
      );
      expect(
        ClaudepKeychain.parseCredential(customHarness.backups.recover(email)?.blob ?? '')
          ?.claudeAiOauth?.accessToken
      ).toBe('oat01-rotated-live-token');

      writeFileSync(`${shadowKc}.rekeyed`, '');
      const repairResult = await runCli(customHarness.cli, ['doctor', '--repair', '--json']);
      expect(repairResult.code).toBe(0);
      expect(existsSync(`${shadowKc}.rekeyed`)).toBeFalse();
      expect(
        ClaudepKeychain.parseCredential(customHarness.keychain.readCredential(shadowKc) ?? '')
          ?.claudeAiOauth?.accessToken
      ).toBe('oat01-rotated-live-token');
    } finally {
      customHarness.cleanup();
    }
  });
});
