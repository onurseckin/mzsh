import { afterEach, describe, expect, test } from 'bun:test';
import {
  chmodSync,
  existsSync,
  lstatSync,
  readFileSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import {
  PORTABLE_INTERACTIVE_MODULE_ORDER,
  PORTABLE_LOGIN_MODULE_ORDER,
} from '../../src/domain/portable-module-order';
import * as helpers from './portable-zsh-test-helpers';

const { repositoryRoot, entrypoint, zshPath, portableEnvironment, createFixture, makeDirectory } =
  helpers;
const { runEntrypoint, outputOf, errorOutputOf } = helpers;
afterEach(helpers.cleanupFixtures);

const zshrcLoader = join(repositoryRoot, 'portable', 'zsh', 'loaders', 'zshrc.zsh');
const fakeRailwayFixture = join(repositoryRoot, 'tests', 'fixtures', 'fake-railway.sh');

function createShellFixture(): string {
  const fixture = createFixture();
  makeDirectory(fixture, 'home');
  makeDirectory(fixture, 'system');
  return fixture;
}

function runZsh(
  fixture: string,
  shellFlags: string[],
  script: string,
  extraEnv: Record<string, string | undefined> = {}
): ReturnType<typeof Bun.spawnSync> {
  return Bun.spawnSync([zshPath, ...shellFlags, script], {
    cwd: fixture,
    env: {
      ...portableEnvironment(),
      HOME: join(fixture, 'home'),
      PATH: `${join(fixture, 'system')}:/usr/bin:/bin`,
      BUN_INSTALL: '',
      NVM_DIR: '',
      CARGO_HOME: join(fixture, 'missing-cargo'),
      ANDROID_HOME: '',
      ANDROID_SDK_ROOT: '',
      MZSH_OH_MY_ZSH_ROOT: '',
      MZSH_DOCKER_COMPLETION_DIR: '',
      MZSH_PRIVATE_ZSH: join(fixture, 'missing-private.zsh'),
      ...extraEnv,
    },
    stdout: 'pipe',
    stderr: 'pipe',
  });
}

describe('portable Zsh boundaries and private state', () => {
  test('loads only permission-restricted local private overrides', () => {
    const fixture = createShellFixture();
    const privateFile = join(fixture, 'private.zsh');
    writeFileSync(privateFile, 'export MZSH_PRIVATE_VALUE=loaded\n');
    chmodSync(privateFile, 0o600);
    const result = runEntrypoint(fixture, privateFile);
    expect(result.exitCode).toBe(0);
    expect(outputOf(result)).toContain('PRIVATE=loaded\n');
  });

  test('rejects insecure local private overrides without emitting output by default', () => {
    const fixture = createShellFixture();
    const privateFile = join(fixture, 'private.zsh');
    writeFileSync(privateFile, 'export MZSH_PRIVATE_VALUE=leaked\n');
    chmodSync(privateFile, 0o644);
    const result = runEntrypoint(fixture, privateFile);
    expect(result.exitCode).toBe(0);
    expect(outputOf(result)).toContain('PRIVATE=absent\n');
    expect(errorOutputOf(result)).toBe('');
  });

  test('rejects a symlinked private override even when its target is owner-only', () => {
    const fixture = createShellFixture();
    const privateTarget = join(fixture, 'private-target.zsh');
    const privateLink = join(fixture, 'private-link.zsh');
    writeFileSync(privateTarget, 'export MZSH_PRIVATE_VALUE=leaked\n');
    chmodSync(privateTarget, 0o600);
    symlinkSync(privateTarget, privateLink);
    const result = runEntrypoint(fixture, privateLink);
    expect(result.exitCode).toBe(0);
    expect(outputOf(result)).toContain('PRIVATE=absent\n');
  });

  test('rejects a private override when stat reports a foreign owner', () => {
    const fixture = createShellFixture();
    const privateFile = join(fixture, 'private.zsh');
    const fakeBin = makeDirectory(fixture, 'fake-bin');
    const fakeStat = join(fakeBin, 'stat');
    writeFileSync(privateFile, 'export MZSH_PRIVATE_VALUE=leaked\n');
    chmodSync(privateFile, 0o600);
    writeFileSync(
      fakeStat,
      '#!/bin/sh\nif [ "$1" = "-f" ] && [ "$2" = "%Lp" ]; then printf "600\\n"; exit 0; fi\nif [ "$1" = "-f" ] && [ "$2" = "%u" ]; then printf "99999\\n"; exit 0; fi\nexit 1\n'
    );
    chmodSync(fakeStat, 0o755);

    const script =
      'function compinit() { return 0 }\nsource "$MZSH_ENTRYPOINT"; source_status=$?\nprint -r -- "SOURCE_STATUS=$source_status"\nprint -r -- "PRIVATE=${MZSH_PRIVATE_VALUE:-absent}"';
    const result = runZsh(fixture, ['-fc'], script, {
      PATH: `${fakeBin}:${join(fixture, 'system')}:/usr/bin:/bin`,
      FPATH: '',
      MZSH_ENTRYPOINT: entrypoint,
      MZSH_PRIVATE_ZSH: privateFile,
    });

    expect(result.exitCode).toBe(0);
    expect(errorOutputOf(result)).toBe('');
    expect(outputOf(result)).toContain('SOURCE_STATUS=0\n');
    expect(outputOf(result)).toContain('PRIVATE=absent\n');
  });

  test('removes the private permission helper after initialization', () => {
    const fixture = createShellFixture();
    const script =
      'source "$MZSH_ENTRYPOINT"; source_status=$?\nprint -r -- "SOURCE_STATUS=$source_status"\nprint -r -- "PRIVATE_HELPER=${+functions[mzsh_private_mode]}"';
    const result = runZsh(fixture, ['-fc'], script, { MZSH_ENTRYPOINT: entrypoint });

    expect(result.exitCode).toBe(0);
    expect(outputOf(result)).toContain('SOURCE_STATUS=0\n');
    expect(outputOf(result)).toContain('PRIVATE_HELPER=0\n');
  });

  test('provides quiet syntax-valid loaders for all shell entrypoint contexts', () => {
    const fixture = createShellFixture();
    for (const [loaderName, expectedContext, shellFlags] of [
      ['zshenv.zsh', 'all-shell', '-dfc'],
      ['zprofile.zsh', 'login', '-dflc'],
      ['zshrc.zsh', 'interactive', '-dfic'],
    ]) {
      const loader = join(repositoryRoot, 'portable', 'zsh', 'loaders', loaderName);
      const script =
        'source "$MZSH_LOADER"; source_status=$?\nprint -r -- "SOURCE_STATUS=$source_status"\nprint -r -- "CONTEXT=${MZSH_PORTABLE_ZSH_LOADER_CONTEXT:-absent}"';
      const result = runZsh(fixture, [shellFlags], script, { MZSH_LOADER: loader });

      expect(result.exitCode).toBe(0);
      expect(errorOutputOf(result)).toBe('');
      expect(outputOf(result)).toContain('SOURCE_STATUS=0\n');
      expect(outputOf(result)).toContain(`CONTEXT=${expectedContext}\n`);
    }
  });

  test('keeps TypeScript and Zsh module orders identical', () => {
    const manifest = readFileSync(join(repositoryRoot, 'portable', 'zsh', 'manifest.zsh'), 'utf8');
    const loginManifest = readFileSync(
      join(repositoryRoot, 'portable', 'zsh', 'login-manifest.zsh'),
      'utf8'
    );
    const modulesIn = (source: string, arrayName: string): string[] =>
      source
        .match(new RegExp(`${arrayName}=\\(\\n([\\s\\S]*?)\\n\\)`))?.[1]
        ?.trim()
        .split(/\s+/) ?? [];
    const interactiveModules = [
      ...modulesIn(manifest, 'mzsh_pre_framework_modules'),
      ...modulesIn(manifest, 'mzsh_framework_modules'),
    ];
    expect(interactiveModules).toEqual([...PORTABLE_INTERACTIVE_MODULE_ORDER]);
    expect(modulesIn(loginManifest, 'mzsh_login_modules')).toEqual([
      ...PORTABLE_LOGIN_MODULE_ORDER,
    ]);
  });

  test('loads login paths before interactive behavior and remains idempotent', () => {
    const fixture = createShellFixture();
    for (const directory of ['shims', 'homebrew/bin', 'homebrew/sbin', 'bun/bin', 'cargo/bin']) {
      makeDirectory(fixture, directory);
    }

    const script = [
      'function compinit() { return 0 }',
      'source "$MZSH_ZPROFILE" || exit 1',
      'print -r -- "LOGIN=${(j:,:)MZSH_LOGIN_LOADED_MODULES}"',
      'source "$MZSH_ZSHRC" || exit 1',
      'source "$MZSH_ZSHRC" || exit 1',
      'print -r -- "INTERACTIVE=${(j:,:)MZSH_LOADED_MODULES}"',
      'print -r -- "PATH=$PATH"',
    ].join('\n');
    const result = runZsh(fixture, ['-dfl', '-i', '-c'], script, {
      PATH: `${join(fixture, 'system')}:${join(fixture, 'system')}:/usr/bin:/bin`,
      MZSH_ZPROFILE: join(repositoryRoot, 'portable', 'zsh', 'loaders', 'zprofile.zsh'),
      MZSH_ZSHRC: zshrcLoader,
      MZSH_COMMAND_SHIM_DIR: join(fixture, 'shims'),
      MZSH_HOMEBREW_PREFIX: join(fixture, 'homebrew'),
      MZSH_MACPORTS_PREFIX: '',
      BUN_INSTALL: join(fixture, 'bun'),
      CARGO_HOME: join(fixture, 'cargo'),
    });

    expect(result.exitCode).toBe(0);
    expect(errorOutputOf(result)).toBe('');
    expect(outputOf(result)).toContain(`LOGIN=${PORTABLE_LOGIN_MODULE_ORDER.join(',')}\n`);
    expect(outputOf(result)).toContain(
      `INTERACTIVE=${PORTABLE_INTERACTIVE_MODULE_ORDER.join(',')}\n`
    );
    const pathLine = outputOf(result)
      .split('\n')
      .find((line) => line.startsWith('PATH='));
    expect(
      pathLine
        ?.replace(/^PATH=/, '')
        .split(':')
        .filter((entry) => entry === join(fixture, 'shims'))
    ).toHaveLength(1);
    expect(pathLine?.startsWith(`PATH=${join(fixture, 'shims')}:`)).toBe(true);
  });

  test('emits observability only when explicitly enabled', () => {
    const fixture = createShellFixture();
    const privateFile = join(fixture, 'private.zsh');
    writeFileSync(privateFile, 'export MZSH_PRIVATE_VALUE=leaked\n');
    chmodSync(privateFile, 0o644);
    const result = runZsh(fixture, ['-fc'], 'source "$MZSH_ENTRYPOINT"', {
      MZSH_ENTRYPOINT: entrypoint,
      MZSH_PRIVATE_ZSH: privateFile,
      MZSH_OBSERVE: '1',
    });

    expect(result.exitCode).toBe(0);
    expect(outputOf(result)).toBe('');
    expect(errorOutputOf(result)).toContain('mzsh: skipped insecure private override');
  });

  test('keeps secret values out of the portable tree', () => {
    const portableFiles = [
      'init.zsh',
      'manifest.zsh',
      'login-manifest.zsh',
      ...PORTABLE_INTERACTIVE_MODULE_ORDER.map((name) => `modules/${name}.zsh`),
      'loaders/zshenv.zsh',
      'loaders/zprofile.zsh',
      'loaders/zshrc.zsh',
    ];
    expect(portableFiles).toContain('modules/railwayp.zsh');
    for (const relativePath of portableFiles) {
      const source = readFileSync(join(repositoryRoot, 'portable', 'zsh', relativePath), 'utf8');
      expect(source).not.toMatch(
        /(?:sk-[A-Za-z0-9_-]{12,}|ghp_[A-Za-z0-9]{20,}|AKIA[0-9A-Z]{16}|tsec_[A-Za-z0-9_-]{12,})/
      );
    }
  });

  test('loads agyp, claudep, railwayp, accounts, and shared profile shell functions in interactive shells', () => {
    const fixture = createShellFixture();
    const script =
      'function compinit() { return 0 }\nsource "$MZSH_ZSHRC" || exit 1\nprint -r -- "FNS=${+functions[_mzsh_profile_real_home]}:${+functions[_mzsh_uses_profile_shim]}:${+functions[_agyp_binary]}:${+functions[agyp]}:${+functions[agy]}:${+functions[_claudep_binary]}:${+functions[claudep]}:${+functions[claude]}:${+functions[_railwayp_binary]}:${+functions[railwayp]}:${+functions[railway]}:${+functions[_mzsh_binary]}:${+functions[mzsh]}"';
    const result = runZsh(fixture, ['-dfic'], script, { MZSH_ZSHRC: zshrcLoader });
    expect(result.exitCode).toBe(0);
    expect(outputOf(result)).toContain('FNS=1:1:1:1:1:1:1:1:1:1:1:1:1\n');
  });

  test('railwayp wrapper evaluates only whitelisted exports and blocks shell injection', () => {
    const fixture = createShellFixture();
    const binDir = makeDirectory(fixture, 'bin');
    const sentinel = join(fixture, 'injected-sentinel');
    const fakeRailwayp = join(binDir, 'railwayp');
    writeFileSync(
      fakeRailwayp,
      [
        '#!/bin/sh',
        'case "$1" in',
        '  apply)',
        `    printf 'export RAILWAYP_ACCOUNT="alice@example.com"\\nexport RAILWAYP_HOME="/tmp/shadow-a"\\nexport RAILWAYP_REAL_HOME="/tmp/real-a"\\n'`,
        `    printf '%s\\n' "export RAILWAYP_WORKSPACE='Alice'\\''s Team'" "export RAILWAYP_WORKSPACE_ID=ws-1111"`,
        `    printf 'export RAILWAYP_EVIL="blocked"\\nexport PATH="/evil/bin"\\n'`,
        `    printf 'export RAILWAYP_ACCOUNT="pwn"; touch "%s"\\nexport RAILWAYP_ACCOUNT="$(touch %s)"\\ntouch "%s"\\nplain output line\\n' "$FAKE_SENTINEL" "$FAKE_SENTINEL" "$FAKE_SENTINEL"`,
        '    ;;',
        '  clear)',
        `    printf 'unset RAILWAYP_WORKSPACE RAILWAYP_WORKSPACE_ID\\nunset PATH\\nunset RAILWAYP_ACCOUNT; touch "%s"\\n' "$FAKE_SENTINEL"`,
        '    ;;',
        '  fail) printf "boom\\n"; exit 7 ;;',
        'esac',
      ].join('\n')
    );
    chmodSync(fakeRailwayp, 0o755);

    const script = [
      'function compinit() { return 0 }',
      'source "$MZSH_ZSHRC" || exit 1',
      'orig_path="$PATH"',
      'railwayp apply',
      'print -r -- "APPLY=$RAILWAYP_ACCOUNT|$RAILWAYP_HOME|$RAILWAYP_REAL_HOME|$RAILWAYP_WORKSPACE|$RAILWAYP_WORKSPACE_ID|${RAILWAYP_EVIL:-unset}"',
      'print -r -- "PATH_SAME=$([[ "$PATH" == "$orig_path" ]] && print yes || print no)"',
      'railwayp clear',
      'print -r -- "CLEAR=${RAILWAYP_ACCOUNT:-unset}|${RAILWAYP_WORKSPACE:-unset}|${RAILWAYP_WORKSPACE_ID:-unset}"',
      'railwayp fail; print -r -- "FAIL_RC=$?"',
    ].join('\n');
    const result = runZsh(fixture, ['-dfic'], script, {
      PATH: `${binDir}:${join(fixture, 'system')}:/usr/bin:/bin`,
      MZSH_ZSHRC: zshrcLoader,
      FAKE_SENTINEL: sentinel,
    });

    expect(result.exitCode).toBe(0);
    expect(existsSync(sentinel)).toBe(false);
    expect(outputOf(result)).toContain(
      "APPLY=alice@example.com|/tmp/shadow-a|/tmp/real-a|Alice's Team|ws-1111|unset\n"
    );
    expect(outputOf(result)).toContain('PATH_SAME=yes\n');
    expect(outputOf(result)).toContain('plain output line\n');
    expect(outputOf(result)).toContain('CLEAR=alice@example.com|unset|unset\n');
    expect(outputOf(result)).toContain('FAIL_RC=7\n');
    expect(errorOutputOf(result)).toContain('boom\n');
  });

  test('railway wrapper routes shadow HOME and injects --workspace only on safe commands', () => {
    const fixture = createShellFixture();
    const binDir = makeDirectory(fixture, 'bin');
    const shadowHome = makeDirectory(fixture, 'shadow-home');
    const vaultRailway = makeDirectory(fixture, 'vault-railway');
    const realHome = join(fixture, 'home');
    const logFile = join(fixture, 'fake-railway.log');
    symlinkSync(fakeRailwayFixture, join(binDir, 'railway'));
    symlinkSync(vaultRailway, join(shadowHome, '.railway'));
    makeDirectory(realHome, '.railwayp');
    writeFileSync(join(realHome, '.railwayp', 'active-workspace-id'), 'ws-global\nignored-line\n');

    const steps: Array<[string, string | null]> = [
      [
        'export RAILWAYP_HOME="$TEST_SHADOW" RAILWAY_TOKEN="tok-inline" RAILWAY_API_TOKEN="api-inline"',
        null,
      ],
      ['railway login --browserless', '[login] [--browserless]'],
      ['railway init', '[init]'],
      ['export RAILWAYP_WORKSPACE_ID="ws-shell"', null],
      ['railway init', '[init] [--workspace] [ws-shell]'],
      ['railway link', '[link] [--workspace] [ws-shell]'],
      ['railway project link', '[project] [link] [--workspace] [ws-shell]'],
      ['railway usage', '[usage] [--workspace] [ws-shell]'],
      ['railway usage projects', '[usage] [projects] [--workspace] [ws-shell]'],
      ['railway usage limit set 50', '[usage] [limit] [set] [50] [--workspace] [ws-shell]'],
      ['railway templates list', '[templates] [list] [--workspace] [ws-shell]'],
      ['railway up --new', '[up] [--new] [--workspace] [ws-shell]'],
      ['railway init -w ws-manual', '[init] [-w] [ws-manual]'],
      ['railway link --workspace=ws-manual', '[link] [--workspace=ws-manual]'],
      ['railway project link --team ws-manual', '[project] [link] [--team] [ws-manual]'],
      ['railway usage --help', '[usage] [--help]'],
      ['railway init -h', '[init] [-h]'],
      ['railway init -V', '[init] [-V]'],
      ['railway init -- -x', '[init] [--] [-x]'],
      ['railway up', '[up]'],
      ['unset RAILWAY_TOKEN RAILWAY_API_TOKEN', null],
      ['railway whoami --json', '[whoami] [--json]'],
      ['FAKE_RAILWAY_LINKED=1 railway status --json', '[status] [--json]'],
      ['railway list --json', '[list] [--json]'],
      ['railway project list --json', '[project] [list] [--json]'],
      ['railway ssh', '[ssh]'],
      ['railway ssh keys list', '[ssh] [keys] [list]'],
      ['railway api', '[api]'],
      ['railway run echo hi', '[run] [echo] [hi]'],
      ['railway shell', '[shell]'],
      ['railway templates deploy', '[templates] [deploy]'],
      ['railway --version', '[--version]'],
      ['unset RAILWAYP_HOME RAILWAYP_WORKSPACE_ID', null],
      ['railway init', '[init] [--workspace] [ws-global]'],
      ['export RAILWAYP_WORKSPACE_ID="ws-override"', null],
      ['railway init', '[init] [--workspace] [ws-override]'],
      ['export RAILWAYP_HOME="$TEST_SHADOW"', null],
      ['railway logout', '[logout]'],
    ];
    const script = [
      'function compinit() { return 0 }',
      'source "$MZSH_ZSHRC" || exit 1',
      ...steps.map(([cmd, expected]) => (expected === null ? cmd : `${cmd} || exit 1`)),
    ].join('\n');
    const result = runZsh(fixture, ['-dfic'], script, {
      PATH: `${binDir}:${join(fixture, 'system')}:/usr/bin:/bin`,
      MZSH_ZSHRC: zshrcLoader,
      TEST_SHADOW: shadowHome,
      FAKE_RAILWAY_LOG: logFile,
    });

    expect(result.exitCode).toBe(0);
    expect(lstatSync(join(shadowHome, '.railway')).isSymbolicLink()).toBe(true);
    expect(statSync(join(vaultRailway, 'config.json')).mode & 0o777).toBe(0o600);
    const lines = readFileSync(logFile, 'utf8').trim().split('\n');
    expect(lines[0]).toContain(`HOME=${shadowHome}|`);
    expect(lines[0]).toContain('|RAILWAY_TOKEN=tok-inline|RAILWAY_API_TOKEN=api-inline|');
    expect(lines[29]).toContain(`HOME=${realHome}|`);
    expect(lines.map((line) => line.split('|ARGS=')[1] ?? '')).toEqual(
      steps.flatMap(([, expected]) => (expected === null ? [] : [expected]))
    );
  });
});
