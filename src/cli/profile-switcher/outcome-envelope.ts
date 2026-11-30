export const PROFILE_EXIT_CODES = {
  OK: 0,
  FAILURE: 1,
  USAGE: 2,
  NO_CANDIDATE: 3,
} as const;

export interface CommandOutcome {
  readonly exitCode: number;
  readonly text?: string;
  readonly shell?: string;
  readonly error?: string;
  readonly note?: string;
  readonly json?: Record<string, unknown>;
}

export interface CommandOutputWriters {
  readonly stdout?: (line: string) => void;
  readonly stderr?: (line: string) => void;
}

export function renderJsonEnvelope(command: string, outcome: CommandOutcome): string {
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

export function emitCommandOutcome(
  command: string,
  outcome: CommandOutcome,
  wantsJson: boolean,
  writers: CommandOutputWriters = {}
): number {
  const writeStdout = writers.stdout ?? ((line: string) => console.log(line));
  const writeStderr = writers.stderr ?? ((line: string) => console.error(line));

  if (wantsJson) {
    writeStdout(renderJsonEnvelope(command, outcome));
    return outcome.exitCode;
  }

  const aside = outcome.error ?? outcome.note;
  if (aside !== undefined) {
    writeStderr(aside);
  }
  const body = outcome.shell ?? outcome.text;
  if (body !== undefined && body.length > 0) {
    writeStdout(body);
  }
  return outcome.exitCode;
}
