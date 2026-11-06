import type { AccountQuota } from '../../infrastructure/claudep/claudep-quota-service';
import type { AccountHealth } from '../../infrastructure/claudep/claudep-recovery';
import type { LiveSession, QuotaSnapshot } from '../../domain/claudep/claudep-types';

export interface CommandOutcome {
  exitCode: number;
  /** Formatted output for a human reader. */
  text?: string;
  /** Shell assignments the calling function evals; printed instead of `text`. */
  shell?: string;
  /** Failure detail. Present only when the command did not succeed. */
  error?: string;
  /** Informational aside on a successful command, never a failure. */
  note?: string;
  /** Payload merged into the JSON envelope under `--json`. */
  json?: Record<string, unknown>;
}

export function serializeQuota(snapshot: QuotaSnapshot | null): Record<string, unknown> | null {
  if (snapshot === null) {
    return null;
  }
  return {
    remainingPercentage: snapshot.remainingPercentage,
    resetTime: snapshot.resetTime,
    fiveHour: snapshot.fiveHour,
    sevenDay: snapshot.sevenDay,
    extraUsage: snapshot.extraUsage,
    planName: snapshot.planName,
    source: snapshot.source,
    capturedAt: snapshot.capturedAt,
  };
}

export function serializeSessions(sessions: readonly LiveSession[]): Record<string, unknown>[] {
  return sessions.map((session) => ({
    pid: session.pid,
    email: session.email,
    ...(session.entrypoint !== undefined ? { entrypoint: session.entrypoint } : {}),
  }));
}

export function serializeAccount(
  entry: AccountQuota,
  sessionAccount: string | null,
  globalAccount: string | null
): Record<string, unknown> {
  return {
    account: entry.email,
    isSessionAccount: entry.email === sessionAccount,
    isGlobalAccount: entry.email === globalAccount,
    runningSessions: entry.liveSessions.length,
    quota: serializeQuota(entry.snapshot),
  };
}

export function serializeHealth(entry: AccountHealth): Record<string, unknown> {
  return {
    account: entry.email,
    hasStoredSignIn: entry.hasCredential,
    hasRecoverableBackup: entry.backups.store || entry.backups.login,
    backups: entry.backups,
    keychain: entry.keychainPath,
    credentialExpiry: entry.credentialExpiry,
    sandboxReady: entry.sandboxReady,
    sandboxOnlyEntries: entry.strayEntries,
  };
}

/**
 * Wraps a result in a stable envelope.
 *
 * `ok` and `command` are always present so a caller can branch on the result
 * without knowing which command produced it.
 */
export function renderJson(command: string, outcome: CommandOutcome): string {
  const envelope: Record<string, unknown> = {
    ok: outcome.exitCode === 0,
    command,
    ...outcome.json,
  };
  if (outcome.error !== undefined) {
    envelope.error = outcome.error;
  }
  if (outcome.note !== undefined) {
    envelope.note = outcome.note;
  }
  return JSON.stringify(envelope, null, 2);
}
