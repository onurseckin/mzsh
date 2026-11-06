import type { ClaudepPaths } from '../../domain/claudep/claudep-paths';
import type { LiveSession, QuotaSnapshot } from '../../domain/claudep/claudep-types';
import type { ClaudepVault } from '../../domain/claudep/claudep-vault';
import type { ClaudepBackups } from './claudep-backups';
import { ClaudepKeychain } from './claudep-keychain';
import type { ClaudepQuotaProbe } from './claudep-quota-probe';

export interface GatherQuotaOptions {
  /** Query Anthropic's live OAuth Usage API when a usable credential is available. */
  allowSpawn: boolean;
}

export type QuotaGatherOptions = GatherQuotaOptions;

export interface AccountQuota {
  email: string;
  snapshot: QuotaSnapshot | null;
  liveSessions: LiveSession[];
}

/**
 * Resolves quota per account through three tiers:
 *
 *   1. Anthropic's live OAuth Usage API (`/api/oauth/usage`) with token rotation
 *   2. Claude Code's cached utilization in the sandbox `.claude.json`
 *   3. The last reading persisted in the vault (`~/.claudep/quota-cache.json`)
 */
export class ClaudepQuotaService {
  private readonly paths: ClaudepPaths;
  private readonly vault: ClaudepVault;
  private readonly probe: ClaudepQuotaProbe;
  private readonly keychain: ClaudepKeychain;
  private readonly backups: ClaudepBackups | undefined;

  constructor(
    paths: ClaudepPaths,
    vault: ClaudepVault,
    probe: ClaudepQuotaProbe,
    keychain: ClaudepKeychain,
    backups?: ClaudepBackups
  ) {
    this.paths = paths;
    this.vault = vault;
    this.probe = probe;
    this.keychain = keychain;
    this.backups = backups;
  }

  public async discoverLiveSessions(): Promise<LiveSession[]> {
    return this.probe.discoverLiveSessions();
  }

  private async resolveOne(
    email: string,
    sessions: readonly LiveSession[],
    options: GatherQuotaOptions
  ): Promise<AccountQuota> {
    const canonical = this.paths.canonicalizeEmail(email);
    const liveSessions = sessions.filter((session) => session.email === canonical);
    const shadowKeychain = this.paths.shadowKeychain(canonical);

    let blob = this.keychain.readCredential(shadowKeychain);
    if (!ClaudepKeychain.hasUsableToken(blob)) {
      blob = this.backups?.recover(canonical)?.blob ?? null;
    }
    const planName = blob !== null ? ClaudepKeychain.readPlanName(blob) : null;

    if (options.allowSpawn && blob !== null && ClaudepKeychain.hasUsableToken(blob)) {
      const snapshot = await this.probe.fetchUsage(canonical, blob, (refreshedBlob) => {
        this.keychain.writeCredential(shadowKeychain, refreshedBlob);
        this.backups?.save(canonical, refreshedBlob);
      });
      if (snapshot) {
        this.vault.rememberQuota(snapshot);
        return { email: canonical, snapshot, liveSessions };
      }
    }

    const fromStateCache = this.probe.readCachedUtilizationFromState(
      canonical,
      this.paths.shadowClaudeStatePath(canonical),
      planName
    );
    if (fromStateCache) {
      this.vault.rememberQuota(fromStateCache);
      return { email: canonical, snapshot: fromStateCache, liveSessions };
    }

    return {
      email: canonical,
      snapshot: this.vault.recallQuota(canonical),
      liveSessions,
    };
  }

  public async gather(
    emails: readonly string[],
    options: GatherQuotaOptions
  ): Promise<AccountQuota[]> {
    const sessions = await this.discoverLiveSessions();
    const results: AccountQuota[] = [];
    for (const email of emails) {
      results.push(await this.resolveOne(email, sessions, options));
    }
    return results;
  }
}
