import { CLAUDEP_COMMANDS, type ClaudepCommandSpec } from './claudep-commands';

const INDENT = '  ';

function padRight(value: string, width: number): string {
  return value.length >= width ? value : value + ' '.repeat(width - value.length);
}

function renderOptionLines(command: ClaudepCommandSpec): string[] {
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

function usageLine(command: ClaudepCommandSpec): string {
  const argument =
    command.argument === undefined
      ? ''
      : command.argument.required
        ? ` <${command.argument.name}>`
        : ` [${command.argument.name}]`;
  const options = command.options.length > 0 ? ' [options]' : '';
  return `claudep ${command.name}${argument}${options}`;
}

export function renderCommandHelp(command: ClaudepCommandSpec): string {
  const lines = [command.summary, '', 'Usage:', `${INDENT}${usageLine(command)}`];

  if (command.aliases.length > 0) {
    lines.push('', `Aliases: ${command.aliases.join(', ')}`);
  }
  if (command.argument !== undefined) {
    lines.push(
      '',
      'Argument:',
      `${INDENT}${padRight(command.argument.name, 10)}  ${command.argument.summary}`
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

export function renderOverviewHelp(): string {
  const width = Math.max(...CLAUDEP_COMMANDS.map((command) => command.name.length));
  return [
    'claudep - Claude account manager',
    '',
    'Usage:',
    `${INDENT}claudep                    Open the interactive account menu`,
    `${INDENT}claudep <account>          Shorthand for \`claudep use <account>\``,
    `${INDENT}claudep <command> [options]`,
    '',
    'Commands:',
    ...CLAUDEP_COMMANDS.map(
      (command) => `${INDENT}${padRight(command.name, width)}  ${command.summary}`
    ),
    '',
    'Scopes:',
    `${INDENT}this shell  CLAUDEP_ACCOUNT and CLAUDEP_HOME; the claude wrapper points HOME at the sandbox in ~/.claudep.`,
    `${INDENT}global      The login keychain, used by Claude Desktop and any bare claude.`,
    '',
    'Every command accepts --json for machine-readable output and --help for detail.',
    '',
    'Exit codes:',
    `${INDENT}0  success`,
    `${INDENT}1  the operation failed`,
    `${INDENT}2  bad usage, such as an unknown command or flag`,
    `${INDENT}3  no account satisfied the request (\`best\` and \`auto\` with --min)`,
    '',
    'Environment:',
    `${INDENT}CLAUDEP_ACCOUNT         Account bound to this shell.`,
    `${INDENT}CLAUDEP_HOME            Sandbox home the claude wrapper uses as HOME.`,
    `${INDENT}CLAUDEP_REAL_HOME       Real home directory recorded alongside CLAUDEP_HOME.`,
    `${INDENT}CLAUDEP_KEYCHAIN_MODE   'strict' stops sandboxes falling back to the login keychain.`,
    `${INDENT}CLAUDEP_NO_TUI          Set to any value to refuse the menu, for non-interactive callers.`,
    '',
    'Run `claudep help <command>` for one command in detail.',
  ].join('\n');
}
