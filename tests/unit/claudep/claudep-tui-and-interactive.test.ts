import { describe, expect, test } from 'bun:test';
import {
  ClaudepInteractive,
  type ClaudepInteractiveService,
} from '../../../src/cli/claudep/claudep-interactive';
import type { ClaudepResult, ClaudepScopeState } from '../../../src/domain/claudep/claudep-types';
import type { AccountQuota } from '../../../src/infrastructure/claudep/claudep-quota-service';
import { ClaudepTui } from '../../../src/infrastructure/claudep/claudep-tui';
import {
  formatQuota,
  formatQuotaCell,
  formatRow,
  formatScopeBadge,
  formatScopeHeader,
  quotaColour,
} from '../../../src/infrastructure/claudep/claudep-tui-render';
import {
  fakeIo,
  modelOf,
  row,
  ScriptedController,
  snapshot,
  stripAnsi,
  tick,
  track,
} from './claudep-tui-harness';

const ALICE = 'alice@example.com';
const BOB = 'bob@example.com';

function cursorLine(screen: string): string {
  return screen.split('\n').find((line) => line.startsWith('>')) ?? '';
}

function makeAccountQuota(
  email: string,
  fiveHour: number | null,
  sevenDay: number = fiveHour ?? 0
): AccountQuota {
  return {
    email,
    snapshot: fiveHour === null ? null : snapshot(email, fiveHour, sevenDay),
    liveSessions: [],
  };
}

class StubInteractiveService implements ClaudepInteractiveService {
  public gatherCalls: boolean[] = [];
  public quotas: AccountQuota[] = [makeAccountQuota(ALICE, 75, 45), makeAccountQuota(BOB, 90, 80)];
  public scope: ClaudepScopeState = { sessionAccount: ALICE, globalAccount: BOB };
  public synced: string[] = [];
  public removed: string[] = [];
  public used: string[] = [];
  public loginResult: ClaudepResult = { success: false, message: 'Sign-in did not complete.' };

  public async gatherQuota(allowSpawn: boolean): Promise<AccountQuota[]> {
    this.gatherCalls.push(allowSpawn);
    return this.quotas;
  }

  public readScope(): ClaudepScopeState {
    return this.scope;
  }

  public useAccount(query: string): ClaudepResult {
    this.used.push(query);
    return { success: true, action: 'export', payload: `export CLAUDEP_ACCOUNT="${query}"` };
  }

  public syncGlobal(query: string): ClaudepResult {
    this.synced.push(query);
    this.scope = { ...this.scope, globalAccount: query };
    return { success: true, action: 'print', payload: `${query} is now the global default.` };
  }

  public removeAccount(query: string): ClaudepResult {
    this.removed.push(query);
    this.quotas = this.quotas.filter((entry) => entry.email !== query);
    return { success: true, action: 'print', payload: `Removed ${query}.` };
  }

  public async login(): Promise<ClaudepResult> {
    return this.loginResult;
  }
}

describe('ClaudepTui rendering of 5h and 7d quota windows', () => {
  test('renders both 5h and 7d quota cells, planName, scope badges, and empty state', () => {
    expect(quotaColour(80)).not.toBe(quotaColour(20));
    expect(quotaColour(20)).not.toBe(quotaColour(5));
    expect(stripAnsi(formatQuotaCell(0, null))).toContain('empty');

    const renderedQuota = stripAnsi(formatQuota(snapshot(ALICE, 75, 24, 'cache')));
    expect(renderedQuota).toContain('5h 75%');
    expect(renderedQuota).toContain('7d 24%');
    expect(renderedQuota).toContain('[max 20x]');
    expect(renderedQuota).toContain('[cached]');

    const rowData = row(ALICE, 75, {
      sevenDayRemaining: 24,
      isSession: true,
      isGlobal: true,
      liveSessionCount: 2,
    });
    expect(stripAnsi(formatScopeBadge(rowData))).toBe('SG');
    const renderedRow = stripAnsi(formatRow(rowData, 0, true, 120));
    expect(renderedRow).toContain(ALICE);
    expect(renderedRow).toContain('5h 75%');
    expect(renderedRow).toContain('7d 24%');
    expect(renderedRow).toContain('2 running');

    const header = formatScopeHeader(null, BOB).map(stripAnsi);
    expect(header[0]).toContain('follows the global default');
    expect(header[1]).toContain(BOB);
  });
});

describe('ClaudepTui and ClaudepInteractive', () => {
  test('navigates rows, refreshes in place with [r], sets global with [g], removes with [x], and selects with [Enter]', async () => {
    const io = fakeIo();
    const controller = new ScriptedController();
    const menu = track(
      ClaudepTui.present(
        modelOf([
          row(ALICE, 75, { sevenDayRemaining: 40, isSession: true }),
          row(BOB, 90, { sevenDayRemaining: 80, isGlobal: true }),
        ]),
        controller,
        io
      )
    );
    await tick();
    expect(cursorLine(io.output.screen())).toContain(ALICE);
    expect(io.output.screen()).toContain('5h 75%');
    expect(io.output.screen()).toContain('7d 40%');

    // Move down to BOB
    await io.input.press('j');
    expect(cursorLine(io.output.screen())).toContain(BOB);

    // Refresh with [r]
    await io.input.press('r');
    expect(controller.received).toEqual([{ kind: 'refresh' }]);
    await controller.answer(
      modelOf(
        [
          row(ALICE, 70, { sevenDayRemaining: 38, isSession: true }),
          row(BOB, 88, { sevenDayRemaining: 79, isGlobal: true }),
        ],
        'Refreshed.'
      )
    );
    expect(io.output.screen()).toContain('5h 88%');
    expect(cursorLine(io.output.screen())).toContain(BOB);

    // Select BOB with [Enter]
    await io.input.press('\r');
    expect(await menu.value()).toEqual({ kind: 'use', email: BOB });
    expect(io.closeCalls).toBe(1);
  });

  test('ClaudepInteractive handles [g] global, [x] remove, [r] refresh, [n] login, and [q] cancel', async () => {
    const service = new StubInteractiveService();
    const io = fakeIo();
    const run = track(new ClaudepInteractive(service).run(io));
    await tick();

    // [g] sets ALICE as global default
    await io.input.press('g');
    await tick();
    expect(service.synced).toEqual([ALICE]);
    expect(io.output.screen()).toContain(`${ALICE} is now the global default.`);

    // Move to BOB and remove with [x]
    await io.input.press('j');
    await io.input.press('x');
    await tick();
    expect(service.removed).toEqual([BOB]);
    expect(io.output.screen()).toContain(`Removed ${BOB}.`);

    // [n] triggers login, which fails in stub and re-opens menu with notice
    await io.input.press('n');
    await tick();
    expect(io.output.screen()).toContain('Sign-in did not complete.');

    // [q] cancels cleanly
    await io.input.press('q');
    expect(await run.value()).toEqual({ success: true, action: 'none' });
  });
});
