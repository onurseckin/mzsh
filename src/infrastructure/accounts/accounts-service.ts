import {
  buildBundleVariableExport,
  computeBundleDrift,
} from '../../domain/accounts/accounts-export';
import type {
  AccountBundle,
  BundleBinding,
  ProviderDescriptor,
} from '../../domain/accounts/accounts-types';
import {
  addCustomProviderRecord,
  removeBundleRecord,
  removeCustomProviderRecord,
  removeProfileRecord,
  upsertBundleRecord,
  upsertProfileRecord,
} from './accounts-crud';
import { runAccountsDoctor } from './accounts-diagnostics';
import { AccountsProviderBridge } from './accounts-provider-bridge';
import type {
  AccountsDoctorOptions,
  AccountsDoctorReport,
  AccountsListReport,
  AccountsQueryOptions,
  AccountsStatusReport,
  AccountsSwitchOptions,
  BundleSwitchResult,
  BundleUpsertInput,
  CustomProviderInput,
  ProfileUpsertInput,
  ProviderUseResult,
} from './accounts-service-types';

/**
 * Coordinates multi-provider bundles, manual per-provider overrides, custom tool
 * profiles, and diagnostics across all supported CLIs and desktop profiles.
 */
export class AccountsService {
  public readonly bridge: AccountsProviderBridge;

  constructor(bridge: AccountsProviderBridge) {
    this.bridge = bridge;
  }

  private selectDescriptors(providerQuery?: string):
    | {
        readonly ok: true;
        readonly descriptors: readonly ProviderDescriptor[];
        readonly filtered: boolean;
      }
    | { readonly ok: false; readonly message: string } {
    const all = this.bridge.listDescriptors();
    if (providerQuery === undefined) {
      return { ok: true, descriptors: all, filtered: false };
    }
    const matched = this.bridge.resolveDescriptor(providerQuery);
    return matched !== undefined
      ? { ok: true, descriptors: [matched], filtered: true }
      : { ok: false, message: `Unknown provider "${providerQuery}".` };
  }

  public status(
    options: AccountsQueryOptions = {}
  ):
    | { readonly ok: true; readonly report: AccountsStatusReport }
    | { readonly ok: false; readonly message: string } {
    const selected = this.selectDescriptors(options.providerQuery);
    if (!selected.ok) return selected;

    const activeEnv = options.env ?? process.env;
    const allDescriptors = this.bridge.listDescriptors();
    const registry = this.bridge.store.readRegistry();
    const envBundle = activeEnv.MZSH_ACCOUNT_BUNDLE?.trim() || null;
    const effectiveBundle = envBundle ?? registry.activeGlobalBundle;
    const activeBundleDef =
      effectiveBundle !== null ? (registry.bundles[effectiveBundle] ?? null) : null;

    const allSummaries = allDescriptors.map((desc) => this.bridge.getScopeSummary(desc, activeEnv));
    const providers = selected.filtered
      ? selected.descriptors.map((desc) => this.bridge.getScopeSummary(desc, activeEnv))
      : allSummaries;

    return {
      ok: true,
      report: {
        realHome: this.bridge.realHome,
        xdgConfigHome: this.bridge.paths.xdgConfigHome,
        activeGlobalBundle: registry.activeGlobalBundle,
        envBundle,
        effectiveBundle,
        drift: computeBundleDrift(effectiveBundle, activeBundleDef, allSummaries),
        providers,
      },
    };
  }

  public list(
    options: AccountsQueryOptions = {}
  ):
    | { readonly ok: true; readonly report: AccountsListReport }
    | { readonly ok: false; readonly message: string } {
    const selected = this.selectDescriptors(options.providerQuery);
    if (!selected.ok) return selected;
    const activeEnv = options.env ?? process.env;
    return {
      ok: true,
      report: {
        bundles: this.bridge.store.listBundles(),
        providers: selected.descriptors.map((descriptor) => ({
          descriptor,
          installed: this.bridge.isCliInstalled(descriptor.cliBinary, activeEnv),
          accounts: this.bridge.listAccounts(descriptor, activeEnv),
        })),
      },
    };
  }

  private resolveBundleSteps(nameQuery: string):
    | {
        readonly ok: true;
        readonly bundle: AccountBundle;
        readonly steps: readonly { descriptor: ProviderDescriptor; binding: BundleBinding }[];
      }
    | { readonly ok: false; readonly message: string } {
    const found = this.bridge.store.findBundle(nameQuery);
    if (!found.bundle) {
      return { ok: false, message: found.error ?? `Bundle "${nameQuery}" not found.` };
    }
    const entries = Object.entries(found.bundle.providers);
    if (entries.length === 0) {
      return { ok: false, message: `Bundle "${found.bundle.name}" has no provider bindings.` };
    }
    const steps: Array<{ descriptor: ProviderDescriptor; binding: BundleBinding }> = [];
    for (const [providerId, binding] of entries) {
      const descriptor = this.bridge.resolveDescriptor(providerId);
      if (descriptor === undefined) {
        return {
          ok: false,
          message: `Bundle "${found.bundle.name}" references unknown provider "${providerId}".`,
        };
      }
      const verified = this.bridge.verifyAccountExists(
        descriptor,
        binding.account,
        binding.workspace
      );
      if (!verified.ok) {
        return {
          ok: false,
          message: `Bundle "${found.bundle.name}" invalid for ${descriptor.id} (${binding.account}): ${verified.message}`,
        };
      }
      steps.push({ descriptor, binding });
    }
    return { ok: true, bundle: found.bundle, steps };
  }

  public useBundle(nameQuery: string, options: AccountsSwitchOptions = {}): BundleSwitchResult {
    const resolved = this.resolveBundleSteps(nameQuery);
    if (!resolved.ok) {
      return resolved;
    }
    const activeEnv = options.env ?? process.env;
    const stepScripts: string[] = [];
    for (const step of resolved.steps) {
      const switched = this.bridge.useAccount(step.descriptor, step.binding.account, {
        workspace: step.binding.workspace,
        env: activeEnv,
      });
      if (!switched.ok) {
        return {
          ok: false,
          message: `Bundle "${resolved.bundle.name}" failed for ${step.descriptor.id}: ${switched.message}`,
        };
      }
      if (switched.exportScript) {
        stepScripts.push(switched.exportScript);
      }
    }

    const scriptParts: string[] = [];
    const clearedProviders: string[] = [];
    if (options.clean === true) {
      const includedIds = new Set(resolved.steps.map((step) => step.descriptor.id));
      for (const descriptor of this.bridge.listDescriptors()) {
        if (!includedIds.has(descriptor.id)) {
          const cleared = this.bridge.clearShell(descriptor);
          if (cleared.exportScript) {
            scriptParts.push(cleared.exportScript);
          }
          clearedProviders.push(descriptor.id);
        }
      }
    }
    scriptParts.push(...stepScripts, buildBundleVariableExport(resolved.bundle.name));

    if (options.global === true) {
      for (const step of resolved.steps) {
        const outcome = this.bridge.setGlobal(step.descriptor, step.binding.account, {
          workspace: step.binding.workspace,
        });
        if (!outcome.ok) {
          return {
            ok: false,
            message: `Bundle "${resolved.bundle.name}" switched shell, but failed global update for ${step.descriptor.id}: ${outcome.message}`,
          };
        }
      }
      this.bridge.store.setActiveGlobalBundle(resolved.bundle.name);
    }

    const appliedProviders = resolved.steps.map((step) => step.descriptor.id);
    return {
      ok: true,
      bundle: resolved.bundle,
      appliedProviders,
      clearedProviders,
      setGlobal: options.global === true,
      exportScript: scriptParts.join('\n'),
      message: `Switched to bundle "${resolved.bundle.name}" (${appliedProviders.join(', ')})${
        options.global === true ? ' and updated global defaults' : ''
      }.`,
    };
  }

  public setGlobalBundle(nameQuery: string): BundleSwitchResult {
    const resolved = this.resolveBundleSteps(nameQuery);
    if (!resolved.ok) {
      return resolved;
    }
    for (const step of resolved.steps) {
      const result = this.bridge.setGlobal(step.descriptor, step.binding.account, {
        workspace: step.binding.workspace,
      });
      if (!result.ok) {
        return {
          ok: false,
          message: `Failed setting global ${step.descriptor.id}: ${result.message}`,
        };
      }
    }
    this.bridge.store.setActiveGlobalBundle(resolved.bundle.name);
    return {
      ok: true,
      bundle: resolved.bundle,
      appliedProviders: resolved.steps.map((item) => item.descriptor.id),
      setGlobal: true,
      message: `Global default bundle is now "${resolved.bundle.name}".`,
    };
  }

  public useProviderAccount(
    providerQuery: string,
    accountQuery: string,
    options: AccountsSwitchOptions = {}
  ): ProviderUseResult {
    const descriptor = this.bridge.resolveDescriptor(providerQuery);
    if (descriptor === undefined) {
      return { ok: false, message: `Unknown provider "${providerQuery}".` };
    }
    const switched = this.bridge.useAccount(descriptor, accountQuery, options);
    if (!switched.ok) {
      return { ok: false, provider: descriptor.id, message: switched.message };
    }
    if (options.global === true) {
      const globalResult = this.bridge.setGlobal(descriptor, accountQuery, options);
      if (!globalResult.ok) {
        return { ok: false, provider: descriptor.id, message: globalResult.message };
      }
    }
    return {
      ok: true,
      provider: descriptor.id,
      accountId: switched.accountId,
      workspace: switched.workspace,
      setGlobal: options.global === true,
      exportScript: switched.exportScript,
      message: switched.message,
    };
  }

  public setGlobalProviderAccount(
    providerQuery: string,
    accountQuery: string,
    options: AccountsSwitchOptions = {}
  ): ProviderUseResult {
    const descriptor = this.bridge.resolveDescriptor(providerQuery);
    if (descriptor === undefined) {
      return { ok: false, message: `Unknown provider "${providerQuery}".` };
    }
    const result = this.bridge.setGlobal(descriptor, accountQuery, options);
    return {
      ok: result.ok,
      provider: descriptor.id,
      accountId: result.accountId,
      workspace: result.workspace,
      setGlobal: true,
      message: result.message,
    };
  }

  public clearShell(providerQuery?: string): {
    readonly ok: boolean;
    readonly message: string;
    readonly exportScript: string;
  } {
    if (providerQuery !== undefined) {
      const descriptor = this.bridge.resolveDescriptor(providerQuery);
      if (descriptor === undefined) {
        return { ok: false, message: `Unknown provider "${providerQuery}".`, exportScript: '' };
      }
      const cleared = this.bridge.clearShell(descriptor);
      return { ok: cleared.ok, message: cleared.message, exportScript: cleared.exportScript ?? '' };
    }

    const lines = this.bridge
      .listDescriptors()
      .map((descriptor) => this.bridge.clearShell(descriptor).exportScript ?? '')
      .filter((chunk) => chunk.length > 0);
    lines.push(buildBundleVariableExport(null));
    return {
      ok: true,
      message: 'Cleared shell-scoped overrides across all managed providers.',
      exportScript: lines.join('\n'),
    };
  }

  public upsertBundle(input: BundleUpsertInput) {
    return upsertBundleRecord(this.bridge, input);
  }

  public removeBundle(nameQuery: string) {
    return removeBundleRecord(this.bridge, nameQuery);
  }

  public upsertProfile(input: ProfileUpsertInput) {
    return upsertProfileRecord(this.bridge, input);
  }

  public removeProfile(providerQuery: string, profileQuery: string) {
    return removeProfileRecord(this.bridge, providerQuery, profileQuery);
  }

  public addCustomProvider(input: CustomProviderInput) {
    return addCustomProviderRecord(this.bridge, input);
  }

  public removeCustomProvider(idQuery: string) {
    return removeCustomProviderRecord(this.bridge, idQuery);
  }

  public doctor(options: AccountsDoctorOptions = {}): AccountsDoctorReport {
    return runAccountsDoctor(this.bridge, options);
  }
}
