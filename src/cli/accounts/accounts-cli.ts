import { AccountsProviderBridge } from '../../infrastructure/accounts/accounts-provider-bridge';
import { AccountsService } from '../../infrastructure/accounts/accounts-service';
import type { AccountsTuiPresentOptions } from '../../infrastructure/accounts/accounts-tui';
import {
  emitCommandOutcome,
  PROFILE_EXIT_CODES,
  type CommandOutputWriters,
} from '../profile-switcher/outcome-envelope';
import { parseAccountsArgs } from './accounts-arguments';
import { AccountsHandlers } from './accounts-handlers';
import { renderAccountsHelp } from './accounts-help';
import { runTier1Cli } from './accounts-passthrough';

export interface AccountsCliOptions {
  readonly realHome?: string;
  readonly xdgConfigHome?: string;
  readonly env?: NodeJS.ProcessEnv;
  readonly writers?: CommandOutputWriters;
  readonly presentOptions?: AccountsTuiPresentOptions;
  readonly service?: AccountsService;
}

export async function runAccountsCli(
  argv: readonly string[],
  options: AccountsCliOptions = {}
): Promise<number> {
  const service =
    options.service ??
    new AccountsService(
      new AccountsProviderBridge({
        realHome: options.realHome,
        xdgConfigHome: options.xdgConfigHome,
        env: options.env,
      })
    );
  const resolveProvider = (query: string) => service.bridge.resolveDescriptor(query);
  const parsed = parseAccountsArgs(argv, resolveProvider);
  const writeStdout = options.writers?.stdout ?? ((line: string) => console.log(line));
  const writeStderr = options.writers?.stderr ?? ((line: string) => console.error(line));

  if (!parsed.ok) {
    writeStderr(parsed.message);
    writeStderr('');
    writeStderr(renderAccountsHelp(parsed.topic, resolveProvider).text);
    return PROFILE_EXIT_CODES.USAGE;
  }

  const command = parsed.command;
  if (command.kind === 'help') {
    const rendered = renderAccountsHelp(command.topic, resolveProvider);
    if (rendered.validTopic) {
      writeStdout(rendered.text);
      return PROFILE_EXIT_CODES.OK;
    }
    writeStderr(rendered.text);
    return PROFILE_EXIT_CODES.USAGE;
  }

  if (command.kind === 'passthrough') {
    return runTier1Cli(service, command.provider, command.args, {
      env: options.env,
      writers: options.writers,
    });
  }

  const handlers = new AccountsHandlers(service, {
    env: options.env,
    presentOptions: options.presentOptions,
  });
  const outcome = await handlers.dispatch(command);
  const commandName =
    command.kind === 'bundle'
      ? `bundle.${command.action}`
      : command.kind === 'profile'
        ? `profile.${command.action}`
        : command.kind === 'provider'
          ? `provider.${command.action}`
          : command.kind;
  return emitCommandOutcome(commandName, outcome, command.json, options.writers);
}
