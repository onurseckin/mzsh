import { afterEach, describe, expect, test } from 'bun:test';
import { chmodSync, existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  AGY_TOOL,
  cleanupComboFixtures,
  makeComboFixture,
  readLogLines,
  runInteractiveZsh,
  stderrOf,
  stdoutOf,
} from './combo-fixture';

afterEach(cleanupComboFixtures);

describe('profile-switcher fail-closed routing, real-home protection, and wrapper safety', () => {
  test('fails closed with exit 1 when a configured shadow home directory is missing', () => {
    const f = makeComboFixture();
    const missingDir = join(f.root, 'missing-shadow');
    const checks = [
      { tool: AGY_TOOL, envVar: 'AGYP_HOME' },
      { tool: 'claude', envVar: 'CLAUDEP_HOME' },
      { tool: 'railway', envVar: 'RAILWAYP_HOME' },
    ];

    for (const { tool, envVar } of checks) {
      const shimResult = Bun.spawnSync([join(f.copiedShims, tool), 'init'], {
        env: {
          HOME: f.realHome,
          PATH: `${f.copiedShims}:${f.fakeBin}:/usr/bin:/bin`,
          COMBO_LOG: f.logFile,
          [envVar]: missingDir,
        },
        stdout: 'pipe',
        stderr: 'pipe',
      });
      expect(shimResult.exitCode).toBe(1);
      expect(stderrOf(shimResult)).toContain(envVar);
      expect(existsSync(f.logFile)).toBe(false);

      const standaloneResult = runInteractiveZsh(
        f,
        `function compinit() { return 0 }\nsource "$MZSH_ZSHRC" || exit 1\n${tool} init`,
        {
          MZSH_COMMAND_SHIM_DIR: f.emptyShims,
          [envVar]: missingDir,
        }
      );
      expect(standaloneResult.exitCode).toBe(1);
      expect(stderrOf(standaloneResult)).toContain(envVar);
      expect(existsSync(f.logFile)).toBe(false);
    }
  });

  test('check-prohibited blocks recursive removal of resolved real HOME from inside a shadow home', () => {
    const f = makeComboFixture();
    const safeSubdir = join(f.realHome, 'safe-subdir');
    mkdirSync(safeSubdir, { recursive: true });

    const shadowEnvs: Array<Record<string, string>> = [
      { HOME: f.agyShadow },
      { HOME: f.agyShadow, AGYP_REAL_HOME: f.realHome },
      { HOME: f.claudeShadow },
      { HOME: f.railwayShadow },
    ];

    for (const extra of shadowEnvs) {
      rmSync(f.logFile, { force: true });
      const env = {
        PATH: `${f.copiedShims}:${f.fakeBin}:/usr/bin:/bin`,
        COMBO_LOG: f.logFile,
        ...extra,
      };
      const blocked = Bun.spawnSync([join(f.copiedShims, 'rm'), '-rf', f.realHome], {
        env,
        stdout: 'pipe',
        stderr: 'pipe',
      });
      expect(blocked.exitCode).toBe(64);
      expect(stderrOf(blocked)).toContain('mzsh: destructive operation refused');
      expect(existsSync(f.logFile)).toBe(false);

      const allowed = Bun.spawnSync([join(f.copiedShims, 'rm'), '-rf', safeSubdir], {
        env,
        stdout: 'pipe',
        stderr: 'pipe',
      });
      expect(allowed.exitCode).toBe(0);
      expect(readLogLines(f.logFile)).toEqual([`rm|-rf ${safeSubdir}`]);
    }
  });

  test('agyp and claudep interactive wrappers evaluate only allowlisted vars and block shell injection', () => {
    const f = makeComboFixture();
    const switchersBin = join(f.root, 'switchers-bin');
    const sentinel = join(f.root, 'pwned');
    mkdirSync(switchersBin, { recursive: true });

    const apps = [
      { cmd: 'agyp', prefix: 'AGYP' },
      { cmd: 'claudep', prefix: 'CLAUDEP' },
    ];

    for (const { cmd, prefix } of apps) {
      writeFileSync(
        join(switchersBin, cmd),
        [
          '#!/bin/sh',
          'case "$1" in',
          '  apply)',
          `    printf 'export ${prefix}_ACCOUNT="person@example.com"\\nexport ${prefix}_HOME="/tmp/shadow-${cmd}"\\nexport ${prefix}_REAL_HOME="/tmp/real-${cmd}"\\n'`,
          `    printf 'export ${prefix}_EVIL="blocked"\\nexport PATH="/evil/bin"\\n'`,
          `    printf 'export ${prefix}_ACCOUNT="pwn"; touch "%s"\\nexport ${prefix}_ACCOUNT="$(touch %s)"\\ntouch "%s"\\nplain line\\n' "$FAKE_SENTINEL" "$FAKE_SENTINEL" "$FAKE_SENTINEL"`,
          '    ;;',
          '  clear)',
          `    printf 'unset ${prefix}_ACCOUNT\\nunset ${prefix}_HOME\\nunset ${prefix}_REAL_HOME\\nunset PATH\\nunset ${prefix}_ACCOUNT; touch "%s"\\n' "$FAKE_SENTINEL"`,
          '    ;;',
          '  fail) printf "failed\\n"; exit 9 ;;',
          'esac',
          '',
        ].join('\n')
      );
      chmodSync(join(switchersBin, cmd), 0o755);

      const script = [
        'function compinit() { return 0 }',
        'source "$MZSH_ZSHRC" || exit 1',
        'orig_path="$PATH"',
        `${cmd} apply`,
        `print -r -- "APPLY=$${prefix}_ACCOUNT|$${prefix}_HOME|$${prefix}_REAL_HOME|\${${prefix}_EVIL:-unset}"`,
        'print -r -- "PATH_SAME=$([[ "$PATH" == "$orig_path" ]] && print yes || print no)"',
        `${cmd} clear`,
        `print -r -- "CLEAR=\${${prefix}_ACCOUNT:-unset}|\${${prefix}_HOME:-unset}|\${${prefix}_REAL_HOME:-unset}"`,
        `${cmd} fail; print -r -- "FAIL_RC=$?"`,
      ].join('\n');

      const result = runInteractiveZsh(f, script, {
        PATH: `${switchersBin}:${f.fakeBin}:${f.systemDir}:/usr/bin:/bin`,
        FAKE_SENTINEL: sentinel,
      });

      expect(result.exitCode).toBe(0);
      expect(existsSync(sentinel)).toBe(false);
      expect(stdoutOf(result)).toContain(
        `APPLY=person@example.com|/tmp/shadow-${cmd}|/tmp/real-${cmd}|unset\n`
      );
      expect(stdoutOf(result)).toContain('PATH_SAME=yes\n');
      expect(stdoutOf(result)).toContain('plain line\n');
      expect(stdoutOf(result)).toContain('CLEAR=unset|unset|unset\n');
      expect(stdoutOf(result)).toContain('FAIL_RC=9\n');
      expect(stderrOf(result)).toContain('failed\n');
    }
  });

  test('resolves switcher binaries from real home when running inside another shadow home and falls back to checkout bin/*.ts', () => {
    const f = makeComboFixture();
    const realLocalBin = join(f.realHome, '.local', 'bin');
    mkdirSync(realLocalBin, { recursive: true });
    for (const app of ['agyp', 'claudep', 'railwayp']) {
      const bin = join(realLocalBin, app);
      writeFileSync(bin, '#!/bin/sh\nexit 0\n');
      chmodSync(bin, 0o755);
    }

    const fromShadow = runInteractiveZsh(
      f,
      'function compinit() { return 0 }\nsource "$MZSH_ZSHRC" || exit 1\nprint -r -- "$(_agyp_binary)|$(_claudep_binary)|$(_railwayp_binary)"',
      {
        HOME: f.agyShadow,
        USER: 'nobody',
        PATH: `${f.systemDir}:/usr/bin:/bin`,
      }
    );
    expect(fromShadow.exitCode).toBe(0);
    expect(stdoutOf(fromShadow)).toContain(
      `${join(realLocalBin, 'agyp')}|${join(realLocalBin, 'claudep')}|${join(realLocalBin, 'railwayp')}\n`
    );

    rmSync(realLocalBin, { recursive: true, force: true });
    const fromCheckout = runInteractiveZsh(
      f,
      'function compinit() { return 0 }\nsource "$MZSH_ZSHRC" || exit 1\nprint -r -- "$(_agyp_binary)|$(_claudep_binary)|$(_railwayp_binary)"',
      {
        HOME: f.agyShadow,
        USER: 'nobody',
        PATH: `${f.systemDir}:/usr/bin:/bin`,
      }
    );
    expect(fromCheckout.exitCode).toBe(0);
    const [agypPath, claudepPath, railwaypPath] = stdoutOf(fromCheckout).trim().split('|');
    expect(agypPath?.endsWith('/bin/agyp.ts')).toBe(true);
    expect(claudepPath?.endsWith('/bin/claudep.ts')).toBe(true);
    expect(railwaypPath?.endsWith('/bin/railwayp.ts')).toBe(true);
  });
});
