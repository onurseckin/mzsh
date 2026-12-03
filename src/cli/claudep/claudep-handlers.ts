import type { ClaudepResult } from '../../domain/claudep/claudep-types';
import { ClaudepService } from '../../infrastructure/claudep/claudep-service';
import type { AccountQuota } from '../../infrastructure/claudep/claudep-quota-service';
import { ClaudepRecovery } from '../../infrastructure/claudep/claudep-recovery';
import { ClaudepInteractive } from './claudep-interactive';
import {
  renderJson,
  serializeAccount,
  serializeHealth,
  serializeQuota,
  serializeSessions,
  type CommandOutcome,
} from './claudep-output';

export const NO_CANDIDATE_EXIT_CODE = 3;

function failure(message: string): CommandOutcome {
  return { exitCode: 1, error: message };
}

export class ClaudepHandlers {
  private readonly service: ClaudepService;

  constructor(service: ClaudepService) {
    this.service = service;
  }

  private fromResult(result: ClaudepResult, json?: Record<string, unknown>): CommandOutcome {
    if (!result.success) {
      return failure(result.message ?? 'Command failed.');
    }
    return {
      exitCode: 0,
      ...(result.action === 'export' ? { shell: result.payload } : { text: result.payload }),
      ...(result.message !== undefined ? { note: result.message } : {}),
      json,
    };
  }

  public use(query: string): CommandOutcome {
    const result = this.service.useAccount(query);
    if (!result.success) {
      return failure(result.message ?? `Could not use "${query}".`);
    }
    const found = this.service.vault.findAccount(query);
    const email = found.account?.email ?? query;
    const exported = this.service.buildEnvironmentExport(email);
    return this.fromResult(result, {
      account: exported.email,
      shadowHome: exported.shadowHome,
      realHome: exported.realHome,
      env: {
        CLAUDEP_ACCOUNT: exported.email,
        CLAUDEP_HOME: exported.shadowHome,
        CLAUDEP_REAL_HOME: exported.realHome,
      },
    });
  }

  public setGlobal(query: string): CommandOutcome {
    const result = this.service.syncGlobal(query);
    return this.fromResult(result, { globalAccount: this.service.vault.getGlobalAccount() });
  }

  public sync(query?: string): CommandOutcome {
    if (query !== undefined && query.trim().length > 0) {
      return this.setGlobal(query);
    }
    const scope = this.service.readScope();
    const target = scope.sessionAccount ?? scope.globalAccount;
    if (target === null) {
      return failure('No account is bound to this shell and no global default is set.');
    }
    return this.setGlobal(target);
  }

  public async list(refresh: boolean): Promise<CommandOutcome> {
    const scope = this.service.readScope();
    const entries = await this.service.gatherQuota(refresh);
    const json = {
      sessionAccount: scope.sessionAccount,
      globalAccount: scope.globalAccount,
      accounts: entries.map((entry) =>
        serializeAccount(entry, scope.sessionAccount, scope.globalAccount)
      ),
    };
    if (entries.length === 0) {
      return { exitCode: 0, text: 'No accounts yet. Run `claudep login`.', json };
    }
    const text = entries
      .map((entry) => {
        const badges = `${entry.email === scope.sessionAccount ? 'S' : ' '}${
          entry.email === scope.globalAccount ? 'G' : ' '
        }`;
        const live = entry.liveSessions.length > 0 ? `${entry.liveSessions.length} running` : '';
        return `${badges} ${entry.email.padEnd(32)} ${ClaudepService.describeQuota(entry).padEnd(24)} ${live}`.trimEnd();
      })
      .join('\n');
    return { exitCode: 0, text, json };
  }

  private async gatherFor(query: string | undefined, cached: boolean): Promise<AccountQuota[]> {
    if (query === undefined || query.trim().length === 0) {
      return this.service.gatherQuota(!cached);
    }
    const found = this.service.vault.findAccount(query);
    if (!found.account) {
      return [];
    }
    return this.service.quota.gather([found.account.email], { allowSpawn: !cached });
  }

  public async quota(query: string | undefined, cached: boolean): Promise<CommandOutcome> {
    if (query !== undefined && query.trim().length > 0) {
      const found = this.service.vault.findAccount(query);
      if (!found.account) {
        return failure(found.error ?? `Account "${query}" is not in the vault.`);
      }
    }
    const entries = await this.gatherFor(query, cached);
    if (entries.length === 0) {
      return { exitCode: 0, text: 'No accounts yet. Run `claudep login`.', json: { accounts: [] } };
    }
    const scope = this.service.readScope();
    return {
      exitCode: 0,
      text: entries
        .map((entry) => `${entry.email.padEnd(32)} ${ClaudepService.describeQuota(entry)}`)
        .join('\n'),
      json: {
        accounts: entries.map((entry) =>
          serializeAccount(entry, scope.sessionAccount, scope.globalAccount)
        ),
      },
    };
  }

  public async best(minimum: number | undefined, cached: boolean): Promise<CommandOutcome> {
    const { entries, best } = await this.service.chooseBest(!cached, minimum);
    if (best === null) {
      const detail =
        minimum === undefined
          ? 'No account has a usable quota reading.'
          : `No account has at least ${minimum}% remaining.`;
      return { exitCode: NO_CANDIDATE_EXIT_CODE, error: detail, json: { account: null } };
    }
    const entry = entries.find((candidate) => candidate.email === best.email);
    return {
      exitCode: 0,
      text: best.email,
      json: {
        account: best.email,
        remainingPercentage: best.remainingPercentage,
        quota: serializeQuota(entry?.snapshot ?? null),
      },
    };
  }

  public async auto(threshold: number, cached: boolean): Promise<CommandOutcome> {
    const { outcome } = await this.service.planAutoSwitch(!cached, threshold);

    if (!outcome.switched) {
      return {
        exitCode: outcome.stuck ? NO_CANDIDATE_EXIT_CODE : 0,
        text: outcome.reason,
        json: { switched: false, from: outcome.from, to: null, reason: outcome.reason },
      };
    }

    const applied = this.use(outcome.to);
    if (applied.exitCode !== 0) {
      return applied;
    }
    return {
      ...applied,
      note: `Switched to ${outcome.to}. ${outcome.reason}`,
      json: {
        switched: true,
        from: outcome.from,
        to: outcome.to,
        reason: outcome.reason,
        ...applied.json,
      },
    };
  }

  public current(): CommandOutcome {
    const scope = this.service.readScope();
    return {
      exitCode: 0,
      text: [
        `this shell  ${scope.sessionAccount ?? '(unset — this shell follows the global default)'}`,
        `global      ${scope.globalAccount ?? '(none)'}`,
      ].join('\n'),
      json: { sessionAccount: scope.sessionAccount, globalAccount: scope.globalAccount },
    };
  }

  public async login(email?: string): Promise<CommandOutcome> {
    const result = await this.service.login(email);
    if (!result.success) {
      return failure(result.message ?? 'Sign-in did not complete.');
    }
    return this.fromResult(result, {
      accounts: this.service.vault.listAccounts().map((a) => a.email),
    });
  }

  public async claim(email: string): Promise<CommandOutcome> {
    const result = await this.service.claim(email);
    if (!result.success) {
      return failure(result.message ?? 'Nothing was claimed.');
    }
    return this.fromResult(result, {
      accounts: this.service.vault.listAccounts().map((a) => a.email),
    });
  }

  public async importCurrent(): Promise<CommandOutcome> {
    const result = await this.service.importCurrent();
    return this.fromResult(result, { globalAccount: this.service.vault.getGlobalAccount() });
  }

  public logout(query: string): CommandOutcome {
    const result = this.service.removeAccount(query);
    return this.fromResult(result, {
      accounts: this.service.vault.listAccounts().map((account) => account.email),
    });
  }

  public async doctor(repair: boolean): Promise<CommandOutcome> {
    const scope = this.service.readScope();
    const sessions = await this.service.quota.discoverLiveSessions();
    const repairs = repair ? this.service.repairAccounts() : [];
    const health = this.service.inspectAccounts();
    const environment = this.service.inspectEnvironment();
    const needsRepair = ClaudepRecovery.needsRepair(health, environment);

    const lines = [
      `vault             ${this.service.paths.vaultRoot}`,
      `keychain mode     ${this.service.layered ? 'layered (falls back to login keychain)' : 'strict'}`,
      `claude install    ${environment.installDrift.installMode}${
        environment.installDrift.staleStatePaths.length > 0
          ? ` (STALE native metadata in ${environment.installDrift.staleStatePaths.length} state file(s))`
          : ''
      }`,
      `claude desktop    ${environment.desktopProfile.status}${
        environment.desktopProfile.appRunning ? ' (running)' : ''
      }`,
      `this shell        ${scope.sessionAccount ?? '(unset)'}`,
      `global default    ${scope.globalAccount ?? '(none)'}`,
      `accounts          ${health.length}`,
      `running claude    ${sessions.length}`,
      ...sessions.map((session) => `  pid ${session.pid}  ${session.email}`),
      '',
      'stored sign-ins',
    ];
    if (health.length === 0) {
      lines.push('  none yet — run `claudep login`');
    }
    for (const entry of health) {
      lines.push(
        `  ${entry.email.padEnd(32)} ${entry.hasCredential ? 'stored' : 'MISSING — re-run `claudep login`'}`,
        `    keychain  ${entry.keychainPath}`
      );
      if (entry.credentialExpiry !== null) {
        lines.push(`    refreshed until ${entry.credentialExpiry}`);
      }
      const copies = [
        entry.backups.store ? 'claudep store' : null,
        entry.backups.login ? 'login keychain' : null,
      ].filter((copy): copy is string => copy !== null);
      lines.push(
        copies.length > 0
          ? `    copies    ${copies.join(' + ')}`
          : '    copies    NONE — nothing to recover from if this sandbox is lost'
      );
      if (!entry.sandboxReady) {
        lines.push('    sandbox missing — it is rebuilt on the next `claudep use`');
      }
      if (entry.strayEntries.length > 0) {
        lines.push(`    only inside this sandbox: ${entry.strayEntries.join(', ')}`);
      }
      if (entry.staleExcludedSymlinks.length > 0) {
        lines.push(`    stale excluded symlinks: ${entry.staleExcludedSymlinks.join(', ')}`);
      }
    }

    if (repairs.length > 0) {
      lines.push('', 'repairs');
      for (const step of repairs) {
        lines.push(`  ${step.email.padEnd(32)} ${step.action}`);
      }
    } else if (repair) {
      lines.push('', 'repairs', '  nothing needed — every account is whole');
    } else if (needsRepair) {
      lines.push(
        '',
        'run `claudep doctor --repair` to repair install state, desktop link, sign-ins, and copies'
      );
    }
    lines.push('', `backup store  ${this.service.paths.backupKeychain}`);

    return {
      exitCode: 0,
      text: lines.join('\n'),
      json: {
        vault: this.service.paths.vaultRoot,
        backupStore: this.service.paths.backupKeychain,
        keychainMode: this.service.layered ? 'layered' : 'strict',
        installDrift: environment.installDrift,
        desktopProfile: environment.desktopProfile,
        sessionAccount: scope.sessionAccount,
        globalAccount: scope.globalAccount,
        liveSessions: serializeSessions(sessions),
        accounts: health.map(serializeHealth),
        needsRepair,
        repairs,
      },
    };
  }

  public async menu(): Promise<CommandOutcome> {
    const result = await new ClaudepInteractive(this.service).run();
    if (!result.success) {
      return failure(result.message ?? 'The menu could not be opened.');
    }
    return this.fromResult(result);
  }
}

export { renderJson };
