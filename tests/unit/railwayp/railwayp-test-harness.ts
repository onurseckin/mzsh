import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { Readable, Writable } from 'node:stream';
import { RailwaypCli, type RailwaypCliOptions } from '../../../src/cli/railwayp/railwayp-cli';
import { RailwaypPaths } from '../../../src/domain/railwayp/railwayp-paths';
import type {
  RailwayLinkedProject,
  RailwaypAccountRecord,
  RailwaypWorkspace,
} from '../../../src/domain/railwayp/railwayp-types';
import { RailwaypVault } from '../../../src/domain/railwayp/railwayp-vault';
import type { TtyMenuIo } from '../../../src/infrastructure/profile-switcher/tty-menu';
import { RailwaypBackups } from '../../../src/infrastructure/railwayp/railwayp-backups';
import { RailwaypCliAdapter } from '../../../src/infrastructure/railwayp/railwayp-cli-adapter';
import { RailwaypConfigStore } from '../../../src/infrastructure/railwayp/railwayp-config-store';
import { RailwaypProvisioning } from '../../../src/infrastructure/railwayp/railwayp-provisioning';
import { RailwaypRecovery } from '../../../src/infrastructure/railwayp/railwayp-recovery';
import { RailwaypService } from '../../../src/infrastructure/railwayp/railwayp-service';

export const FAKE_RAILWAY = join(import.meta.dir, '..', '..', 'fixtures', 'fake-railway.sh');

export const ALICE_EMAIL = 'alice@example.com';
export const ALICE_NAME = 'Alice Example';
export const ALICE_USER_ID = '00000000-0000-0000-0000-000000000001';
export const ALICE_WORKSPACES: readonly RailwaypWorkspace[] = [
  { id: '11111111-1111-1111-1111-111111111111', name: 'Personal Workspace' },
  { id: '22222222-2222-2222-2222-222222222222', name: 'Acme Workspace' },
];

export const BOB_EMAIL = 'bob@example.com';
export const BOB_NAME = 'Bob Example';
export const BOB_USER_ID = '00000000-0000-0000-0000-000000000002';
export const BOB_WORKSPACES: readonly RailwaypWorkspace[] = [
  { id: '33333333-3333-3333-3333-333333333333', name: 'Beta Workspace' },
  { id: '44444444-4444-4444-4444-444444444444', name: 'Gamma Workspace' },
];

export const SOLO_EMAIL = 'solo@example.com';
export const SOLO_NAME = 'Solo Example';
export const SOLO_USER_ID = '00000000-0000-0000-0000-000000000003';
export const SOLO_WORKSPACES: readonly RailwaypWorkspace[] = [
  { id: '55555555-5555-5555-5555-555555555555', name: 'Solo Workspace' },
];

export const FAKE_ACCESS_TOKEN = 'fake-oauth-access-token-1234567890abcdef';
export const FAKE_REFRESH_TOKEN = 'fake-oauth-refresh-token-1234567890abcdef';
export const FAKE_LEGACY_TOKEN = 'fake-legacy-user-token-1234567890abcdef';

const DEFAULT_USER_IDS: Readonly<Record<string, string>> = {
  [ALICE_EMAIL]: ALICE_USER_ID,
  [BOB_EMAIL]: BOB_USER_ID,
  [SOLO_EMAIL]: SOLO_USER_ID,
};

export interface MakeRailwayConfigOptions {
  readonly userId?: string | null;
  readonly token?: string | null;
  readonly accessToken?: string | null;
  readonly refreshToken?: string | null;
  readonly tokenExpiresAt?: number | null;
  readonly loggedOut?: boolean;
  readonly projects?: Readonly<Record<string, RailwayLinkedProject>>;
}

export function makeRailwayConfig(options: MakeRailwayConfigOptions = {}): Record<string, unknown> {
  const hasLegacy = options.token !== undefined && options.token !== null;
  const user =
    options.loggedOut === true
      ? { id: null, token: null, accessToken: null, refreshToken: null, tokenExpiresAt: null }
      : {
          id: options.userId !== undefined ? options.userId : ALICE_USER_ID,
          token: options.token !== undefined ? options.token : null,
          accessToken:
            options.accessToken !== undefined
              ? options.accessToken
              : hasLegacy
                ? null
                : FAKE_ACCESS_TOKEN,
          refreshToken:
            options.refreshToken !== undefined
              ? options.refreshToken
              : hasLegacy
                ? null
                : FAKE_REFRESH_TOKEN,
          tokenExpiresAt:
            options.tokenExpiresAt !== undefined
              ? options.tokenExpiresAt
              : hasLegacy
                ? null
                : Math.floor(Date.now() / 1000) + 3600,
        };

  return {
    activeSandbox: null,
    agentBootstrapDefaults: null,
    codeAgents: null,
    editor: null,
    linkedFunctions: null,
    projects: options.projects ?? {},
    sandboxTemplates: null,
    sandboxes: null,
    user,
  };
}

export function writeRailwayConfigFile(configPath: string, payload: Record<string, unknown>): void {
  mkdirSync(dirname(configPath), { recursive: true, mode: 0o700 });
  writeFileSync(configPath, `${JSON.stringify(payload, null, 2)}\n`, {
    encoding: 'utf8',
    mode: 0o600,
  });
}

export interface SeedAccountOptions {
  readonly email: string;
  readonly name?: string | null;
  readonly userId?: string | null;
  readonly workspaces?: readonly RailwaypWorkspace[];
  readonly defaultWorkspaceId?: string | null;
  readonly config?: MakeRailwayConfigOptions | null;
  readonly saveBackup?: boolean;
  readonly setGlobal?: boolean;
  readonly globalWorkspaceId?: string | null;
}

export interface BuildRailwaypHarnessOptions {
  readonly railwayBinary?: string;
  readonly fakeEnv?: Record<string, string | undefined>;
}

export interface CapturedRailwaypCliRun {
  readonly code: number;
  readonly stdout: string;
  readonly stderr: string;
  readonly json: <T = Record<string, unknown>>() => T;
}

export interface RailwaypHarness {
  readonly rootDir: string;
  readonly fakeHome: string;
  readonly vaultDir: string;
  readonly paths: RailwaypPaths;
  readonly vault: RailwaypVault;
  readonly configStore: RailwaypConfigStore;
  readonly backups: RailwaypBackups;
  readonly cliAdapter: RailwaypCliAdapter;
  readonly provisioning: RailwaypProvisioning;
  readonly recovery: RailwaypRecovery;
  readonly service: RailwaypService;
  readonly env: NodeJS.ProcessEnv;
  seedAccount(options: SeedAccountOptions): RailwaypAccountRecord;
  runCli(
    argv: readonly string[],
    options?: Omit<RailwaypCliOptions, 'writers'>
  ): Promise<CapturedRailwaypCliRun>;
  cleanup(): void;
}

export function buildIsolatedEnv(
  fakeHome: string,
  overrides: Record<string, string | undefined> = {}
): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {
    PATH: process.env.PATH ?? '/usr/bin:/bin',
    HOME: fakeHome,
    RAILWAY_NO_TELEMETRY: '1',
    RAILWAY_NO_AUTO_UPDATE: '1',
  };
  for (const [key, value] of Object.entries(overrides)) {
    if (value === undefined) {
      delete env[key];
    } else {
      env[key] = value;
    }
  }
  return env;
}

export function buildRailwaypHarness(options: BuildRailwaypHarnessOptions = {}): RailwaypHarness {
  const rootDir = mkdtempSync(join(tmpdir(), 'railwayp-test-'));
  const fakeHome = join(rootDir, 'home');
  const vaultDir = join(rootDir, 'vault');
  mkdirSync(join(fakeHome, '.ssh'), { recursive: true, mode: 0o700 });
  writeFileSync(join(fakeHome, '.ssh', 'known_hosts'), 'example.com ssh-ed25519 AAAA\n', {
    encoding: 'utf8',
    mode: 0o600,
  });
  mkdirSync(vaultDir, { recursive: true, mode: 0o700 });

  const railwayBinary = options.railwayBinary ?? FAKE_RAILWAY;
  const env = buildIsolatedEnv(fakeHome, options.fakeEnv);
  const paths = new RailwaypPaths(fakeHome, vaultDir);
  const vault = new RailwaypVault(paths);
  const configStore = new RailwaypConfigStore(paths);
  const backups = new RailwaypBackups(paths, configStore);
  const cliAdapter = new RailwaypCliAdapter({ railwayBinary, ttyPath: null, env });
  const provisioning = new RailwaypProvisioning({
    paths,
    vault,
    configStore,
    backups,
    cliAdapter,
    railwayBinary,
    ttyPath: null,
    env,
  });
  const recovery = new RailwaypRecovery(paths, vault, configStore, backups);
  const service = new RailwaypService({
    paths,
    vault,
    configStore,
    backups,
    cliAdapter,
    provisioning,
    recovery,
    railwayBinary,
    ttyPath: null,
    env,
  });

  const seedAccount = (seed: SeedAccountOptions): RailwaypAccountRecord => {
    const userId = seed.userId !== undefined ? seed.userId : (DEFAULT_USER_IDS[seed.email] ?? null);
    const record = vault.upsertAccount({
      email: seed.email,
      name: seed.name !== undefined ? seed.name : null,
      userId,
      workspaces: seed.workspaces ?? ALICE_WORKSPACES,
      defaultWorkspaceId: seed.defaultWorkspaceId,
      syncedAt: '2026-01-15T12:00:00.000Z',
    });
    configStore.ensureShadowHome(record.slug);
    if (seed.config !== null) {
      configStore.writeConfigAtomic(
        paths.accountConfigFile(record.slug),
        makeRailwayConfig({ userId: record.userId, ...seed.config })
      );
    }
    if (seed.saveBackup !== false && seed.config !== null) {
      backups.backupAccountConfig(record.slug);
    }
    if (seed.setGlobal === true) {
      const initial = backups.backupInitialGlobalRailway();
      configStore.activateGlobalAccount(record.slug, {
        backupDir: initial.backupPath,
        alreadyBackedUp: initial.backedUp,
      });
      vault.setGlobal(
        record.slug,
        seed.globalWorkspaceId !== undefined ? seed.globalWorkspaceId : record.defaultWorkspaceId
      );
    }
    return vault.getAccount(record.slug) ?? record;
  };

  const runCli = async (
    argv: readonly string[],
    cliOptions: Omit<RailwaypCliOptions, 'writers'> = {}
  ): Promise<CapturedRailwaypCliRun> => {
    const outLines: string[] = [];
    const errLines: string[] = [];
    const cli = new RailwaypCli(service, {
      env: cliOptions.env ?? env,
      cwd: cliOptions.cwd ?? rootDir,
      presentOptions: cliOptions.presentOptions,
      writers: {
        stdout: (line) => outLines.push(line),
        stderr: (line) => errLines.push(line),
      },
    });
    const code = await cli.run(argv);
    const stdout = outLines.join('\n');
    return {
      code,
      stdout,
      stderr: errLines.join('\n'),
      json: <T = Record<string, unknown>>(): T => JSON.parse(stdout) as T,
    };
  };

  return {
    rootDir,
    fakeHome,
    vaultDir,
    paths,
    vault,
    configStore,
    backups,
    cliAdapter,
    provisioning,
    recovery,
    service,
    env,
    seedAccount,
    runCli,
    cleanup: () => rmSync(rootDir, { recursive: true, force: true }),
  };
}

const ANSI_PATTERN = new RegExp(`${String.fromCharCode(27)}\\[[0-9;?]*[A-Za-z]`, 'g');

export function stripAnsi(value: string): string {
  return value.replace(ANSI_PATTERN, '');
}

export function tick(ms = 8): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export class FakeTtyInput extends Readable {
  public isTTY = true;
  public rawMode = false;

  override _read(): void {}

  public setRawMode(mode: boolean): this {
    this.rawMode = mode;
    return this;
  }

  public async press(key: string): Promise<void> {
    this.push(Buffer.from(key));
    await tick();
  }
}

export class FakeTtyOutput extends Writable {
  public isTTY = true;
  public columns = 120;
  public rows = 30;
  public frames: string[] = [];

  override _write(chunk: unknown, _encoding: BufferEncoding, callback: () => void): void {
    this.frames.push(String(chunk));
    callback();
  }

  public screen(): string {
    const joined = this.frames.join('');
    const lastClear = joined.lastIndexOf('\x1b[2J');
    return stripAnsi(lastClear === -1 ? joined : joined.slice(lastClear));
  }
}

export interface FakeRailwaypTuiIo extends TtyMenuIo {
  readonly input: FakeTtyInput;
  readonly output: FakeTtyOutput;
  closeCalls: number;
}

export function createFakeTtyIo(): FakeRailwaypTuiIo {
  const io: FakeRailwaypTuiIo = {
    input: new FakeTtyInput(),
    output: new FakeTtyOutput(),
    closeCalls: 0,
    close: () => {
      io.closeCalls += 1;
    },
  };
  return io;
}

export function trackPromise<T>(promise: Promise<T>): {
  readonly settled: () => boolean;
  readonly value: () => Promise<T>;
} {
  let done = false;
  const tracked = promise.then((value) => {
    done = true;
    return value;
  });
  return { settled: () => done, value: () => tracked };
}
