import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ClaudepCli } from '../../../src/cli/claudep/claudep-cli';
import { ClaudepPaths } from '../../../src/domain/claudep/claudep-paths';
import type { LiveSession, QuotaSnapshot } from '../../../src/domain/claudep/claudep-types';
import { ClaudepVault } from '../../../src/domain/claudep/claudep-vault';
import { ClaudepBackups } from '../../../src/infrastructure/claudep/claudep-backups';
import {
  ClaudepKeychain,
  type ClaudeOAuthRecord,
} from '../../../src/infrastructure/claudep/claudep-keychain';
import { ClaudepProvisioning } from '../../../src/infrastructure/claudep/claudep-provisioning';
import {
  ClaudepQuotaProbe,
  type ClaudepQuotaProbeOptions,
  type ExtractedDesktopSession,
} from '../../../src/infrastructure/claudep/claudep-quota-probe';
import { ClaudepQuotaService } from '../../../src/infrastructure/claudep/claudep-quota-service';
import { ClaudepRecovery } from '../../../src/infrastructure/claudep/claudep-recovery';
import { ClaudepService } from '../../../src/infrastructure/claudep/claudep-service';
import { ClaudepShadowHome } from '../../../src/infrastructure/claudep/claudep-shadow-home';
import { ClaudepDesktopProfile } from '../../../src/infrastructure/claudep/isolation/desktop-profile';

export const FAKE_SECURITY = join(import.meta.dir, '..', '..', 'fixtures', 'fake-security.sh');
export const FAKE_CLAUDE = join(import.meta.dir, '..', '..', 'fixtures', 'fake-claude-sign-in.sh');

export function makeCredentialBlob(overrides: Partial<ClaudeOAuthRecord> = {}): string {
  return JSON.stringify({
    claudeAiOauth: {
      accessToken: overrides.accessToken ?? 'oat01-valid-access-token',
      refreshToken: overrides.refreshToken ?? 'ort01-valid-refresh-token',
      expiresAt: overrides.expiresAt ?? Date.now() + 3600_000,
      scopes: overrides.scopes ?? ['user:inference', 'user:profile'],
      subscriptionType: overrides.subscriptionType ?? 'max',
      rateLimitTier: overrides.rateLimitTier ?? 'default_claude_max_20x',
    },
  });
}

export function snapshotFor(
  email: string,
  fiveHourRemaining: number,
  sevenDayRemaining: number = fiveHourRemaining,
  source: QuotaSnapshot['source'] = 'live_api'
): QuotaSnapshot {
  const remainingPercentage = Math.min(fiveHourRemaining, sevenDayRemaining);
  return {
    email,
    planName: 'max 20x',
    remainingPercentage,
    resetTime: '2026-11-06T08:00:00Z',
    fiveHour: {
      remainingPercentage: fiveHourRemaining,
      utilizationPercentage: 100 - fiveHourRemaining,
      resetTime: '2026-11-06T08:00:00Z',
    },
    sevenDay: {
      remainingPercentage: sevenDayRemaining,
      utilizationPercentage: 100 - sevenDayRemaining,
      resetTime: '2026-11-10T08:00:00Z',
    },
    extraUsage: null,
    capturedAt: '2026-11-06T03:00:00Z',
    source,
  };
}

const defaultFakeFetch: typeof fetch = async () => new Response('not stubbed', { status: 500 });

export class StubProbe extends ClaudepQuotaProbe {
  public sessions: LiveSession[] = [];
  public snapshots = new Map<string, QuotaSnapshot>();
  public desktopSession: ExtractedDesktopSession | null = null;
  public profileEmails = new Map<string, string>();
  public refreshedBlobs = new Map<string, string>();
  private readonly hasCustomFetch: boolean;
  private readonly hasCustomPs: boolean;

  constructor(options: ClaudepQuotaProbeOptions = {}) {
    super({
      claudeBinary: options.claudeBinary ?? FAKE_CLAUDE,
      fetchFn: options.fetchFn ?? defaultFakeFetch,
      psRunner: options.psRunner ?? (() => ''),
    });
    this.hasCustomFetch = options.fetchFn !== undefined;
    this.hasCustomPs = options.psRunner !== undefined;
  }

  public override async discoverLiveSessions(): Promise<LiveSession[]> {
    if (this.sessions.length > 0 || !this.hasCustomPs) {
      return this.sessions;
    }
    return super.discoverLiveSessions();
  }

  public override extractLiveDesktopCredential(): ExtractedDesktopSession | null {
    if (this.desktopSession !== null || !this.hasCustomPs) {
      return this.desktopSession;
    }
    return super.extractLiveDesktopCredential();
  }

  public override async fetchUsage(
    email: string,
    blob: string,
    onTokenRefreshed?: (newBlob: string) => void
  ): Promise<QuotaSnapshot | null> {
    const canonical = email.trim().toLowerCase();
    const rotated = this.refreshedBlobs.get(canonical);
    if (rotated !== undefined) {
      onTokenRefreshed?.(rotated);
    }
    if (this.snapshots.has(canonical)) {
      return this.snapshots.get(canonical) ?? null;
    }
    if (this.hasCustomFetch) {
      return super.fetchUsage(canonical, blob, onTokenRefreshed);
    }
    return null;
  }

  public override async fetchProfileEmail(blob: string): Promise<string | null> {
    if (this.profileEmails.has(blob)) {
      return this.profileEmails.get(blob) ?? null;
    }
    if (this.hasCustomFetch) {
      return super.fetchProfileEmail(blob);
    }
    return null;
  }
}

export interface ClaudepHarness {
  rootDir: string;
  fakeHome: string;
  vaultRoot: string;
  cli: ClaudepCli;
  service: ClaudepService;
  vault: ClaudepVault;
  paths: ClaudepPaths;
  probe: StubProbe;
  quotaService: ClaudepQuotaService;
  keychain: ClaudepKeychain;
  shadow: ClaudepShadowHome;
  backups: ClaudepBackups;
  provisioning: ClaudepProvisioning;
  recovery: ClaudepRecovery;
  desktopProfile: ClaudepDesktopProfile;
  cleanup: () => void;
}

export function buildHarness(
  options: {
    claudeBinary?: string;
    fetchFn?: typeof fetch;
    psRunner?: () => string;
    isAppRunning?: () => boolean;
  } = {}
): ClaudepHarness {
  const rootDir = mkdtempSync(join(tmpdir(), 'claudep-test-'));
  const fakeHome = join(rootDir, 'home');
  const vaultRoot = join(rootDir, 'vault');
  mkdirSync(join(fakeHome, 'Library', 'Keychains'), { recursive: true, mode: 0o700 });
  mkdirSync(join(fakeHome, 'Library', 'Preferences'), { recursive: true, mode: 0o700 });
  mkdirSync(vaultRoot, { recursive: true, mode: 0o700 });

  const claudeBinary = options.claudeBinary ?? FAKE_CLAUDE;
  const paths = new ClaudepPaths(fakeHome, vaultRoot);
  const vault = new ClaudepVault(paths);
  const keychain = new ClaudepKeychain(FAKE_SECURITY, 'test-user');
  keychain.createKeychain(paths.realKeychain, fakeHome);
  const desktopProfile = new ClaudepDesktopProfile(paths, {
    isAppRunning: options.isAppRunning ?? (() => false),
  });
  const shadow = new ClaudepShadowHome(paths, keychain, { claudeBinary, desktopProfile });
  const probe = new StubProbe({
    claudeBinary,
    fetchFn: options.fetchFn,
    psRunner: options.psRunner,
  });
  const backups = new ClaudepBackups(paths, keychain);
  const quotaService = new ClaudepQuotaService(paths, vault, probe, keychain, backups);
  const provisioning = new ClaudepProvisioning(paths, vault, keychain, shadow, probe, backups, {
    claudeBinary,
    ttyPath: null,
  });
  const recovery = new ClaudepRecovery(paths, vault, keychain, shadow, backups, {
    claudeBinary,
    desktopProfile,
  });
  const service = new ClaudepService({
    paths,
    vault,
    keychain,
    shadowHome: shadow,
    probe,
    quota: quotaService,
    provisioning,
    backups,
    desktopProfile,
    claudeBinary,
  });
  const cli = new ClaudepCli(service);

  return {
    rootDir,
    fakeHome,
    vaultRoot,
    cli,
    service,
    vault,
    paths,
    probe,
    quotaService,
    keychain,
    shadow,
    backups,
    provisioning,
    recovery,
    desktopProfile,
    cleanup: () => {
      rmSync(rootDir, { recursive: true, force: true });
    },
  };
}

export interface CapturedCliRun {
  code: number;
  exitCode: number;
  out: string;
  err: string;
  stdout: string;
  stderr: string;
}

export async function runCli(cli: ClaudepCli, argv: readonly string[]): Promise<CapturedCliRun> {
  const out: string[] = [];
  const err: string[] = [];
  const originalLog = console.log;
  const originalError = console.error;
  const record =
    (sink: string[]) =>
    (...values: unknown[]): void => {
      sink.push(values.map((value) => (typeof value === 'string' ? value : '')).join(' '));
    };
  console.log = record(out);
  console.error = record(err);
  try {
    const code = await cli.run(argv);
    const stdout = out.join('\n');
    const stderr = err.join('\n');
    return { code, exitCode: code, out: stdout, err: stderr, stdout, stderr };
  } finally {
    console.log = originalLog;
    console.error = originalError;
  }
}

export const invoke = runCli;
