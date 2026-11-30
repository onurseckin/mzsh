import { afterEach, describe, expect, test } from 'bun:test';
import {
  chmodSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import {
  ALICE_EMAIL,
  ALICE_NAME,
  ALICE_USER_ID,
  ALICE_WORKSPACES,
  BOB_EMAIL,
  BOB_NAME,
  BOB_USER_ID,
  BOB_WORKSPACES,
  makeRailwayConfig,
  writeRailwayConfigFile,
} from '../../unit/railwayp/railwayp-test-harness';

const REPOSITORY_ROOT = resolve(import.meta.dir, '../../..');
const ZSH_INIT = join(REPOSITORY_ROOT, 'portable', 'zsh', 'init.zsh');
const RAILWAYP_BIN_TS = join(REPOSITORY_ROOT, 'bin', 'railwayp.ts');
const FAKE_RAILWAY = join(REPOSITORY_ROOT, 'tests', 'fixtures', 'fake-railway.sh');
const ZSH_PATH = Bun.which('zsh');

if (ZSH_PATH === null) {
  throw new Error('railwayp integration tests require zsh');
}

interface IntegrationSandbox {
  readonly rootDir: string;
  readonly fakeHome: string;
  readonly binDir: string;
  readonly logFile: string;
  runZsh(
    scriptLines: readonly string[],
    extraEnv?: Record<string, string | undefined>
  ): {
    readonly exitCode: number;
    readonly stdout: string;
    readonly stderr: string;
  };
  cleanup(): void;
}

function createIntegrationSandbox(): IntegrationSandbox {
  const rootDir = mkdtempSync(join(tmpdir(), 'railwayp-e2e-'));
  const fakeHome = join(rootDir, 'home');
  const binDir = join(rootDir, 'bin');
  const logFile = join(rootDir, 'fake-railway.log');

  mkdirSync(join(fakeHome, '.ssh'), { recursive: true, mode: 0o700 });
  writeFileSync(join(fakeHome, '.ssh', 'known_hosts'), 'example.com ssh-ed25519 AAAA\n', {
    encoding: 'utf8',
    mode: 0o600,
  });
  mkdirSync(binDir, { recursive: true, mode: 0o700 });

  symlinkSync(FAKE_RAILWAY, join(binDir, 'railway'));
  const railwaypWrapper = join(binDir, 'railwayp');
  writeFileSync(
    railwaypWrapper,
    `#!/bin/sh\nexec "${process.execPath}" "${RAILWAYP_BIN_TS}" "$@"\n`,
    { encoding: 'utf8', mode: 0o755 }
  );
  chmodSync(railwaypWrapper, 0o755);

  const bunDir = dirname(process.execPath);

  const runZsh = (
    scriptLines: readonly string[],
    extraEnv: Record<string, string | undefined> = {}
  ): { readonly exitCode: number; readonly stdout: string; readonly stderr: string } => {
    const script = [
      'function compinit() { return 0 }',
      'source "$MZSH_INIT" || exit 1',
      ...scriptLines,
    ].join('\n');

    const env: Record<string, string | undefined> = {
      PATH: `${binDir}:${bunDir}:/usr/bin:/bin`,
      HOME: fakeHome,
      USER: 'railwayp-test-user',
      MZSH_INIT: ZSH_INIT,
      MZSH_OH_MY_ZSH_ROOT: '',
      MZSH_DOCKER_COMPLETION_DIR: '',
      MZSH_PRIVATE_ZSH: join(rootDir, 'missing-private.zsh'),
      BUN_INSTALL: '',
      NVM_DIR: '',
      CARGO_HOME: join(rootDir, 'missing-cargo'),
      ANDROID_HOME: '',
      ANDROID_SDK_ROOT: '',
      RAILWAYP_NO_TUI: '1',
      RAILWAY_NO_TELEMETRY: '1',
      RAILWAY_NO_AUTO_UPDATE: '1',
      FAKE_RAILWAY_LOG: logFile,
      ...extraEnv,
    };

    const result = Bun.spawnSync([ZSH_PATH, '-dfic', script], {
      cwd: rootDir,
      env,
      stdout: 'pipe',
      stderr: 'pipe',
    });

    return {
      exitCode: result.exitCode,
      stdout: new TextDecoder().decode(result.stdout),
      stderr: new TextDecoder().decode(result.stderr),
    };
  };

  return {
    rootDir,
    fakeHome,
    binDir,
    logFile,
    runZsh,
    cleanup: () => {
      rmSync(rootDir, { recursive: true, force: true });
    },
  };
}

describe('railwayp end-to-end integration with bin/railwayp.ts and interactive Zsh', () => {
  const sandboxes: IntegrationSandbox[] = [];

  const makeSandbox = (): IntegrationSandbox => {
    const sandbox = createIntegrationSandbox();
    sandboxes.push(sandbox);
    return sandbox;
  };

  afterEach(() => {
    while (sandboxes.length > 0) {
      sandboxes.pop()?.cleanup();
    }
  });

  test('imports alice, logs in bob without signing alice out, switches accounts and workspaces across shell and global, and injects --workspace only on safe commands', () => {
    const sandbox = makeSandbox();
    const globalRailwayDir = join(sandbox.fakeHome, '.railway');
    writeRailwayConfigFile(
      join(globalRailwayDir, 'config.json'),
      makeRailwayConfig({
        userId: ALICE_USER_ID,
        accessToken: 'fake-alice-oauth-access-001',
        refreshToken: 'fake-alice-oauth-refresh-001',
      })
    );

    const aliceWorkspacesJson = JSON.stringify(ALICE_WORKSPACES);
    const bobWorkspacesJson = JSON.stringify(BOB_WORKSPACES);

    const run = sandbox.runZsh([
      `FAKE_RAILWAY_NAME='${ALICE_NAME}' FAKE_RAILWAY_EMAIL='${ALICE_EMAIL}' FAKE_RAILWAY_USER_ID='${ALICE_USER_ID}' FAKE_RAILWAY_WORKSPACES_JSON='${aliceWorkspacesJson}' railwayp import -w personal || exit 1`,
      'print -r -- "AFTER_IMPORT=$RAILWAYP_ACCOUNT|$RAILWAYP_WORKSPACE_ID"',
      `FAKE_RAILWAY_NAME='${BOB_NAME}' FAKE_RAILWAY_EMAIL='${BOB_EMAIL}' FAKE_RAILWAY_USER_ID='${BOB_USER_ID}' FAKE_RAILWAY_WORKSPACES_JSON='${bobWorkspacesJson}' FAKE_RAILWAY_ACCESS_TOKEN='fake-bob-oauth-access-002' railwayp login -w gamma || exit 1`,
      'print -r -- "AFTER_LOGIN=$RAILWAYP_ACCOUNT|$RAILWAYP_WORKSPACE_ID"',
      'railwayp ws beta || exit 1',
      'print -r -- "AFTER_WS=$RAILWAYP_ACCOUNT|$RAILWAYP_WORKSPACE|$RAILWAYP_WORKSPACE_ID"',
      'railway init || exit 1',
      'railway link || exit 1',
      'railway project link || exit 1',
      'railway usage || exit 1',
      'railway templates list || exit 1',
      'railway up --new || exit 1',
      'railway whoami --json > /dev/null || exit 1',
      'FAKE_RAILWAY_LINKED=1 railway status --json > /dev/null || exit 1',
      'railway list --json > /dev/null || exit 1',
      'railway ssh keys list > /dev/null || exit 1',
      'railway up > /dev/null || exit 1',
      'railwayp clear || exit 1',
      'print -r -- "AFTER_CLEAR=${RAILWAYP_ACCOUNT:-unset}|${RAILWAYP_HOME:-unset}|${RAILWAYP_WORKSPACE_ID:-unset}"',
      'railway init || exit 1',
      'print -r -- "LIST_JSON_START"',
      'railwayp list --json || exit 1',
      'print -r -- "LIST_JSON_END"',
    ]);

    expect(run.exitCode).toBe(0);
    expect(run.stdout).toContain(`AFTER_IMPORT=${ALICE_EMAIL}|${ALICE_WORKSPACES[0]!.id}\n`);
    expect(run.stdout).toContain(`AFTER_LOGIN=${BOB_EMAIL}|${BOB_WORKSPACES[1]!.id}\n`);
    expect(run.stdout).toContain(
      `AFTER_WS=${BOB_EMAIL}|${BOB_WORKSPACES[0]!.name}|${BOB_WORKSPACES[0]!.id}\n`
    );
    expect(run.stdout).toContain('AFTER_CLEAR=unset|unset|unset\n');

    const listMatch = run.stdout.match(/LIST_JSON_START\n([\s\S]*?)\nLIST_JSON_END/);
    expect(listMatch).not.toBeNull();
    const listPayload = JSON.parse(listMatch![1]!) as {
      ok: boolean;
      globalAccount: string;
      accounts: Array<{ email: string; auth: { authenticated: boolean } }>;
    };
    expect(listPayload.ok).toBe(true);
    expect(listPayload.globalAccount).toBe(ALICE_EMAIL);
    expect(listPayload.accounts).toHaveLength(2);
    expect(listPayload.accounts.every((entry) => entry.auth.authenticated)).toBe(true);

    const vaultDir = join(sandbox.fakeHome, '.railwayp');
    expect(existsSync(join(vaultDir, 'backups', 'initial-global-railway', 'config.json'))).toBe(
      true
    );
    expect(lstatSync(globalRailwayDir).isSymbolicLink()).toBe(true);

    const bobShadowHome = join(vaultDir, 'accounts', 'bob-example-com', 'home');
    const bobRailwayDir = join(bobShadowHome, '.railway');
    expect(readdirSync(bobRailwayDir).filter((file) => file.endsWith('.json'))).toEqual([
      'config.json',
    ]);

    const logLines = readFileSync(sandbox.logFile, 'utf8').trim().split('\n');
    const bobInitLog = logLines.find(
      (line) => line.startsWith(`HOME=${bobShadowHome}|`) && line.includes('|ARGS=[init]')
    );
    expect(bobInitLog).toContain(`|ARGS=[init] [--workspace] [${BOB_WORKSPACES[0]!.id}]`);

    const bobExpectedInjected = [
      `[init] [--workspace] [${BOB_WORKSPACES[0]!.id}]`,
      `[link] [--workspace] [${BOB_WORKSPACES[0]!.id}]`,
      `[project] [link] [--workspace] [${BOB_WORKSPACES[0]!.id}]`,
      `[usage] [--workspace] [${BOB_WORKSPACES[0]!.id}]`,
      `[templates] [list] [--workspace] [${BOB_WORKSPACES[0]!.id}]`,
      `[up] [--new] [--workspace] [${BOB_WORKSPACES[0]!.id}]`,
    ];
    const bobExpectedUnmodified = [
      '[whoami] [--json]',
      '[status] [--json]',
      '[list] [--json]',
      '[ssh] [keys] [list]',
      '[up]',
    ];
    const bobArgs = logLines
      .filter((line) => line.startsWith(`HOME=${bobShadowHome}|`))
      .map((line) => line.split('|ARGS=')[1] ?? '');

    for (const expected of [...bobExpectedInjected, ...bobExpectedUnmodified]) {
      expect(bobArgs).toContain(expected);
    }

    const globalInitLog = logLines.find(
      (line) => line.startsWith(`HOME=${sandbox.fakeHome}|`) && line.includes('|ARGS=[init]')
    );
    expect(globalInitLog).toContain(`|ARGS=[init] [--workspace] [${ALICE_WORKSPACES[0]!.id}]`);
  });

  test('preserves ~/.railway directory symlink across atomic login/logout and recovers wiped config via doctor --repair', () => {
    const sandbox = makeSandbox();
    const globalRailwayDir = join(sandbox.fakeHome, '.railway');
    writeRailwayConfigFile(
      join(globalRailwayDir, 'config.json'),
      makeRailwayConfig({
        userId: ALICE_USER_ID,
        accessToken: 'fake-alice-initial-access-100',
        refreshToken: 'fake-alice-initial-refresh-100',
      })
    );

    const aliceWorkspacesJson = JSON.stringify(ALICE_WORKSPACES);

    const run = sandbox.runZsh([
      `FAKE_RAILWAY_NAME='${ALICE_NAME}' FAKE_RAILWAY_EMAIL='${ALICE_EMAIL}' FAKE_RAILWAY_USER_ID='${ALICE_USER_ID}' FAKE_RAILWAY_WORKSPACES_JSON='${aliceWorkspacesJson}' railwayp import -w acme || exit 1`,
      'railwayp clear || exit 1',
      `FAKE_RAILWAY_NAME='${ALICE_NAME}' FAKE_RAILWAY_EMAIL='${ALICE_EMAIL}' FAKE_RAILWAY_ACCESS_TOKEN='fake-alice-refreshed-200' railway login || exit 1`,
      'railway logout || exit 1',
      'print -r -- "DOCTOR_BEFORE_START"',
      'railwayp doctor --json || exit 1',
      'print -r -- "DOCTOR_BEFORE_END"',
      'print -r -- "DOCTOR_REPAIR_START"',
      'railwayp doctor --repair --json || exit 1',
      'print -r -- "DOCTOR_REPAIR_END"',
      `FAKE_RAILWAY_NAME='${ALICE_NAME}' FAKE_RAILWAY_EMAIL='${ALICE_EMAIL}' FAKE_RAILWAY_WORKSPACES_JSON='${aliceWorkspacesJson}' railway whoami --json || exit 1`,
    ]);

    expect(run.exitCode).toBe(0);
    expect(lstatSync(globalRailwayDir).isSymbolicLink()).toBe(true);
    const aliceConfigPath = join(
      sandbox.fakeHome,
      '.railwayp',
      'accounts',
      'alice-example-com',
      'home',
      '.railway',
      'config.json'
    );
    expect(lstatSync(aliceConfigPath).isSymbolicLink()).toBe(false);
    expect(statSync(aliceConfigPath).mode & 0o777).toBe(0o600);

    const beforeMatch = run.stdout.match(/DOCTOR_BEFORE_START\n([\s\S]*?)\nDOCTOR_BEFORE_END/);
    expect(beforeMatch).not.toBeNull();
    const beforeDoctor = JSON.parse(beforeMatch![1]!) as {
      healthy: boolean;
      needsRepair: boolean;
      issues: Array<{ code: string }>;
    };
    expect(beforeDoctor.healthy).toBe(false);
    expect(beforeDoctor.needsRepair).toBe(true);
    expect(
      beforeDoctor.issues.some((issue) => issue.code === 'config_unauthenticated_recoverable')
    ).toBe(true);

    const repairMatch = run.stdout.match(/DOCTOR_REPAIR_START\n([\s\S]*?)\nDOCTOR_REPAIR_END/);
    expect(repairMatch).not.toBeNull();
    const repairedDoctor = JSON.parse(repairMatch![1]!) as {
      healthy: boolean;
      globalSymlinkHealthy: boolean;
      repairs: string[];
    };
    expect(repairedDoctor.healthy).toBe(true);
    expect(repairedDoctor.globalSymlinkHealthy).toBe(true);
    expect(
      repairedDoctor.repairs.some((step) => step.includes('Restored authenticated config.json'))
    ).toBe(true);
    expect(run.stdout).toContain(`"email":"${ALICE_EMAIL}"`);
  });
});
