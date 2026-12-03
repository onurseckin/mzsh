import { ClaudepPaths } from '../../domain/claudep/claudep-paths';
import { formatResetHint } from '../../domain/claudep/claudep-quota';
import {
  chooseBestAccount,
  decideAutoSwitch,
  type AccountQuotaView,
  type AutoSwitchOutcome,
} from '../../domain/claudep/claudep-selection';
import type {
  ClaudepEnvironmentExport,
  ClaudepResult,
  ClaudepScopeState,
} from '../../domain/claudep/claudep-types';
import { ClaudepVault } from '../../domain/claudep/claudep-vault';
import { ClaudepBackups } from './claudep-backups';
import { ClaudepKeychain } from './claudep-keychain';
import { ClaudepProvisioning } from './claudep-provisioning';
import { ClaudepQuotaProbe } from './claudep-quota-probe';
import { ClaudepQuotaService, type AccountQuota } from './claudep-quota-service';
import {
  ClaudepRecovery,
  type AccountHealth,
  type EnvironmentHealth,
  type RepairAction,
} from './claudep-recovery';
import { ClaudepShadowHome } from './claudep-shadow-home';
import { ClaudepDesktopProfile } from './isolation/desktop-profile';

const SESSION_ACCOUNT_VARIABLE = 'CLAUDEP_ACCOUNT';

export type { AccountHealth, EnvironmentHealth, RepairAction };

export interface ClaudepServiceDependencies {
  paths?: ClaudepPaths;
  vault?: ClaudepVault;
  keychain?: ClaudepKeychain;
  shadowHome?: ClaudepShadowHome;
  probe?: ClaudepQuotaProbe;
  quota?: ClaudepQuotaService;
  provisioning?: ClaudepProvisioning;
  backups?: ClaudepBackups;
  desktopProfile?: ClaudepDesktopProfile;
  claudeBinary?: string;
}

export class ClaudepService {
  public readonly paths: ClaudepPaths;
  public readonly vault: ClaudepVault;
  public readonly quota: ClaudepQuotaService;
  private readonly keychain: ClaudepKeychain;
  private readonly shadowHome: ClaudepShadowHome;
  private readonly provisioning: ClaudepProvisioning;
  private readonly backups: ClaudepBackups;
  private readonly recovery: ClaudepRecovery;
  private readonly desktopProfile: ClaudepDesktopProfile;

  constructor(dependencies: ClaudepServiceDependencies = {}) {
    this.paths = dependencies.paths ?? new ClaudepPaths();
    this.vault = dependencies.vault ?? new ClaudepVault(this.paths);
    this.keychain = dependencies.keychain ?? new ClaudepKeychain();
    this.desktopProfile = dependencies.desktopProfile ?? new ClaudepDesktopProfile(this.paths);
    this.shadowHome =
      dependencies.shadowHome ??
      new ClaudepShadowHome(this.paths, this.keychain, {
        claudeBinary: dependencies.claudeBinary,
        desktopProfile: this.desktopProfile,
      });
    const probe = dependencies.probe ?? new ClaudepQuotaProbe();
    this.backups = dependencies.backups ?? new ClaudepBackups(this.paths, this.keychain);
    this.quota =
      dependencies.quota ??
      new ClaudepQuotaService(this.paths, this.vault, probe, this.keychain, this.backups);
    this.recovery = new ClaudepRecovery(
      this.paths,
      this.vault,
      this.keychain,
      this.shadowHome,
      this.backups,
      { claudeBinary: dependencies.claudeBinary, desktopProfile: this.desktopProfile }
    );
    this.provisioning =
      dependencies.provisioning ??
      new ClaudepProvisioning(
        this.paths,
        this.vault,
        this.keychain,
        this.shadowHome,
        probe,
        this.backups,
        dependencies.claudeBinary !== undefined ? { claudeBinary: dependencies.claudeBinary } : {}
      );
  }

  public get layered(): boolean {
    return process.env.CLAUDEP_KEYCHAIN_MODE !== 'strict';
  }

  public readScope(): ClaudepScopeState {
    const sessionAccount = process.env[SESSION_ACCOUNT_VARIABLE];
    return {
      sessionAccount:
        sessionAccount !== undefined && sessionAccount.trim().length > 0
          ? sessionAccount.trim().toLowerCase()
          : null,
      globalAccount: this.vault.getGlobalAccount(),
    };
  }

  public buildEnvironmentExport(email: string): ClaudepEnvironmentExport {
    const canonical = this.vault.canonicalizeEmail(email);
    const shadowHome = this.paths.shadowHome(canonical);
    const realHome = this.paths.realHome;
    return {
      email: canonical,
      shadowHome,
      realHome,
      exportScript: [
        `export ${SESSION_ACCOUNT_VARIABLE}="${canonical}"`,
        `export CLAUDEP_HOME="${shadowHome}"`,
        `export CLAUDEP_REAL_HOME="${realHome}"`,
      ].join('\n'),
    };
  }

  public buildClearEnvironmentExport(): string {
    return [
      `unset ${SESSION_ACCOUNT_VARIABLE}`,
      'unset CLAUDEP_HOME',
      'unset CLAUDEP_REAL_HOME',
    ].join('\n');
  }

  private resolveQuery(query: string): { email?: string; error?: string } {
    const found = this.vault.findAccount(query);
    if (!found.account) {
      return { error: found.error ?? `Account "${query}" is not in the vault.` };
    }
    return { email: found.account.email };
  }

  private restoreFromBackups(email: string): boolean {
    const recovered = this.backups.recover(email);
    return (
      recovered !== null &&
      this.keychain.writeCredential(this.paths.shadowKeychain(email), recovered.blob)
    );
  }

  public useAccount(query: string): ClaudepResult {
    const resolved = this.resolveQuery(query);
    if (resolved.email === undefined) {
      return { success: false, message: resolved.error };
    }
    const email = resolved.email;

    this.shadowHome.ensure(email, this.layered);
    const keychainPath = this.paths.shadowKeychain(email);
    if (!this.keychain.hasCredential(keychainPath) && !this.restoreFromBackups(email)) {
      return {
        success: false,
        message: `No stored credential for ${email}. Run \`claudep login\` to sign in again.`,
      };
    }
    this.keychain.unlockKeychain(keychainPath);
    const blob = this.keychain.readCredential(keychainPath);
    const copies = this.backups.status(email);
    if (blob !== null && (!copies.store || !copies.login)) {
      this.backups.save(email, blob);
    }
    this.vault.touchAccount(email);

    return {
      success: true,
      action: 'export',
      payload: this.buildEnvironmentExport(email).exportScript,
    };
  }

  public syncGlobal(query: string): ClaudepResult {
    const resolved = this.resolveQuery(query);
    if (resolved.email === undefined) {
      return { success: false, message: resolved.error };
    }
    const email = resolved.email;

    const currentGlobal = this.vault.getGlobalAccount();
    if (currentGlobal !== null && currentGlobal !== email) {
      const realStateEmail = this.shadowHome.readOAuthAccount(
        this.paths.realClaudeStatePath
      )?.emailAddress;
      const canonicalRealStateEmail =
        typeof realStateEmail === 'string' && realStateEmail.trim().length > 0
          ? this.paths.canonicalizeEmail(realStateEmail)
          : null;
      if (
        canonicalRealStateEmail === null ||
        canonicalRealStateEmail === this.paths.canonicalizeEmail(currentGlobal)
      ) {
        const activeBlob = this.keychain.readCredential(this.paths.realKeychain);
        if (activeBlob !== null && ClaudepKeychain.hasUsableToken(activeBlob)) {
          this.keychain.writeCredential(this.paths.shadowKeychain(currentGlobal), activeBlob);
          this.backups.save(currentGlobal, activeBlob);
        }
      }
    }

    const shadowKeychainPath = this.paths.shadowKeychain(email);
    if (!this.keychain.hasCredential(shadowKeychainPath)) {
      this.restoreFromBackups(email);
    }
    const blob = this.keychain.readCredential(shadowKeychainPath);
    if (blob === null || !ClaudepKeychain.hasUsableToken(blob)) {
      return { success: false, message: `No stored credential for ${email}.` };
    }
    if (!this.keychain.writeCredential(this.paths.realKeychain, blob)) {
      return { success: false, message: `Could not write ${email} into the login keychain.` };
    }
    this.shadowHome.syncGlobalClaudeState(email);
    this.vault.setGlobalAccount(email);
    const desktop = this.desktopProfile.switchGlobalDesktop(email, currentGlobal);

    return {
      success: true,
      action: 'print',
      payload: desktop.skippedBecauseRunning
        ? `Global CLI default is now ${email}. ${desktop.message}`
        : `Global default is now ${email}. Claude Desktop and unwrapped claude pick this up on their next start.`,
    };
  }

  private exportOutcome(outcome: {
    success: boolean;
    email?: string;
    message: string;
  }): ClaudepResult {
    if (!outcome.success || outcome.email === undefined) {
      return { success: false, message: outcome.message };
    }
    return {
      success: true,
      action: 'export',
      payload: this.buildEnvironmentExport(outcome.email).exportScript,
      message: outcome.message,
    };
  }

  public async login(email?: string): Promise<ClaudepResult> {
    return this.exportOutcome(await this.provisioning.login(this.layered, email));
  }

  public async claim(email: string): Promise<ClaudepResult> {
    return this.exportOutcome(await this.provisioning.claim(email, this.layered));
  }

  public async importCurrent(): Promise<ClaudepResult> {
    const outcome = await this.provisioning.importCurrent(this.layered);
    return outcome.success
      ? { success: true, action: 'print', payload: outcome.message }
      : { success: false, message: outcome.message };
  }

  public removeAccount(query: string): ClaudepResult {
    const resolved = this.resolveQuery(query);
    if (resolved.email === undefined) {
      return { success: false, message: resolved.error };
    }
    const email = resolved.email;
    const desktopHealth = this.desktopProfile.inspect(email);
    if (desktopHealth.status === 'linked' && this.desktopProfile.isAppRunning()) {
      return {
        success: false,
        message: `Claude Desktop is currently running with ${email}'s profile; quit Claude Desktop before removing ${email}.`,
      };
    }

    const wasGlobal = this.vault.getGlobalAccount() === email;
    const scope = this.readScope();
    const clearedShell =
      scope.sessionAccount === email || process.env.CLAUDEP_HOME === this.paths.shadowHome(email);

    this.vault.removeAccount(email);
    const replacement = this.vault.getGlobalAccount();
    if (wasGlobal || desktopHealth.status === 'linked') {
      this.desktopProfile.detachOrRelinkOnRemove(email, replacement);
    }
    this.shadowHome.remove(email);
    this.backups.forget(email);

    if (wasGlobal && replacement !== null) {
      this.syncGlobal(replacement);
    }

    const suffix =
      wasGlobal && replacement !== null ? ` Global default moved to ${replacement}.` : '';
    const message = `Removed ${email}.${suffix}`;
    if (clearedShell) {
      return {
        success: true,
        action: 'export',
        payload: this.buildClearEnvironmentExport(),
        message,
      };
    }
    return { success: true, action: 'print', payload: message };
  }

  public inspectAccounts(): AccountHealth[] {
    return this.recovery.inspect();
  }

  public inspectEnvironment(): EnvironmentHealth {
    return this.recovery.inspectEnvironment(this.vault.getGlobalAccount());
  }

  public repairAccounts(): RepairAction[] {
    return this.recovery.repair(this.layered);
  }

  public static toQuotaViews(entries: readonly AccountQuota[]): AccountQuotaView[] {
    return entries.map((entry) => ({
      email: entry.email,
      remainingPercentage: entry.snapshot?.remainingPercentage ?? null,
      fiveHourRemaining: entry.snapshot?.fiveHour?.remainingPercentage ?? null,
      sevenDayRemaining: entry.snapshot?.sevenDay?.remainingPercentage ?? null,
    }));
  }

  public async chooseBest(
    allowSpawn: boolean,
    minimumPercentage?: number
  ): Promise<{ entries: AccountQuota[]; best: AccountQuotaView | null }> {
    const entries = await this.gatherQuota(allowSpawn);
    return {
      entries,
      best: chooseBestAccount(ClaudepService.toQuotaViews(entries), minimumPercentage),
    };
  }

  public async planAutoSwitch(
    allowSpawn: boolean,
    threshold: number
  ): Promise<{ entries: AccountQuota[]; outcome: AutoSwitchOutcome }> {
    const entries = await this.gatherQuota(allowSpawn);
    const scope = this.readScope();
    const current = scope.sessionAccount ?? scope.globalAccount;
    return {
      entries,
      outcome: decideAutoSwitch(current, ClaudepService.toQuotaViews(entries), threshold),
    };
  }

  public async gatherQuota(allowSpawn: boolean): Promise<AccountQuota[]> {
    const emails = this.vault.listAccounts().map((account) => account.email);
    return this.quota.gather(emails, { allowSpawn });
  }

  public static describeQuota(entry: AccountQuota): string {
    if (!entry.snapshot) {
      return 'quota unknown';
    }
    const { fiveHour, sevenDay, source } = entry.snapshot;
    const parts: string[] = [];
    if (fiveHour !== null) {
      const hint = formatResetHint(fiveHour.resetTime);
      parts.push(`5h ${fiveHour.remainingPercentage}%${hint.length > 0 ? ` (${hint})` : ''}`);
    }
    if (sevenDay !== null) {
      const hint = formatResetHint(sevenDay.resetTime);
      parts.push(`7d ${sevenDay.remainingPercentage}%${hint.length > 0 ? ` (${hint})` : ''}`);
    }
    if (parts.length === 0) {
      return 'no metered windows';
    }
    const staleness = source === 'cache' || source === 'claude_cache' ? ' [cached]' : '';
    return `${parts.join(' · ')}${staleness}`;
  }
}
