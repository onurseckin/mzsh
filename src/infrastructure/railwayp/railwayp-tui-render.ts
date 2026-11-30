import type {
  RailwayLinkedProject,
  RailwaypAuthStatus,
  RailwaypEnvOverride,
  RailwaypWorkspace,
} from '../../domain/railwayp/railwayp-types';

export type RailwaypTuiMode = 'accounts' | 'workspaces';

export interface RailwaypTuiAccountRow {
  readonly slug: string;
  readonly email: string;
  readonly name: string | null;
  readonly isShellAccount: boolean;
  readonly isGlobalAccount: boolean;
  readonly activeWorkspace: RailwaypWorkspace | null;
  readonly defaultWorkspaceId: string | null;
  readonly workspaces: readonly RailwaypWorkspace[];
  readonly auth: RailwaypAuthStatus;
}

export interface RailwaypTuiModel {
  readonly rows: readonly RailwaypTuiAccountRow[];
  readonly shellAccount: string | null;
  readonly shellWorkspace: string | null;
  readonly shellWorkspaceId: string | null;
  readonly globalAccount: string | null;
  readonly globalWorkspace: string | null;
  readonly globalWorkspaceId: string | null;
  readonly linkedProject: RailwayLinkedProject | null;
  readonly envOverrides: RailwaypEnvOverride;
  readonly notice: string | null;
}

export interface RailwaypTuiRenderState {
  readonly model: RailwaypTuiModel;
  readonly mode: RailwaypTuiMode;
  readonly selectedAccountIndex: number;
  readonly workspaceAccountSlug: string | null;
  readonly selectedWorkspaceIndex: number;
  readonly confirmRemoveSlug: string | null;
  readonly columns: number;
}

const CYAN_BOLD = '\x1b[1;36m';
const WHITE_BOLD = '\x1b[1;37m';
const WHITE = '\x1b[37m';
const GREEN = '\x1b[32m';
const YELLOW = '\x1b[33m';
const RED = '\x1b[31m';
const DIM = '\x1b[2;37m';
const RESET = '\x1b[0m';

export const RAILWAYP_ACCOUNTS_KEY_HINTS =
  '↑/↓ move  Enter use here  g set global  w workspace  r sync  n login  i import  x remove  q quit';

export const RAILWAYP_WORKSPACES_KEY_HINTS =
  '↑/↓ move  Enter use here  g set global  r sync  Esc back';

export const RAILWAYP_CONFIRM_REMOVE_KEY_HINTS = 'y/Enter confirm remove  n/Esc cancel';

export function truncateText(value: string, maxWidth: number): string {
  if (value.length <= maxWidth) {
    return value;
  }
  return `${value.slice(0, Math.max(3, maxWidth - 3))}...`;
}

export function authStatusLabel(auth: RailwaypAuthStatus): 'ok' | 'expired' | 'missing' {
  if (!auth.authenticated) {
    return 'missing';
  }
  return auth.expired ? 'expired' : 'ok';
}

export function formatAuthStatus(auth: RailwaypAuthStatus): string {
  const status = authStatusLabel(auth);
  if (status === 'missing') {
    return `${RED}missing${RESET}`;
  }
  if (status === 'expired') {
    return `${YELLOW}expired${RESET}`;
  }
  return `${GREEN}ok${RESET}`;
}

export function formatAccountScopeBadges(isShell: boolean, isGlobal: boolean): string {
  const shellBadge = isShell ? `${GREEN}[S]${RESET}` : '   ';
  const globalBadge = isGlobal ? `${YELLOW}[G]${RESET}` : '   ';
  return `${shellBadge}${globalBadge}`;
}

export function formatWorkspaceBadges(flags: {
  readonly isShell: boolean;
  readonly isGlobal: boolean;
  readonly isDefault: boolean;
}): string {
  const badges: string[] = [];
  if (flags.isShell) {
    badges.push(`${GREEN}[S]${RESET}`);
  }
  if (flags.isGlobal) {
    badges.push(`${YELLOW}[G]${RESET}`);
  }
  if (flags.isDefault) {
    badges.push(`${DIM}[default]${RESET}`);
  }
  return badges.join(' ');
}

export function formatEnvOverrideBanner(overrides: RailwaypEnvOverride): string | null {
  if (!overrides.hasApiToken && !overrides.hasProjectToken) {
    return null;
  }
  const activeVars: string[] = [];
  if (overrides.hasApiToken) {
    activeVars.push('RAILWAY_API_TOKEN');
  }
  if (overrides.hasProjectToken) {
    activeVars.push('RAILWAY_TOKEN');
  }
  if (overrides.hasProjectId) {
    activeVars.push('RAILWAY_PROJECT_ID');
  }
  return `  ${YELLOW}! Env token override active (${activeVars.join(', ')}) — overrides account auth${RESET}`;
}

export function formatLinkedProjectLine(project: RailwayLinkedProject | null): string | null {
  if (project === null) {
    return null;
  }
  const serviceSuffix =
    project.service !== null && project.service.length > 0 ? ` · ${project.service}` : '';
  return `  ${DIM}cwd${RESET} linked        ${WHITE}${project.name}${RESET} ${DIM}(${project.environmentName}${serviceSuffix})${RESET}`;
}

export function formatScopeHeader(model: RailwaypTuiModel): readonly string[] {
  const shellTarget =
    model.shellAccount !== null
      ? model.shellWorkspace !== null
        ? `${model.shellAccount} ${DIM}(${model.shellWorkspace})${RESET}`
        : model.shellAccount
      : model.shellWorkspace !== null
        ? `${DIM}follows global${RESET} ${DIM}(workspace: ${model.shellWorkspace})${RESET}`
        : `${DIM}unset — this shell follows the global default${RESET}`;

  const globalTarget =
    model.globalAccount !== null
      ? model.globalWorkspace !== null
        ? `${model.globalAccount} ${DIM}(${model.globalWorkspace})${RESET}`
        : model.globalAccount
      : `${DIM}none${RESET}`;

  const lines = [
    `  ${GREEN}[S]${RESET} this shell    ${shellTarget}`,
    `  ${YELLOW}[G]${RESET} global        ${globalTarget}`,
  ];
  const linkedLine = formatLinkedProjectLine(model.linkedProject);
  if (linkedLine !== null) {
    lines.push(linkedLine);
  }
  const banner = formatEnvOverrideBanner(model.envOverrides);
  if (banner !== null) {
    lines.push(banner);
  }
  return lines;
}

function accountDisplayName(row: RailwaypTuiAccountRow): string {
  const base = row.email || row.slug;
  if (row.name !== null && row.name.trim().length > 0 && row.name.trim().toLowerCase() !== base) {
    return `${base} (${row.name.trim()})`;
  }
  return base;
}

function formatWorkspaceSummary(row: RailwaypTuiAccountRow, maxWidth: number): string {
  const count = row.workspaces.length;
  if (row.activeWorkspace !== null) {
    const suffix = count > 0 ? ` (${count})` : '';
    const text = truncateText(`${row.activeWorkspace.name}${suffix}`, maxWidth).padEnd(maxWidth);
    return `${WHITE}${text}${RESET}`;
  }
  const emptyText = count > 0 ? `none (${count})` : 'no workspaces';
  return `${DIM}${truncateText(emptyText, maxWidth).padEnd(maxWidth)}${RESET}`;
}

export function formatAccountRow(
  row: RailwaypTuiAccountRow,
  index: number,
  selected: boolean,
  columns: number
): string {
  const cursor = selected ? `${GREEN}>${RESET} ` : '  ';
  const ordinal = index < 9 ? `${DIM}${index + 1}.${RESET} ` : '   ';
  const badges = formatAccountScopeBadges(row.isShellAccount, row.isGlobalAccount);
  const accountWidth = Math.max(20, Math.min(36, columns - 48));
  const workspaceWidth = Math.max(16, Math.min(26, columns - accountWidth - 26));
  const label = truncateText(accountDisplayName(row), accountWidth).padEnd(accountWidth);
  const styledLabel = selected ? `${WHITE_BOLD}${label}${RESET}` : `${WHITE}${label}${RESET}`;
  const workspaceCell = formatWorkspaceSummary(row, workspaceWidth);
  const authCell = formatAuthStatus(row.auth);
  return `${cursor}${ordinal}${badges} ${styledLabel}  ${workspaceCell}  ${authCell}`;
}

function renderAccountsView(state: RailwaypTuiRenderState): string {
  const { model, selectedAccountIndex, confirmRemoveSlug, columns } = state;
  const lines: string[] = [
    `${CYAN_BOLD}Railway accounts${RESET}`,
    '',
    ...formatScopeHeader(model),
    '',
  ];

  if (model.rows.length === 0) {
    lines.push(`  ${DIM}No accounts yet. Press [n] to login or [i] to import ~/.railway.${RESET}`);
  } else {
    model.rows.forEach((row, index) => {
      lines.push(formatAccountRow(row, index, index === selectedAccountIndex, columns));
    });
  }

  if (confirmRemoveSlug !== null) {
    const target = model.rows.find((row) => row.slug === confirmRemoveSlug);
    const label = target !== undefined ? target.email || target.slug : confirmRemoveSlug;
    lines.push(
      '',
      `  ${RED}Remove ${label}?${RESET} ${YELLOW}Press [y] or [Enter] to confirm, [n] or [Esc] to cancel.${RESET}`
    );
  } else if (model.notice !== null) {
    lines.push('', `  ${YELLOW}${model.notice}${RESET}`);
  }

  const hints =
    confirmRemoveSlug !== null ? RAILWAYP_CONFIRM_REMOVE_KEY_HINTS : RAILWAYP_ACCOUNTS_KEY_HINTS;
  lines.push('', `${DIM}${hints}${RESET}`);
  return `${lines.join('\n')}\n`;
}

function renderWorkspacesView(state: RailwaypTuiRenderState): string {
  const { model, workspaceAccountSlug, selectedWorkspaceIndex, columns } = state;
  const account =
    model.rows.find((row) => row.slug === workspaceAccountSlug) ??
    model.rows[state.selectedAccountIndex];
  if (account === undefined) {
    return renderAccountsView({ ...state, mode: 'accounts' });
  }

  const accountLabel = account.email || account.slug;
  const lines: string[] = [
    `${CYAN_BOLD}Railway workspaces${RESET} ${DIM}— ${accountLabel}${RESET}`,
    '',
    ...formatScopeHeader(model),
    '',
  ];

  const nameWidth = Math.max(20, Math.min(34, columns - 44));
  if (account.workspaces.length === 0) {
    lines.push(`  ${DIM}No cached workspaces. Press [r] to sync this account.${RESET}`);
  }

  account.workspaces.forEach((workspace, index) => {
    const selected = index === selectedWorkspaceIndex;
    const cursor = selected ? `${GREEN}>${RESET} ` : '  ';
    const ordinal = index < 9 ? `${DIM}${index + 1}.${RESET} ` : '   ';
    const nameText = truncateText(workspace.name, nameWidth).padEnd(nameWidth);
    const styledName = selected
      ? `${WHITE_BOLD}${nameText}${RESET}`
      : `${WHITE}${nameText}${RESET}`;
    const badges = formatWorkspaceBadges({
      isShell: account.isShellAccount && model.shellWorkspaceId === workspace.id,
      isGlobal: account.isGlobalAccount && model.globalWorkspaceId === workspace.id,
      isDefault: account.defaultWorkspaceId === workspace.id,
    });
    const badgeSuffix = badges.length > 0 ? `  ${badges}` : '';
    lines.push(`${cursor}${ordinal}${styledName}  ${DIM}${workspace.id}${RESET}${badgeSuffix}`);
  });

  const clearIndex = account.workspaces.length;
  const clearSelected = selectedWorkspaceIndex === clearIndex;
  const clearCursor = clearSelected ? `${GREEN}>${RESET} ` : '  ';
  const clearOrdinal = clearIndex < 9 ? `${DIM}${clearIndex + 1}.${RESET} ` : '   ';
  const clearLabel = '(none / clear workspace)';
  const styledClear = clearSelected
    ? `${WHITE_BOLD}${clearLabel}${RESET}`
    : `${DIM}${clearLabel}${RESET}`;
  lines.push(`${clearCursor}${clearOrdinal}${styledClear}`);

  if (model.notice !== null) {
    lines.push('', `  ${YELLOW}${model.notice}${RESET}`);
  }
  lines.push('', `${DIM}${RAILWAYP_WORKSPACES_KEY_HINTS}${RESET}`);
  return `${lines.join('\n')}\n`;
}

export function renderRailwaypTuiFrame(state: RailwaypTuiRenderState): string {
  return state.mode === 'workspaces' ? renderWorkspacesView(state) : renderAccountsView(state);
}
