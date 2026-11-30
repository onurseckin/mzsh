import { profileCommandArguments, type ProfileCommandSpec } from './cli-spec';

const INDENT = '  ';

export interface ProfileHelpEntry {
  readonly label: string;
  readonly summary: string;
}

export interface ProfileOverviewHelpSpec {
  readonly appName: string;
  readonly tagline: string;
  readonly usageLines: readonly string[];
  readonly commands: readonly ProfileCommandSpec[];
  readonly scopes: readonly ProfileHelpEntry[];
  readonly exitCodes: readonly ProfileHelpEntry[];
  readonly environment: readonly ProfileHelpEntry[];
  readonly jsonNote?: string;
}

function padRight(value: string, width: number): string {
  return value.length >= width ? value : value + ' '.repeat(width - value.length);
}

function renderEntrySection(title: string, entries: readonly ProfileHelpEntry[]): string[] {
  if (entries.length === 0) {
    return [];
  }
  const width = Math.max(...entries.map((entry) => entry.label.length));
  return [
    '',
    `${title}:`,
    ...entries.map((entry) => `${INDENT}${padRight(entry.label, width)}  ${entry.summary}`),
  ];
}

function renderOptionLines(command: ProfileCommandSpec): string[] {
  if (command.options.length === 0) {
    return [];
  }
  const labels = command.options.map((option) => {
    const alias = option.alias === undefined ? '' : `, ${option.alias}`;
    const argument = option.argument === undefined ? '' : ` ${option.argument}`;
    return `${option.flag}${alias}${argument}`;
  });
  const width = Math.max(...labels.map((label) => label.length));
  return [
    '',
    'Options:',
    ...command.options.map(
      (option, index) => `${INDENT}${padRight(labels[index] ?? '', width)}  ${option.summary}`
    ),
  ];
}

function usageLine(appName: string, command: ProfileCommandSpec): string {
  const args = profileCommandArguments(command)
    .map((arg) => (arg.required ? ` <${arg.name}>` : ` [${arg.name}]`))
    .join('');
  const options = command.options.length > 0 ? ' [options]' : '';
  return `${appName} ${command.name}${args}${options}`;
}

export function renderProfileCommandHelp(appName: string, command: ProfileCommandSpec): string {
  const lines = [command.summary, '', 'Usage:', `${INDENT}${usageLine(appName, command)}`];

  if (command.aliases.length > 0) {
    lines.push('', `Aliases: ${command.aliases.join(', ')}`);
  }

  const argSpecs = profileCommandArguments(command);
  if (argSpecs.length > 0) {
    const heading = argSpecs.length === 1 ? 'Argument:' : 'Arguments:';
    const width = Math.max(10, ...argSpecs.map((arg) => arg.name.length));
    lines.push(
      '',
      heading,
      ...argSpecs.map((arg) => `${INDENT}${padRight(arg.name, width)}  ${arg.summary}`)
    );
  }

  lines.push(...renderOptionLines(command));

  if (command.mutates === true) {
    lines.push('', 'This command changes stored state.');
  }
  if (command.examples.length > 0) {
    lines.push('', 'Examples:', ...command.examples.map((example) => `${INDENT}${example}`));
  }
  return lines.join('\n');
}

export function renderProfileOverviewHelp(spec: ProfileOverviewHelpSpec): string {
  const commandWidth =
    spec.commands.length === 0
      ? 0
      : Math.max(...spec.commands.map((command) => command.name.length));

  const lines: string[] = [
    `${spec.appName} - ${spec.tagline}`,
    '',
    'Usage:',
    ...spec.usageLines.map((line) => `${INDENT}${line}`),
    '',
    'Commands:',
    ...spec.commands.map(
      (command) => `${INDENT}${padRight(command.name, commandWidth)}  ${command.summary}`
    ),
  ];

  lines.push(...renderEntrySection('Scopes', spec.scopes));
  lines.push(
    '',
    spec.jsonNote ??
      'Every command accepts --json for machine-readable output and --help for detail.'
  );
  lines.push(...renderEntrySection('Exit codes', spec.exitCodes));
  lines.push(...renderEntrySection('Environment', spec.environment));
  lines.push('', `Run \`${spec.appName} help <command>\` for one command in detail.`);

  return lines.join('\n');
}
