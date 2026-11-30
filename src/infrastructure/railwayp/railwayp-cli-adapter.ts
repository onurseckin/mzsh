import { spawn } from 'node:child_process';
import type {
  RailwaypWhoamiPayload,
  RailwaypWorkspace,
} from '../../domain/railwayp/railwayp-types';
import { openInteractiveTerminal } from '../profile-switcher/terminal-stdio';

export interface RailwaypCliAdapterOptions {
  readonly railwayBinary?: string;
  readonly env?: NodeJS.ProcessEnv;
  readonly timeoutMs?: number;
  readonly ttyPath?: string | null;
}

export type RailwaypWhoamiResult =
  | { readonly ok: true; readonly payload: RailwaypWhoamiPayload }
  | { readonly ok: false; readonly error: string; readonly exitCode: number | null };

export interface RailwaypLoginCliResult {
  readonly ok: boolean;
  readonly exitCode: number | null;
  readonly error?: string;
}

const DEFAULT_TIMEOUT_MS = 15_000;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function parseWhoamiPayload(raw: string): RailwaypWhoamiPayload | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw) as unknown;
  } catch {
    return null;
  }
  if (!isRecord(parsed) || typeof parsed.email !== 'string' || parsed.email.trim().length === 0) {
    return null;
  }
  const email = parsed.email.trim().toLowerCase();
  const name =
    typeof parsed.name === 'string' && parsed.name.trim().length > 0 ? parsed.name.trim() : null;
  const workspaces: RailwaypWorkspace[] = [];
  const seen = new Set<string>();
  if (Array.isArray(parsed.workspaces)) {
    for (const entry of parsed.workspaces) {
      if (!isRecord(entry) || typeof entry.id !== 'string' || entry.id.trim().length === 0) {
        continue;
      }
      const id = entry.id.trim();
      if (seen.has(id)) {
        continue;
      }
      seen.add(id);
      const workspaceName =
        typeof entry.name === 'string' && entry.name.trim().length > 0 ? entry.name.trim() : id;
      workspaces.push({ id, name: workspaceName });
    }
  }
  return { name, email, workspaces };
}

export class RailwaypCliAdapter {
  public readonly railwayBinary: string;
  private readonly env: NodeJS.ProcessEnv | undefined;
  private readonly timeoutMs: number;
  private readonly ttyPath: string | null | undefined;

  constructor(options: RailwaypCliAdapterOptions = {}) {
    this.railwayBinary = options.railwayBinary ?? 'railway';
    this.env = options.env;
    this.timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    this.ttyPath = options.ttyPath;
  }

  public buildProbeEnv(homeDir: string): NodeJS.ProcessEnv {
    const childEnv: NodeJS.ProcessEnv = {
      ...(this.env ?? process.env),
      HOME: homeDir,
      RAILWAYP_SHIM_BYPASS: '1',
      RAILWAY_NO_TELEMETRY: '1',
      RAILWAY_NO_AUTO_UPDATE: '1',
    };
    delete childEnv.RAILWAY_TOKEN;
    delete childEnv.RAILWAY_API_TOKEN;
    delete childEnv.RAILWAY_PROJECT_ID;
    delete childEnv.RAILWAY_ENVIRONMENT_ID;
    delete childEnv.RAILWAY_SERVICE_ID;
    delete childEnv.RAILWAY_ENV;
    return childEnv;
  }

  public async whoami(homeDir: string): Promise<RailwaypWhoamiResult> {
    return new Promise<RailwaypWhoamiResult>((resolvePromise) => {
      let stdout = '';
      let stderr = '';
      let settled = false;
      let timedOut = false;

      const finish = (result: RailwaypWhoamiResult): void => {
        if (settled) {
          return;
        }
        settled = true;
        clearTimeout(timer);
        resolvePromise(result);
      };

      const child = spawn(this.railwayBinary, ['whoami', '--json'], {
        stdio: ['ignore', 'pipe', 'pipe'],
        env: this.buildProbeEnv(homeDir),
      });

      const timer = setTimeout(() => {
        timedOut = true;
        try {
          child.kill('SIGTERM');
        } catch {
          void 0;
        }
        finish({
          ok: false,
          error: `Timed out after ${this.timeoutMs}ms waiting for railway whoami.`,
          exitCode: null,
        });
      }, this.timeoutMs);

      child.stdout.on('data', (chunk: Buffer | string) => {
        stdout += typeof chunk === 'string' ? chunk : chunk.toString('utf8');
      });

      child.stderr.on('data', (chunk: Buffer | string) => {
        stderr += typeof chunk === 'string' ? chunk : chunk.toString('utf8');
      });

      child.on('error', (error: Error) => {
        finish({
          ok: false,
          error: `Failed to run ${this.railwayBinary}: ${error.message}`,
          exitCode: null,
        });
      });

      child.on('close', (code: number | null) => {
        if (timedOut) {
          return;
        }
        if (code !== 0) {
          const detail =
            stderr.trim() ||
            stdout.trim() ||
            `railway whoami exited with status ${code ?? 'null'}.`;
          finish({ ok: false, error: detail, exitCode: code });
          return;
        }
        const payload = parseWhoamiPayload(stdout);
        if (payload === null) {
          finish({
            ok: false,
            error: 'Invalid JSON payload returned by railway whoami --json.',
            exitCode: code,
          });
          return;
        }
        finish({ ok: true, payload });
      });
    });
  }

  public async loginInteractive(
    homeDir: string,
    options?: { readonly browserless?: boolean }
  ): Promise<RailwaypLoginCliResult> {
    const terminal = openInteractiveTerminal({ ttyPath: this.ttyPath });
    const args = options?.browserless === true ? ['login', '--browserless'] : ['login'];
    try {
      return await new Promise<RailwaypLoginCliResult>((resolvePromise) => {
        let settled = false;
        const finish = (result: RailwaypLoginCliResult): void => {
          if (settled) {
            return;
          }
          settled = true;
          resolvePromise(result);
        };

        const child = spawn(this.railwayBinary, args, {
          stdio: terminal.stdio,
          env: this.buildProbeEnv(homeDir),
        });

        child.on('error', (error: Error) => {
          finish({
            ok: false,
            exitCode: null,
            error: `Failed to run ${this.railwayBinary}: ${error.message}`,
          });
        });

        child.on('close', (code: number | null) => {
          if (code === 0) {
            finish({ ok: true, exitCode: 0 });
            return;
          }
          finish({
            ok: false,
            exitCode: code,
            error: `railway login exited with status ${code ?? 'null'}.`,
          });
        });
      });
    } finally {
      terminal.close();
    }
  }
}
