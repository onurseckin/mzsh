import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { AgypPaths } from '../../domain/agyp/agyp-paths';
import { AgypVault } from '../../domain/agyp/agyp-vault';
import { formatResetHint } from '../../domain/agyp/agyp-quota';
import {
  chooseBestAccount,
  decideAutoSwitch,
  type AccountQuotaView,
  type AutoSwitchOutcome,
} from '../../domain/agyp/agyp-selection';
import type {
  AgypEnvironmentExport,
  AgypResult,
  AgypScopeState,
} from '../../domain/agyp/agyp-types';
import { AgypKeychain } from './agyp-keychain';
import { AgypShadowHome } from './agyp-shadow-home';
import { AgypQuotaProbe } from './agyp-quota-probe';
import { AgypQuotaService, type AccountQuota } from './agyp-quota-service';
import { AgypProvisioning } from './agyp-provisioning';
import { AgypBackups } from './agyp-backups';
import { AgypRecovery, type AccountHealth, type RepairAction } from './agyp-recovery';

const SESSION_ACCOUNT_VARIABLE = 'AGYP_ACCOUNT';

export type { AccountHealth, RepairAction };

export interface AgypServiceDependencies {
  paths?: AgypPaths;
  vault?: AgypVault;
  keychain?: AgypKeychain;
  shadowHome?: AgypShadowHome;
  probe?: AgypQuotaProbe;
  quota?: AgypQuotaService;
  provisioning?: AgypProvisioning;
  backups?: AgypBackups;
}

export class AgypService {
  public readonly paths: AgypPaths;
  public readonly vault: AgypVault;
  public readonly quota: AgypQuotaService;
  private readonly keychain: AgypKeychain;
  private readonly shadowHome: AgypShadowHome;
  private readonly provisioning: AgypProvisioning;
  private readonly backups: AgypBackups;
  private readonly recovery: AgypRecovery;

  constructor(dependencies: AgypServiceDependencies = {}) {
    this.paths = dependencies.paths ?? new AgypPaths();
    this.vault = dependencies.vault ?? new AgypVault(this.paths);
    this.keychain = dependencies.keychain ?? new AgypKeychain();
    this.shadowHome = dependencies.shadowHome ?? new AgypShadowHome(this.paths, this.keychain);
    const probe = dependencies.probe ?? new AgypQuotaProbe();
    this.quota =
      dependencies.quota ?? new AgypQuotaService(this.paths, this.vault, probe, this.keychain);
    this.backups = dependencies.backups ?? new AgypBackups(this.paths, this.keychain);
    this.recovery = new AgypRecovery(
      this.paths,
      this.vault,
      this.keychain,
      this.shadowHome,
      this.backups
    );
    this.provisioning =
      dependencies.provisioning ??
      new AgypProvisioning(
        this.paths,
        this.vault,
        this.keychain,
        this.shadowHome,
        probe,
        this.backups
      );
  }

  public get layered(): boolean {
    return process.env.AGYP_KEYCHAIN_MODE !== 'strict';
  }

  public readScope(): AgypScopeState {
    const sessionAccount = process.env[SESSION_ACCOUNT_VARIABLE];
    return {
      sessionAccount:
        sessionAccount !== undefined && sessionAccount.trim().length > 0
          ? sessionAccount.trim().toLowerCase()
          : null,
      globalAccount: this.vault.getGlobalAccount(),
    };
  }

  public buildEnvironmentExport(email: string): AgypEnvironmentExport {
    const canonical = this.vault.canonicalizeEmail(email);
    const shadowHome = this.paths.shadowHome(canonical);
    const realHome = this.paths.realHome;
    return {
      email: canonical,
      shadowHome,
      realHome,
      exportScript: [
        `export ${SESSION_ACCOUNT_VARIABLE}="${canonical}"`,
        `export AGYP_HOME="${shadowHome}"`,
        `export AGYP_REAL_HOME="${realHome}"`,
      ].join('\n'),
    };
  }

  public buildClearEnvironmentExport(): string {
    return [`unset ${SESSION_ACCOUNT_VARIABLE}`, 'unset AGYP_HOME', 'unset AGYP_REAL_HOME'].join(
      '\n'
    );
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

  public useAccount(query: string): AgypResult {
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
        message: `No stored credential for ${email}. Run \`agyp login\` to sign in again.`,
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

  public syncGlobal(query: string): AgypResult {
    const resolved = this.resolveQuery(query);
    if (resolved.email === undefined) {
      return { success: false, message: resolved.error };
    }
    const email = resolved.email;

    const currentGlobal = this.vault.getGlobalAccount();
    if (currentGlobal !== null && currentGlobal !== email) {
      const activeBlob = this.keychain.readCredential(this.paths.realKeychain);
      if (activeBlob !== null) {
        this.keychain.writeCredential(this.paths.shadowKeychain(currentGlobal), activeBlob);
        this.backups.save(currentGlobal, activeBlob);
      }
    }

    const blob = this.keychain.readCredential(this.paths.shadowKeychain(email));
    if (blob === null) {
      return { success: false, message: `No stored credential for ${email}.` };
    }
    if (!this.keychain.writeCredential(this.paths.realKeychain, blob)) {
      return { success: false, message: `Could not write ${email} into the login keychain.` };
    }
    this.vault.setGlobalAccount(email);
    this.invalidateIdeCache();

    return {
      success: true,
      action: 'print',
      payload: `Global default is now ${email}. The Antigravity IDE picks this up on its next start.`,
    };
  }

  private invalidateIdeCache(): void {
    const query =
      "DELETE FROM ItemTable WHERE key IN ('antigravityAuthStatus', 'antigravityUnifiedStateSync.oauthToken', 'antigravityUnifiedStateSync.userStatus');";
    for (const dbPath of this.paths.ideStateDatabases) {
      if (!existsSync(dbPath)) {
        continue;
      }
      try {
        spawnSync('sqlite3', [dbPath, query], { encoding: 'utf8' });
      } catch {
        void 0;
      }
    }
  }

  private exportOutcome(outcome: {
    success: boolean;
    email?: string;
    message: string;
  }): AgypResult {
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

  public async login(email?: string): Promise<AgypResult> {
    return this.exportOutcome(await this.provisioning.login(this.layered, email));
  }

  public async claim(email: string): Promise<AgypResult> {
    return this.exportOutcome(await this.provisioning.claim(email, this.layered));
  }

  public async importCurrent(): Promise<AgypResult> {
    const outcome = await this.provisioning.importCurrent(this.layered);
    return outcome.success
      ? { success: true, action: 'print', payload: outcome.message }
      : { success: false, message: outcome.message };
  }

  public removeAccount(query: string): AgypResult {
    const resolved = this.resolveQuery(query);
    if (resolved.email === undefined) {
      return { success: false, message: resolved.error };
    }
    const email = resolved.email;
    const wasGlobal = this.vault.getGlobalAccount() === email;
    const scope = this.readScope();
    const clearedShell =
      scope.sessionAccount === email || process.env.AGYP_HOME === this.paths.shadowHome(email);

    this.vault.removeAccount(email);
    this.shadowHome.remove(email);
    this.backups.forget(email);

    const replacement = this.vault.getGlobalAccount();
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

  public repairAccounts(): RepairAction[] {
    return this.recovery.repair(this.layered);
  }

  public static toQuotaViews(entries: readonly AccountQuota[]): AccountQuotaView[] {
    return entries.map((entry) => ({
      email: entry.email,
      remainingPercentage: entry.snapshot?.gemini?.remainingPercentage ?? null,
    }));
  }

  public async chooseBest(
    allowSpawn: boolean,
    minimumPercentage?: number
  ): Promise<{ entries: AccountQuota[]; best: AccountQuotaView | null }> {
    const entries = await this.gatherQuota(allowSpawn);
    return {
      entries,
      best: chooseBestAccount(AgypService.toQuotaViews(entries), minimumPercentage),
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
      outcome: decideAutoSwitch(current, AgypService.toQuotaViews(entries), threshold),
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
    if (entry.snapshot.gemini === null) {
      return 'no metered models';
    }
    const { remainingPercentage, resetTime } = entry.snapshot.gemini;
    const hint = formatResetHint(resetTime);
    const reset = hint.length > 0 ? ` resets in ${hint}` : '';
    const staleness = entry.snapshot.source === 'cache' ? ' [cached]' : '';
    return `${remainingPercentage}%${reset}${staleness}`;
  }
}
