import { matchRailwaypWorkspace, resolveRailwaypWorkspaceOrFallback } from './railwayp-matcher';
import type {
  RailwaypAccountRecord,
  RailwaypEnvOverride,
  RailwaypShellScope,
  RailwaypVaultState,
  RailwaypWorkspace,
} from './railwayp-types';

export const RAILWAYP_SHELL_ENV_VARS = [
  'RAILWAYP_ACCOUNT',
  'RAILWAYP_HOME',
  'RAILWAYP_REAL_HOME',
  'RAILWAYP_WORKSPACE',
  'RAILWAYP_WORKSPACE_ID',
] as const;

export interface RailwaypShellExportInput {
  readonly account: string;
  readonly home: string;
  readonly realHome: string;
  readonly workspace?: RailwaypWorkspace | null;
}

export interface ResolvedRailwaypScopeState {
  readonly effectiveScope: 'shell' | 'global' | 'none';
  readonly effectiveAccount: RailwaypAccountRecord | null;
  readonly effectiveWorkspace: RailwaypWorkspace | null;
  readonly shellScope: RailwaypShellScope;
  readonly shellAccount: RailwaypAccountRecord | null;
  readonly shellWorkspace: RailwaypWorkspace | null;
  readonly globalAccount: RailwaypAccountRecord | null;
  readonly globalWorkspace: RailwaypWorkspace | null;
}

function readEnvValue(env: NodeJS.ProcessEnv, key: string): string | null {
  const value = env[key];
  if (value === undefined) {
    return null;
  }
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function quoteShellValue(value: string): string {
  const singleLine = value.replace(/[\r\n]+/g, ' ');
  return `'${singleLine.replace(/'/g, "'\\''")}'`;
}

export function parseRailwaypShellScope(env: NodeJS.ProcessEnv = process.env): RailwaypShellScope {
  const account = readEnvValue(env, 'RAILWAYP_ACCOUNT');
  const home = readEnvValue(env, 'RAILWAYP_HOME');
  const realHome = readEnvValue(env, 'RAILWAYP_REAL_HOME');
  const workspace = readEnvValue(env, 'RAILWAYP_WORKSPACE');
  const workspaceId = readEnvValue(env, 'RAILWAYP_WORKSPACE_ID');
  return {
    active: account !== null || home !== null || workspace !== null || workspaceId !== null,
    account,
    home,
    realHome,
    workspace,
    workspaceId,
  };
}

export function detectRailwayEnvOverrides(
  env: NodeJS.ProcessEnv = process.env
): RailwaypEnvOverride {
  const hasApiToken = readEnvValue(env, 'RAILWAY_API_TOKEN') !== null;
  const hasProjectToken = readEnvValue(env, 'RAILWAY_TOKEN') !== null;
  const hasProjectId = readEnvValue(env, 'RAILWAY_PROJECT_ID') !== null;
  return {
    hasApiToken,
    hasProjectToken,
    hasProjectId,
    hasAnyOverride: hasApiToken || hasProjectToken || hasProjectId,
  };
}

export function resolveRailwaypShellAccount(
  accounts: readonly RailwaypAccountRecord[],
  scope: RailwaypShellScope,
  shadowHomeFor: (slug: string) => string
): RailwaypAccountRecord | null {
  if (scope.account !== null) {
    const lower = scope.account.toLowerCase();
    const matched = accounts.find((account) => account.slug === lower || account.email === lower);
    if (matched !== undefined) {
      return matched;
    }
  }
  if (scope.home !== null) {
    return accounts.find((account) => shadowHomeFor(account.slug) === scope.home) ?? null;
  }
  return null;
}

export function resolveRailwaypShellWorkspace(
  scope: RailwaypShellScope,
  account: RailwaypAccountRecord | null
): RailwaypWorkspace | null {
  if (scope.workspaceId !== null) {
    return resolveRailwaypWorkspaceOrFallback(account, scope.workspaceId, scope.workspace);
  }
  if (scope.workspace !== null && account !== null) {
    const matched = matchRailwaypWorkspace(account.workspaces, scope.workspace);
    return matched.ok ? matched.item : null;
  }
  return null;
}

export function resolveRailwaypScopeState(
  state: RailwaypVaultState,
  env: NodeJS.ProcessEnv,
  shadowHomeFor: (slug: string) => string
): ResolvedRailwaypScopeState {
  const shellScope = parseRailwaypShellScope(env);
  const shellAccount = resolveRailwaypShellAccount(state.accounts, shellScope, shadowHomeFor);
  const globalAccount =
    state.globalAccount === null
      ? null
      : (state.accounts.find((account) => account.slug === state.globalAccount) ?? null);
  const effectiveAccount = shellAccount ?? globalAccount;
  const shellWorkspace = resolveRailwaypShellWorkspace(shellScope, effectiveAccount);
  const globalWorkspace =
    globalAccount === null
      ? null
      : resolveRailwaypWorkspaceOrFallback(globalAccount, state.globalWorkspaceId);
  const effectiveWorkspace =
    shellAccount !== null ? shellWorkspace : (shellWorkspace ?? globalWorkspace);
  return {
    effectiveScope: shellAccount !== null ? 'shell' : globalAccount !== null ? 'global' : 'none',
    effectiveAccount,
    effectiveWorkspace,
    shellScope,
    shellAccount,
    shellWorkspace,
    globalAccount,
    globalWorkspace,
  };
}

export function buildRailwaypWorkspaceExports(workspace: RailwaypWorkspace | null): string {
  if (workspace === null) {
    return ['unset RAILWAYP_WORKSPACE', 'unset RAILWAYP_WORKSPACE_ID'].join('\n');
  }
  return [
    `export RAILWAYP_WORKSPACE=${quoteShellValue(workspace.name)}`,
    `export RAILWAYP_WORKSPACE_ID=${quoteShellValue(workspace.id)}`,
  ].join('\n');
}

export function buildRailwaypShellExports(input: RailwaypShellExportInput): string {
  return [
    `export RAILWAYP_ACCOUNT=${quoteShellValue(input.account)}`,
    `export RAILWAYP_HOME=${quoteShellValue(input.home)}`,
    `export RAILWAYP_REAL_HOME=${quoteShellValue(input.realHome)}`,
    buildRailwaypWorkspaceExports(input.workspace ?? null),
  ].join('\n');
}

export function buildRailwaypClearExports(): string {
  return RAILWAYP_SHELL_ENV_VARS.map((name) => `unset ${name}`).join('\n');
}
