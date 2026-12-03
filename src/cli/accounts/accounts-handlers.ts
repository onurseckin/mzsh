import type { AccountsService } from '../../infrastructure/accounts/accounts-service';
import type { AccountsTuiPresentOptions } from '../../infrastructure/accounts/accounts-tui';
import { PROFILE_EXIT_CODES, type CommandOutcome } from '../profile-switcher/outcome-envelope';
import type { ParsedAccountsCommand } from './accounts-commands';
import {
  failureOutcome,
  formatBundleDetailOutcome,
  formatDoctorOutcome,
  formatListOutcome,
  formatProfileDetailOutcome,
  formatProviderShowOutcome,
  formatProvidersListOutcome,
  formatStatusOutcome,
} from './accounts-output';
import { runAccountsMenu } from './accounts-passthrough';

type BundleCommand = Extract<ParsedAccountsCommand, { kind: 'bundle' }>;
type ProfileCommand = Extract<ParsedAccountsCommand, { kind: 'profile' }>;
type ProviderCommand = Extract<ParsedAccountsCommand, { kind: 'provider' }>;

export interface AccountsHandlersOptions {
  readonly env?: NodeJS.ProcessEnv;
  readonly presentOptions?: AccountsTuiPresentOptions;
}

export class AccountsHandlers {
  private readonly service: AccountsService;
  private readonly env: NodeJS.ProcessEnv | undefined;
  private readonly presentOptions: AccountsTuiPresentOptions | undefined;

  constructor(service: AccountsService, options: AccountsHandlersOptions = {}) {
    this.service = service;
    this.env = options.env;
    this.presentOptions = options.presentOptions;
  }

  private handleUseBundle(
    name: string,
    clean: boolean,
    global: boolean,
    activeEnv: NodeJS.ProcessEnv
  ): CommandOutcome {
    const result = this.service.useBundle(name, { clean, global, env: activeEnv });
    if (!result.ok) {
      return failureOutcome(result.message);
    }
    return {
      exitCode: PROFILE_EXIT_CODES.OK,
      ...(result.exportScript ? { shell: result.exportScript } : {}),
      note: result.message,
      json: {
        bundle: result.bundle?.name,
        appliedProviders: result.appliedProviders,
        clearedProviders: result.clearedProviders,
        global: result.setGlobal,
      },
    };
  }

  private handleGlobalBundle(name: string): CommandOutcome {
    const result = this.service.setGlobalBundle(name);
    return result.ok
      ? {
          exitCode: PROFILE_EXIT_CODES.OK,
          text: result.message,
          json: { globalBundle: result.bundle?.name, appliedProviders: result.appliedProviders },
        }
      : failureOutcome(result.message);
  }

  private handleBundle(cmd: BundleCommand, activeEnv: NodeJS.ProcessEnv): CommandOutcome {
    if (cmd.action === 'list') {
      const bundles = this.service.bridge.store.listBundles();
      if (bundles.length === 0) {
        return {
          exitCode: PROFILE_EXIT_CODES.OK,
          text: 'No bundles configured yet.',
          json: { bundles: [] },
        };
      }
      const text = bundles
        .map((bundle) => {
          const bindings = Object.entries(bundle.providers)
            .map(([pid, b]) =>
              b.workspace ? `${pid}=${b.account}:${b.workspace}` : `${pid}=${b.account}`
            )
            .join(', ');
          return `${bundle.name.padEnd(16)} ${bindings}`;
        })
        .join('\n');
      return { exitCode: PROFILE_EXIT_CODES.OK, text, json: { bundles } };
    }
    if (cmd.action === 'show') {
      const found = this.service.bridge.store.findBundle(cmd.name ?? '');
      return found.bundle
        ? formatBundleDetailOutcome(found.bundle)
        : failureOutcome(found.error ?? 'Bundle not found.');
    }
    if (cmd.action === 'add' || cmd.action === 'edit') {
      const updated = this.service.upsertBundle({
        name: cmd.name ?? '',
        description: cmd.description,
        setEntries: cmd.setEntries,
        removeProviders: cmd.removeProviders,
        mode: cmd.action,
      });
      return updated.ok
        ? formatBundleDetailOutcome(updated.bundle)
        : failureOutcome(updated.message);
    }
    if (cmd.action === 'remove') {
      const removed = this.service.removeBundle(cmd.name ?? '');
      return removed.ok
        ? { exitCode: PROFILE_EXIT_CODES.OK, text: removed.message, json: { removed: cmd.name } }
        : failureOutcome(removed.message);
    }
    if (cmd.action === 'use') {
      return this.handleUseBundle(cmd.name ?? '', cmd.clean, cmd.global, activeEnv);
    }
    return this.handleGlobalBundle(cmd.name ?? '');
  }

  private handleProfile(cmd: ProfileCommand, activeEnv: NodeJS.ProcessEnv): CommandOutcome {
    if (cmd.action === 'list') {
      const res = this.service.list({ providerQuery: cmd.provider, env: activeEnv });
      return res.ok ? formatListOutcome(res.report) : failureOutcome(res.message);
    }
    const provider = cmd.provider ?? '';
    const profile = cmd.profile ?? '';
    if (cmd.action === 'show') {
      const desc = this.service.bridge.resolveDescriptor(provider);
      if (desc === undefined) return failureOutcome(`Unknown provider "${provider}".`);
      const found = this.service.bridge.store.findProfile(desc.id, profile);
      if (!found.profile) return failureOutcome(found.error ?? `Profile "${profile}" not found.`);
      const isGlobal =
        this.service.bridge.store.readRegistry().globalProfiles[desc.id] === found.profile.id;
      return formatProfileDetailOutcome(found.profile, isGlobal);
    }
    if (cmd.action === 'add' || cmd.action === 'edit') {
      const updated = this.service.upsertProfile({
        providerQuery: provider,
        profileId: profile,
        description: cmd.description,
        configDir: cmd.configDir,
        isolated: cmd.isolated,
        envEntries: cmd.envEntries,
        unsetEnvKeys: cmd.unsetEnvKeys,
        setGlobal: cmd.global,
        mode: cmd.action,
      });
      if (!updated.ok) return failureOutcome(updated.message);
      const isGlobal =
        this.service.bridge.store.readRegistry().globalProfiles[updated.profile.provider] ===
        updated.profile.id;
      return formatProfileDetailOutcome(updated.profile, isGlobal);
    }
    if (cmd.action === 'remove') {
      const removed = this.service.removeProfile(provider, profile);
      return removed.ok
        ? {
            exitCode: PROFILE_EXIT_CODES.OK,
            text: removed.message,
            json: { provider, removed: profile },
          }
        : failureOutcome(removed.message);
    }
    if (cmd.action === 'global') {
      const result = this.service.setGlobalProviderAccount(provider, profile, {
        workspace: cmd.workspace,
        clearWorkspace: cmd.clearWorkspace,
      });
      return result.ok
        ? {
            exitCode: PROFILE_EXIT_CODES.OK,
            text: result.message,
            json: {
              provider: result.provider,
              globalAccount: result.accountId,
              workspace: result.workspace,
            },
          }
        : failureOutcome(result.message);
    }

    const result = this.service.useProviderAccount(provider, profile, {
      workspace: cmd.workspace,
      clearWorkspace: cmd.clearWorkspace,
      global: cmd.global,
      env: activeEnv,
    });
    return result.ok
      ? {
          exitCode: PROFILE_EXIT_CODES.OK,
          ...(result.exportScript ? { shell: result.exportScript } : {}),
          note: result.message,
          json: {
            provider: result.provider,
            account: result.accountId,
            workspace: result.workspace,
            global: result.setGlobal,
          },
        }
      : failureOutcome(result.message);
  }

  private handleProvider(cmd: ProviderCommand, activeEnv: NodeJS.ProcessEnv): CommandOutcome {
    if (cmd.action === 'list') {
      return formatProvidersListOutcome(this.service.bridge.listDescriptors());
    }
    if (cmd.action === 'show') {
      const desc = this.service.bridge.resolveDescriptor(cmd.id ?? '');
      if (desc === undefined) return failureOutcome(`Unknown provider "${cmd.id}".`);
      const installed = this.service.bridge.isCliInstalled(desc.cliBinary, activeEnv);
      const customDef = this.service.bridge.store.readRegistry().customProviders[desc.id];
      return formatProviderShowOutcome(desc, installed, customDef);
    }
    if (cmd.action === 'add') {
      const added = this.service.addCustomProvider({
        id: cmd.id ?? '',
        displayName: cmd.displayName ?? cmd.id ?? '',
        cliBinary: cmd.cliBinary,
        summary: cmd.summary,
        allowedEnvVars: cmd.allowedEnvVars,
        supportsConfigDir: cmd.supportsConfigDir,
      });
      if (!added.ok) return failureOutcome(added.message);
      const desc = this.service.bridge.resolveDescriptor(added.provider.id);
      return desc !== undefined
        ? formatProviderShowOutcome(
            desc,
            this.service.bridge.isCliInstalled(desc.cliBinary, activeEnv),
            added.provider
          )
        : {
            exitCode: PROFILE_EXIT_CODES.OK,
            text: `Added provider "${added.provider.id}".`,
            json: { provider: added.provider },
          };
    }
    const removed = this.service.removeCustomProvider(cmd.id ?? '');
    return removed.ok
      ? { exitCode: PROFILE_EXIT_CODES.OK, text: removed.message, json: { removed: cmd.id } }
      : failureOutcome(removed.message);
  }

  public async dispatch(cmd: ParsedAccountsCommand): Promise<CommandOutcome> {
    const activeEnv = this.env ?? process.env;
    if (cmd.kind === 'menu') {
      return runAccountsMenu(this.service, { env: activeEnv, presentOptions: this.presentOptions });
    }
    if (cmd.kind === 'status') {
      const res = this.service.status({ providerQuery: cmd.provider, env: activeEnv });
      return res.ok ? formatStatusOutcome(res.report) : failureOutcome(res.message);
    }
    if (cmd.kind === 'list') {
      const res = this.service.list({ providerQuery: cmd.provider, env: activeEnv });
      return res.ok ? formatListOutcome(res.report) : failureOutcome(res.message);
    }
    if (cmd.kind === 'useBundle') {
      return this.handleUseBundle(cmd.name, cmd.clean, cmd.global, activeEnv);
    }
    if (cmd.kind === 'globalBundle') {
      return this.handleGlobalBundle(cmd.name);
    }
    if (cmd.kind === 'clear') {
      const res = this.service.clearShell(cmd.provider);
      return res.ok
        ? {
            exitCode: PROFILE_EXIT_CODES.OK,
            shell: res.exportScript,
            note: res.message,
            json: { cleared: cmd.provider ?? 'all' },
          }
        : failureOutcome(res.message);
    }
    if (cmd.kind === 'bundle') return this.handleBundle(cmd, activeEnv);
    if (cmd.kind === 'profile') return this.handleProfile(cmd, activeEnv);
    if (cmd.kind === 'provider') return this.handleProvider(cmd, activeEnv);
    if (cmd.kind === 'doctor') {
      return formatDoctorOutcome(
        this.service.doctor({ repair: cmd.repair, providerQuery: cmd.provider, env: activeEnv })
      );
    }
    return failureOutcome('Unsupported command state.');
  }
}
