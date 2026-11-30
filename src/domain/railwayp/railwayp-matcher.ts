import { matchByQuery, type QueryMatchResult } from '../profile-switcher/query-matcher';
import type { RailwaypAccountRecord, RailwaypWorkspace } from './railwayp-types';

export function normalizeRailwaypWorkspaces(
  workspaces: readonly RailwaypWorkspace[]
): readonly RailwaypWorkspace[] {
  const deduped: RailwaypWorkspace[] = [];
  const seen = new Set<string>();
  for (const workspace of workspaces) {
    const id = workspace.id.trim();
    if (id.length === 0 || seen.has(id)) {
      continue;
    }
    seen.add(id);
    deduped.push({ id, name: workspace.name.trim() || id });
  }
  return deduped;
}

export function findRailwaypWorkspaceById(
  account: RailwaypAccountRecord | null,
  workspaceId: string | null
): RailwaypWorkspace | null {
  if (account === null || workspaceId === null) {
    return null;
  }
  return account.workspaces.find((workspace) => workspace.id === workspaceId) ?? null;
}

export function resolveRailwaypWorkspaceOrFallback(
  account: RailwaypAccountRecord | null,
  workspaceId: string | null,
  fallbackName?: string | null
): RailwaypWorkspace | null {
  if (workspaceId === null) {
    return null;
  }
  return (
    findRailwaypWorkspaceById(account, workspaceId) ?? {
      id: workspaceId,
      name: fallbackName ?? workspaceId,
    }
  );
}

export function matchRailwaypAccount(
  accounts: readonly RailwaypAccountRecord[],
  query: string
): QueryMatchResult<RailwaypAccountRecord> {
  return matchByQuery(
    accounts,
    query,
    (account) => {
      const keys: string[] = [account.slug, account.email];
      if (account.name !== null && account.name.trim().length > 0) {
        keys.push(account.name);
      }
      if (account.userId !== null && account.userId.trim().length > 0) {
        keys.push(account.userId);
      }
      return keys;
    },
    {
      entityName: 'account',
      notFoundLocation: 'in vault',
      describe: (account) => (account.email.length > 0 ? account.email : account.slug),
    }
  );
}

export function matchRailwaypWorkspace(
  workspaces: readonly RailwaypWorkspace[],
  query: string
): QueryMatchResult<RailwaypWorkspace> {
  return matchByQuery(workspaces, query, (workspace) => [workspace.id, workspace.name], {
    entityName: 'workspace',
    notFoundLocation: 'for this account',
    describe: (workspace) => `${workspace.name} (${workspace.id})`,
  });
}
