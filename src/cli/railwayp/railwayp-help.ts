import {
  renderProfileCommandHelp,
  renderProfileOverviewHelp,
  type ProfileOverviewHelpSpec,
} from '../profile-switcher/help-renderer';
import { findRailwaypCommand, RAILWAYP_COMMANDS } from './railwayp-commands';

export const RAILWAYP_HELP_SPEC: ProfileOverviewHelpSpec = {
  appName: 'railwayp',
  tagline: 'Railway account and workspace manager',
  usageLines: [
    'railwayp                       Open the interactive account and workspace menu',
    'railwayp <account>             Shorthand for `railwayp use <account>`',
    'railwayp <command> [options]',
  ],
  commands: RAILWAYP_COMMANDS,
  scopes: [
    {
      label: 'this shell',
      summary:
        'RAILWAYP_ACCOUNT, RAILWAYP_HOME, RAILWAYP_WORKSPACE and RAILWAYP_WORKSPACE_ID; the railway wrapper routes HOME and safe --workspace flags.',
    },
    {
      label: 'global',
      summary:
        'Directory symlink ~/.railway -> ~/.railwayp/accounts/<slug>/home/.railway plus the active-workspace-id cache file.',
    },
  ],
  exitCodes: [
    { label: '0', summary: 'success' },
    { label: '1', summary: 'the operation failed' },
    { label: '2', summary: 'bad usage, such as an unknown command, flag, or conflicting options' },
    { label: '3', summary: 'no matching account or workspace found, or the query was ambiguous' },
  ],
  environment: [
    { label: 'RAILWAYP_ACCOUNT', summary: 'Account bound to this shell.' },
    {
      label: 'RAILWAYP_HOME',
      summary: 'Shadow home directory used as HOME by the railway wrapper.',
    },
    {
      label: 'RAILWAYP_REAL_HOME',
      summary: 'True user home directory preserved across nested shadow homes.',
    },
    { label: 'RAILWAYP_WORKSPACE', summary: 'Active workspace name bound to this shell.' },
    {
      label: 'RAILWAYP_WORKSPACE_ID',
      summary: 'Active workspace ID injected by the railway wrapper on workspace-scoped commands.',
    },
    {
      label: 'RAILWAYP_NO_TUI',
      summary:
        'Set to any non-empty value to disable the interactive menu for non-interactive callers.',
    },
  ],
};

export function renderRailwaypHelp(commandName?: string): string | null {
  if (commandName === undefined) {
    return renderProfileOverviewHelp(RAILWAYP_HELP_SPEC);
  }
  const command = findRailwaypCommand(commandName);
  if (command === undefined) {
    return null;
  }
  return renderProfileCommandHelp('railwayp', command);
}
