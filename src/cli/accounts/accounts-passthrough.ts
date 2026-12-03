import {
  AccountsTui,
  type AccountsTuiController,
  type AccountsTuiPresentOptions,
} from '../../infrastructure/accounts/accounts-tui';
import type {
  AccountsTuiModel,
  AccountsTuiProviderItem,
} from '../../infrastructure/accounts/accounts-tui-render';
import type { AccountsService } from '../../infrastructure/accounts/accounts-service';
import { AgypCli } from '../agyp/agyp-cli';
import { AgypInteractive } from '../agyp/agyp-interactive';
import { ClaudepCli } from '../claudep/claudep-cli';
import { ClaudepInteractive } from '../claudep/claudep-interactive';
import {
  PROFILE_EXIT_CODES,
  type CommandOutcome,
  type CommandOutputWriters,
} from '../profile-switcher/outcome-envelope';
import { RailwaypCli } from '../railwayp/railwayp-cli';
import { RailwaypInteractiveController } from '../railwayp/railwayp-interactive';
import { failureOutcome } from './accounts-output';

export async function runTier1Cli(
  service: AccountsService,
  provider: 'agyp' | 'claudep' | 'railwayp',
  args: readonly string[],
  options: { readonly env?: NodeJS.ProcessEnv; readonly writers?: CommandOutputWriters }
): Promise<number> {
  if (provider === 'agyp') {
    return new AgypCli(service.bridge.agyp).run(args);
  }
  if (provider === 'claudep') {
    return new ClaudepCli(service.bridge.claudep).run(args);
  }
  return new RailwaypCli(service.bridge.railwayp, {
    env: options.env,
    writers: options.writers,
  }).run(args);
}

function buildMenuModel(
  service: AccountsService,
  env: NodeJS.ProcessEnv,
  notice: string | null
): AccountsTuiModel | null {
  const statusResult = service.status({ env });
  const listResult = service.list({ env });
  if (!statusResult.ok || !listResult.ok) {
    return null;
  }
  const summaryByProvider = new Map(
    statusResult.report.providers.map((item) => [item.provider, item])
  );
  const providers: AccountsTuiProviderItem[] = [];
  for (const entry of listResult.report.providers) {
    const summary = summaryByProvider.get(entry.descriptor.id);
    if (summary !== undefined) {
      providers.push({ descriptor: entry.descriptor, summary, accounts: entry.accounts });
    }
  }
  return {
    activeGlobalBundle: statusResult.report.activeGlobalBundle,
    envBundle: statusResult.report.envBundle,
    effectiveBundle: statusResult.report.effectiveBundle,
    drift: statusResult.report.drift,
    bundles: listResult.report.bundles,
    providers,
    notice,
  };
}

function fromVaultInteractiveResult(result: {
  readonly success: boolean;
  readonly action?: string;
  readonly payload?: string;
  readonly message?: string;
}): CommandOutcome {
  if (!result.success) {
    return failureOutcome(result.message ?? 'Menu aborted.');
  }
  return {
    exitCode: PROFILE_EXIT_CODES.OK,
    ...(result.action === 'export' && result.payload !== undefined
      ? { shell: result.payload }
      : {}),
    ...(result.message !== undefined ? { note: result.message } : {}),
  };
}

export async function runAccountsMenu(
  service: AccountsService,
  options: {
    readonly env?: NodeJS.ProcessEnv;
    readonly presentOptions?: AccountsTuiPresentOptions;
  } = {}
): Promise<CommandOutcome> {
  const activeEnv = options.env ?? process.env;
  const noTui = activeEnv.MZSH_ACCOUNTS_NO_TUI === '1';
  if (noTui || (options.presentOptions?.io === undefined && !AccountsTui.isAvailable(activeEnv))) {
    return failureOutcome(
      'Interactive accounts menu is unavailable (no controlling terminal or MZSH_ACCOUNTS_NO_TUI=1).',
      PROFILE_EXIT_CODES.USAGE
    );
  }

  const initialModel = buildMenuModel(service, activeEnv, null);
  if (initialModel === null) {
    return failureOutcome('Could not load accounts state.');
  }

  const controller: AccountsTuiController = {
    update: async (action) => {
      const result =
        action.kind === 'globalBundle'
          ? service.setGlobalBundle(action.name)
          : service.setGlobalProviderAccount(action.provider, action.profileId);
      return buildMenuModel(service, activeEnv, result.message) ?? initialModel;
    },
  };

  const action = await AccountsTui.present(initialModel, controller, options.presentOptions);
  if (action.kind === 'cancel') {
    return { exitCode: PROFILE_EXIT_CODES.OK, json: { action: 'cancel' } };
  }
  if (action.kind === 'useBundle') {
    const result = service.useBundle(action.name, { env: activeEnv });
    return result.ok
      ? {
          exitCode: PROFILE_EXIT_CODES.OK,
          shell: result.exportScript ?? undefined,
          note: result.message,
          json: { action: 'useBundle', bundle: action.name },
        }
      : failureOutcome(result.message);
  }
  if (action.kind === 'useProfile') {
    const result = service.useProviderAccount(action.provider, action.profileId, {
      env: activeEnv,
    });
    return result.ok
      ? {
          exitCode: PROFILE_EXIT_CODES.OK,
          shell: result.exportScript ?? undefined,
          note: result.message,
          json: { action: 'useProfile', provider: action.provider, profile: action.profileId },
        }
      : failureOutcome(result.message);
  }
  if (action.kind === 'clearAll') {
    const cleared = service.clearShell();
    return {
      exitCode: PROFILE_EXIT_CODES.OK,
      shell: cleared.exportScript,
      note: cleared.message,
      json: { action: 'clearAll' },
    };
  }
  if (action.kind === 'clearProvider') {
    const cleared = service.clearShell(action.provider);
    return cleared.ok
      ? {
          exitCode: PROFILE_EXIT_CODES.OK,
          shell: cleared.exportScript,
          note: cleared.message,
          json: { action: 'clearProvider', provider: action.provider },
        }
      : failureOutcome(cleared.message);
  }

  if (action.provider === 'agyp') {
    return fromVaultInteractiveResult(await new AgypInteractive(service.bridge.agyp).run());
  }
  if (action.provider === 'claudep') {
    return fromVaultInteractiveResult(await new ClaudepInteractive(service.bridge.claudep).run());
  }
  return new RailwaypInteractiveController(service.bridge.railwayp, { env: activeEnv }).run();
}
