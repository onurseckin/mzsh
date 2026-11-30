import { dirname, resolve } from 'node:path';
import type {
  RailwayConfigFile,
  RailwayConfigUser,
  RailwayLinkedProject,
  RailwaypAuthStatus,
} from './railwayp-types';

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function asNonEmptyString(value: unknown): string | null {
  if (typeof value !== 'string') {
    return null;
  }
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function parseUser(value: unknown): RailwayConfigUser | null {
  if (!isRecord(value)) {
    return null;
  }
  return {
    id: asNonEmptyString(value.id),
    token: asNonEmptyString(value.token),
    accessToken: asNonEmptyString(value.accessToken),
    refreshToken: asNonEmptyString(value.refreshToken),
    tokenExpiresAt:
      typeof value.tokenExpiresAt === 'number' && Number.isFinite(value.tokenExpiresAt)
        ? value.tokenExpiresAt
        : null,
  };
}

function parseProjects(value: unknown): Readonly<Record<string, RailwayLinkedProject>> {
  if (!isRecord(value)) {
    return {};
  }
  const result: Record<string, RailwayLinkedProject> = {};
  for (const [key, entry] of Object.entries(value)) {
    if (!isRecord(entry)) {
      continue;
    }
    const project = asNonEmptyString(entry.project);
    const environment = asNonEmptyString(entry.environment);
    if (project === null || environment === null) {
      continue;
    }
    result[key] = {
      projectPath: asNonEmptyString(entry.projectPath) ?? key,
      name: asNonEmptyString(entry.name) ?? project,
      project,
      environment,
      environmentName: asNonEmptyString(entry.environmentName) ?? environment,
      service: asNonEmptyString(entry.service),
    };
  }
  return result;
}

export function parseRailwayConfig(raw: unknown): RailwayConfigFile | null {
  if (!isRecord(raw)) {
    return null;
  }
  return {
    activeSandbox: raw.activeSandbox,
    agentBootstrapDefaults: raw.agentBootstrapDefaults,
    codeAgents: raw.codeAgents,
    editor: raw.editor,
    linkedFunctions: raw.linkedFunctions,
    projects: parseProjects(raw.projects),
    sandboxTemplates: raw.sandboxTemplates,
    sandboxes: raw.sandboxes,
    user: parseUser(raw.user),
  };
}

export function inspectRailwayAuth(
  config: RailwayConfigFile | null,
  nowMs: number = Date.now()
): RailwaypAuthStatus {
  const user = config?.user ?? null;
  if (user !== null && (user.accessToken !== null || user.refreshToken !== null)) {
    const expiresMs = user.tokenExpiresAt !== null ? user.tokenExpiresAt * 1000 : null;
    return {
      authenticated: true,
      mode: 'oauth',
      userId: user.id,
      hasRefreshToken: user.refreshToken !== null,
      expiresAt: expiresMs !== null ? new Date(expiresMs).toISOString() : null,
      expired: expiresMs !== null ? expiresMs <= nowMs : false,
    };
  }
  if (user !== null && user.token !== null) {
    return {
      authenticated: true,
      mode: 'legacy_token',
      userId: user.id,
      hasRefreshToken: false,
      expiresAt: null,
      expired: false,
    };
  }
  return {
    authenticated: false,
    mode: 'none',
    userId: user?.id ?? null,
    hasRefreshToken: false,
    expiresAt: null,
    expired: false,
  };
}

export function findLinkedProjectInConfig(
  config: RailwayConfigFile | null,
  cwd: string,
  realCwd?: string | null
): RailwayLinkedProject | null {
  if (config === null) {
    return null;
  }
  const resolvedCwd = resolve(cwd);
  const starts =
    realCwd !== undefined && realCwd !== null && realCwd !== resolvedCwd
      ? [resolvedCwd, realCwd]
      : [resolvedCwd];
  for (const startPath of starts) {
    let current = startPath;
    while (true) {
      const linked = config.projects[current];
      if (linked !== undefined) {
        return linked;
      }
      const parent = dirname(current);
      if (parent === current) {
        break;
      }
      current = parent;
    }
  }
  return null;
}
