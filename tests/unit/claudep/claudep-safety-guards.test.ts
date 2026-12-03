import { afterEach, describe, expect, test } from 'bun:test';
import {
  chmodSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readlinkSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { join, resolve } from 'node:path';
import { detectClaudeInstallMode } from '../../../src/infrastructure/claudep/isolation/install-health';
import { buildHarness, makeCredentialBlob } from './claudep-cli-harness';

const repoRoot = resolve(import.meta.dir, '../../..');
const fixtureParent = join(repoRoot, 'tests', '.fixtures');
const roots: string[] = [];

function makeRoot(): string {
  mkdirSync(fixtureParent, { recursive: true });
  const root = mkdtempSync(join(fixtureParent, 'claudep-safety-'));
  roots.push(root);
  return root;
}

afterEach(() => {
  for (const root of roots.splice(0)) {
    rmSync(root, { recursive: true, force: true });
  }
});

describe('claudep safety guards', () => {
  test('isExecutableFile rejects symlinks pointing to directories', () => {
    const root = makeRoot();
    const realHome = join(root, 'real-home');
    const binDir = join(root, 'bin');
    const fallbackDir = join(root, 'fallback-bin');
    const dirTarget = join(root, 'claude-dir');
    const realExec = join(fallbackDir, 'claude');
    mkdirSync(realHome, { recursive: true });
    mkdirSync(binDir, { recursive: true });
    mkdirSync(fallbackDir, { recursive: true });
    mkdirSync(dirTarget, { recursive: true, mode: 0o755 });
    symlinkSync(dirTarget, join(binDir, 'claude'));

    const explicitMissing = detectClaudeInstallMode({
      claudeBinary: join(binDir, 'claude'),
      realHome,
    });
    expect(explicitMissing.installMode).toBe('missing');
    expect(explicitMissing.binaryPath).toBeNull();

    writeFileSync(realExec, '#!/bin/sh\nexit 0\n', { mode: 0o755 });
    chmodSync(realExec, 0o755);
    const skippedDirSymlink = detectClaudeInstallMode({
      pathEnv: `${binDir}:${fallbackDir}`,
      realHome,
    });
    expect(skippedDirSymlink.binaryPath).toBe(realExec);
  });

  test('syncGlobal refuses to overwrite previous global credential when ~/.claude.json belongs to another account', () => {
    const h = buildHarness();
    try {
      const alice = 'alice@example.com';
      const bob = 'bob@example.com';
      const aliceBlob = makeCredentialBlob({ accessToken: 'oat01-alice-original' });
      const bobBlob = makeCredentialBlob({ accessToken: 'oat01-bob-active' });

      for (const [email, blob] of [
        [alice, aliceBlob],
        [bob, bobBlob],
      ] as const) {
        h.vault.registerAccount(email);
        h.shadow.ensure(email, true);
        h.keychain.writeCredential(h.paths.shadowKeychain(email), blob);
        h.backups.save(email, blob);
      }
      h.vault.setGlobalAccount(alice);

      // Simulate unwrapped claude logging into bob in real home while vault still says alice
      h.keychain.writeCredential(h.paths.realKeychain, bobBlob);
      writeFileSync(
        h.paths.realClaudeStatePath,
        JSON.stringify({ oauthAccount: { emailAddress: bob } }),
        'utf8'
      );

      const switched = h.service.syncGlobal(bob);
      expect(switched.success).toBe(true);
      expect(h.keychain.readCredential(h.paths.shadowKeychain(alice))).toBe(aliceBlob);
      expect(h.backups.recover(alice)?.blob).toBe(aliceBlob);

      // When ~/.claude.json matches currentGlobal case-insensitively, snapshot saves updates
      expect(h.service.syncGlobal(alice).success).toBe(true);
      expect(h.keychain.readCredential(h.paths.shadowKeychain(bob))).toBe(bobBlob);
      const aliceUpdated = makeCredentialBlob({ accessToken: 'oat01-alice-refreshed' });
      h.keychain.writeCredential(h.paths.realKeychain, aliceUpdated);
      writeFileSync(
        h.paths.realClaudeStatePath,
        JSON.stringify({ oauthAccount: { emailAddress: 'Alice@Example.com' } }),
        'utf8'
      );
      expect(h.service.syncGlobal(bob).success).toBe(true);
      expect(h.keychain.readCredential(h.paths.shadowKeychain(alice))).toBe(aliceUpdated);
    } finally {
      h.cleanup();
    }
  });

  test('removeAccount refuses to orphan running Claude Desktop and relinks or detaches before deleting when stopped', () => {
    let running = false;
    const h = buildHarness({ isAppRunning: () => running });
    try {
      const alice = 'alice@example.com';
      const bob = 'bob@example.com';
      const aliceBlob = makeCredentialBlob({ accessToken: 'oat01-alice' });
      const bobBlob = makeCredentialBlob({ accessToken: 'oat01-bob' });

      for (const [email, blob] of [
        [alice, aliceBlob],
        [bob, bobBlob],
      ] as const) {
        h.vault.registerAccount(email);
        h.shadow.ensure(email, true);
        h.keychain.writeCredential(h.paths.shadowKeychain(email), blob);
        h.backups.save(email, blob);
      }
      expect(h.service.syncGlobal(alice).success).toBe(true);
      expect(readlinkSync(h.paths.realClaudeDesktopDir)).toBe(h.paths.desktopProfileDir(alice));

      running = true;
      const blocked = h.service.removeAccount(alice);
      expect(blocked.success).toBe(false);
      expect(blocked.message).toContain('Claude Desktop is currently running');
      expect(existsSync(h.paths.accountDir(alice))).toBe(true);
      expect(existsSync(h.paths.realClaudeDesktopDir)).toBe(true);
      expect(h.vault.getGlobalAccount()).toBe(alice);

      running = false;
      const removedAlice = h.service.removeAccount(alice);
      expect(removedAlice.success).toBe(true);
      expect(existsSync(h.paths.accountDir(alice))).toBe(false);
      expect(readlinkSync(h.paths.realClaudeDesktopDir)).toBe(h.paths.desktopProfileDir(bob));

      const removedBob = h.service.removeAccount(bob);
      expect(removedBob.success).toBe(true);
      expect(lstatSync(h.paths.realClaudeDesktopDir, { throwIfNoEntry: false })).toBeUndefined();
    } finally {
      h.cleanup();
    }
  });
});
