import { afterEach, describe, expect, test } from 'bun:test';
import {
  chmodSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readlinkSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { join, resolve } from 'node:path';
import { ClaudepPaths } from '../../../src/domain/claudep/claudep-paths';
import { ClaudepDesktopProfile } from '../../../src/infrastructure/claudep/isolation/desktop-profile';
import {
  detectClaudeInstallMode,
  inspectClaudeInstallDrift,
  reconcileClaudeInstallStateFile,
  repairClaudeInstallDrift,
} from '../../../src/infrastructure/claudep/isolation/install-health';
import {
  buildHarness,
  makeCredentialBlob,
  runCli,
  type ClaudepHarness,
} from './claudep-cli-harness';

interface DoctorPayload {
  needsRepair: boolean;
  repairs: { email: string; action: string }[];
  installDrift: { staleStatePaths: string[] };
  accounts: { sandboxOnlyEntries: string[]; staleExcludedSymlinks: string[] }[];
}

function nonSecurityStrays(entries: readonly string[]): string[] {
  return entries.filter(
    (entry) =>
      entry !== 'Library/Preferences/search-list' &&
      entry !== 'Library/Preferences/default-keychain'
  );
}

function seedAccount(h: ClaudepHarness, email: string): string {
  const blob = makeCredentialBlob();
  h.vault.registerAccount(email);
  h.shadow.ensure(email, true);
  h.keychain.writeCredential(h.paths.shadowKeychain(email), blob);
  h.backups.save(email, blob);
  return blob;
}

const repoRoot = resolve(import.meta.dir, '../../..');
const fixtureParent = join(repoRoot, 'tests', '.fixtures');
const roots: string[] = [];

function makeRoot(): string {
  mkdirSync(fixtureParent, { recursive: true });
  const root = mkdtempSync(join(fixtureParent, 'claudep-install-desktop-'));
  roots.push(root);
  return root;
}

afterEach(() => {
  for (const root of roots.splice(0)) {
    rmSync(root, { recursive: true, force: true });
  }
});

describe('claudep install health & desktop isolation', () => {
  test('detects homebrew cask install and reconciles stale native installer metadata', () => {
    const root = makeRoot();
    const realHome = join(root, 'real-home');
    const paths = new ClaudepPaths(realHome);
    const caskBin = join(root, 'homebrew', 'Caskroom', 'claude-code', '2.1.334', 'claude');
    const brewBin = join(root, 'homebrew', 'bin', 'claude');
    mkdirSync(join(root, 'homebrew', 'Caskroom', 'claude-code', '2.1.334'), { recursive: true });
    mkdirSync(join(root, 'homebrew', 'bin'), { recursive: true });
    mkdirSync(realHome, { recursive: true });
    writeFileSync(caskBin, '#!/bin/sh\necho 2.1.334\n', { mode: 0o755 });
    chmodSync(caskBin, 0o755);
    symlinkSync(caskBin, brewBin);

    const detected = detectClaudeInstallMode({
      claudeBinary: brewBin,
      pathEnv: join(root, 'homebrew', 'bin'),
      realHome,
    });
    expect(detected.installMode).toBe('homebrew');
    expect(detected.nativeBinaryExists).toBe(false);

    const globalState = join(realHome, '.claude.json');
    const shadowState = join(paths.shadowHome('alice@example.com'), '.claude.json');
    mkdirSync(paths.shadowHome('alice@example.com'), { recursive: true });
    const nativeState = JSON.stringify({
      installMethod: 'native',
      autoUpdatesProtectedForNative: true,
      oauthAccount: { emailAddress: 'alice@example.com' },
    });
    writeFileSync(globalState, nativeState);
    writeFileSync(shadowState, nativeState);

    const before = inspectClaudeInstallDrift([globalState, shadowState], {
      claudeBinary: brewBin,
      realHome,
    });
    expect(before.staleStatePaths).toEqual([globalState, shadowState]);

    const repaired = repairClaudeInstallDrift([globalState, shadowState], {
      claudeBinary: brewBin,
      realHome,
    });
    expect(repaired.repairedPaths).toEqual([globalState, shadowState]);

    const parsedGlobal = JSON.parse(readFileSync(globalState, 'utf8')) as Record<string, unknown>;
    expect(parsedGlobal.installMethod).toBe('homebrew');
    expect(parsedGlobal.autoUpdatesProtectedForNative).toBeUndefined();

    const after = inspectClaudeInstallDrift([globalState, shadowState], {
      claudeBinary: brewBin,
      realHome,
    });
    expect(after.staleStatePaths).toEqual([]);
  });

  test('skips shim symlinks on PATH and preserves explicit non-native install method', () => {
    const root = makeRoot();
    const realHome = join(root, 'real-home');
    const shimDir = join(root, 'shims');
    const runner = join(shimDir, 'profile-shim-runner');
    const realBinDir = join(root, 'bin');
    const caskTarget = join(root, 'Caskroom', 'claude-code', 'claude');
    mkdirSync(shimDir, { recursive: true });
    mkdirSync(realBinDir, { recursive: true });
    mkdirSync(join(root, 'Caskroom', 'claude-code'), { recursive: true });
    mkdirSync(realHome, { recursive: true });

    writeFileSync(runner, '#!/bin/sh\nexit 0\n', { mode: 0o755 });
    chmodSync(runner, 0o755);
    symlinkSync('profile-shim-runner', join(shimDir, 'claude'));
    writeFileSync(caskTarget, '#!/bin/sh\nexit 0\n', { mode: 0o755 });
    chmodSync(caskTarget, 0o755);
    symlinkSync(caskTarget, join(realBinDir, 'claude'));

    const info = detectClaudeInstallMode({
      pathEnv: `${shimDir}:${realBinDir}`,
      realHome,
    });
    expect(info.installMode).toBe('homebrew');
    expect(info.binaryPath).toBe(join(realBinDir, 'claude'));

    const stateFile = join(realHome, '.claude.json');
    writeFileSync(stateFile, JSON.stringify({ installMethod: 'homebrew' }));
    expect(reconcileClaudeInstallStateFile(stateFile, info)).toBe(false);
  });

  test('adopts initial Claude Desktop dir even after prior use, shares config, and guards running app', () => {
    const root = makeRoot();
    const realHome = join(root, 'real-home');
    const paths = new ClaudepPaths(realHome);
    let running = false;
    const desktop = new ClaudepDesktopProfile(paths, { isAppRunning: () => running });

    mkdirSync(paths.realClaudeDesktopDir, { recursive: true });
    writeFileSync(join(paths.realClaudeDesktopDir, 'Cookies'), 'alice-session');
    writeFileSync(
      join(paths.realClaudeDesktopDir, 'claude_desktop_config.json'),
      JSON.stringify({ mcpServers: { demo: { command: 'echo' } } })
    );

    // Simulate `claudep use` before `claudep global` (only shared symlink exists in desktop dir)
    desktop.ensureAccountDesktopDir('alice@example.com');
    const firstSwitch = desktop.switchGlobalDesktop('alice@example.com', null);
    expect(firstSwitch.switched).toBe(true);
    expect(firstSwitch.adoptedInitialDir).toBe(true);
    expect(lstatSync(paths.realClaudeDesktopDir).isSymbolicLink()).toBe(true);
    expect(readlinkSync(paths.realClaudeDesktopDir)).toBe(
      paths.desktopProfileDir('alice@example.com')
    );
    expect(readFileSync(join(paths.realClaudeDesktopDir, 'Cookies'), 'utf8')).toBe('alice-session');
    expect(existsSync(paths.sharedDesktopConfigPath)).toBe(true);

    // Switch to Bob while stopped
    const secondSwitch = desktop.switchGlobalDesktop('bob@example.com', 'alice@example.com');
    const bobConfig = join(
      paths.desktopProfileDir('bob@example.com'),
      'claude_desktop_config.json'
    );
    expect(secondSwitch.switched).toBe(true);
    expect(readlinkSync(paths.realClaudeDesktopDir)).toBe(
      paths.desktopProfileDir('bob@example.com')
    );
    expect(lstatSync(bobConfig).isSymbolicLink()).toBe(true);
    expect(readlinkSync(bobConfig)).toBe(paths.sharedDesktopConfigPath);
    expect(existsSync(join(paths.realClaudeDesktopDir, 'Cookies'))).toBe(false);

    // Running Claude Desktop blocks unsafe symlink swap
    running = true;
    const blockedSwitch = desktop.switchGlobalDesktop('alice@example.com', 'bob@example.com');
    expect(blockedSwitch.switched).toBe(false);
    expect(blockedSwitch.skippedBecauseRunning).toBe(true);
    expect(readlinkSync(paths.realClaudeDesktopDir)).toBe(
      paths.desktopProfileDir('bob@example.com')
    );

    // Stopping Claude Desktop allows relink on removal
    running = false;
    expect(desktop.detachOrRelinkOnRemove('bob@example.com', 'alice@example.com')).toBe(true);
    expect(readlinkSync(paths.realClaudeDesktopDir)).toBe(
      paths.desktopProfileDir('alice@example.com')
    );
  });

  test('claudep doctor --repair fixes install drift and relinks mismatched desktop profile', async () => {
    const caskRoot = makeRoot();
    const caskTarget = join(caskRoot, 'Caskroom', 'claude-code', '2.1.334', 'claude');
    const brewBin = join(caskRoot, 'bin', 'claude');
    mkdirSync(join(caskRoot, 'Caskroom', 'claude-code', '2.1.334'), { recursive: true });
    mkdirSync(join(caskRoot, 'bin'), { recursive: true });
    writeFileSync(caskTarget, '#!/bin/sh\necho 2.1.334\n', { mode: 0o755 });
    chmodSync(caskTarget, 0o755);
    symlinkSync(caskTarget, brewBin);

    const h = buildHarness({ claudeBinary: brewBin });
    try {
      const email = 'alice@example.com';
      const blob = seedAccount(h, email);
      h.keychain.writeCredential(h.paths.realKeychain, blob);
      h.vault.setGlobalAccount(email);
      h.desktopProfile.switchGlobalDesktop(email, null);

      const globalState = join(h.paths.realHome, '.claude.json');
      writeFileSync(
        globalState,
        JSON.stringify({
          installMethod: 'native',
          autoUpdatesProtectedForNative: true,
          oauthAccount: { emailAddress: email },
        })
      );

      const inspectOut = await runCli(h.cli, ['doctor', '--json']);
      expect(inspectOut.exitCode).toBe(0);
      const beforeJson = JSON.parse(inspectOut.stdout) as DoctorPayload;
      expect(beforeJson.needsRepair).toBe(true);
      expect(beforeJson.installDrift.staleStatePaths).toContain(globalState);

      const repairOut = await runCli(h.cli, ['doctor', '--repair', '--json']);
      expect(repairOut.exitCode).toBe(0);
      const afterJson = JSON.parse(repairOut.stdout) as DoctorPayload;
      expect(afterJson.needsRepair).toBe(false);
      expect(afterJson.installDrift.staleStatePaths).toEqual([]);
    } finally {
      rmSync(h.rootDir, { recursive: true, force: true });
    }
  });

  test('adopts symlinked claude_desktop_config.json into shared config before relinking', () => {
    const root = makeRoot();
    const realHome = join(root, 'real-home');
    const paths = new ClaudepPaths(realHome);
    const desktop = new ClaudepDesktopProfile(paths, { isAppRunning: () => false });
    const externalConfig = join(root, 'external-mcp.json');
    const configPayload = JSON.stringify({ mcpServers: { ext: { command: 'node' } } });
    writeFileSync(externalConfig, configPayload, 'utf8');
    mkdirSync(paths.realClaudeDesktopDir, { recursive: true });
    symlinkSync(externalConfig, join(paths.realClaudeDesktopDir, 'claude_desktop_config.json'));

    const outcome = desktop.switchGlobalDesktop('alice@example.com', null);
    expect(outcome.switched).toBe(true);
    expect(readFileSync(paths.sharedDesktopConfigPath, 'utf8')).toBe(configPayload);
    expect(statSync(paths.sharedDesktopConfigPath).mode & 0o777).toBe(0o600);
    expect(readlinkSync(join(paths.realClaudeDesktopDir, 'claude_desktop_config.json'))).toBe(
      paths.sharedDesktopConfigPath
    );
    expect(readFileSync(externalConfig, 'utf8')).toBe(configPayload);

    const danglingProfile = paths.desktopProfileDir('bob@example.com');
    mkdirSync(danglingProfile, { recursive: true });
    symlinkSync(join(root, 'missing.json'), join(danglingProfile, 'claude_desktop_config.json'));
    desktop.ensureAccountDesktopDir('bob@example.com');
    expect(readlinkSync(join(danglingProfile, 'claude_desktop_config.json'))).toBe(
      paths.sharedDesktopConfigPath
    );
  });

  test('does not follow Library/Application Support symlink during stray scan and repairs it into isolated dir', async () => {
    const h = buildHarness();
    try {
      const email = 'alice@example.com';
      const realAppSupport = join(h.paths.realHome, 'Library', 'Application Support');
      mkdirSync(join(realAppSupport, 'Firefox'), { recursive: true });
      mkdirSync(join(realAppSupport, 'Xcode'), { recursive: true });
      mkdirSync(join(realAppSupport, 'Claude'), { recursive: true });
      writeFileSync(join(realAppSupport, 'Firefox', 'profiles.ini'), 'firefox-profile', 'utf8');
      writeFileSync(join(realAppSupport, 'Xcode', 'DerivedData'), 'xcode-data', 'utf8');
      writeFileSync(join(realAppSupport, 'Claude', 'Cookies'), 'desktop-cookie', 'utf8');
      seedAccount(h, email);

      const shadowAppSupport = join(h.paths.shadowHome(email), 'Library', 'Application Support');
      rmSync(shadowAppSupport, { recursive: true, force: true });
      symlinkSync(realAppSupport, shadowAppSupport);
      expect(nonSecurityStrays(h.shadow.strayEntries(email))).toEqual([]);
      expect(h.shadow.staleExcludedSymlinks(email)).toEqual(['Library/Application Support']);

      const beforeOut = await runCli(h.cli, ['doctor', '--json']);
      const beforeJson = JSON.parse(beforeOut.stdout) as DoctorPayload;
      expect(beforeOut.exitCode).toBe(0);
      expect(beforeJson.needsRepair).toBe(true);
      expect(nonSecurityStrays(beforeJson.accounts[0]?.sandboxOnlyEntries ?? [])).toEqual([]);
      expect(beforeJson.accounts[0]?.staleExcludedSymlinks).toEqual([
        'Library/Application Support',
      ]);
      expect(lstatSync(shadowAppSupport).isSymbolicLink()).toBe(true);

      const repairOut = await runCli(h.cli, ['doctor', '--repair', '--json']);
      const repairJson = JSON.parse(repairOut.stdout) as DoctorPayload;
      expect(repairOut.exitCode).toBe(0);
      expect(repairJson.needsRepair).toBe(false);
      expect(repairJson.repairs).toContainEqual({
        email,
        action: 'pruned stale excluded symlinks (Library/Application Support)',
      });
      expect(repairJson.accounts[0]?.staleExcludedSymlinks).toEqual([]);
      expect(nonSecurityStrays(repairJson.accounts[0]?.sandboxOnlyEntries ?? [])).toEqual([]);
      expect(lstatSync(shadowAppSupport).isSymbolicLink()).toBe(false);
      expect(lstatSync(shadowAppSupport).isDirectory()).toBe(true);
      expect(readlinkSync(join(shadowAppSupport, 'Firefox'))).toBe(join(realAppSupport, 'Firefox'));
      expect(readlinkSync(join(shadowAppSupport, 'Xcode'))).toBe(join(realAppSupport, 'Xcode'));
      expect(readlinkSync(join(shadowAppSupport, 'Claude'))).toBe(h.paths.desktopProfileDir(email));
      expect(h.shadow.staleExcludedSymlinks(email)).toEqual([]);
      expect(nonSecurityStrays(h.shadow.strayEntries(email))).toEqual([]);
      expect(readFileSync(join(realAppSupport, 'Firefox', 'profiles.ini'), 'utf8')).toBe(
        'firefox-profile'
      );
      expect(readFileSync(join(realAppSupport, 'Xcode', 'DerivedData'), 'utf8')).toBe('xcode-data');
      expect(readFileSync(join(realAppSupport, 'Claude', 'Cookies'), 'utf8')).toBe(
        'desktop-cookie'
      );
      const secondRepair = await runCli(h.cli, ['doctor', '--repair', '--json']);
      expect(secondRepair.exitCode).toBe(0);
      expect((JSON.parse(secondRepair.stdout) as DoctorPayload).repairs).toEqual([]);
    } finally {
      h.cleanup();
    }
  });

  test('detects Library excluded symlinks without traversing symlinked Library and repairs dangling symlinks', async () => {
    const h = buildHarness();
    try {
      const email = 'bob@example.com';
      const blob = seedAccount(h, email);

      const shadowLibrary = join(h.paths.shadowHome(email), 'Library');
      const shadowAppSupport = join(shadowLibrary, 'Application Support');
      const shadowKeychains = join(shadowLibrary, 'Keychains');
      rmSync(shadowAppSupport, { recursive: true, force: true });
      symlinkSync(join(h.rootDir, 'missing-app-support'), shadowAppSupport);
      rmSync(shadowKeychains, { recursive: true, force: true });
      symlinkSync(join(h.paths.realHome, 'Library', 'Keychains'), shadowKeychains);

      expect(h.shadow.staleExcludedSymlinks(email)).toEqual([
        'Library/Application Support',
        'Library/Keychains',
      ]);

      const repairOut = await runCli(h.cli, ['doctor', '--repair', '--json']);
      expect(repairOut.exitCode).toBe(0);
      expect(h.shadow.staleExcludedSymlinks(email)).toEqual([]);
      expect(lstatSync(shadowAppSupport).isDirectory()).toBe(true);
      expect(lstatSync(shadowKeychains).isDirectory()).toBe(true);
      expect(h.keychain.readCredential(h.paths.shadowKeychain(email))).toBe(blob);

      mkdirSync(join(h.paths.realHome, 'Library', 'Application Support', 'Firefox'), {
        recursive: true,
      });
      rmSync(shadowLibrary, { recursive: true, force: true });
      symlinkSync(join(h.paths.realHome, 'Library'), shadowLibrary);
      expect(h.shadow.strayEntries(email)).toEqual([]);
      expect(h.shadow.staleExcludedSymlinks(email)).toEqual(['Library']);

      const carolHome = h.paths.shadowHome('carol@example.com');
      h.shadow.buildFarm(carolHome);
      const carolAppSupport = join(carolHome, 'Library', 'Application Support');
      rmSync(carolAppSupport, { recursive: true, force: true });
      symlinkSync(join(h.paths.realHome, 'Library', 'Application Support'), carolAppSupport);
      expect(h.shadow.strayEntries('carol@example.com')).toEqual([]);
    } finally {
      h.cleanup();
    }
  });
});
