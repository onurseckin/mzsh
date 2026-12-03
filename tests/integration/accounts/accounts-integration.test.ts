import { afterEach, describe, expect, test } from 'bun:test';
import {
  chmodSync,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { join, resolve } from 'node:path';
import { runAccountsCli } from '../../../src/cli/accounts/accounts-cli';

const repoRoot = resolve(import.meta.dir, '../../..');
const shimsSource = join(repoRoot, 'portable', 'zsh', 'shims');
const modulesSource = join(repoRoot, 'portable', 'zsh', 'modules');
const standaloneEntry = join(repoRoot, 'bin', 'run-standalone.ts');
const fixtureParent = join(repoRoot, 'tests', '.fixtures');
const roots: string[] = [];

function makeRoot(): string {
  mkdirSync(fixtureParent, { recursive: true });
  const root = mkdtempSync(join(fixtureParent, 'accounts-int-'));
  roots.push(root);
  return root;
}

function decode(bytes: unknown): string {
  return bytes instanceof Uint8Array ? new TextDecoder().decode(bytes) : '';
}

afterEach(() => {
  for (const root of roots.splice(0)) {
    rmSync(root, { recursive: true, force: true });
  }
});

describe('mzsh accounts Zsh wrapper & vercel shim integration', () => {
  test('mzsh() applies whitelisted bundle/override/clear without eval and blocks unsafe exports', async () => {
    const root = makeRoot();
    const home = join(root, 'home');
    const xdgConfig = join(root, 'xdg-config');
    const fakeBin = join(root, 'fake-bin');
    const sentinel = join(root, 'injected');
    mkdirSync(home, { recursive: true });
    mkdirSync(xdgConfig, { recursive: true });
    mkdirSync(fakeBin, { recursive: true });

    // Seed real accounts state inside isolated temp home
    await runAccountsCli(
      ['profile', 'add', 'git', 'work', '-e', 'GIT_AUTHOR_EMAIL=work@example.com'],
      {
        realHome: home,
        xdgConfigHome: xdgConfig,
        writers: { stdout: () => {}, stderr: () => {} },
      }
    );
    await runAccountsCli(['profile', 'add', 'gh', 'work', '-e', 'GH_HOST=git.work.example'], {
      realHome: home,
      xdgConfigHome: xdgConfig,
      writers: { stdout: () => {}, stderr: () => {} },
    });
    await runAccountsCli(['bundle', 'add', 'work', '-s', 'git=work', '-s', 'gh=work'], {
      realHome: home,
      xdgConfigHome: xdgConfig,
      writers: { stdout: () => {}, stderr: () => {} },
    });

    const accountsModule = join(modulesSource, 'accounts.zsh');
    const env = {
      HOME: home,
      XDG_CONFIG_HOME: xdgConfig,
      MZSH_BIN: standaloneEntry,
      PATH: `${dirnameOrSelf()}:/usr/bin:/bin`,
    };

    function dirnameOrSelf(): string {
      return join(process.execPath, '..');
    }

    const script = [
      `source ${JSON.stringify(accountsModule)} || exit 1`,
      'orig_path="$PATH"',
      'mzsh accounts use work || exit 1',
      'print -r -- "BUNDLE=${MZSH_ACCOUNT_BUNDLE:-}|GIT=${MZSH_GIT_PROFILE:-}|EMAIL=${GIT_AUTHOR_EMAIL:-}|GH=${GH_HOST:-}"',
      `mzsh accounts clear gh || exit 1`,
      'print -r -- "AFTER_CLEAR_GH=${MZSH_GH_PROFILE:-unset}|GH=${GH_HOST:-unset}|GIT=${MZSH_GIT_PROFILE:-unset}"',
      `mzsh accounts clear || exit 1`,
      'print -r -- "AFTER_CLEAR_ALL=${MZSH_ACCOUNT_BUNDLE:-unset}|GIT=${MZSH_GIT_PROFILE:-unset}"',
      `malicious=$'export PATH="/evil/bin"\\nexport SAFE_CUSTOM="ok"\\nexport EVIL=$(touch ${sentinel})\\nunset PATH'`,
      '_mzsh_accounts_apply_output "$malicious"',
      'print -r -- "SAFE=${SAFE_CUSTOM:-}|PATH_OK=$([[ "$PATH" == "$orig_path" ]] && print yes || print no)"',
    ].join('\n');

    const res = Bun.spawnSync(['zsh', '-dfic', script], {
      env,
      stdout: 'pipe',
      stderr: 'pipe',
    });
    expect(res.exitCode).toBe(0);
    const out = decode(res.stdout);
    expect(out).toContain('BUNDLE=work|GIT=work|EMAIL=work@example.com|GH=git.work.example');
    expect(out).toContain('AFTER_CLEAR_GH=unset|GH=unset|GIT=work');
    expect(out).toContain('AFTER_CLEAR_ALL=unset|GIT=unset');
    expect(out).toContain('SAFE=ok|PATH_OK=yes');
    expect(existsSync(sentinel)).toBe(false);
  });

  test('vercel shim injects --global-config from shell env or active global marker', async () => {
    const root = makeRoot();
    const home = join(root, 'home');
    const xdgConfig = join(root, 'xdg-config');
    const copiedShims = join(root, 'shims');
    const fakeBin = join(root, 'fake-bin');
    const calls = join(root, 'vercel-calls');
    cpSync(shimsSource, copiedShims, { recursive: true });
    mkdirSync(home, { recursive: true });
    mkdirSync(xdgConfig, { recursive: true });
    mkdirSync(fakeBin, { recursive: true });

    writeFileSync(
      join(fakeBin, 'vercel'),
      `#!/bin/sh\nprintf '%s\\n' "$*" >> ${JSON.stringify(calls)}\n`
    );
    chmodSync(join(fakeBin, 'vercel'), 0o755);

    await runAccountsCli(['profile', 'add', 'vercel', 'global-vc', '-g'], {
      realHome: home,
      xdgConfigHome: xdgConfig,
      writers: { stdout: () => {}, stderr: () => {} },
    });

    const baseEnv = {
      HOME: home,
      XDG_CONFIG_HOME: xdgConfig,
      PATH: `${copiedShims}:${fakeBin}:/usr/bin:/bin`,
    };
    const globalExpectedDir = join(
      xdgConfig,
      'mzsh',
      'accounts',
      'profiles',
      'vercel',
      'global-vc'
    );

    const fromGlobal = Bun.spawnSync([join(copiedShims, 'vercel'), 'whoami'], {
      env: baseEnv,
      stdout: 'pipe',
      stderr: 'pipe',
    });
    expect(fromGlobal.exitCode).toBe(0);

    const shellDir = join(root, 'shell-vercel');
    mkdirSync(shellDir, { recursive: true });
    const fromShell = Bun.spawnSync([join(copiedShims, 'vercel'), 'deploy'], {
      env: { ...baseEnv, MZSH_VERCEL_CONFIG_DIR: shellDir },
      stdout: 'pipe',
      stderr: 'pipe',
    });
    expect(fromShell.exitCode).toBe(0);

    const bypassed = Bun.spawnSync(
      [join(copiedShims, 'vercel'), '--global-config', '/custom/vc', 'whoami'],
      { env: { ...baseEnv, MZSH_VERCEL_CONFIG_DIR: shellDir }, stdout: 'pipe', stderr: 'pipe' }
    );
    expect(bypassed.exitCode).toBe(0);

    const logLines = readFileSync(calls, 'utf8').trim().split('\n');
    expect(logLines[0]).toBe(`--global-config ${globalExpectedDir} whoami`);
    expect(logLines[1]).toBe(`--global-config ${shellDir} deploy`);
    expect(logLines[2]).toBe('--global-config /custom/vc whoami');
  });

  test('mzsh() decodes single-quoted values with apostrophes and blocks LD_*/DYLD_* without eval', async () => {
    const root = makeRoot();
    const home = join(root, 'home');
    const xdgConfig = join(root, 'xdg-config');
    const sentinel = join(root, 'no-eval');
    mkdirSync(home, { recursive: true });
    mkdirSync(xdgConfig, { recursive: true });

    await runAccountsCli(
      [
        'profile',
        'add',
        'git',
        'quotes',
        '-e',
        "GIT_AUTHOR_NAME=Alice O'Connor",
        '-e',
        "GIT_COMMITTER_NAME=Alice's Team",
        '-e',
        `GIT_SSH_COMMAND=ssh -i "$(touch ${sentinel})"`,
      ],
      {
        realHome: home,
        xdgConfigHome: xdgConfig,
        writers: { stdout: () => {}, stderr: () => {} },
      }
    );

    const accountsModule = join(modulesSource, 'accounts.zsh');
    const env = {
      HOME: home,
      XDG_CONFIG_HOME: xdgConfig,
      MZSH_BIN: standaloneEntry,
      PATH: `${join(process.execPath, '..')}:/usr/bin:/bin`,
    };
    const script = [
      `source ${JSON.stringify(accountsModule)} || exit 1`,
      'mzsh accounts git quotes || exit 1',
      'print -r -- "AUTHOR=${GIT_AUTHOR_NAME:-}|COMMITTER=${GIT_COMMITTER_NAME:-}|SSH=${GIT_SSH_COMMAND:-}"',
      `blocked=$'export LD_AUDIT="evil"\\nexport DYLD_PRINT_LIBRARIES="1"'`,
      '_mzsh_accounts_apply_output "$blocked"',
      'print -r -- "LD=${LD_AUDIT:-unset}|DYLD=${DYLD_PRINT_LIBRARIES:-unset}"',
    ].join('\n');

    const res = Bun.spawnSync(['zsh', '-dfic', script], {
      env,
      stdout: 'pipe',
      stderr: 'pipe',
    });
    expect(res.exitCode).toBe(0);
    const out = decode(res.stdout);
    expect(out).toContain(
      `AUTHOR=Alice O'Connor|COMMITTER=Alice's Team|SSH=ssh -i "$(touch ${sentinel})"`
    );
    expect(out).toContain('LD=unset|DYLD=unset');
    expect(existsSync(sentinel)).toBe(false);
  });
});
