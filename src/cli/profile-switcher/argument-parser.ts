import {
  findProfileCommand,
  profileCommandArguments,
  type ProfileCommandSpec,
  type ProfileOptionSpec,
} from './cli-spec';

export interface ParsedProfileArguments {
  readonly command: ProfileCommandSpec;
  readonly argument?: string;
  readonly positionals: readonly string[];
  readonly flags: ReadonlyMap<string, string | true>;
  readonly wantsHelp: boolean;
}

export interface ProfileParseFailure {
  readonly usageError: string;
  readonly command?: ProfileCommandSpec;
}

export type ProfileParseResult =
  | { readonly ok: true; readonly parsed: ParsedProfileArguments }
  | { readonly ok: false; readonly failure: ProfileParseFailure };

export interface ParseProfileArgumentsOptions {
  readonly appName: string;
  readonly commands: readonly ProfileCommandSpec[];
  readonly resolveDefault?: (token: string | undefined) => ProfileCommandSpec | undefined;
  readonly suggestedCommands?: readonly string[];
}

export interface NumericFlagBounds {
  readonly min?: number;
  readonly max?: number;
  readonly label?: string;
}

function suggestCommand(appName: string, candidate: string, known: readonly string[]): string {
  const lowered = candidate.trim().toLowerCase();
  if (lowered.length === 0) {
    return '';
  }
  const near = known.find((name) => name.startsWith(lowered) || lowered.startsWith(name));
  return near === undefined ? '' : ` Did you mean \`${appName} ${near}\`?`;
}

function findOption(command: ProfileCommandSpec, flag: string): ProfileOptionSpec | undefined {
  return command.options.find((option) => option.flag === flag || option.alias === flag);
}

function articleFor(word: string): string {
  return /^[aeiou]/i.test(word) ? 'an' : 'a';
}

export function parseProfileArguments(
  argv: readonly string[],
  options: ParseProfileArgumentsOptions
): ProfileParseResult {
  const first = argv[0];
  const explicit = first === undefined ? undefined : findProfileCommand(options.commands, first);
  const command = explicit ?? options.resolveDefault?.(first);

  if (command === undefined) {
    const token = first ?? '';
    const suggestions = options.suggestedCommands ?? options.commands.map((item) => item.name);
    return {
      ok: false,
      failure: {
        usageError: `Unknown command "${token}".${suggestCommand(options.appName, token, suggestions)}`,
      },
    };
  }

  const rest = explicit === undefined && first !== undefined ? [...argv] : argv.slice(1);
  const flags = new Map<string, string | true>();
  const positionals: string[] = [];
  let wantsHelp = false;
  let acceptFlags = true;

  for (let index = 0; index < rest.length; index += 1) {
    const token = rest[index];
    if (token === undefined) {
      continue;
    }
    if (!acceptFlags) {
      positionals.push(token);
      continue;
    }
    if (token === '--') {
      acceptFlags = false;
      continue;
    }
    if (token === '--help' || token === '-h') {
      wantsHelp = true;
      continue;
    }
    if (!token.startsWith('-') || token === '-') {
      positionals.push(token);
      continue;
    }

    const eqIndex = token.startsWith('--') ? token.indexOf('=') : -1;
    if (eqIndex !== -1) {
      const flagName = token.slice(0, eqIndex);
      const inlineValue = token.slice(eqIndex + 1);
      const matched = findOption(command, flagName);
      if (matched === undefined) {
        return {
          ok: false,
          failure: {
            usageError: `Unknown option "${flagName}" for \`${options.appName} ${command.name}\`.`,
            command,
          },
        };
      }
      if (matched.argument === undefined) {
        return {
          ok: false,
          failure: {
            usageError: `Option "${flagName}" does not take a value.`,
            command,
          },
        };
      }
      if (inlineValue.length === 0) {
        return {
          ok: false,
          failure: {
            usageError: `Option "${flagName}" needs a value.`,
            command,
          },
        };
      }
      flags.set(matched.flag, inlineValue);
      continue;
    }

    const matched = findOption(command, token);
    if (matched === undefined) {
      return {
        ok: false,
        failure: {
          usageError: `Unknown option "${token}" for \`${options.appName} ${command.name}\`.`,
          command,
        },
      };
    }
    if (matched.argument === undefined) {
      flags.set(matched.flag, true);
      continue;
    }
    const value = rest[index + 1];
    if (value === undefined || value.startsWith('-')) {
      return {
        ok: false,
        failure: {
          usageError: `Option "${token}" needs a value.`,
          command,
        },
      };
    }
    flags.set(matched.flag, value);
    index += 1;
  }

  if (wantsHelp) {
    return {
      ok: true,
      parsed: { command, positionals, flags, wantsHelp: true },
    };
  }

  const argSpecs = profileCommandArguments(command);
  if (argSpecs.length === 0 && positionals.length > 0) {
    return {
      ok: false,
      failure: {
        usageError: `\`${options.appName} ${command.name}\` takes no arguments.`,
        command,
      },
    };
  }

  if (positionals.length > argSpecs.length) {
    const limitLabel = argSpecs.length === 1 ? 'one argument' : `${argSpecs.length} arguments`;
    return {
      ok: false,
      failure: {
        usageError: `\`${options.appName} ${command.name}\` takes at most ${limitLabel}.`,
        command,
      },
    };
  }

  for (let index = 0; index < argSpecs.length; index += 1) {
    const spec = argSpecs[index];
    if (spec?.required === true && positionals[index] === undefined) {
      return {
        ok: false,
        failure: {
          usageError: `\`${options.appName} ${command.name}\` needs ${articleFor(spec.name)} ${spec.name}.`,
          command,
        },
      };
    }
  }

  return {
    ok: true,
    parsed: {
      command,
      argument: positionals[0],
      positionals,
      flags,
      wantsHelp: false,
    },
  };
}

export function readStringFlag(
  flags: ReadonlyMap<string, string | true>,
  flag: string
): { readonly value?: string; readonly error?: string } {
  const raw = flags.get(flag);
  if (raw === undefined) {
    return {};
  }
  if (raw === true || raw.trim().length === 0) {
    return { error: `Option "${flag}" needs a value.` };
  }
  return { value: raw.trim() };
}

export function readNumericFlag(
  flags: ReadonlyMap<string, string | true>,
  flag: string,
  bounds: NumericFlagBounds = {}
): { readonly value?: number; readonly error?: string } {
  const raw = flags.get(flag);
  if (raw === undefined) {
    return {};
  }
  if (raw === true) {
    return { error: `Option "${flag}" needs a value.` };
  }
  const min = bounds.min ?? 0;
  const max = bounds.max ?? 100;
  const label = bounds.label ?? 'percentage';
  const trimmed = raw.trim();
  const value = Number(trimmed);
  if (trimmed.length === 0 || !Number.isFinite(value) || value < min || value > max) {
    return {
      error: `Option "${flag}" expects a ${label} between ${min} and ${max}, got "${raw}".`,
    };
  }
  return { value };
}
