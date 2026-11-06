import { spawn, type StdioOptions } from 'node:child_process';
import {
  closeSync,
  existsSync,
  mkdirSync,
  openSync,
  readdirSync,
  readFileSync,
  rmSync,
} from 'node:fs';
import { userInfo } from 'node:os';
import { join } from 'node:path';
import type { ClaudepPaths } from '../../domain/claudep/claudep-paths';
import { PENDING_MIRROR_ACCOUNT } from '../../domain/claudep/claudep-types';
import type { ClaudepVault } from '../../domain/claudep/claudep-vault';
import type { ClaudepBackups } from './claudep-backups';
import { ClaudepKeychain } from './claudep-keychain';
import type { ClaudepQuotaProbe } from './claudep-quota-probe';
import type { ClaudepShadowHome } from './claudep-shadow-home';

export interface ProvisioningOutcome {
  success: boolean;
  email?: string;
  message: string;
}

export interface ClaudepProvisioningOptions {
  claudeBinary?: string;
  ttyPath?: string | null;
}

const STAGING_MAX_AGE_MS = 10 * 60 * 1000;

function resolveUsername(): string {
  if (process.env.USER !== undefined && process.env.USER.trim().length > 0) {
    return process.env.USER.trim();
  }
  try {
    const name = userInfo().username;
    if (name.trim().length > 0) {
      return name.trim();
    }
  } catch {
    // Fallback for restricted containers.
  }
  return 'claude-code-user';
}

/**
 * Adds accounts to the claudep vault via `import`, `login`, and `claim`.
 */
export class ClaudepProvisioning {
  private readonly paths: ClaudepPaths;
  private readonly vault: ClaudepVault;
  private readonly keychain: ClaudepKeychain;
  private readonly shadowHome: ClaudepShadowHome;
  private readonly probe: ClaudepQuotaProbe;
  private readonly backups: ClaudepBackups;
  private readonly claudeBinary: string;
  private readonly ttyPath: string | null;

  constructor(
    paths: ClaudepPaths,
    vault: ClaudepVault,
    keychain: ClaudepKeychain,
    shadowHome: ClaudepShadowHome,
    probe: ClaudepQuotaProbe,
    backups: ClaudepBackups,
    options: ClaudepProvisioningOptions | string = {}
  ) {
    this.paths = paths;
    this.vault = vault;
    this.keychain = keychain;
    this.shadowHome = shadowHome;
    this.probe = probe;
    this.backups = backups;
    if (typeof options === 'string') {
      this.claudeBinary = options;
      this.ttyPath = '/dev/tty';
    } else {
      this.claudeBinary = options.claudeBinary ?? 'claude';
      this.ttyPath = options.ttyPath === undefined ? '/dev/tty' : options.ttyPath;
    }
  }

  private openTerminal(): { stdio: StdioOptions; close: () => void } {
    const opened: number[] = [];
    const close = (): void => {
      for (const descriptor of opened) {
        try {
          closeSync(descriptor);
        } catch {
          // Already closed.
        }
      }
    };

    if (
      this.ttyPath === null ||
      (process.stdin.isTTY && process.stdout.isTTY) ||
      !existsSync(this.ttyPath)
    ) {
      return { stdio: 'inherit', close };
    }
    try {
      const input = process.stdin.isTTY ? 'inherit' : openSync(this.ttyPath, 'r');
      const output = process.stdout.isTTY ? 'inherit' : openSync(this.ttyPath, 'w');
      if (typeof input === 'number') {
        opened.push(input);
      }
      if (typeof output === 'number') {
        opened.push(output);
      }
      return { stdio: [input, output, 'inherit'], close };
    } catch {
      close();
      return { stdio: 'inherit', close };
    }
  }

  private sweepStaging(): void {
    if (!existsSync(this.paths.vaultRoot)) {
      return;
    }
    for (const entry of readdirSync(this.paths.vaultRoot)) {
      if (!entry.startsWith('.staging-')) {
        continue;
      }
      const parts = entry.split('-');
      const started = Number.parseInt(parts[2] ?? '', 10);
      if (Number.isFinite(started) && Date.now() - started > STAGING_MAX_AGE_MS) {
        rmSync(join(this.paths.vaultRoot, entry), { recursive: true, force: true });
      }
    }
  }

  private prepareStaging(): {
    stagingRoot: string;
    stagingHome: string;
    stagingKeychain: string;
  } {
    mkdirSync(this.paths.vaultRoot, { recursive: true, mode: 0o700 });
    this.sweepStaging();
    const suffix = `${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    const stagingRoot = join(this.paths.vaultRoot, `.staging-${suffix}`);
    const stagingHome = join(stagingRoot, 'home');
    const stagingKeychain = join(stagingHome, 'Library', 'Keychains', 'claudep.keychain-db');

    this.shadowHome.buildFarm(stagingHome);
    this.keychain.prepareSandbox(stagingHome, stagingKeychain, this.paths.realKeychain, false);
    return { stagingRoot, stagingHome, stagingKeychain };
  }

  private discardStaging(stagingRoot: string): void {
    if (existsSync(stagingRoot)) {
      rmSync(stagingRoot, { recursive: true, force: true });
    }
  }

  private adopt(
    email: string,
    blob: string,
    layered: boolean,
    oauthAccountOverride?: Record<string, unknown>
  ): boolean {
    const canonical = this.paths.canonicalizeEmail(email);
    this.shadowHome.ensure(canonical, layered);
    if (oauthAccountOverride !== undefined) {
      this.shadowHome.syncClaudeState(canonical, oauthAccountOverride);
    }
    const written = this.keychain.writeCredential(this.paths.shadowKeychain(canonical), blob);
    if (written) {
      this.backups.save(canonical, blob);
      this.vault.registerAccount(canonical);
    }
    return written;
  }

  private async captureInitialQuota(email: string, blob: string): Promise<void> {
    const canonical = this.paths.canonicalizeEmail(email);
    const snapshot = await this.probe.fetchUsage(canonical, blob, (refreshedBlob) => {
      this.keychain.writeCredential(this.paths.shadowKeychain(canonical), refreshedBlob);
      this.backups.save(canonical, refreshedBlob);
    });
    if (snapshot) {
      this.vault.rememberQuota(snapshot);
    }
  }

  public async importCurrent(layered: boolean): Promise<ProvisioningOutcome> {
    const realBlob =
      this.keychain.readCredential(this.paths.realKeychain) ?? this.keychain.readCredential();

    if (realBlob !== null && ClaudepKeychain.hasUsableToken(realBlob)) {
      const realOAuthAccount = this.shadowHome.readOAuthAccount(this.paths.realClaudeStatePath);
      const rawStateEmail = realOAuthAccount?.emailAddress;
      let email =
        typeof rawStateEmail === 'string' && rawStateEmail.includes('@')
          ? this.paths.canonicalizeEmail(rawStateEmail)
          : null;

      if (email === null) {
        email = await this.probe.fetchProfileEmail(realBlob);
      }
      if (email === null) {
        const { stagingRoot, stagingHome, stagingKeychain } = this.prepareStaging();
        try {
          if (this.keychain.writeCredential(stagingKeychain, realBlob)) {
            email = await this.probe.readIdentityFromSandbox(stagingHome);
          }
        } finally {
          this.discardStaging(stagingRoot);
        }
      }

      if (email !== null) {
        const canonical = this.paths.canonicalizeEmail(email);
        if (!this.adopt(canonical, realBlob, layered, realOAuthAccount ?? undefined)) {
          return { success: false, message: `Could not store the credential for ${canonical}.` };
        }
        this.vault.setGlobalAccount(canonical);
        this.shadowHome.syncGlobalClaudeState(canonical);
        await this.captureInitialQuota(canonical, realBlob);
        return {
          success: true,
          email: canonical,
          message: `Imported ${canonical} from the login keychain and set it as the global default.`,
        };
      }
    }

    const desktopSession = this.probe.extractLiveDesktopCredential();
    if (desktopSession !== null && ClaudepKeychain.hasUsableToken(desktopSession.blob)) {
      const canonical = this.paths.canonicalizeEmail(desktopSession.email);
      if (!this.adopt(canonical, desktopSession.blob, layered, desktopSession.oauthAccount)) {
        return { success: false, message: `Could not store the credential for ${canonical}.` };
      }
      this.keychain.writeCredential(this.paths.realKeychain, desktopSession.blob);
      this.vault.setGlobalAccount(canonical);
      this.shadowHome.syncGlobalClaudeState(canonical);
      await this.captureInitialQuota(canonical, desktopSession.blob);
      return {
        success: true,
        email: canonical,
        message: `Imported ${canonical} from the active Claude session and set it as the global default.`,
      };
    }

    return {
      success: false,
      message:
        'No active Claude Code sign-in found in the login keychain or running sessions. Sign in with `claudep login` first.',
    };
  }

  public async login(layered: boolean, providedEmail?: string): Promise<ProvisioningOutcome> {
    const { stagingRoot, stagingHome, stagingKeychain } = this.prepareStaging();
    try {
      console.error(
        '\n\x1b[1;36mOpening Claude Code sign-in. Complete authentication in your browser.\x1b[0m\n'
      );
      const terminal = this.openTerminal();
      const args = ['auth', 'login'];
      if (providedEmail !== undefined && providedEmail.includes('@')) {
        args.push('--email', this.paths.canonicalizeEmail(providedEmail));
      }
      const childEnv: NodeJS.ProcessEnv = {
        ...process.env,
        HOME: stagingHome,
        USER: resolveUsername(),
      };
      delete childEnv.CLAUDE_CONFIG_DIR;

      const child = spawn(this.claudeBinary, args, {
        stdio: terminal.stdio,
        env: childEnv,
      });
      await new Promise<void>((resolve) => {
        const done = (): void => resolve();
        child.on('exit', done);
        child.on('error', done);
      });
      terminal.close();

      let blob = this.keychain.readCredential(stagingKeychain);
      if (blob === null) {
        const credentialsFile = join(stagingHome, '.claude', '.credentials.json');
        if (existsSync(credentialsFile)) {
          try {
            blob = readFileSync(credentialsFile, 'utf8').trim();
          } catch {
            blob = null;
          }
        }
      }

      if (blob === null || !ClaudepKeychain.hasUsableToken(blob)) {
        return { success: false, message: 'Sign-in did not complete; no credential was stored.' };
      }

      const stagingOAuthAccount = this.shadowHome.readOAuthAccount(
        join(stagingHome, '.claude.json')
      );
      const rawStagingEmail = stagingOAuthAccount?.emailAddress;
      let email =
        typeof rawStagingEmail === 'string' && rawStagingEmail.includes('@')
          ? this.paths.canonicalizeEmail(rawStagingEmail)
          : null;

      if (email === null) {
        email = await this.probe.readIdentityFromSandbox(stagingHome);
      }
      if (email === null) {
        email = await this.probe.fetchProfileEmail(blob);
      }
      if (email === null && providedEmail !== undefined && providedEmail.includes('@')) {
        email = this.paths.canonicalizeEmail(providedEmail);
      }

      if (email === null) {
        this.backups.ensureStore();
        const kept = this.keychain.writeMirror(
          this.paths.backupKeychain,
          PENDING_MIRROR_ACCOUNT,
          blob
        );
        return {
          success: false,
          message: kept
            ? 'Signed in, but the account could not be identified. The sign-in is kept; run `claudep claim <email>` to attach it.'
            : 'Signed in, but the account could not be identified and the sign-in could not be kept. Run `claudep login <email>`.',
        };
      }

      const canonical = this.paths.canonicalizeEmail(email);
      if (!this.adopt(canonical, blob, layered, stagingOAuthAccount ?? undefined)) {
        return { success: false, message: `Could not store the credential for ${canonical}.` };
      }
      await this.captureInitialQuota(canonical, blob);
      return { success: true, email: canonical, message: `Added ${canonical} to the vault.` };
    } finally {
      this.discardStaging(stagingRoot);
    }
  }

  public async claim(claimedEmail: string, layered: boolean): Promise<ProvisioningOutcome> {
    this.backups.ensureStore();
    const blob = this.keychain.readMirror(this.paths.backupKeychain, PENDING_MIRROR_ACCOUNT);
    if (blob === null || !ClaudepKeychain.hasUsableToken(blob)) {
      return { success: false, message: 'No unidentified sign-in is waiting to be claimed.' };
    }
    const claimed = this.paths.canonicalizeEmail(claimedEmail);
    const shadowHomePath = this.paths.shadowHome(claimed);
    const shadowKeychainPath = this.paths.shadowKeychain(claimed);

    this.shadowHome.buildFarm(shadowHomePath);
    this.keychain.prepareSandbox(
      shadowHomePath,
      shadowKeychainPath,
      this.paths.realKeychain,
      layered
    );
    if (!this.keychain.writeCredential(shadowKeychainPath, blob)) {
      return { success: false, message: `Could not store the credential for ${claimed}.` };
    }

    const verified =
      (await this.probe.fetchProfileEmail(blob)) ??
      (await this.probe.readIdentityFromSandbox(shadowHomePath));

    let email = claimed;
    let note = '';
    if (verified !== null && this.paths.canonicalizeEmail(verified) !== claimed) {
      const actual = this.paths.canonicalizeEmail(verified);
      if (!this.adopt(actual, blob, layered)) {
        return { success: false, message: `Could not store the credential for ${actual}.` };
      }
      this.vault.removeAccount(claimed);
      this.shadowHome.remove(claimed);
      this.backups.forget(claimed);
      email = actual;
      note = ` It authenticates as ${actual}, not ${claimed}, so it was filed under ${actual}.`;
    } else if (!this.adopt(claimed, blob, layered)) {
      return { success: false, message: `Could not store the credential for ${claimed}.` };
    }

    await this.captureInitialQuota(email, blob);
    this.keychain.deleteMirror(this.paths.backupKeychain, PENDING_MIRROR_ACCOUNT);
    return { success: true, email, message: `Attached the kept sign-in to ${email}.${note}` };
  }
}
