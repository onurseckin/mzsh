import { spawn, type StdioOptions } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { closeSync, existsSync, mkdirSync, openSync, readdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import type { AgypPaths } from '../../domain/agyp/agyp-paths';
import { PENDING_MIRROR_ACCOUNT } from '../../domain/agyp/agyp-types';
import type { AgypVault } from '../../domain/agyp/agyp-vault';
import type { AgypBackups } from './agyp-backups';
import type { AgypKeychain } from './agyp-keychain';
import { AgypShadowHome } from './agyp-shadow-home';
import type { AgypQuotaProbe } from './agyp-quota-probe';

export interface ProvisioningOutcome {
  success: boolean;
  email?: string;
  message: string;
}

const STAGING_MAX_AGE_MS = 10 * 60 * 1000;

export class AgypProvisioning {
  private readonly paths: AgypPaths;
  private readonly vault: AgypVault;
  private readonly keychain: AgypKeychain;
  private readonly shadowHome: AgypShadowHome;
  private readonly probe: AgypQuotaProbe;
  private readonly backups: AgypBackups;
  private readonly agyBinary: string;

  constructor(
    paths: AgypPaths,
    vault: AgypVault,
    keychain: AgypKeychain,
    shadowHome: AgypShadowHome,
    probe: AgypQuotaProbe,
    backups: AgypBackups,
    agyBinary = 'agy'
  ) {
    this.paths = paths;
    this.vault = vault;
    this.keychain = keychain;
    this.shadowHome = shadowHome;
    this.probe = probe;
    this.backups = backups;
    this.agyBinary = agyBinary;
  }

  private static openTerminal(): { stdio: StdioOptions; close: () => void } {
    const opened: number[] = [];
    const close = (): void => {
      for (const descriptor of opened) {
        try {
          closeSync(descriptor);
        } catch {
          void 0;
        }
      }
    };

    if ((process.stdin.isTTY && process.stdout.isTTY) || !existsSync('/dev/tty')) {
      return { stdio: 'inherit', close };
    }
    try {
      const input = process.stdin.isTTY ? 'inherit' : openSync('/dev/tty', 'r');
      const output = process.stdout.isTTY ? 'inherit' : openSync('/dev/tty', 'w');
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

  private get stagingRoot(): string {
    return join(this.paths.vaultRoot, 'staging');
  }

  private stagingHome(): string {
    const suffix = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    return join(this.stagingRoot, suffix, 'home');
  }

  private sweepStaging(): void {
    if (!existsSync(this.stagingRoot)) {
      return;
    }
    for (const entry of readdirSync(this.stagingRoot)) {
      const started = Number.parseInt(entry.split('-')[0] ?? '', 10);
      if (Number.isFinite(started) && Date.now() - started > STAGING_MAX_AGE_MS) {
        rmSync(join(this.stagingRoot, entry), { recursive: true, force: true });
      }
    }
  }

  private prepareStaging(): { staging: string; stagingKeychain: string } {
    this.sweepStaging();
    const staging = this.stagingHome();
    mkdirSync(staging, { recursive: true, mode: 0o700 });
    const stagingKeychain = join(staging, 'Library', 'Keychains', 'agyp.keychain-db');
    this.shadowHome.buildFarm(staging);
    AgypShadowHome.prepareSandbox(this.keychain, staging, stagingKeychain, [stagingKeychain]);
    return { staging, stagingKeychain };
  }

  private discardStaging(staging: string): void {
    const parent = join(staging, '..');
    if (existsSync(parent)) {
      rmSync(parent, { recursive: true, force: true });
    }
  }

  private adopt(email: string, blob: string, layered: boolean): boolean {
    this.shadowHome.ensure(email, layered);
    const written = this.keychain.writeCredential(this.paths.shadowKeychain(email), blob);
    if (written) {
      this.backups.save(email, blob);
      this.vault.registerAccount(email);
    }
    return written;
  }

  private async identify(staging: string, stagingKeychain: string): Promise<string | null> {
    this.keychain.unlockKeychain(stagingKeychain);
    const snapshot = await this.probe.probeShadowHome(staging);
    if (snapshot) {
      this.vault.rememberQuota(snapshot);
      return snapshot.email;
    }
    return null;
  }

  public async importCurrent(layered: boolean): Promise<ProvisioningOutcome> {
    const blob = this.keychain.readCredential();
    if (blob === null) {
      return {
        success: false,
        message: 'No Antigravity credential found in the login keychain. Run `agyp login` instead.',
      };
    }

    const { staging, stagingKeychain } = this.prepareStaging();
    try {
      if (!this.keychain.writeCredential(stagingKeychain, blob)) {
        return { success: false, message: 'Could not stage the credential for identification.' };
      }
      const email = await this.identify(staging, stagingKeychain);
      if (email === null) {
        return {
          success: false,
          message:
            'Imported a credential but could not identify its account. It may have expired; run `agyp login`.',
        };
      }
      if (!this.adopt(email, blob, layered)) {
        return { success: false, message: `Could not store the credential for ${email}.` };
      }
      this.vault.setGlobalAccount(email);
      return { success: true, email, message: `Imported ${email} from the login keychain.` };
    } finally {
      this.discardStaging(staging);
    }
  }

  public async login(layered: boolean, providedEmail?: string): Promise<ProvisioningOutcome> {
    const { staging, stagingKeychain } = this.prepareStaging();
    try {
      console.error(
        '\n\x1b[1;36mOpening Antigravity sign-in. Complete it, then quit agy.\x1b[0m\n'
      );
      const terminal = AgypProvisioning.openTerminal();
      let exited = false;
      const csrfToken = randomUUID();
      const child = spawn(this.agyBinary, ['--csrf_token', csrfToken], {
        stdio: terminal.stdio,
        env: { ...process.env, HOME: staging, AGYP_SHIM_BYPASS: '1' },
      });
      const exit = new Promise<void>((resolve) => {
        const done = (): void => {
          exited = true;
          resolve();
        };
        child.on('exit', done);
        child.on('error', done);
      });
      const watched =
        child.pid === undefined
          ? Promise.resolve(null)
          : this.probe.watchSignIn(child.pid, () => exited, csrfToken);
      await exit;
      terminal.close();
      const observed = await watched;

      const blob = this.keychain.readCredential(stagingKeychain);
      if (blob === null) {
        return { success: false, message: 'Sign-in did not complete; no credential was stored.' };
      }

      let email = observed?.email ?? null;
      if (observed) {
        this.vault.rememberQuota(observed);
      }
      if (email === null) {
        email = await this.identify(staging, stagingKeychain);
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
            ? 'Signed in, but the account could not be identified. The sign-in is kept; run `agyp claim <email>` to attach it.'
            : 'Signed in, but the account could not be identified and the sign-in could not be kept. Run `agyp login <email>`.',
        };
      }

      if (!this.adopt(email, blob, layered)) {
        return { success: false, message: `Could not store the credential for ${email}.` };
      }
      return { success: true, email, message: `Added ${email} to the vault.` };
    } finally {
      this.discardStaging(staging);
    }
  }

  public async claim(claimedEmail: string, layered: boolean): Promise<ProvisioningOutcome> {
    this.backups.ensureStore();
    const blob = this.keychain.readMirror(this.paths.backupKeychain, PENDING_MIRROR_ACCOUNT);
    if (blob === null) {
      return { success: false, message: 'No unidentified sign-in is waiting to be claimed.' };
    }
    const claimed = this.paths.canonicalizeEmail(claimedEmail);
    if (!this.adopt(claimed, blob, layered)) {
      return { success: false, message: `Could not store the credential for ${claimed}.` };
    }

    const shadowHome = this.paths.shadowHome(claimed);
    const verified = await this.identify(shadowHome, this.paths.shadowKeychain(claimed));
    let email = claimed;
    let note = '';
    if (verified !== null && verified !== claimed) {
      this.adopt(verified, blob, layered);
      this.vault.removeAccount(claimed);
      this.shadowHome.remove(claimed);
      this.backups.forget(claimed);
      email = verified;
      note = ` It authenticates as ${verified}, not ${claimed}, so it was filed under ${verified}.`;
    }

    this.keychain.deleteMirror(this.paths.backupKeychain, PENDING_MIRROR_ACCOUNT);
    return { success: true, email, message: `Attached the kept sign-in to ${email}.${note}` };
  }
}
