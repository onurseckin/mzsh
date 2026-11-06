import { ClaudepService } from '../../infrastructure/claudep/claudep-service';
import { parseArguments, readNumericFlag } from './claudep-arguments';
import { findCommand, type ClaudepCommandSpec } from './claudep-commands';
import { ClaudepHandlers } from './claudep-handlers';
import { renderCommandHelp, renderOverviewHelp } from './claudep-help';
import { renderJson, type CommandOutcome } from './claudep-output';
import { DEFAULT_SWITCH_THRESHOLD } from '../../domain/claudep/claudep-selection';

const USAGE_EXIT_CODE = 2;

export class ClaudepCli {
  private readonly service: ClaudepService;
  private readonly handlers: ClaudepHandlers;

  constructor(service?: ClaudepService) {
    this.service = service ?? new ClaudepService();
    this.handlers = new ClaudepHandlers(this.service);
  }

  /**
   * A bare `claudep` opens the menu; `claudep <account>` is shorthand for `use`.
   * Anything else that is not a known command is a usage error rather than a
   * silent fallback, so a mistyped command never quietly switches accounts.
   */
  private resolveDefault(token: string | undefined): ClaudepCommandSpec | undefined {
    if (token === undefined || token.startsWith('-')) {
      return findCommand('menu');
    }
    return findCommand('use');
  }

  public async run(argv: readonly string[]): Promise<number> {
    if (argv[0] === '--help' || argv[0] === '-h' || argv[0] === 'help') {
      return this.help(argv[1]);
    }

    const parsed = parseArguments(argv, (token) => this.resolveDefault(token));
    if (!parsed.ok) {
      console.error(parsed.failure.usageError);
      console.error('');
      console.error(
        parsed.failure.command === undefined
          ? 'Run `claudep help` to list commands.'
          : `Run \`claudep help ${parsed.failure.command.name}\` for usage.`
      );
      return USAGE_EXIT_CODE;
    }

    const { command, argument, flags, wantsHelp } = parsed.parsed;
    if (wantsHelp) {
      console.log(renderCommandHelp(command));
      return 0;
    }

    const wantsJson = flags.get('--json') === true;
    const cached = flags.get('--cached') === true;
    const minimum = readNumericFlag(flags, '--min');
    if (minimum.error !== undefined) {
      console.error(minimum.error);
      return USAGE_EXIT_CODE;
    }

    const outcome = await this.dispatch(command, argument, {
      refresh: flags.get('--refresh') === true,
      cached,
      minimum: minimum.value,
      repair: flags.get('--repair') === true,
    });
    return this.emit(command.name, outcome, wantsJson);
  }

  private async dispatch(
    command: ClaudepCommandSpec,
    argument: string | undefined,
    options: { refresh: boolean; cached: boolean; minimum?: number; repair: boolean }
  ): Promise<CommandOutcome> {
    switch (command.name) {
      case 'use':
        return this.handlers.use(argument ?? '');
      case 'global':
        return this.handlers.setGlobal(argument ?? '');
      case 'sync':
        return this.handlers.sync(argument);
      case 'list':
        return this.handlers.list(options.refresh);
      case 'quota':
        return this.handlers.quota(argument, options.cached);
      case 'best':
        return this.handlers.best(options.minimum, options.cached);
      case 'auto':
        return this.handlers.auto(options.minimum ?? DEFAULT_SWITCH_THRESHOLD, options.cached);
      case 'current':
        return this.handlers.current();
      case 'login':
        return this.handlers.login(argument);
      case 'claim':
        return this.handlers.claim(argument ?? '');
      case 'import':
        return this.handlers.importCurrent();
      case 'logout':
        return this.handlers.logout(argument ?? '');
      case 'doctor':
        return this.handlers.doctor(options.repair);
      case 'menu':
        return this.menu();
      default:
        return {
          exitCode: USAGE_EXIT_CODE,
          error: `Command "${command.name}" is not implemented.`,
        };
    }
  }

  /**
   * Refuses the menu when the caller has declared itself non-interactive.
   * An unattended caller that lands here would otherwise block on a terminal
   * that will never answer.
   */
  private async menu(): Promise<CommandOutcome> {
    if (process.env.CLAUDEP_NO_TUI !== undefined && process.env.CLAUDEP_NO_TUI !== '') {
      return {
        exitCode: USAGE_EXIT_CODE,
        error:
          'CLAUDEP_NO_TUI is set, so the interactive menu is disabled. Use `claudep list`, `claudep use <account>` or `claudep auto` instead.',
      };
    }
    return this.handlers.menu();
  }

  private help(topic: string | undefined): number {
    if (topic === undefined) {
      console.log(renderOverviewHelp());
      return 0;
    }
    const command = findCommand(topic);
    if (command === undefined) {
      console.error(`No such command "${topic}".`);
      console.error('');
      console.error('Run `claudep help` to list commands.');
      return USAGE_EXIT_CODE;
    }
    console.log(renderCommandHelp(command));
    return 0;
  }

  private emit(command: string, outcome: CommandOutcome, wantsJson: boolean): number {
    if (wantsJson) {
      // Notes and errors travel inside the envelope in JSON mode; nothing goes
      // to stderr, so a caller can parse stdout alone.
      console.log(renderJson(command, outcome));
      return outcome.exitCode;
    }

    const aside = outcome.error ?? outcome.note;
    if (aside !== undefined) {
      console.error(aside);
    }
    const body = outcome.shell ?? outcome.text;
    if (body !== undefined && body.length > 0) {
      console.log(body);
    }
    return outcome.exitCode;
  }
}
