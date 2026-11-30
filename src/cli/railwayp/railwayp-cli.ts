import { RailwaypService } from '../../infrastructure/railwayp/railwayp-service';
import type { RailwaypTuiPresentOptions } from '../../infrastructure/railwayp/railwayp-tui';
import { parseProfileArguments, readStringFlag } from '../profile-switcher/argument-parser';
import type { ProfileCommandSpec } from '../profile-switcher/cli-spec';
import {
  emitCommandOutcome,
  PROFILE_EXIT_CODES,
  type CommandOutcome,
  type CommandOutputWriters,
} from '../profile-switcher/outcome-envelope';
import { findRailwaypCommand, RAILWAYP_COMMANDS } from './railwayp-commands';
import { RailwaypHandlers } from './railwayp-handlers';
import { renderRailwaypHelp } from './railwayp-help';

export interface RailwaypCliOptions {
  readonly env?: NodeJS.ProcessEnv;
  readonly cwd?: string;
  readonly writers?: CommandOutputWriters;
  readonly presentOptions?: RailwaypTuiPresentOptions;
}

export class RailwaypCli {
  private readonly service: RailwaypService;
  private readonly handlers: RailwaypHandlers;
  private readonly options: RailwaypCliOptions;

  constructor(service?: RailwaypService, options: RailwaypCliOptions = {}) {
    this.service = service ?? new RailwaypService({ env: options.env });
    this.options = options;
    this.handlers = new RailwaypHandlers(this.service, {
      env: options.env,
      cwd: options.cwd,
      presentOptions: options.presentOptions,
    });
  }

  private resolveDefault(token: string | undefined): ProfileCommandSpec | undefined {
    if (token === undefined || token.startsWith('-')) {
      return findRailwaypCommand('menu');
    }
    return findRailwaypCommand('use');
  }

  private writeStdout(line: string): void {
    const writer = this.options.writers?.stdout ?? ((text: string) => console.log(text));
    writer(line);
  }

  private writeStderr(line: string): void {
    const writer = this.options.writers?.stderr ?? ((text: string) => console.error(text));
    writer(line);
  }

  public async run(argv: readonly string[]): Promise<number> {
    if (argv[0] === '--help' || argv[0] === '-h') {
      return this.help(undefined);
    }
    if (argv[0] === 'help') {
      const topic = argv[1] === '--help' || argv[1] === '-h' ? 'help' : argv[1];
      return this.help(topic);
    }

    const parsed = parseProfileArguments(argv, {
      appName: 'railwayp',
      commands: RAILWAYP_COMMANDS,
      resolveDefault: (token) => this.resolveDefault(token),
    });
    if (!parsed.ok) {
      this.writeStderr(parsed.failure.usageError);
      this.writeStderr('');
      this.writeStderr(
        parsed.failure.command === undefined
          ? 'Run `railwayp help` to list commands.'
          : `Run \`railwayp help ${parsed.failure.command.name}\` for usage.`
      );
      return PROFILE_EXIT_CODES.USAGE;
    }

    const { command, argument, flags, wantsHelp } = parsed.parsed;
    if (wantsHelp) {
      const text = renderRailwaypHelp(command.name);
      if (text !== null) {
        this.writeStdout(text);
      }
      return PROFILE_EXIT_CODES.OK;
    }

    const wantsJson = flags.get('--json') === true;
    const workspaceFlag = readStringFlag(flags, '--workspace');
    if (workspaceFlag.error !== undefined) {
      return emitCommandOutcome(
        command.name,
        { exitCode: PROFILE_EXIT_CODES.USAGE, error: workspaceFlag.error },
        wantsJson,
        this.options.writers
      );
    }
    const accountFlag = readStringFlag(flags, '--account');
    if (accountFlag.error !== undefined) {
      return emitCommandOutcome(
        command.name,
        { exitCode: PROFILE_EXIT_CODES.USAGE, error: accountFlag.error },
        wantsJson,
        this.options.writers
      );
    }

    const outcome = await this.dispatch(command, argument, {
      workspace: workspaceFlag.value,
      clearWorkspace: flags.get('--clear-workspace') === true,
      account: accountFlag.value,
      global: flags.get('--global') === true,
      clear: flags.get('--clear') === true,
      list: flags.get('--list') === true,
      all: flags.get('--all') === true,
      browserless: flags.get('--browserless') === true,
      repair: flags.get('--repair') === true,
    });
    return emitCommandOutcome(command.name, outcome, wantsJson, this.options.writers);
  }

  private async dispatch(
    command: ProfileCommandSpec,
    argument: string | undefined,
    options: {
      readonly workspace?: string;
      readonly clearWorkspace: boolean;
      readonly account?: string;
      readonly global: boolean;
      readonly clear: boolean;
      readonly list: boolean;
      readonly all: boolean;
      readonly browserless: boolean;
      readonly repair: boolean;
    }
  ): Promise<CommandOutcome> {
    switch (command.name) {
      case 'use':
        return this.handlers.use(argument ?? '', {
          workspace: options.workspace,
          clearWorkspace: options.clearWorkspace,
        });
      case 'global':
        return this.handlers.setGlobal(argument ?? '', {
          workspace: options.workspace,
          clearWorkspace: options.clearWorkspace,
        });
      case 'workspace':
        return this.handlers.workspace(argument, {
          account: options.account,
          global: options.global,
          clear: options.clear,
          list: options.list,
        });
      case 'clear':
        return this.handlers.clear();
      case 'list':
        return this.handlers.list();
      case 'current':
        return this.handlers.current();
      case 'sync':
        return this.handlers.sync(argument, { all: options.all });
      case 'login':
        return this.handlers.login({
          workspace: options.workspace,
          browserless: options.browserless,
          global: options.global,
        });
      case 'import':
        return this.handlers.importCurrent({
          workspace: options.workspace,
          global: options.global,
        });
      case 'logout':
        return this.handlers.logout(argument ?? '');
      case 'doctor':
        return this.handlers.doctor(options.repair);
      case 'menu':
        return this.menu();
      default:
        return {
          exitCode: PROFILE_EXIT_CODES.USAGE,
          error: `Command "${command.name}" is not implemented.`,
        };
    }
  }

  private async menu(): Promise<CommandOutcome> {
    const activeEnv = this.options.env ?? process.env;
    if (activeEnv.RAILWAYP_NO_TUI !== undefined && activeEnv.RAILWAYP_NO_TUI !== '') {
      return {
        exitCode: PROFILE_EXIT_CODES.USAGE,
        error:
          'RAILWAYP_NO_TUI is set, so the interactive menu is disabled. Use `railwayp list`, `railwayp current`, `railwayp use <account>`, or `railwayp workspace <query>` instead.',
      };
    }
    return this.handlers.menu();
  }

  private help(topic: string | undefined): number {
    const rendered = renderRailwaypHelp(topic);
    if (rendered === null) {
      this.writeStderr(`No such command "${topic}".`);
      this.writeStderr('');
      this.writeStderr('Run `railwayp help` to list commands.');
      return PROFILE_EXIT_CODES.USAGE;
    }
    this.writeStdout(rendered);
    return PROFILE_EXIT_CODES.OK;
  }
}
