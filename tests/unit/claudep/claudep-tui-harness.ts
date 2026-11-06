import { Readable, Writable } from 'node:stream';
import type { QuotaSnapshot } from '../../../src/domain/claudep/claudep-types';
import type {
  ClaudepTuiController,
  ClaudepTuiIo,
  ClaudepTuiModel,
  ClaudepTuiUpdate,
} from '../../../src/infrastructure/claudep/claudep-tui';
import type { ClaudepTuiRow } from '../../../src/infrastructure/claudep/claudep-tui-render';

const ANSI_PATTERN = new RegExp(`${String.fromCharCode(27)}\\[[0-9;?]*[A-Za-z]`, 'g');

export function stripAnsi(value: string): string {
  return value.replace(ANSI_PATTERN, '');
}

export function tick(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 5));
}

export class FakeInput extends Readable {
  public isTTY = true;
  public rawMode = false;

  override _read(): void {}

  public setRawMode(mode: boolean): this {
    this.rawMode = mode;
    return this;
  }

  public async press(key: string): Promise<void> {
    this.push(Buffer.from(key));
    await tick();
  }
}

export class FakeOutput extends Writable {
  public isTTY = true;
  public columns = 120;
  public frames: string[] = [];

  override _write(chunk: unknown, _encoding: BufferEncoding, callback: () => void): void {
    this.frames.push(String(chunk));
    callback();
  }

  /** Everything drawn since the last clear-screen, without escape codes. */
  public screen(): string {
    const joined = this.frames.join('');
    const lastClear = joined.lastIndexOf('\x1b[2J');
    return stripAnsi(lastClear === -1 ? joined : joined.slice(lastClear));
  }
}

export interface FakeTuiIo extends ClaudepTuiIo {
  input: FakeInput;
  output: FakeOutput;
  closeCalls: number;
}

export type FakeIo = FakeTuiIo;

export function fakeIo(): FakeTuiIo {
  const io: FakeTuiIo = {
    input: new FakeInput(),
    output: new FakeOutput(),
    closeCalls: 0,
    close: () => {
      io.closeCalls += 1;
    },
  };
  return io;
}

export function snapshot(
  email: string,
  fiveHourRemaining: number,
  sevenDayRemaining: number = fiveHourRemaining,
  source: QuotaSnapshot['source'] = 'live_api'
): QuotaSnapshot {
  const remainingPercentage = Math.min(fiveHourRemaining, sevenDayRemaining);
  return {
    email,
    planName: 'max 20x',
    remainingPercentage,
    resetTime: '2026-11-06T08:00:00Z',
    fiveHour: {
      remainingPercentage: fiveHourRemaining,
      utilizationPercentage: 100 - fiveHourRemaining,
      resetTime: '2026-11-06T08:00:00Z',
    },
    sevenDay: {
      remainingPercentage: sevenDayRemaining,
      utilizationPercentage: 100 - sevenDayRemaining,
      resetTime: '2026-11-10T08:00:00Z',
    },
    extraUsage: null,
    capturedAt: '2026-11-06T03:00:00Z',
    source,
  };
}

export function row(
  email: string,
  fiveHourRemaining: number,
  flags: Partial<ClaudepTuiRow> & { sevenDayRemaining?: number } = {}
): ClaudepTuiRow {
  const { sevenDayRemaining, ...rest } = flags;
  return {
    email,
    snapshot: snapshot(email, fiveHourRemaining, sevenDayRemaining ?? fiveHourRemaining),
    liveSessionCount: 0,
    isSession: false,
    isGlobal: false,
    ...rest,
  };
}

export function modelOf(rows: ClaudepTuiRow[], notice: string | null = null): ClaudepTuiModel {
  return {
    rows,
    sessionAccount: rows.find((entry) => entry.isSession)?.email ?? null,
    globalAccount: rows.find((entry) => entry.isGlobal)?.email ?? null,
    notice,
  };
}

/** A controller whose answers the test hands out one at a time. */
export class ScriptedController implements ClaudepTuiController {
  public received: ClaudepTuiUpdate[] = [];
  private pending: ((model: ClaudepTuiModel) => void) | null = null;
  private failing: ((error: Error) => void) | null = null;

  public update(action: ClaudepTuiUpdate): Promise<ClaudepTuiModel> {
    this.received.push(action);
    return new Promise((resolve, reject) => {
      this.pending = resolve;
      this.failing = reject;
    });
  }

  public get inFlight(): boolean {
    return this.pending !== null;
  }

  public async answer(model: ClaudepTuiModel): Promise<void> {
    const resolve = this.pending;
    this.pending = null;
    this.failing = null;
    resolve?.(model);
    await tick();
  }

  public async fail(message: string): Promise<void> {
    const reject = this.failing;
    this.pending = null;
    this.failing = null;
    reject?.(new Error(message));
    await tick();
  }
}

/** Resolves to the menu's answer, and reports whether it has answered yet. */
export function track<T>(promise: Promise<T>): { settled: () => boolean; value: () => Promise<T> } {
  let done = false;
  const tracked = promise.then((value) => {
    done = true;
    return value;
  });
  return { settled: () => done, value: () => tracked };
}
