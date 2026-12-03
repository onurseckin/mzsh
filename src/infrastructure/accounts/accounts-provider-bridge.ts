import { statSync } from 'node:fs';
import { delimiter, join } from 'node:path';
import {
  buildProfileExportScript,
  buildProviderClearScript,
} from '../../domain/accounts/accounts-export';
import { AccountsPaths } from '../../domain/accounts/accounts-paths';
import { findProviderDescriptor, resolveProviders } from '../../domain/accounts/accounts-providers';
import { AccountsStore } from '../../domain/accounts/accounts-store';
import type {
  ProviderDescriptor,
  ProviderScopeSummary,
} from '../../domain/accounts/accounts-types';
import { AgypPaths } from '../../domain/agyp/agyp-paths';
import { ClaudepPaths } from '../../domain/claudep/claudep-paths';
import { resolveRealHome } from '../../domain/profile-switcher/real-home';
import { matchRailwaypWorkspace } from '../../domain/railwayp/railwayp-matcher';
import { RailwaypPaths } from '../../domain/railwayp/railwayp-paths';
import { AgypService } from '../agyp/agyp-service';
import { ClaudepService } from '../claudep/claudep-service';
import { RailwaypService } from '../railwayp/railwayp-service';
import { ensureProfileStoragePath } from './accounts-crud';
import { inspectProviderDiagnostics } from './accounts-diagnostics';
import type {
  AccountsProviderBridgeDependencies,
  AccountsSwitchOptions,
  ProviderAccountEntry,
  ProviderDiagnostics,
  ProviderSwitchOutcome,
} from './accounts-service-types';

interface EmailVaultTarget {
  readonly service: AgypService | ClaudepService;
  readonly accountEnvVar: 'AGYP_ACCOUNT' | 'CLAUDEP_ACCOUNT';
}

function isExecutableFile(filePath: string): boolean {
  try {
    const stat = statSync(filePath);
    return stat.isFile() && (stat.mode & 0o111) !== 0;
  } catch {
    return false;
  }
}

/** Pure filesystem PATH lookup avoiding subprocess spawning. */
export function findExecutableInPath(
  binary: string,
  pathEnv: string = process.env.PATH ?? ''
): boolean {
  if (binary.includes('/')) {
    return isExecutableFile(binary);
  }
  return pathEnv
    .split(delimiter)
    .map((dir) => dir.trim())
    .some((dir) => dir.length > 0 && isExecutableFile(join(dir, binary)));
}

function normalizeNonEmpty(value: string | undefined, lowercase: boolean): string | null {
  const clean = value?.trim() ?? '';
  if (clean.length === 0) return null;
  return lowercase ? clean.toLowerCase() : clean;
}

function toRailwayOutcome(result: {
  readonly ok: boolean;
  readonly account: { readonly email: string; readonly slug: string } | null;
  readonly workspace: { readonly name: string } | null;
  readonly exportScript: string | null;
  readonly message: string;
}): ProviderSwitchOutcome {
  return {
    ok: result.ok,
    accountId: result.account !== null ? result.account.email || result.account.slug : null,
    workspace: result.workspace?.name ?? null,
    exportScript: result.exportScript,
    message: result.message,
  };
}

/**
 * Unified adapter across vault-backed switchers (`agyp`, `claudep`, `railwayp`),
 * built-in env/config-dir tools, and user-registered custom providers.
 */
export class AccountsProviderBridge {
  public readonly realHome: string;
  public readonly paths: AccountsPaths;
  public readonly store: AccountsStore;
  public readonly agyp: AgypService;
  public readonly claudep: ClaudepService;
  public readonly railwayp: RailwaypService;
  private readonly defaultEnv: NodeJS.ProcessEnv | undefined;
  private readonly commandExistsFn: (binary: string, env: NodeJS.ProcessEnv) => boolean;

  constructor(dependencies: AccountsProviderBridgeDependencies = {}) {
    this.realHome = resolveRealHome(dependencies.realHome);
    this.defaultEnv = dependencies.env;
    this.paths = dependencies.paths ?? new AccountsPaths(this.realHome, dependencies.xdgConfigHome);
    this.store = dependencies.store ?? new AccountsStore(this.paths);
    this.agyp = dependencies.agyp ?? new AgypService({ paths: new AgypPaths(this.realHome) });
    this.claudep =
      dependencies.claudep ?? new ClaudepService({ paths: new ClaudepPaths(this.realHome) });
    this.railwayp =
      dependencies.railwayp ??
      new RailwaypService({ paths: new RailwaypPaths(this.realHome), env: dependencies.env });
    this.commandExistsFn =
      dependencies.commandExists ?? ((binary, env) => findExecutableInPath(binary, env.PATH ?? ''));
  }

  private resolveEnv(env?: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
    return env ?? this.defaultEnv ?? process.env;
  }

  private emailVaultTarget(providerId: string): EmailVaultTarget | null {
    if (providerId === 'agyp') {
      return { service: this.agyp, accountEnvVar: 'AGYP_ACCOUNT' };
    }
    if (providerId === 'claudep') {
      return { service: this.claudep, accountEnvVar: 'CLAUDEP_ACCOUNT' };
    }
    return null;
  }

  public listDescriptors(): readonly ProviderDescriptor[] {
    return resolveProviders(this.store.readRegistry().customProviders);
  }

  public resolveDescriptor(query: string): ProviderDescriptor | undefined {
    return findProviderDescriptor(query, this.store.readRegistry().customProviders);
  }

  public isCliInstalled(cliBinary: string, env?: NodeJS.ProcessEnv): boolean {
    return this.commandExistsFn(cliBinary, this.resolveEnv(env));
  }

  public listAccounts(
    descriptor: ProviderDescriptor,
    env?: NodeJS.ProcessEnv
  ): readonly ProviderAccountEntry[] {
    const activeEnv = this.resolveEnv(env);
    const emailTarget = this.emailVaultTarget(descriptor.id);
    if (emailTarget !== null) {
      const session = normalizeNonEmpty(activeEnv[emailTarget.accountEnvVar], true);
      const global = emailTarget.service.vault.getGlobalAccount();
      return emailTarget.service.vault.listAccounts().map((account) => ({
        id: account.email,
        label: account.email,
        isSession: account.email === session,
        isGlobal: account.email === global,
      }));
    }
    if (descriptor.id === 'railwayp') {
      return this.railwayp.listAccounts(activeEnv).map((entry) => ({
        id: entry.account.email || entry.account.slug,
        label: entry.account.email || entry.account.slug,
        isSession: entry.isShellAccount,
        isGlobal: entry.isGlobalAccount,
        ...(entry.activeWorkspace !== null ? { detail: entry.activeWorkspace.name } : {}),
        workspaces: entry.account.workspaces.map((ws) => ws.name),
      }));
    }

    const registry = this.store.readRegistry();
    const session = normalizeNonEmpty(activeEnv[descriptor.primaryEnvVar], false);
    const global = registry.globalProfiles[descriptor.id] ?? null;
    return this.store.listProfiles(descriptor.id).map((profile) => ({
      id: profile.id,
      label: profile.id,
      isSession: profile.id === session,
      isGlobal: profile.id === global,
      ...(profile.description !== undefined ? { detail: profile.description } : {}),
      env: profile.env,
      ...(profile.configDir !== undefined ? { configDir: profile.configDir } : {}),
    }));
  }

  public getScopeSummary(
    descriptor: ProviderDescriptor,
    env?: NodeJS.ProcessEnv
  ): ProviderScopeSummary {
    const activeEnv = this.resolveEnv(env);
    const base = {
      provider: descriptor.id,
      displayName: descriptor.displayName,
      tier: descriptor.tier,
      installed: this.isCliInstalled(descriptor.cliBinary, activeEnv),
    };
    const emailTarget = this.emailVaultTarget(descriptor.id);
    if (emailTarget !== null) {
      const shellAccount = normalizeNonEmpty(activeEnv[emailTarget.accountEnvVar], true);
      const globalAccount = emailTarget.service.vault.getGlobalAccount();
      return {
        ...base,
        shellAccount,
        globalAccount,
        effectiveAccount: shellAccount ?? globalAccount,
        accountCount: emailTarget.service.vault.listAccounts().length,
      };
    }
    if (descriptor.id === 'railwayp') {
      const st = this.railwayp.currentStatus(activeEnv);
      const railName = (acc: typeof st.globalAccount, raw: string | null = null): string | null =>
        acc !== null ? acc.email || acc.slug : raw;
      return {
        ...base,
        shellAccount: railName(st.shellAccount, st.shellScope.account),
        shellWorkspace: st.shellWorkspace?.name ?? null,
        globalAccount: railName(st.globalAccount),
        globalWorkspace: st.globalWorkspace?.name ?? null,
        effectiveAccount: railName(st.effectiveAccount),
        effectiveWorkspace: st.effectiveWorkspace?.name ?? null,
        accountCount: this.railwayp.vault.load().accounts.length,
      };
    }

    const shellAccount = normalizeNonEmpty(activeEnv[descriptor.primaryEnvVar], false);
    const globalAccount = this.store.readRegistry().globalProfiles[descriptor.id] ?? null;
    return {
      ...base,
      shellAccount,
      globalAccount,
      effectiveAccount: shellAccount ?? globalAccount,
      accountCount: this.store.listProfiles(descriptor.id).length,
    };
  }

  /** Read-only existence verification used by `doctor` and `setGlobalBundle`. */
  public verifyAccountExists(
    descriptor: ProviderDescriptor,
    query: string,
    workspace?: string
  ): { readonly ok: true } | { readonly ok: false; readonly message: string } {
    const emailTarget = this.emailVaultTarget(descriptor.id);
    if (emailTarget !== null) {
      const found = emailTarget.service.vault.findAccount(query);
      return found.account !== null
        ? { ok: true }
        : {
            ok: false,
            message: found.error ?? `Account "${query}" not found in ${descriptor.id}.`,
          };
    }
    if (descriptor.id === 'railwayp') {
      const matched = this.railwayp.vault.findAccount(query);
      if (!matched.ok) return { ok: false, message: matched.error };
      if (workspace !== undefined && workspace.trim().length > 0) {
        const ws = matchRailwaypWorkspace(matched.item.workspaces, workspace);
        if (!ws.ok) return { ok: false, message: ws.error };
      }
      return { ok: true };
    }
    const found = this.store.findProfile(descriptor.id, query);
    return found.profile !== undefined
      ? { ok: true }
      : { ok: false, message: found.error ?? `Profile "${query}" not found for ${descriptor.id}.` };
  }

  private applyNativeProfile(
    descriptor: ProviderDescriptor,
    query: string,
    mode: 'use' | 'global'
  ): ProviderSwitchOutcome {
    const found = this.store.findProfile(descriptor.id, query);
    if (!found.profile)
      return {
        ok: false,
        message: found.error ?? `Profile "${query}" not found for ${descriptor.id}.`,
      };
    if (mode === 'global') {
      this.store.setGlobalProfile(descriptor.id, found.profile.id);
      return {
        ok: true,
        accountId: found.profile.id,
        message: `Global ${descriptor.id} default is now ${found.profile.id}.`,
      };
    }
    if (found.profile.configDir !== undefined && found.profile.configDir.length > 0) {
      ensureProfileStoragePath(descriptor, found.profile.configDir);
    }
    return {
      ok: true,
      accountId: found.profile.id,
      exportScript: buildProfileExportScript(descriptor, found.profile).script,
      message: `Switched this shell's ${descriptor.id} profile to ${found.profile.id}.`,
    };
  }

  private applyEmailVault(
    descriptor: ProviderDescriptor,
    target: EmailVaultTarget,
    query: string,
    mode: 'use' | 'global'
  ): ProviderSwitchOutcome {
    const result =
      mode === 'use' ? target.service.useAccount(query) : target.service.syncGlobal(query);
    if (!result.success)
      return {
        ok: false,
        message: result.message ?? `Could not update ${descriptor.id} for "${query}".`,
      };
    const accountId = target.service.vault.findAccount(query).account?.email ?? query;
    return mode === 'use'
      ? {
          ok: true,
          accountId,
          exportScript: result.action === 'export' ? (result.payload ?? null) : null,
          message: result.message ?? `Switched ${descriptor.id} to ${accountId}.`,
        }
      : {
          ok: true,
          accountId,
          message: result.payload ?? result.message ?? `Updated ${descriptor.id} global default.`,
        };
  }

  public useAccount(
    descriptor: ProviderDescriptor,
    query: string,
    options: AccountsSwitchOptions = {}
  ): ProviderSwitchOutcome {
    const emailTarget = this.emailVaultTarget(descriptor.id);
    if (emailTarget !== null) return this.applyEmailVault(descriptor, emailTarget, query, 'use');
    if (descriptor.id === 'railwayp') {
      return toRailwayOutcome(
        this.railwayp.useAccount(query, {
          workspace: options.workspace,
          clearWorkspace: options.clearWorkspace,
          env: this.resolveEnv(options.env),
        })
      );
    }
    return this.applyNativeProfile(descriptor, query, 'use');
  }

  public setGlobal(
    descriptor: ProviderDescriptor,
    query: string,
    options: AccountsSwitchOptions = {}
  ): ProviderSwitchOutcome {
    const emailTarget = this.emailVaultTarget(descriptor.id);
    if (emailTarget !== null) return this.applyEmailVault(descriptor, emailTarget, query, 'global');
    if (descriptor.id === 'railwayp') {
      return toRailwayOutcome({
        ...this.railwayp.setGlobalAccount(query, {
          workspace: options.workspace,
          clearWorkspace: options.clearWorkspace,
        }),
        exportScript: null,
      });
    }
    return this.applyNativeProfile(descriptor, query, 'global');
  }

  public clearShell(descriptor: ProviderDescriptor): ProviderSwitchOutcome {
    const emailTarget = this.emailVaultTarget(descriptor.id);
    if (emailTarget !== null) {
      return {
        ok: true,
        exportScript: emailTarget.service.buildClearEnvironmentExport(),
        message: `Cleared shell-scoped ${descriptor.id} overrides.`,
      };
    }
    if (descriptor.id === 'railwayp') {
      const result = this.railwayp.clearShell();
      return { ok: result.ok, exportScript: result.exportScript, message: result.message };
    }
    return {
      ok: true,
      exportScript: buildProviderClearScript(descriptor),
      message: `Cleared shell-scoped ${descriptor.id} profile overrides.`,
    };
  }

  public inspectDiagnostics(
    descriptor: ProviderDescriptor,
    repair: boolean,
    env?: NodeJS.ProcessEnv
  ): ProviderDiagnostics {
    return inspectProviderDiagnostics(this, descriptor, repair, this.resolveEnv(env));
  }
}
