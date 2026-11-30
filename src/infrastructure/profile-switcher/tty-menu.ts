import { existsSync, openSync } from 'node:fs';
import process from 'node:process';
import { ReadStream as TtyReadStream, WriteStream as TtyWriteStream } from 'node:tty';
import {
  ANSI_CLEAR_SCREEN,
  ANSI_CURSOR_HIDE,
  ANSI_ENTER_ALT_SCREEN,
  registerTerminalSignalTraps,
  restoreTerminalState,
  sanitizeKeySequence,
  type TerminalInputStream,
  type TerminalOutputStream,
} from '../terminal-cleanup';

export interface TtyMenuIo {
  readonly input: TerminalInputStream;
  readonly output: TerminalOutputStream;
  close(): void;
}

export interface TtyAvailabilityOptions {
  readonly ttyPath?: string;
  readonly stdin?: TerminalInputStream | null;
  readonly stdout?: TerminalOutputStream | null;
  readonly exists?: (path: string) => boolean;
}

export interface OpenControllingTtyOptions extends TtyAvailabilityOptions {
  readonly openTtyStreams?: (ttyPath: string) => TtyMenuIo | null;
}

export type DecodedTtyKey =
  | { readonly kind: 'up'; readonly raw: string }
  | { readonly kind: 'down'; readonly raw: string }
  | { readonly kind: 'left'; readonly raw: string }
  | { readonly kind: 'right'; readonly raw: string }
  | { readonly kind: 'enter'; readonly raw: string }
  | { readonly kind: 'escape'; readonly raw: string }
  | { readonly kind: 'ctrl-c'; readonly raw: string }
  | { readonly kind: 'backspace'; readonly raw: string }
  | { readonly kind: 'tab'; readonly raw: string }
  | { readonly kind: 'space'; readonly raw: string }
  | { readonly kind: 'char'; readonly char: string; readonly raw: string }
  | { readonly kind: 'unknown'; readonly raw: string };

export interface TtyMenuContext<TResult> {
  readonly columns: number;
  readonly rows: number;
  readonly isFinished: boolean;
  redraw(): void;
  finish(result: TResult): void;
}

export interface TtyMenuRunOptions<TResult> {
  readonly io?: TtyMenuIo;
  readonly ttyOptions?: OpenControllingTtyOptions;
  readonly interceptCtrlC?: boolean;
  readonly render: (context: TtyMenuContext<TResult>) => string;
  readonly onKey: (key: DecodedTtyKey, context: TtyMenuContext<TResult>) => void;
  readonly onCancel: () => TResult;
  readonly onStart?: (context: TtyMenuContext<TResult>) => void;
}

const DEFAULT_TTY_PATH = '/dev/tty';
const UP_KEYS = new Set(['\x1b[A', '\x1bOA', 'k', '\x10']);
const DOWN_KEYS = new Set(['\x1b[B', '\x1bOB', 'j', '\x0e']);
const RIGHT_KEYS = new Set(['\x1b[C', '\x1bOC']);
const LEFT_KEYS = new Set(['\x1b[D', '\x1bOD']);

function containsControlChar(value: string): boolean {
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index);
    if (code < 0x20 || code === 0x7f) {
      return true;
    }
  }
  return false;
}

export function isTtyAvailable(options: TtyAvailabilityOptions = {}): boolean {
  const stdin = options.stdin === undefined ? process.stdin : options.stdin;
  const stdout = options.stdout === undefined ? process.stdout : options.stdout;
  const ttyPath = options.ttyPath ?? DEFAULT_TTY_PATH;
  const exists = options.exists ?? existsSync;

  return (Boolean(stdin?.isTTY) && Boolean(stdout?.isTTY)) || exists(ttyPath);
}

export function openControllingTty(options: OpenControllingTtyOptions = {}): TtyMenuIo | null {
  const stdin = options.stdin === undefined ? process.stdin : options.stdin;
  const stdout = options.stdout === undefined ? process.stdout : options.stdout;
  if (stdin !== null && stdout !== null && Boolean(stdin.isTTY) && Boolean(stdout.isTTY)) {
    return {
      input: stdin,
      output: stdout,
      close: () => {},
    };
  }

  const ttyPath = options.ttyPath ?? DEFAULT_TTY_PATH;
  const exists = options.exists ?? existsSync;
  if (!exists(ttyPath)) {
    return null;
  }

  if (options.openTtyStreams !== undefined) {
    try {
      return options.openTtyStreams(ttyPath);
    } catch {
      return null;
    }
  }

  let input: TtyReadStream | null = null;
  try {
    input = new TtyReadStream(openSync(ttyPath, 'r'));
    const output = new TtyWriteStream(openSync(ttyPath, 'w'));
    const openedInput = input;
    return {
      input: openedInput,
      output,
      close: () => {
        openedInput.destroy();
        output.destroy();
      },
    };
  } catch {
    input?.destroy();
    return null;
  }
}

export function decodeTtyKey(raw: string): DecodedTtyKey {
  if (raw === '\x03') {
    return { kind: 'ctrl-c', raw };
  }
  if (raw === '\x1b') {
    return { kind: 'escape', raw };
  }
  if (raw === '\r' || raw === '\n') {
    return { kind: 'enter', raw };
  }
  if (raw === ' ') {
    return { kind: 'space', raw };
  }
  if (raw === '\t') {
    return { kind: 'tab', raw };
  }
  if (raw === '\x7f' || raw === '\x08') {
    return { kind: 'backspace', raw };
  }
  if (UP_KEYS.has(raw)) {
    return { kind: 'up', raw };
  }
  if (DOWN_KEYS.has(raw)) {
    return { kind: 'down', raw };
  }
  if (LEFT_KEYS.has(raw)) {
    return { kind: 'left', raw };
  }
  if (RIGHT_KEYS.has(raw)) {
    return { kind: 'right', raw };
  }
  if (raw.length > 0 && !containsControlChar(raw)) {
    return { kind: 'char', char: raw, raw };
  }
  return { kind: 'unknown', raw };
}

export function decodeTtyKeys(chunk: string | Buffer): readonly DecodedTtyKey[] {
  return sanitizeKeySequence(chunk).map(decodeTtyKey);
}

function resolveDimension(
  primary: number | undefined,
  fallback: number | undefined,
  normal: number
): number {
  if (typeof primary === 'number' && primary > 0) {
    return primary;
  }
  if (typeof fallback === 'number' && fallback > 0) {
    return fallback;
  }
  return normal;
}

export function runTtyMenu<TResult>(options: TtyMenuRunOptions<TResult>): Promise<TResult> {
  const handles = options.io ?? openControllingTty(options.ttyOptions);
  if (handles === null) {
    return Promise.resolve(options.onCancel());
  }

  const { input, output } = handles;
  const interceptCtrlC = options.interceptCtrlC ?? true;

  return new Promise<TResult>((resolve) => {
    let finished = false;
    let unregisterTraps: (() => void) | null = null;
    let settle: ((result: TResult) => void) | null = resolve;

    const createContext = (): TtyMenuContext<TResult> => ({
      get columns(): number {
        return resolveDimension(output.columns, process.stdout.columns, 100);
      },
      get rows(): number {
        return resolveDimension(output.rows, process.stdout.rows, 24);
      },
      get isFinished(): boolean {
        return finished;
      },
      redraw,
      finish,
    });

    const redraw = (): void => {
      if (finished) {
        return;
      }
      const frame = options.render(createContext());
      output.write(`${ANSI_CLEAR_SCREEN}${frame}`);
    };

    const cleanup = (): void => {
      if (finished) {
        return;
      }
      finished = true;
      unregisterTraps?.();
      unregisterTraps = null;
      input.removeListener?.('data', onData);
      input.removeListener?.('error', onStreamError);
      output.removeListener?.('error', onStreamError);
      output.removeListener?.('resize', onResize);
      restoreTerminalState({ input, output });
      try {
        handles.close();
      } catch {
        return;
      }
    };

    const finish = (result: TResult): void => {
      cleanup();
      const callback = settle;
      settle = null;
      callback?.(result);
    };

    const onResize = (): void => {
      redraw();
    };

    const onStreamError = (): void => {
      finish(options.onCancel());
    };

    const onData = (chunk: unknown): void => {
      if (typeof chunk !== 'string' && !Buffer.isBuffer(chunk)) {
        return;
      }
      try {
        const context = createContext();
        for (const key of decodeTtyKeys(chunk)) {
          if (interceptCtrlC && key.kind === 'ctrl-c') {
            finish(options.onCancel());
            return;
          }
          options.onKey(key, context);
          if (finished) {
            return;
          }
        }
      } catch {
        return;
      }
    };

    output.write(`${ANSI_ENTER_ALT_SCREEN}${ANSI_CURSOR_HIDE}`);
    if (typeof input.setRawMode === 'function') {
      try {
        input.setRawMode(true);
      } catch {
        input.resume?.();
      }
    }
    input.resume?.();

    unregisterTraps = registerTerminalSignalTraps({
      onSignal: () => finish(options.onCancel()),
      onResize,
      onCrash: () => finish(options.onCancel()),
      cleanup,
      input,
      output,
    });

    input.on?.('data', onData);
    input.on?.('error', onStreamError);
    output.on?.('error', onStreamError);
    output.on?.('resize', onResize);

    redraw();
    options.onStart?.(createContext());
  });
}
