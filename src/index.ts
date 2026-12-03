import { Command, Flags } from '@oclif/core';
import chalk from 'chalk';
import { FileDiscovery } from './fileDiscovery';
import { InteractiveMenu } from './interactiveMenu';
import { appMessages, formatMessage } from './messages';
import { type OpenType, getAvailableOpenTypes, getOpenConfig, isValidOpenType } from './openConfig';
import { runMzshCli } from './cli/run-cli';
import type { RunMzshCliDependencies } from './cli/run-cli';
import { runAccountsCli } from './cli/accounts/accounts-cli';
import { catalog, renderCatalogUsage } from './catalog/command-catalog';
import { createCommanderAdapter } from './catalog/commander-adapter';
import { resolveRealHome } from './domain/profile-switcher/real-home';
import { resolve } from 'node:path';
import { join } from 'node:path';
import { AuthLeaseService } from './application/auth-lease';
import { EnvironmentService } from './application/environment-service';
import { RedactionService } from './application/redaction-service';
import type { OperatingSystemAuthorization } from './domain/auth';
import { gatewayRedactionRegistry } from './infrastructure/gateway-redaction-registry';
import { OwnerOnlyAuthLeaseStore } from './infrastructure/owner-only-auth-lease-store';
import {
  OwnerOnlyPrivateEnvironment,
  type OpenPrivateBoundary,
} from './infrastructure/owner-only-private-environment';
import { OsAuth } from './infrastructure/os-auth';
import { openPrivateBoundary } from './infrastructure/open-private-boundary';
import { createTuiLauncher } from './tui/create-tui';

export { renderZshCompletion } from './catalog/completion';

export function managedRepositoryRoot(moduleDirectory: string): string {
  return resolve(moduleDirectory, '..');
}

export function isManagedCliRoute(args: readonly string[]): boolean {
  const first = args[0] ?? '';
  return (
    catalog.has(first) ||
    first === 'accounts' ||
    first === 'account' ||
    args.some((arg) => ['--update', '--reinstall', '--uninst'].includes(arg))
  );
}

export const checkoutLocalCommandLines = catalog.commands
  .filter((command) => command.available)
  .map((command) => `  bun run mzsh -- ${renderCatalogUsage(command.name, 'checkout')}`);

export interface ManagedCliDependenciesInput {
  readonly home: string;
  readonly xdgConfig: string;
  readonly xdgCache: string;
  readonly repositoryRoot: string;
  readonly write: (message: string) => void;
  readonly authorization?: OperatingSystemAuthorization;
  readonly owner?: () => string;
  readonly openPrivateBoundary?: OpenPrivateBoundary;
}

export function createManagedCliDependencies(
  input: ManagedCliDependenciesInput
): RunMzshCliDependencies {
  const managedRoot = join(input.xdgConfig, 'mzsh');
  return {
    home: input.home,
    xdgConfig: input.xdgConfig,
    xdgCache: input.xdgCache,
    repositoryRoot: input.repositoryRoot,
    write: input.write,
    environment: new EnvironmentService(
      new OwnerOnlyPrivateEnvironment(
        join(managedRoot, 'private.zsh'),
        input.openPrivateBoundary ?? openPrivateBoundary
      ),
      new RedactionService(gatewayRedactionRegistry)
    ),
    authLease: new AuthLeaseService({
      authorization: input.authorization ?? new OsAuth(),
      store: new OwnerOnlyAuthLeaseStore(join(managedRoot, 'auth-lease.json')),
      owner: input.owner ?? (() => String(process.getuid?.() ?? 'unknown')),
    }),
    tui: createTuiLauncher({
      state: () => ({
        screen: 'dashboard',
        inventory: { healthy: 0, attention: 0 },
        history: [],
      }),
    }),
  };
}

export default class ZshrcManager extends Command {
  static override description = 'Interactive zsh configuration file manager';

  static override examples = catalog.commands
    .filter((command) => command.available)
    .map((command) => `bun run mzsh -- ${renderCatalogUsage(command.name, 'checkout')}`);

  static override flags = {
    'open-type': Flags.string({
      char: 'o',
      description: `How to open the selected file. Options: ${getAvailableOpenTypes().join(', ')}`,
      default: 'default',
      options: getAvailableOpenTypes(),
    }),
  };

  private fileDiscovery = new FileDiscovery();
  private interactiveMenu = new InteractiveMenu();

  override async run(): Promise<void> {
    try {
      const managedArgs = this.argv || process.argv.slice(2);
      if (isManagedCliRoute(managedArgs)) {
        const realHome = resolveRealHome();
        const xdgConfigHome = process.env.XDG_CONFIG_HOME ?? join(realHome, '.config');
        if (managedArgs[0] === 'accounts' || managedArgs[0] === 'account') {
          process.exitCode = await runAccountsCli(managedArgs.slice(1), {
            realHome,
            xdgConfigHome,
          });
          return;
        }
        process.exitCode = runMzshCli(
          managedArgs,
          createManagedCliDependencies({
            home: realHome,
            xdgConfig: xdgConfigHome,
            xdgCache: process.env.XDG_CACHE_HOME ?? `${realHome}/.cache`,
            repositoryRoot: managedRepositoryRoot(__dirname),
            write: (message) => console.log(message),
          })
        );
        return;
      }
      let openType: OpenType = 'default';

      if (this.config && typeof this.config.runHook === 'function') {
        const { flags } = await this.parse(ZshrcManager);
        openType = flags['open-type'] as OpenType;
      } else {
        const args = this.argv || process.argv.slice(2);

        if (args.includes('--help') || args.includes('-h')) {
          this.showHelp();
          return;
        }

        const openTypeIndex = args.findIndex((arg) => arg === '-o' || arg === '--open-type');
        if (openTypeIndex !== -1 && args[openTypeIndex + 1]) {
          const providedType = args[openTypeIndex + 1];
          if (providedType && isValidOpenType(providedType)) {
            openType = providedType;
          } else {
            console.error(
              formatMessage.error(
                appMessages.errors.invalidOpenType.message,
                appMessages.errors.invalidOpenType.action,
                appMessages.errors.invalidOpenType.code
              )
            );
            process.exit(1);
          }
        }
      }

      const files = await this.fileDiscovery.discoverZshFiles();

      if (files.length === 0) {
        console.error(
          formatMessage.error(
            appMessages.errors.noConfigFiles.message,
            appMessages.errors.noConfigFiles.action,
            appMessages.errors.noConfigFiles.code
          )
        );
        return;
      }

      const config = getOpenConfig(openType);
      console.log(chalk.gray(`Opening method: ${config.name} - ${config.description}`));
      console.log('');

      await this.interactiveMenu.showInteractiveMenu(files, openType);
    } catch (error) {
      console.error(`Error: ${error instanceof Error ? error.message : 'Unknown error'}`);
      process.exit(1);
    }
  }

  private showHelp(): void {
    console.log(createCommanderAdapter().help());
    console.log('');
    console.log('OPTIONS');
    console.log(`  ${appMessages.help.options.openType}`);
    console.log(`                          Options: ${getAvailableOpenTypes().join(', ')}`);
    console.log(`  ${appMessages.help.options.help}`);
    console.log('');
    console.log('EXAMPLES');
    for (const line of checkoutLocalCommandLines.slice(4)) console.log(line);
  }
}
