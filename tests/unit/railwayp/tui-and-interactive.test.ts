import { afterEach, describe, expect, test } from 'bun:test';
import { join } from 'node:path';
import { RailwaypInteractiveController } from '../../../src/cli/railwayp/railwayp-interactive';
import {
  RailwaypTui,
  type RailwaypTuiController,
  type RailwaypTuiUpdate,
} from '../../../src/infrastructure/railwayp/railwayp-tui';
import {
  authStatusLabel,
  formatAccountScopeBadges,
  formatEnvOverrideBanner,
  formatLinkedProjectLine,
  formatWorkspaceBadges,
  renderRailwaypTuiFrame,
  type RailwaypTuiAccountRow,
  type RailwaypTuiModel,
} from '../../../src/infrastructure/railwayp/railwayp-tui-render';
import {
  ALICE_EMAIL,
  ALICE_NAME,
  ALICE_USER_ID,
  ALICE_WORKSPACES,
  BOB_EMAIL,
  BOB_NAME,
  BOB_USER_ID,
  BOB_WORKSPACES,
  buildRailwaypHarness,
  createFakeTtyIo,
  makeRailwayConfig,
  stripAnsi,
  tick,
  trackPromise,
  writeRailwayConfigFile,
  type RailwaypHarness,
} from './railwayp-test-harness';

function cursorLine(screen: string): string {
  return screen.split('\n').find((line) => line.startsWith('>')) ?? '';
}

function makeAccountRow(overrides: Partial<RailwaypTuiAccountRow> = {}): RailwaypTuiAccountRow {
  return {
    slug: 'alice-example-com',
    email: ALICE_EMAIL,
    name: ALICE_NAME,
    isShellAccount: false,
    isGlobalAccount: false,
    activeWorkspace: ALICE_WORKSPACES[0]!,
    defaultWorkspaceId: ALICE_WORKSPACES[0]!.id,
    workspaces: ALICE_WORKSPACES,
    auth: {
      authenticated: true,
      mode: 'oauth',
      userId: ALICE_USER_ID,
      hasRefreshToken: true,
      expiresAt: '2027-01-01T00:00:00.000Z',
      expired: false,
    },
    ...overrides,
  };
}

function makeModel(overrides: Partial<RailwaypTuiModel> = {}): RailwaypTuiModel {
  return {
    rows: [
      makeAccountRow({ isShellAccount: true }),
      makeAccountRow({
        slug: 'bob-example-com',
        email: BOB_EMAIL,
        name: BOB_NAME,
        isGlobalAccount: true,
        activeWorkspace: BOB_WORKSPACES[0]!,
        defaultWorkspaceId: BOB_WORKSPACES[0]!.id,
        workspaces: BOB_WORKSPACES,
      }),
    ],
    shellAccount: ALICE_EMAIL,
    shellWorkspace: ALICE_WORKSPACES[0]!.name,
    shellWorkspaceId: ALICE_WORKSPACES[0]!.id,
    globalAccount: BOB_EMAIL,
    globalWorkspace: BOB_WORKSPACES[0]!.name,
    globalWorkspaceId: BOB_WORKSPACES[0]!.id,
    linkedProject: {
      projectPath: '/synthetic/repo',
      name: 'demo-api',
      project: 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
      environment: 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb',
      environmentName: 'production',
      service: 'api',
    },
    envOverrides: {
      hasApiToken: false,
      hasProjectToken: false,
      hasProjectId: false,
      hasAnyOverride: false,
    },
    notice: null,
    ...overrides,
  };
}

class ScriptedTuiController implements RailwaypTuiController {
  public received: RailwaypTuiUpdate[] = [];
  private pending: {
    resolve: (model: RailwaypTuiModel) => void;
    reject: (error: Error) => void;
  } | null = null;

  public update(action: RailwaypTuiUpdate): Promise<RailwaypTuiModel> {
    this.received.push(action);
    return new Promise<RailwaypTuiModel>((resolve, reject) => {
      this.pending = { resolve, reject };
    });
  }

  public async answer(model: RailwaypTuiModel): Promise<void> {
    const current = this.pending;
    this.pending = null;
    current?.resolve(model);
    await tick();
  }

  public async fail(message: string): Promise<void> {
    const current = this.pending;
    this.pending = null;
    current?.reject(new Error(message));
    await tick();
  }
}

describe('renderRailwaypTuiFrame and TUI helpers', () => {
  test('renders badges, auth states, linked cwd project, env override banner, and workspace view', () => {
    expect(stripAnsi(formatAccountScopeBadges(true, true))).toBe('[S][G]');
    expect(
      stripAnsi(formatWorkspaceBadges({ isShell: true, isGlobal: true, isDefault: true }))
    ).toBe('[S] [G] [default]');
    const baseAuth = makeAccountRow().auth;
    expect(authStatusLabel({ ...baseAuth, authenticated: false, mode: 'none' })).toBe('missing');
    expect(authStatusLabel({ ...baseAuth, expired: true })).toBe('expired');

    const banner = formatEnvOverrideBanner({
      hasApiToken: true,
      hasProjectToken: true,
      hasProjectId: true,
      hasAnyOverride: true,
    });
    expect(stripAnsi(banner ?? '')).toContain(
      'RAILWAY_API_TOKEN, RAILWAY_TOKEN, RAILWAY_PROJECT_ID'
    );
    expect(
      formatEnvOverrideBanner({
        hasApiToken: false,
        hasProjectToken: false,
        hasProjectId: true,
        hasAnyOverride: true,
      })
    ).toBeNull();

    const linkedLine = stripAnsi(formatLinkedProjectLine(makeModel().linkedProject) ?? '');
    expect(linkedLine).toContain('demo-api');
    expect(linkedLine).toContain('production · api');

    const baseRender = {
      selectedAccountIndex: 0,
      workspaceAccountSlug: null,
      selectedWorkspaceIndex: 0,
      confirmRemoveSlug: null,
      columns: 120,
    };
    const accountsFrame = stripAnsi(
      renderRailwaypTuiFrame({
        ...baseRender,
        mode: 'accounts',
        model: makeModel({
          envOverrides: {
            hasApiToken: true,
            hasProjectToken: false,
            hasProjectId: false,
            hasAnyOverride: true,
          },
        }),
      })
    );
    expect(accountsFrame).toContain('Railway accounts');
    expect(accountsFrame).toContain('Personal Workspace (2)');
    expect(accountsFrame).toContain('demo-api');
    expect(accountsFrame).toContain('RAILWAY_API_TOKEN');

    const workspacesFrame = stripAnsi(
      renderRailwaypTuiFrame({
        ...baseRender,
        mode: 'workspaces',
        model: makeModel(),
        workspaceAccountSlug: 'alice-example-com',
        selectedWorkspaceIndex: 2,
      })
    );
    expect(workspacesFrame).toContain('Railway workspaces');
    expect(workspacesFrame).toContain('(none / clear workspace)');
  });
});

describe('RailwaypTui interactions with mock TTY', () => {
  test('handles navigation, workspace picker, updates, confirm/cancel remove, and cancel keys', async () => {
    const io = createFakeTtyIo();
    const controller = new ScriptedTuiController();
    const menu = trackPromise(RailwaypTui.present(makeModel(), controller, { io }));
    await tick();

    expect(cursorLine(io.output.screen())).toContain(ALICE_EMAIL);
    await io.input.press('j');
    expect(cursorLine(io.output.screen())).toContain(BOB_EMAIL);

    await io.input.press('g');
    expect(controller.received[0]).toEqual({ kind: 'globalAccount', slug: 'bob-example-com' });
    await controller.answer(makeModel({ notice: 'Global set.' }));
    expect(io.output.screen()).toContain('Global set.');

    await io.input.press('r');
    expect(controller.received[1]).toEqual({ kind: 'sync' });
    await controller.fail('network offline');
    expect(io.output.screen()).toContain('sync failed: network offline');

    await io.input.press('i');
    expect(controller.received[2]).toEqual({ kind: 'import' });
    await controller.answer(makeModel({ notice: 'Imported.' }));

    await io.input.press('x');
    expect(io.output.screen()).toContain(`Remove ${BOB_EMAIL}?`);
    await io.input.press('n');
    expect(controller.received).toHaveLength(3);

    await io.input.press('x');
    await io.input.press('y');
    expect(controller.received[3]).toEqual({ kind: 'remove', slug: 'bob-example-com' });
    await controller.answer(makeModel({ notice: 'Removed.' }));

    await io.input.press('1');
    await io.input.press('\x1b[C');
    expect(io.output.screen()).toContain('Railway workspaces');

    await io.input.press('j');
    await io.input.press('g');
    expect(controller.received[4]).toEqual({
      kind: 'globalWorkspace',
      slug: 'alice-example-com',
      workspaceId: ALICE_WORKSPACES[1]!.id,
    });
    await controller.answer(makeModel({ notice: 'Workspace global set.' }));

    await io.input.press('\x1b');
    expect(io.output.screen()).toContain('Railway accounts');

    await io.input.press('w');
    await io.input.press('3');
    await io.input.press('\r');
    expect(await menu.value()).toEqual({
      kind: 'useWorkspace',
      slug: 'alice-example-com',
      workspaceId: null,
    });
    expect(io.closeCalls).toBe(1);
  });

  test('returns login on n, useAccount on Enter, and cancel on q, Esc, and Ctrl-C', async () => {
    const noopController: RailwaypTuiController = { update: async () => makeModel() };
    const cases: Array<[string, unknown]> = [
      ['n', { kind: 'login' }],
      ['\r', { kind: 'useAccount', slug: 'alice-example-com' }],
      ['q', { kind: 'cancel' }],
      ['\x1b', { kind: 'cancel' }],
      ['\x03', { kind: 'cancel' }],
    ];
    for (const [key, expected] of cases) {
      const io = createFakeTtyIo();
      const run = trackPromise(RailwaypTui.present(makeModel(), noopController, { io }));
      await tick();
      await io.input.press(key);
      expect(await run.value()).toEqual(expected);
      expect(io.closeCalls).toBe(1);
    }
  });
});

describe('RailwaypInteractiveController end-to-end with RailwaypService', () => {
  const harnesses: RailwaypHarness[] = [];
  const createHarness = (options?: Parameters<typeof buildRailwaypHarness>[0]): RailwaypHarness => {
    const harness = buildRailwaypHarness(options);
    harnesses.push(harness);
    return harness;
  };
  afterEach(() => {
    while (harnesses.length > 0) {
      harnesses.pop()?.cleanup();
    }
  });

  test('switches global account, selects shell workspace, shows linked cwd and banner, and emits shell clear after removing active shell account', async () => {
    const harness = createHarness();
    const repoDir = join(harness.rootDir, 'repo');
    const linked = {
      projectPath: repoDir,
      name: 'demo-api',
      project: 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
      environment: 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb',
      environmentName: 'production',
      service: 'api',
    };
    const alice = harness.seedAccount({
      email: ALICE_EMAIL,
      name: ALICE_NAME,
      userId: ALICE_USER_ID,
      workspaces: ALICE_WORKSPACES,
      defaultWorkspaceId: ALICE_WORKSPACES[0]!.id,
      config: { projects: { [repoDir]: linked } },
      setGlobal: true,
    });
    const bob = harness.seedAccount({
      email: BOB_EMAIL,
      name: BOB_NAME,
      userId: BOB_USER_ID,
      workspaces: BOB_WORKSPACES,
      defaultWorkspaceId: BOB_WORKSPACES[0]!.id,
    });

    const io = createFakeTtyIo();
    const run = trackPromise(
      new RailwaypInteractiveController(harness.service, {
        env: { ...harness.env, RAILWAY_API_TOKEN: 'fake-banner-token-000' },
        cwd: repoDir,
      }).run({ io })
    );
    await tick();

    expect(io.output.screen()).toContain('demo-api');
    expect(io.output.screen()).toContain('RAILWAY_API_TOKEN');
    expect(io.output.screen()).not.toContain('fake-banner-token-000');

    await io.input.press('j');
    await io.input.press('g');
    await tick(20);
    expect(harness.vault.load().globalAccount).toBe(bob.slug);

    await io.input.press('w');
    await io.input.press('j');
    await io.input.press('\r');
    const wsOutcome = await run.value();
    expect(wsOutcome.exitCode).toBe(0);
    expect(wsOutcome.shell).toContain(`export RAILWAYP_ACCOUNT='${BOB_EMAIL}'`);
    expect(wsOutcome.shell).toContain(`export RAILWAYP_WORKSPACE_ID='${BOB_WORKSPACES[1]!.id}'`);

    const removeIo = createFakeTtyIo();
    const removeRun = trackPromise(
      new RailwaypInteractiveController(harness.service, {
        env: {
          ...harness.env,
          RAILWAYP_ACCOUNT: ALICE_EMAIL,
          RAILWAYP_HOME: harness.paths.shadowHomeDir(alice.slug),
        },
        cwd: repoDir,
      }).run({ io: removeIo })
    );
    await tick();
    await removeIo.input.press('x');
    await removeIo.input.press('y');
    await tick(20);
    await removeIo.input.press('q');
    const removeOutcome = await removeRun.value();
    expect(removeOutcome.exitCode).toBe(0);
    expect(removeOutcome.shell).toContain('unset RAILWAYP_ACCOUNT');
  });

  test('handles import and login flows inside RailwaypInteractiveController', async () => {
    const harness = createHarness({
      fakeEnv: {
        FAKE_RAILWAY_NAME: ALICE_NAME,
        FAKE_RAILWAY_EMAIL: ALICE_EMAIL,
        FAKE_RAILWAY_USER_ID: ALICE_USER_ID,
        FAKE_RAILWAY_WORKSPACES_JSON: JSON.stringify(ALICE_WORKSPACES),
      },
    });
    writeRailwayConfigFile(harness.paths.globalConfigFile, makeRailwayConfig());

    const io = createFakeTtyIo();
    const run = trackPromise(
      new RailwaypInteractiveController(harness.service, { env: harness.env }).run({ io })
    );
    await tick();
    await io.input.press('i');
    await tick(80);
    expect(harness.vault.listAccounts()).toHaveLength(1);

    await io.input.press('n');
    const loginOutcome = await run.value();
    expect(loginOutcome.exitCode).toBe(0);
    expect(loginOutcome.shell).toContain(`export RAILWAYP_ACCOUNT='${ALICE_EMAIL}'`);
  });
});
