import { EventEmitter } from 'node:events';
import { afterEach, describe, expect, test } from 'bun:test';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { runAccountsCli } from '../../../src/cli/accounts/accounts-cli';
import { TOPIC_HELP_SPECS } from '../../../src/cli/accounts/accounts-help-topics';
import { AccountsProviderBridge } from '../../../src/infrastructure/accounts/accounts-provider-bridge';
import { AccountsService } from '../../../src/infrastructure/accounts/accounts-service';
import type { TtyMenuIo } from '../../../src/infrastructure/profile-switcher/tty-menu';
import type {
  TerminalInputStream,
  TerminalOutputStream,
} from '../../../src/infrastructure/terminal-cleanup';

const repoRoot = resolve(import.meta.dir, '../../..');
const fixtureParent = join(repoRoot, 'tests', '.fixtures');
const roots: string[] = [];

function makeFixture(): {
  readonly root: string;
  readonly realHome: string;
  readonly xdgConfigHome: string;
  readonly binDir: string;
  readonly env: NodeJS.ProcessEnv;
  readonly service: AccountsService;
} {
  mkdirSync(fixtureParent, { recursive: true });
  const root = mkdtempSync(join(fixtureParent, 'accounts-cli-'));
  roots.push(root);
  const realHome = join(root, 'home');
  const xdgConfigHome = join(root, 'xdg-config');
  const binDir = join(root, 'bin');
  mkdirSync(realHome, { recursive: true });
  mkdirSync(xdgConfigHome, { recursive: true });
  mkdirSync(binDir, { recursive: true });

  const env: NodeJS.ProcessEnv = {
    HOME: realHome,
    XDG_CONFIG_HOME: xdgConfigHome,
    PATH: binDir,
  };
  const bridge = new AccountsProviderBridge({
    realHome,
    xdgConfigHome,
    env,
    commandExists: (binary) => binary === 'git' || binary === 'gh' || binary === 'fly',
  });
  return { root, realHome, xdgConfigHome, binDir, env, service: new AccountsService(bridge) };
}

function createFakeTtyIo(keys: readonly string[]): {
  readonly io: TtyMenuIo;
  readonly outputText: () => string;
} {
  const inputEmitter = new EventEmitter();
  const outputEmitter = new EventEmitter();
  let rendered = '';

  const input: TerminalInputStream = Object.assign(inputEmitter, {
    isTTY: true,
    setRawMode: () => inputEmitter,
    resume: () => {
      queueMicrotask(() => {
        for (let i = 0; i < keys.length; i += 1) {
          setTimeout(() => {
            inputEmitter.emit('data', Buffer.from(keys[i] ?? ''));
          }, i * 10);
        }
      });
      return inputEmitter;
    },
    pause: () => inputEmitter,
  });

  const output: TerminalOutputStream = Object.assign(outputEmitter, {
    isTTY: true,
    columns: 90,
    rows: 24,
    write: (chunk: string | Uint8Array): boolean => {
      rendered += typeof chunk === 'string' ? chunk : Buffer.from(chunk).toString('utf8');
      return true;
    },
  });

  return {
    io: { input, output, close: () => {} },
    outputText: () => rendered,
  };
}

async function captureCli(
  argv: readonly string[],
  ctx: ReturnType<typeof makeFixture>,
  extraEnv: NodeJS.ProcessEnv = {},
  io?: TtyMenuIo
): Promise<{ readonly exitCode: number; readonly stdout: string; readonly stderr: string }> {
  const out: string[] = [];
  const err: string[] = [];
  const exitCode = await runAccountsCli(argv, {
    service: ctx.service,
    env: { ...ctx.env, ...extraEnv },
    writers: {
      stdout: (line) => out.push(line),
      stderr: (line) => err.push(line),
    },
    ...(io !== undefined ? { presentOptions: { io } } : {}),
  });
  return { exitCode, stdout: out.join('\n'), stderr: err.join('\n') };
}

afterEach(() => {
  for (const root of roots.splice(0)) {
    rmSync(root, { recursive: true, force: true });
  }
});

describe('mzsh accounts CLI & TUI', () => {
  test('registers custom providers, rejects conflicts and blocked vars, and removes cleanly', async () => {
    const ctx = makeFixture();
    const listRes = await captureCli(['provider', 'list', '--json'], ctx);
    expect(listRes.exitCode).toBe(0);
    const listed = JSON.parse(listRes.stdout) as { providers: Array<{ id: string }> };
    expect(listed.providers.some((p) => p.id === 'vercel')).toBe(true);
    expect(listed.providers.some((p) => p.id === 'git')).toBe(true);

    const badConflict = await captureCli(
      ['provider', 'add', 'github', '-n', 'Conflict', '-e', 'GH_TOKEN'],
      ctx
    );
    expect(badConflict.exitCode).toBe(1);

    const badEnv = await captureCli(['provider', 'add', 'fly', '-e', 'PATH'], ctx);
    expect(badEnv.exitCode).toBe(1);

    const added = await captureCli(
      ['provider', 'add', 'fly', '-n', 'Fly.io', '-b', 'fly', '-e', 'FLY_ACCESS_TOKEN', '-i', '-j'],
      ctx
    );
    expect(added.exitCode).toBe(0);
    const parsedAdd = JSON.parse(added.stdout) as {
      provider: { id: string; allowedEnvVars: string[] };
    };
    expect(parsedAdd.provider.allowedEnvVars).toContain('FLY_ACCESS_TOKEN');

    const removed = await captureCli(['provider', 'remove', 'fly', '-j'], ctx);
    expect(removed.exitCode).toBe(0);
  });

  test('manages profiles, bundles, atomic switches, manual overrides, drift, and clear', async () => {
    const ctx = makeFixture();

    const gitWork = await captureCli(
      ['profile', 'add', 'git', 'work', '-e', 'GIT_AUTHOR_EMAIL=work@example.com', '-g', '-j'],
      ctx
    );
    expect(gitWork.exitCode).toBe(0);
    const gitPersonal = await captureCli(
      ['profile', 'add', 'git', 'personal', '-e', 'GIT_AUTHOR_EMAIL=me@example.com', '-j'],
      ctx
    );
    expect(gitPersonal.exitCode).toBe(0);
    const ghWork = await captureCli(
      ['profile', 'add', 'gh', 'work', '-e', 'GH_HOST=git.work.example', '-j'],
      ctx
    );
    expect(ghWork.exitCode).toBe(0);
    const vercelWork = await captureCli(['profile', 'add', 'vercel', 'work', '-g', '-j'], ctx);
    expect(vercelWork.exitCode).toBe(0);

    // Reject disallowed variable or vault provider mutation
    const disallowed = await captureCli(
      ['profile', 'add', 'git', 'bad', '-e', 'GH_HOST=nope'],
      ctx
    );
    expect(disallowed.exitCode).toBe(1);
    const vaultReject = await captureCli(['profile', 'add', 'claudep', 'bad'], ctx);
    expect(vaultReject.exitCode).toBe(1);

    // Create & edit bundle
    const bAdd = await captureCli(
      [
        'bundle',
        'add',
        'work',
        '-s',
        'git=work',
        '-s',
        'gh=work',
        '-s',
        'vercel=work',
        '-d',
        'Work stack',
        '-j',
      ],
      ctx
    );
    expect(bAdd.exitCode).toBe(0);
    const bEdit = await captureCli(
      ['bundle', 'edit', 'work', '-u', 'gh', '-s', 'gh=work', '-j'],
      ctx
    );
    expect(bEdit.exitCode).toBe(0);

    // Use bundle (fail-fast verified)
    const used = await captureCli(['use', 'work', '-c', '-g'], ctx);
    expect(used.exitCode).toBe(0);
    expect(used.stdout).toContain('export MZSH_GIT_PROFILE="work"');
    expect(used.stdout).toContain('export MZSH_GH_PROFILE="work"');
    expect(used.stdout).toContain('export MZSH_VERCEL_PROFILE="work"');
    expect(used.stdout).toContain('export MZSH_ACCOUNT_BUNDLE="work"');
    expect(used.stdout).toContain('unset MZSH_AWS_PROFILE');

    // Manual override outside bundle causes visible drift in `status`
    const overrideRes = await captureCli(['git', 'personal'], ctx);
    expect(overrideRes.exitCode).toBe(0);
    expect(overrideRes.stdout).toContain('export MZSH_GIT_PROFILE="personal"');

    const statusDrift = await captureCli(['status', '--json'], ctx, {
      MZSH_ACCOUNT_BUNDLE: 'work',
      MZSH_GIT_PROFILE: 'personal',
      MZSH_GH_PROFILE: 'work',
      MZSH_VERCEL_PROFILE: 'work',
    });
    expect(statusDrift.exitCode).toBe(0);
    const parsedStatus = JSON.parse(statusDrift.stdout) as {
      drift: {
        status: string;
        overrides: Array<{ provider: string; expectedAccount: string; actualAccount: string }>;
      };
    };
    expect(parsedStatus.drift.status).toBe('overridden');
    expect(parsedStatus.drift.overrides[0]).toMatchObject({
      provider: 'git',
      expectedAccount: 'work',
      actualAccount: 'personal',
    });

    // Clear all resets bundle and provider exports
    const clearedAll = await captureCli(['clear'], ctx);
    expect(clearedAll.exitCode).toBe(0);
    expect(clearedAll.stdout).toContain('unset MZSH_ACCOUNT_BUNDLE');
    expect(clearedAll.stdout).toContain('unset MZSH_GIT_PROFILE');
  });

  test('fails fast on bad bundle binding and repairs missing config directories in doctor', async () => {
    const ctx = makeFixture();
    await captureCli(['profile', 'add', 'git', 'work'], ctx);
    await captureCli(
      ['bundle', 'add', 'broken', '-s', 'git=work', '-s', 'gh=missing-profile'],
      ctx
    );

    const failedUse = await captureCli(['use', 'broken'], ctx);
    expect(failedUse.exitCode).toBe(1);
    expect(failedUse.stdout).toBe('');

    const docBefore = await captureCli(['doctor', '--json'], ctx);
    expect(docBefore.exitCode).toBe(1);
    const parsedDoc = JSON.parse(docBefore.stdout) as { bundleIssues: string[] };
    expect(parsedDoc.bundleIssues[0]).toContain('missing-profile');

    // Delete isolated config path and repair via doctor
    const gitCfg = join(ctx.service.bridge.paths.profileDir('git', 'work'), 'gitconfig');
    rmSync(gitCfg, { force: true });
    expect(existsSync(gitCfg)).toBe(false);
    const docRepair = await captureCli(['doctor', '-p', 'git', '--repair', '-j'], ctx);
    expect(docRepair.exitCode).toBe(0);
    expect(existsSync(gitCfg)).toBe(true);
    expect(readFileSync(gitCfg, 'utf8')).toBe('');
  });

  test('respects MZSH_ACCOUNTS_NO_TUI and drives interactive bundle/provider picker via FakeTtyIo', async () => {
    const ctx = makeFixture();
    await captureCli(['profile', 'add', 'git', 'work'], ctx);
    await captureCli(['bundle', 'add', 'work', '-s', 'git=work'], ctx);

    const noTui = await captureCli(['menu'], ctx, { MZSH_ACCOUNTS_NO_TUI: '1' });
    expect(noTui.exitCode).toBe(2);

    const fake = createFakeTtyIo(['g', '\r']);
    const interactiveRes = await captureCli(['menu'], ctx, {}, fake.io);
    expect(interactiveRes.exitCode).toBe(0);
    expect(interactiveRes.stdout).toContain('export MZSH_ACCOUNT_BUNDLE="work"');
    expect(fake.outputText()).toContain('mzsh accounts');
    expect(ctx.service.bridge.store.readRegistry().activeGlobalBundle).toBe('work');
  });

  test('renders complete help for all topics, nested actions, built-in/custom providers, and rejects unknown topics', async () => {
    const ctx = makeFixture();
    const overview = await captureCli(['--help'], ctx);
    expect(overview.exitCode).toBe(0);
    expect(overview.stdout).toContain('USAGE');

    const topicKeys = Object.keys(TOPIC_HELP_SPECS);
    for (const required of ['menu', 'bundle add', 'profile add', 'provider add', 'doctor']) {
      expect(topicKeys).toContain(required);
    }

    for (const rawTopic of topicKeys) {
      const parts = rawTopic.split(' ');
      const viaHelp = await captureCli(['help', ...parts], ctx);
      expect(viaHelp.exitCode).toBe(0);
      expect(viaHelp.stdout).toContain('USAGE');
      expect(viaHelp.stdout).toContain('OPTIONS');
      expect(viaHelp.stdout).toContain('EXAMPLES');

      const viaFlag = await captureCli([...parts, '--help'], ctx);
      expect(viaFlag.exitCode).toBe(0);
      expect(viaFlag.stdout).toBe(viaHelp.stdout);
    }

    const menuHelp = await captureCli(['menu', '--help'], ctx);
    for (const hint of [
      'Tab',
      'j/k',
      '1-9',
      'Enter',
      'Space',
      'Left',
      'Esc',
      'MZSH_ACCOUNTS_NO_TUI=1',
    ]) {
      expect(menuHelp.stdout).toContain(hint);
    }

    const providerAddHelp = await captureCli(['provider', 'add', '--help'], ctx);
    for (const hint of [
      '-n, --name',
      '-b, --bin',
      '-e, --env',
      '-i, --isolated',
      '-d, --description',
      'LD_*',
      'DYLD_*',
    ]) {
      expect(providerAddHelp.stdout).toContain(hint);
    }

    const gitHelp = await captureCli(['git', '--help'], ctx);
    expect(gitHelp.exitCode).toBe(0);
    expect(gitHelp.stdout).toContain('Git Identity (git)');
    expect(gitHelp.stdout).toContain('MZSH_GIT_PROFILE');
    expect(gitHelp.stdout).toContain('GIT_CONFIG_GLOBAL');

    const vercelHelp = await captureCli(['help', 'vercel'], ctx);
    expect(vercelHelp.exitCode).toBe(0);
    expect(vercelHelp.stdout).toContain('Vercel CLI (vercel)');
    expect(vercelHelp.stdout).toContain('MZSH_VERCEL_CONFIG_DIR');

    const agypHelp = await captureCli(['help', 'agyp'], ctx);
    expect(agypHelp.exitCode).toBe(0);
    expect(agypHelp.stdout).toContain('Antigravity (agyp)');

    await captureCli(
      ['provider', 'add', 'fly', '-n', 'Fly.io', '-b', 'fly', '-e', 'FLY_ACCESS_TOKEN', '-i'],
      ctx
    );
    const customHelp = await captureCli(['fly', '--help'], ctx);
    expect(customHelp.exitCode).toBe(0);
    expect(customHelp.stdout).toContain('Fly.io (fly)');
    expect(customHelp.stdout).toContain('Tier              custom');
    expect(customHelp.stdout).toContain('MZSH_CUSTOM_FLY_PROFILE');
    expect(customHelp.stdout).toContain('MZSH_CUSTOM_FLY_CONFIG_DIR');
    expect(customHelp.stdout).toContain('FLY_ACCESS_TOKEN');
    expect(await captureCli(['help', 'fly'], ctx)).toEqual(customHelp);

    for (const badHelp of [
      'help nonexistent',
      'nonexistent --help',
      'help bundle bogus',
      'provider edit --help',
    ]) {
      const res = await captureCli(badHelp.split(' '), ctx);
      expect(res.exitCode).toBe(2);
      expect(res.stderr).toContain('Unknown help topic');
    }

    for (const badUsage of ['use work extra1 extra2', 'git list extra', 'provider list extra']) {
      const res = await captureCli(badUsage.split(' '), ctx);
      expect(res.exitCode).toBe(2);
    }
  });
});
