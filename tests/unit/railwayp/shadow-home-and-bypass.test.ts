import { afterEach, describe, expect, test } from 'bun:test';
import {
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  readlinkSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import {
  ALICE_EMAIL,
  ALICE_NAME,
  ALICE_USER_ID,
  ALICE_WORKSPACES,
  buildRailwaypHarness,
  makeRailwayConfig,
  writeRailwayConfigFile,
  type RailwaypHarness,
} from './railwayp-test-harness';

describe('railwayp shadow home Library linking, excluded symlink pruning, and shim bypass', () => {
  const harnesses: RailwaypHarness[] = [];

  const trackHarness = (harness: RailwaypHarness): RailwaypHarness => {
    harnesses.push(harness);
    return harness;
  };

  afterEach(() => {
    while (harnesses.length > 0) {
      harnesses.pop()?.cleanup();
    }
  });

  test('symlinks Library into shadow home while excluding vault dirs and pruning stale excluded symlinks', () => {
    const harness = trackHarness(buildRailwaypHarness());
    const realLibrary = join(harness.fakeHome, 'Library');
    mkdirSync(join(realLibrary, 'Keychains'), { recursive: true, mode: 0o700 });
    mkdirSync(join(harness.fakeHome, '.agyp'), { recursive: true, mode: 0o700 });
    mkdirSync(join(harness.fakeHome, '.claudep'), { recursive: true, mode: 0o700 });
    mkdirSync(join(harness.fakeHome, '.railwayp'), { recursive: true, mode: 0o700 });

    const alice = harness.seedAccount({
      email: ALICE_EMAIL,
      workspaces: ALICE_WORKSPACES,
      defaultWorkspaceId: ALICE_WORKSPACES[0]!.id,
    });
    const shadowHome = harness.paths.shadowHomeDir(alice.slug);

    const libraryLink = join(shadowHome, 'Library');
    expect(lstatSync(libraryLink).isSymbolicLink()).toBe(true);
    expect(readlinkSync(libraryLink)).toBe(realLibrary);
    expect(existsSync(join(shadowHome, '.agyp'))).toBe(false);
    expect(existsSync(join(shadowHome, '.claudep'))).toBe(false);
    expect(existsSync(join(shadowHome, '.railwayp'))).toBe(false);

    symlinkSync(join(harness.fakeHome, '.agyp'), join(shadowHome, '.agyp'));
    symlinkSync(join(harness.fakeHome, '.claudep'), join(shadowHome, '.claudep'));
    symlinkSync(join(harness.fakeHome, '.railwayp'), join(shadowHome, '.railwayp'));

    harness.configStore.buildShadowHomeAt(shadowHome);

    expect(lstatSync(join(shadowHome, '.agyp'), { throwIfNoEntry: false })).toBeUndefined();
    expect(lstatSync(join(shadowHome, '.claudep'), { throwIfNoEntry: false })).toBeUndefined();
    expect(lstatSync(join(shadowHome, '.railwayp'), { throwIfNoEntry: false })).toBeUndefined();
    expect(lstatSync(libraryLink).isSymbolicLink()).toBe(true);
    expect(readlinkSync(libraryLink)).toBe(realLibrary);
  });

  test('pruning excluded symlinks never deletes a real file or directory inside shadow home', () => {
    const harness = trackHarness(buildRailwaypHarness());
    const alice = harness.seedAccount({
      email: ALICE_EMAIL,
      workspaces: ALICE_WORKSPACES,
    });
    const shadowHome = harness.paths.shadowHomeDir(alice.slug);
    const realDirInShadow = join(shadowHome, '.claudep');
    mkdirSync(realDirInShadow, { recursive: true, mode: 0o700 });
    writeFileSync(join(realDirInShadow, 'keep.txt'), 'keep', 'utf8');

    harness.configStore.buildShadowHomeAt(shadowHome);

    expect(lstatSync(realDirInShadow).isDirectory()).toBe(true);
    expect(lstatSync(realDirInShadow).isSymbolicLink()).toBe(false);
    expect(readFileSync(join(realDirInShadow, 'keep.txt'), 'utf8')).toBe('keep');
  });

  test('doctor detects and doctor --repair fixes missing or drifted Library symlinks and stale excluded symlinks', () => {
    const harness = trackHarness(buildRailwaypHarness());
    const realLibrary = join(harness.fakeHome, 'Library');
    mkdirSync(realLibrary, { recursive: true, mode: 0o700 });
    mkdirSync(join(harness.fakeHome, '.agyp'), { recursive: true, mode: 0o700 });
    mkdirSync(join(harness.fakeHome, '.claudep'), { recursive: true, mode: 0o700 });

    const alice = harness.seedAccount({
      email: ALICE_EMAIL,
      workspaces: ALICE_WORKSPACES,
      setGlobal: true,
    });
    const shadowHome = harness.paths.shadowHomeDir(alice.slug);

    rmSync(join(shadowHome, 'Library'), { force: true });
    symlinkSync(join(harness.fakeHome, '.agyp'), join(shadowHome, '.agyp'));
    symlinkSync(join(harness.fakeHome, '.claudep'), join(shadowHome, '.claudep'));

    const before = harness.service.inspect();
    const issueCodes = before.issues.map((issue) => issue.code);
    expect(issueCodes).toContain('shadow_home_library_missing');
    expect(issueCodes).toContain('shadow_home_excluded_symlink');
    expect(before.issues.every((issue) => issue.repairable)).toBe(true);

    const after = harness.service.repair();
    expect(after.ok).toBe(true);
    expect(after.issues).toEqual([]);
    expect(after.repairs.some((step) => step.includes('Linked Library into shadow home'))).toBe(
      true
    );
    expect(after.repairs.some((step) => step.includes('Pruned stale excluded symlinks'))).toBe(
      true
    );
    expect(readlinkSync(join(shadowHome, 'Library'))).toBe(realLibrary);
    expect(lstatSync(join(shadowHome, '.agyp'), { throwIfNoEntry: false })).toBeUndefined();
    expect(lstatSync(join(shadowHome, '.claudep'), { throwIfNoEntry: false })).toBeUndefined();

    const wrongLibrary = join(harness.rootDir, 'wrong-library');
    mkdirSync(wrongLibrary, { recursive: true, mode: 0o700 });
    rmSync(join(shadowHome, 'Library'), { force: true });
    symlinkSync(wrongLibrary, join(shadowHome, 'Library'));

    expect(
      harness.service.inspect().issues.some((issue) => issue.code === 'shadow_home_library_missing')
    ).toBe(true);
    const repointed = harness.service.repair();
    expect(repointed.issues).toEqual([]);
    expect(readlinkSync(join(shadowHome, 'Library'))).toBe(realLibrary);
  });

  test('passes RAILWAYP_SHIM_BYPASS=1 in buildProbeEnv, whoami, and loginInteractive', async () => {
    const logHarness = trackHarness(buildRailwaypHarness());
    const logFile = join(logHarness.rootDir, 'railway-bypass.log');
    const harness = trackHarness(
      buildRailwaypHarness({
        fakeEnv: {
          FAKE_RAILWAY_LOG: logFile,
          FAKE_RAILWAY_NAME: ALICE_NAME,
          FAKE_RAILWAY_EMAIL: ALICE_EMAIL,
          FAKE_RAILWAY_USER_ID: ALICE_USER_ID,
          FAKE_RAILWAY_WORKSPACES_JSON: JSON.stringify(ALICE_WORKSPACES),
        },
      })
    );

    const probeEnv = harness.cliAdapter.buildProbeEnv(harness.fakeHome);
    expect(probeEnv.RAILWAYP_SHIM_BYPASS).toBe('1');
    expect(probeEnv.HOME).toBe(harness.fakeHome);

    writeRailwayConfigFile(harness.paths.globalConfigFile, makeRailwayConfig());
    const whoamiResult = await harness.cliAdapter.whoami(harness.fakeHome);
    expect(whoamiResult.ok).toBe(true);

    const loginResult = await harness.service.login({ browserless: true });
    expect(loginResult.ok).toBe(true);

    const logLines = readFileSync(logFile, 'utf8').trim().split('\n');
    expect(logLines.length).toBeGreaterThanOrEqual(3);
    expect(logLines.some((line) => line.includes('|ARGS=[whoami] [--json]'))).toBe(true);
    expect(logLines.some((line) => line.includes('|ARGS=[login] [--browserless]'))).toBe(true);
    for (const line of logLines) {
      expect(line).toContain('|RAILWAYP_SHIM_BYPASS=1|');
    }
  });
});
