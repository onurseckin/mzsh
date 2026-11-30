export interface ProfileOptionSpec {
  readonly flag: string;
  readonly alias?: string;
  readonly argument?: string;
  readonly summary: string;
}

export interface ProfileArgumentSpec {
  readonly name: string;
  readonly required: boolean;
  readonly summary: string;
}

export interface ProfileCommandSpec {
  readonly name: string;
  readonly aliases: readonly string[];
  readonly summary: string;
  readonly argument?: ProfileArgumentSpec;
  readonly arguments?: readonly ProfileArgumentSpec[];
  readonly options: readonly ProfileOptionSpec[];
  readonly examples: readonly string[];
  readonly mutates?: boolean;
}

export const PROFILE_JSON_OPTION: ProfileOptionSpec = {
  flag: '--json',
  summary: 'Emit a machine-readable result instead of formatted text.',
};

export const PROFILE_HELP_OPTION: ProfileOptionSpec = {
  flag: '--help',
  alias: '-h',
  summary: 'Show help for this command.',
};

export function profileCommandArguments(
  command: ProfileCommandSpec
): readonly ProfileArgumentSpec[] {
  if (command.arguments !== undefined) {
    return command.arguments;
  }
  return command.argument === undefined ? [] : [command.argument];
}

export function findProfileCommand(
  commands: readonly ProfileCommandSpec[],
  name: string
): ProfileCommandSpec | undefined {
  const lowered = name.trim().toLowerCase();
  if (lowered.length === 0) {
    return undefined;
  }
  return commands.find((command) => command.name === lowered || command.aliases.includes(lowered));
}

export function profileCommandNames(commands: readonly ProfileCommandSpec[]): readonly string[] {
  return commands.flatMap((command) => [command.name, ...command.aliases]);
}
