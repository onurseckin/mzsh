import type {
  RailwayLinkedProject,
  RailwaypAccountRecord,
  RailwaypActiveStatus,
  RailwaypAuthStatus,
  RailwaypDoctorAccountHealth,
  RailwaypDoctorIssue,
  RailwaypDoctorReport,
  RailwaypEnvOverride,
  RailwaypListEntry,
  RailwaypListWorkspacesResult,
  RailwaypSyncAccountResult,
  RailwaypSyncResult,
  RailwaypWorkspace,
} from '../../domain/railwayp/railwayp-types';

export function serializeWorkspace(
  workspace: RailwaypWorkspace | null
): Record<string, unknown> | null {
  if (workspace === null) {
    return null;
  }
  return {
    id: workspace.id,
    name: workspace.name,
  };
}

export function serializeAuthStatus(
  auth: RailwaypAuthStatus | null
): Record<string, unknown> | null {
  if (auth === null) {
    return null;
  }
  return {
    authenticated: auth.authenticated,
    mode: auth.mode,
    userId: auth.userId,
    hasRefreshToken: auth.hasRefreshToken,
    expiresAt: auth.expiresAt,
    expired: auth.expired,
  };
}

export function serializeLinkedProject(
  project: RailwayLinkedProject | null
): Record<string, unknown> | null {
  if (project === null) {
    return null;
  }
  return {
    projectPath: project.projectPath,
    name: project.name,
    project: project.project,
    environment: project.environment,
    environmentName: project.environmentName,
    service: project.service,
  };
}

export function serializeEnvOverrides(overrides: RailwaypEnvOverride): Record<string, unknown> {
  return {
    hasApiToken: overrides.hasApiToken,
    hasProjectToken: overrides.hasProjectToken,
    hasProjectId: overrides.hasProjectId,
    hasAnyOverride: overrides.hasAnyOverride,
  };
}

export function serializeAccountRecord(
  account: RailwaypAccountRecord | null
): Record<string, unknown> | null {
  if (account === null) {
    return null;
  }
  return {
    slug: account.slug,
    email: account.email,
    name: account.name,
    userId: account.userId,
    workspaces: account.workspaces.map((workspace) => ({
      id: workspace.id,
      name: workspace.name,
    })),
    defaultWorkspaceId: account.defaultWorkspaceId,
    addedAt: account.addedAt,
    lastUsedAt: account.lastUsedAt,
    lastSyncedAt: account.lastSyncedAt,
  };
}

export function serializeListEntry(entry: RailwaypListEntry): Record<string, unknown> {
  return {
    slug: entry.account.slug,
    email: entry.account.email,
    name: entry.account.name,
    userId: entry.account.userId,
    isShellAccount: entry.isShellAccount,
    isGlobalAccount: entry.isGlobalAccount,
    activeWorkspace: serializeWorkspace(entry.activeWorkspace),
    defaultWorkspace: serializeWorkspace(entry.defaultWorkspace),
    workspaceCount: entry.account.workspaces.length,
    workspaces: entry.account.workspaces.map((workspace) => ({
      id: workspace.id,
      name: workspace.name,
    })),
    auth: serializeAuthStatus(entry.auth),
    hasBackup: entry.hasBackup,
    shadowHomeReady: entry.shadowHomeReady,
    linkedProject: serializeLinkedProject(entry.linkedProject),
    lastUsedAt: entry.account.lastUsedAt,
    lastSyncedAt: entry.account.lastSyncedAt,
  };
}

export function serializeActiveStatus(status: RailwaypActiveStatus): Record<string, unknown> {
  return {
    effectiveScope: status.effectiveScope,
    effectiveAccount: serializeAccountRecord(status.effectiveAccount),
    effectiveWorkspace: serializeWorkspace(status.effectiveWorkspace),
    shellScope: {
      active: status.shellScope.active,
      account: status.shellScope.account,
      home: status.shellScope.home,
      realHome: status.shellScope.realHome,
      workspace: status.shellScope.workspace,
      workspaceId: status.shellScope.workspaceId,
    },
    shellAccount: serializeAccountRecord(status.shellAccount),
    shellWorkspace: serializeWorkspace(status.shellWorkspace),
    globalAccount: serializeAccountRecord(status.globalAccount),
    globalWorkspace: serializeWorkspace(status.globalWorkspace),
    auth: serializeAuthStatus(status.auth),
    linkedProject: serializeLinkedProject(status.linkedProject),
    envOverrides: serializeEnvOverrides(status.envOverrides),
    globalSymlinkTarget: status.globalSymlinkTarget,
    globalSymlinkHealthy: status.globalSymlinkHealthy,
  };
}

export function serializeSyncAccountResult(
  entry: RailwaypSyncAccountResult
): Record<string, unknown> {
  return {
    slug: entry.slug,
    email: entry.email,
    ok: entry.ok,
    workspaceCount: entry.workspaceCount,
    ...(entry.error !== undefined ? { error: entry.error } : {}),
  };
}

export function serializeSyncResult(result: RailwaypSyncResult): Record<string, unknown> {
  return {
    message: result.message,
    results: result.results.map(serializeSyncAccountResult),
  };
}

export function serializeDoctorAccountHealth(
  entry: RailwaypDoctorAccountHealth
): Record<string, unknown> {
  return {
    slug: entry.slug,
    email: entry.email,
    shadowHomeReady: entry.shadowHomeReady,
    configPresent: entry.configPresent,
    configSymlinked: entry.configSymlinked,
    auth: serializeAuthStatus(entry.auth),
    hasBackup: entry.hasBackup,
    workspaceCount: entry.workspaceCount,
    defaultWorkspaceValid: entry.defaultWorkspaceValid,
  };
}

export function serializeDoctorIssue(issue: RailwaypDoctorIssue): Record<string, unknown> {
  return {
    code: issue.code,
    severity: issue.severity,
    account: issue.account,
    message: issue.message,
    repairable: issue.repairable,
  };
}

export function serializeDoctorReport(report: RailwaypDoctorReport): Record<string, unknown> {
  return {
    healthy: report.ok,
    needsRepair: report.issues.some((issue) => issue.repairable),
    vaultDir: report.vaultDir,
    globalRailwayDir: report.globalRailwayDir,
    globalAccount: report.globalAccount,
    globalWorkspaceId: report.globalWorkspaceId,
    globalSymlinkTarget: report.globalSymlinkTarget,
    globalSymlinkHealthy: report.globalSymlinkHealthy,
    activeWorkspaceFileSynced: report.activeWorkspaceFileSynced,
    accounts: report.accounts.map(serializeDoctorAccountHealth),
    issues: report.issues.map(serializeDoctorIssue),
    repairs: [...report.repairs],
  };
}

function authText(auth: RailwaypAuthStatus): string {
  if (!auth.authenticated) {
    return 'missing';
  }
  return auth.expired ? 'expired' : 'ok';
}

function accountWithWorkspaceLabel(
  account: RailwaypAccountRecord | null,
  workspace: RailwaypWorkspace | null,
  fallbackAccount: string | null = null
): string {
  const base = account !== null ? account.email || account.slug : fallbackAccount;
  if (base === null) {
    return '(none)';
  }
  return workspace !== null ? `${base} (${workspace.name})` : base;
}

export function formatAccountsTable(entries: readonly RailwaypListEntry[]): string {
  if (entries.length === 0) {
    return 'No accounts yet. Run `railwayp login` or `railwayp import`.';
  }
  return entries
    .map((entry) => {
      const badges = `${entry.isShellAccount ? 'S' : ' '}${entry.isGlobalAccount ? 'G' : ' '}`;
      const label = (entry.account.email || entry.account.slug).padEnd(32);
      const count = entry.account.workspaces.length;
      const wsLabel =
        entry.activeWorkspace !== null
          ? `${entry.activeWorkspace.name} (${count})`
          : count > 0
            ? `(none) (${count})`
            : 'no workspaces';
      const auth = authText(entry.auth).padEnd(8);
      const linked =
        entry.linkedProject !== null
          ? `  cwd:${entry.linkedProject.name}/${entry.linkedProject.environmentName}`
          : '';
      return `${badges} ${label} ${wsLabel.padEnd(28)} ${auth}${linked}`.trimEnd();
    })
    .join('\n');
}

export function formatActiveStatusText(status: RailwaypActiveStatus): string {
  const shellLabel =
    status.shellAccount !== null
      ? accountWithWorkspaceLabel(status.shellAccount, status.shellWorkspace)
      : status.shellScope.account !== null
        ? `${status.shellScope.account} (not in vault)`
        : status.shellWorkspace !== null
          ? `(follows global; workspace: ${status.shellWorkspace.name})`
          : '(unset — this shell follows the global default)';

  const globalLabel = accountWithWorkspaceLabel(status.globalAccount, status.globalWorkspace);
  const effectiveLabel =
    status.effectiveAccount !== null
      ? `${accountWithWorkspaceLabel(status.effectiveAccount, status.effectiveWorkspace)} [${status.effectiveScope}]`
      : '(none)';

  const lines = [
    `effective     ${effectiveLabel}`,
    `this shell    ${shellLabel}`,
    `global        ${globalLabel}`,
  ];
  if (status.auth !== null) {
    const modeNote = status.auth.authenticated ? ` (${status.auth.mode})` : '';
    lines.push(`auth          ${authText(status.auth)}${modeNote}`);
  }
  if (status.linkedProject !== null) {
    const service =
      status.linkedProject.service !== null ? ` / ${status.linkedProject.service}` : '';
    lines.push(
      `linked cwd    ${status.linkedProject.name} (${status.linkedProject.environmentName}${service})`
    );
  }
  if (!status.globalSymlinkHealthy) {
    lines.push('symlink       unhealthy — run `railwayp doctor --repair`');
  }
  if (status.envOverrides.hasAnyOverride) {
    const vars: string[] = [];
    if (status.envOverrides.hasApiToken) {
      vars.push('RAILWAY_API_TOKEN');
    }
    if (status.envOverrides.hasProjectToken) {
      vars.push('RAILWAY_TOKEN');
    }
    if (status.envOverrides.hasProjectId) {
      vars.push('RAILWAY_PROJECT_ID');
    }
    lines.push(`env override  ${vars.join(', ')} set in environment`);
  }
  return lines.join('\n');
}

export function formatWorkspacesListText(result: RailwaypListWorkspacesResult): string {
  const accountLabel =
    result.account !== null ? result.account.email || result.account.slug : 'unknown';
  if (result.workspaces.length === 0) {
    return `No cached workspaces for ${accountLabel}. Run \`railwayp sync\`.`;
  }
  const lines = [`Workspaces for ${accountLabel}:`];
  for (const workspace of result.workspaces) {
    const markers: string[] = [];
    if (result.activeWorkspaceId === workspace.id) {
      markers.push('active');
    }
    if (result.account?.defaultWorkspaceId === workspace.id) {
      markers.push('default');
    }
    const prefix = result.activeWorkspaceId === workspace.id ? '*' : ' ';
    const suffix = markers.length > 0 ? `  [${markers.join(', ')}]` : '';
    lines.push(`  ${prefix} ${workspace.name.padEnd(28)} ${workspace.id}${suffix}`);
  }
  return lines.join('\n');
}

export function formatSyncText(result: RailwaypSyncResult): string {
  if (result.results.length === 0) {
    return result.message;
  }
  const lines = result.results.map((entry) => {
    const label = (entry.email || entry.slug).padEnd(32);
    return entry.ok
      ? `  ok      ${label} ${entry.workspaceCount} workspace(s)`
      : `  failed  ${label} ${entry.error ?? 'sync failed'}`;
  });
  lines.push(result.message);
  return lines.join('\n');
}

export function formatDoctorText(report: RailwaypDoctorReport, repaired: boolean): string {
  const lines = [
    `vault            ${report.vaultDir}`,
    `global dir       ${report.globalRailwayDir}`,
    `global account   ${report.globalAccount ?? '(none)'}`,
    `global workspace ${report.globalWorkspaceId ?? '(none)'}`,
    `global symlink   ${report.globalSymlinkHealthy ? 'ok' : 'unhealthy'}${report.globalSymlinkTarget !== null ? ` -> ${report.globalSymlinkTarget}` : ''}`,
    `workspace cache  ${report.activeWorkspaceFileSynced ? 'in sync' : 'out of sync'}`,
    `accounts         ${report.accounts.length}`,
  ];

  if (report.accounts.length > 0) {
    lines.push('', 'accounts');
    for (const entry of report.accounts) {
      const label = (entry.email || entry.slug).padEnd(32);
      const backup = entry.hasBackup ? 'backup:ok' : 'backup:missing';
      const shadow = entry.shadowHomeReady ? 'home:ok' : 'home:missing';
      lines.push(
        `  ${label} auth:${authText(entry.auth)}  ${backup}  ${shadow}  ws:${entry.workspaceCount}`
      );
    }
  }

  if (report.issues.length > 0) {
    lines.push('', 'issues');
    for (const issue of report.issues) {
      const scope = issue.account !== null ? `[${issue.account}] ` : '';
      const fix = issue.repairable ? ' (repairable)' : '';
      lines.push(`  ${issue.severity.padEnd(7)}  ${scope}${issue.message}${fix}`);
    }
  } else {
    lines.push('', 'status           healthy');
  }

  if (report.repairs.length > 0) {
    lines.push('', 'repairs');
    for (const step of report.repairs) {
      lines.push(`  - ${step}`);
    }
  } else if (repaired) {
    lines.push('', 'repairs', '  nothing needed');
  } else if (report.issues.some((issue) => issue.repairable)) {
    lines.push('', 'Run `railwayp doctor --repair` to apply automatic repairs.');
  }

  return lines.join('\n');
}
