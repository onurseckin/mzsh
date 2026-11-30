import type { StdioOptions } from 'node:child_process';
import { closeSync, existsSync, openSync } from 'node:fs';
import process from 'node:process';

export interface InteractiveTerminalHandle {
  readonly stdio: StdioOptions;
  readonly usesControllingTty: boolean;
  close(): void;
}

export interface InteractiveTerminalOptions {
  readonly ttyPath?: string | null;
  readonly stdinIsTty?: boolean;
  readonly stdoutIsTty?: boolean;
  readonly exists?: (path: string) => boolean;
  readonly openFd?: (path: string, flags: 'r' | 'w') => number;
  readonly closeFd?: (fd: number) => void;
}

const DEFAULT_TTY_PATH = '/dev/tty';

export function openInteractiveTerminal(
  options: InteractiveTerminalOptions = {}
): InteractiveTerminalHandle {
  const ttyPath = options.ttyPath === undefined ? DEFAULT_TTY_PATH : options.ttyPath;
  const stdinIsTty = options.stdinIsTty ?? Boolean(process.stdin.isTTY);
  const stdoutIsTty = options.stdoutIsTty ?? Boolean(process.stdout.isTTY);
  const exists = options.exists ?? existsSync;
  const openFd = options.openFd ?? ((path: string, flags: 'r' | 'w') => openSync(path, flags));
  const closeFd = options.closeFd ?? closeSync;

  const opened: number[] = [];
  let closed = false;
  const close = (): void => {
    if (closed) {
      return;
    }
    closed = true;
    for (const descriptor of opened) {
      try {
        closeFd(descriptor);
      } catch {
        continue;
      }
    }
  };

  if (ttyPath === null || (stdinIsTty && stdoutIsTty) || !exists(ttyPath)) {
    return { stdio: 'inherit', usesControllingTty: false, close };
  }

  try {
    const input: 'inherit' | number = stdinIsTty ? 'inherit' : openFd(ttyPath, 'r');
    if (typeof input === 'number') {
      opened.push(input);
    }
    const output: 'inherit' | number = stdoutIsTty ? 'inherit' : openFd(ttyPath, 'w');
    if (typeof output === 'number') {
      opened.push(output);
    }
    return {
      stdio: [input, output, 'inherit'],
      usesControllingTty: opened.length > 0,
      close,
    };
  } catch {
    close();
    return { stdio: 'inherit', usesControllingTty: false, close: () => {} };
  }
}
